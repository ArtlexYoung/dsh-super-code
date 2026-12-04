import * as native from 'node:fs/promises'
import { createReadStream, constants } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import { entryPath, operateFile, operationSchema } from './operations.js'
import type { WorkbenchRoot } from './files.js'
import { containsPath } from './git/filesystem.js'
import { applyFormatBatch, fileFormatSchema, prepareFormatBatch } from './file-format.js'
import type { FormatBatchItem } from './file-format.js'
import { MAX_IMPORT_BYTES } from './import-limit.js'
import { pathSchema } from './files.js'
import { moveToTrash } from './trash.js'

const tokenSchema = z.string().uuid()
const versionSchema = z.string().min(1).max(4096)
const importFileSchema = z.object({ action: z.literal('importFile'), path: entryPath, data: z.string().max(4 * Math.ceil(MAX_IMPORT_BYTES / 3)).base64() }).strict()
const schema = z.union([operationSchema, importFileSchema,
  z.object({ action: z.literal('format'), path: pathSchema, format: fileFormatSchema, recursive: z.boolean(), version: versionSchema.optional(), gbkVersions: z.record(pathSchema.min(1), versionSchema).optional() }).strict(),
  z.object({ action: z.enum(['undo', 'redo']), token: tokenSchema, version: versionSchema.optional() }).strict(),
  z.object({ action: z.literal('releaseHistory'), tokens: z.array(tokenSchema).max(100) }).strict(),
])
interface FileRecord { root: string; path: string; backup: string; before: string | null; after: string | null; undone: boolean }
interface FormatRecord { root: string; path: string; items: FormatBatchItem[]; undone: boolean }
interface MoveRecord { root: string; path: string; destination: string; version: string | undefined; undone: boolean }
export interface FileOperationResult { path: string; previousPath?: string; version?: string; previousVersion?: string; token?: string; paths?: string[]; gbkPaths?: string[]; skipped?: number }

function formattedPaths(items: FormatBatchItem[], undo = false): Pick<FileOperationResult, 'paths' | 'gbkPaths'> {
  const paths = items.map(item => item.path)
  const gbkPaths = items.filter(item => (undo ? item.beforeEncoding : item.afterEncoding) === 'gbk').map(item => item.path)
  return { paths, ...(gbkPaths.length ? { gbkPaths } : {}) }
}

const FILE_HISTORY_BATCH_SIZE = 6
const BUFFERED_FINGERPRINT_LIMIT = 64n * 1024n

type KnownDigests = Map<string, { version: string; checksum: string }>
const fileVersion = (info: import('node:fs').BigIntStats): string =>
  [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':')

interface FingerprintPart { metadata: string; names?: string[]; content?: string }

async function fingerprintPart(path: string, relative: string, signal: AbortSignal, known: KnownDigests): Promise<FingerprintPart | null> {
  const current = relative ? join(path, relative) : path
  let info
  try { info = await native.lstat(current, { bigint: true }) }
  catch (error) { if (!relative && (error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  if (info.isSymbolicLink()) {
    if (!relative) throw new Error('WORKBENCH_FILE_LINK')
    return { metadata: JSON.stringify([relative, 'link', await native.readlink(current)]) }
  }
  if (!info.isDirectory() && !info.isFile()) throw new Error('WORKBENCH_FILE_LINK')
  const metadata = JSON.stringify([relative, info.isDirectory(), String(info.mode), info.isFile() ? String(info.size) : null])
  if (info.isDirectory()) return { metadata, names: (await native.readdir(current)).sort() }
  const version = fileVersion(info), cached = known.get(current)
  if (cached?.version === version) return { metadata, content: cached.checksum }
  const content = createHash('sha256')
  if (info.size <= BUFFERED_FINGERPRINT_LIMIT) {
    const file = await native.open(current, 'r')
    try {
      const bytes = Buffer.allocUnsafe(Number(info.size))
      let offset = 0
      while (offset < bytes.length) {
        signal.throwIfAborted()
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) throw new Error('WORKBENCH_UNDO_CONFLICT')
        offset += bytesRead
      }
      content.update(bytes)
    } finally { await file.close() }
  }
  if (info.size > BUFFERED_FINGERPRINT_LIMIT) {
    for await (const chunk of createReadStream(current, { signal })) content.update(chunk)
  }
  const after = await native.lstat(current, { bigint: true })
  if (fileVersion(after) !== version) throw new Error('WORKBENCH_UNDO_CONFLICT')
  const checksum = content.digest('hex')
  known.delete(current)
  known.set(current, { version, checksum })
  if (known.size > 8192) known.delete(known.keys().next().value!)
  return { metadata, content: checksum }
}

/** 内容指纹忽略复制后的时间戳，覆盖二进制、空目录和权限。 */
async function fingerprint(path: string, signal: AbortSignal, known: KnownDigests): Promise<string | null> {
  const hash = createHash('sha256'), queue = ['']
  // 同时读取一批路径，按固定的目录顺序汇总，与磁盘返回顺序无关。
  for (let cursor = 0; cursor < queue.length;) {
    signal.throwIfAborted()
    const batch = queue.slice(cursor, cursor + FILE_HISTORY_BATCH_SIZE)
    cursor += batch.length
    const parts = await Promise.allSettled(batch.map(relative => fingerprintPart(path, relative, signal, known)))
    signal.throwIfAborted()
    for (const [index, result] of parts.entries()) {
      if (result.status === 'rejected') throw result.reason
      const part = result.value
      if (!part) return null
      hash.update(part.metadata)
      if (part.content) hash.update(part.content)
      if (part.names) {
        hash.update(JSON.stringify(part.names))
        for (const name of part.names) queue.push(join(batch[index]!, name))
      }
    }
  }
  return hash.digest('hex')
}

async function copyExclusive(source: string, target: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const info = await native.lstat(source)
  if (info.isSymbolicLink() || !info.isDirectory() && !info.isFile()) throw new Error('WORKBENCH_FILE_LINK')
  if (info.isFile()) { await native.copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); await native.chmod(target, info.mode); return }
  await native.mkdir(target, { mode: 0o700 })
  const queue = [{ source, target, mode: info.mode }]
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const directory = queue[cursor]!
    const names = await native.readdir(directory.source)
    for (let start = 0; start < names.length; start += FILE_HISTORY_BATCH_SIZE) {
      signal.throwIfAborted()
      const batch = names.slice(start, start + FILE_HISTORY_BATCH_SIZE)
      // 等本批写入全部结束再报告失败，避免备份清理和未完成的写入相撞。
      const copied = await Promise.allSettled(batch.map(async name => {
        const from = join(directory.source, name), to = join(directory.target, name), item = await native.lstat(from)
        if (item.isSymbolicLink()) { await native.symlink(await native.readlink(from), to); return }
        if (!item.isDirectory() && !item.isFile()) throw new Error('WORKBENCH_FILE_LINK')
        if (item.isDirectory()) { await native.mkdir(to, { mode: 0o700 }); return { source: from, target: to, mode: item.mode } }
        await native.copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        await native.chmod(to, item.mode)
      }))
      for (const entry of copied) {
        if (entry.status === 'rejected') throw entry.reason
        if (entry.value) queue.push(entry.value)
      }
    }
  }
  for (const directory of queue.reverse()) await native.chmod(directory.target, directory.mode)
}

/** 恢复令牌只在本次宿主进程内有效，备份放在项目之外。 */
export class FileHistory {
  private readonly records = new Map<string, FileRecord | MoveRecord | FormatRecord>()
  private readonly digests: KnownDigests = new Map()
  private pending: Promise<unknown> = Promise.resolve()
  private closed = false
  constructor(private readonly fs: FileSystem, private readonly storage: string = tmpdir(), private readonly trash: typeof moveToTrash = moveToTrash) {}

  run(root: WorkbenchRoot, value: unknown, signal: AbortSignal): Promise<FileOperationResult> {
    const input = schema.parse(value)
    const result = this.pending.then(async () => {
      signal.throwIfAborted()
      if (this.closed) throw new Error('WORKBENCH_FILE_BUSY')
      const base = await operateFile(this.fs, root, { action: 'absolutePath', path: '' }, signal)
      if (input.action === 'releaseHistory') {
        for (const token of input.tokens) if (this.records.get(token)?.root === base.path) await this.release(token)
        return { path: '' }
      }
      if ('token' in input) return this.restore(root, base.path, input, signal)
      if (input.action === 'format') {
        const { items, skipped } = await prepareFormatBatch(this.fs, root, input, signal)
        if (!items.length) return { path: input.path, paths: [], skipped }
        await applyFormatBatch(this.fs, root, items, false, signal)
        const token = randomUUID()
        this.records.set(token, { root: base.path, path: input.path, items, undone: false })
        return { path: input.path, token, skipped, ...formattedPaths(items) }
      }
      if (input.action === 'absolutePath') return operateFile(this.fs, root, input, signal)
      if (input.action === 'move') {
        const result = await operateFile(this.fs, root, input, signal), token = randomUUID()
        this.moved(base.path, result)
        this.records.set(token, { root: base.path, path: input.path, destination: input.destination, version: result.version, undone: false })
        return { ...result, token }
      }
      return this.record(root, base.path, input, signal)
    })
    this.pending = result.catch(() => {})
    return result
  }

  private async record(root: WorkbenchRoot, base: string, input: (z.infer<typeof operationSchema> & { action: 'createFile' | 'createDirectory' | 'copy' | 'trash' }) | z.infer<typeof importFileSchema>, signal: AbortSignal): Promise<FileOperationResult> {
    const path = input.action === 'copy' ? input.destination : input.path
    const target = await this.writable(root, base, path, signal)
    const backup = await native.mkdtemp(join(this.storage, 'dsh-workbench-history-'))
    let before: string | null = null
    try {
      if (input.action === 'trash') {
        before = await fingerprint(target, signal, this.digests)
        if (before === null) throw new Error('WORKBENCH_UNDO_CONFLICT')
        await copyExclusive(target, join(backup, 'content'), signal)
        if (await fingerprint(target, signal, this.digests) !== before || await fingerprint(join(backup, 'content'), signal, this.digests) !== before) throw new Error('WORKBENCH_UNDO_CONFLICT')
      }
      const folder = input.action === 'trash' && (await native.lstat(target)).isDirectory()
      signal.throwIfAborted()
      // 开始写入后完成操作和撤销记录，避免取消留下已改文件却丢失恢复记录。
      const completed = new AbortController().signal
      if (input.action === 'importFile') {
        const bytes = Buffer.from(input.data, 'base64')
        if (bytes.length > MAX_IMPORT_BYTES) throw new Error('WORKBENCH_IMPORT_SIZE')
        const content = join(backup, 'content')
        await native.writeFile(content, bytes)
        const after = await fingerprint(content, signal, this.digests)
        signal.throwIfAborted()
        try { await native.copyFile(content, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE) }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('WORKBENCH_FILE_EXISTS', { cause: error })
          throw error
        }
        const token = randomUUID()
        this.records.set(token, { root: base, path, backup, before: null, after, undone: false })
        return { path, token }
      }
      const result = input.action === 'trash'
        ? (await this.trash(target, folder, completed), { path: input.path })
        : await operateFile(this.fs, root, input, completed)
      const after = await fingerprint(target, completed, this.digests)
      if (input.action !== 'trash') await copyExclusive(target, join(backup, 'content'), completed)
      const token = randomUUID()
      this.records.set(token, { root: base, path, backup, before, after, undone: false })
      return { ...result, token }
    } catch (error) { await native.rm(backup, { recursive: true, force: true }); throw error }
  }

  private async writable(root: WorkbenchRoot, base: string, path: string, signal: AbortSignal): Promise<string> {
    const target = await this.fs.resolve(path, { cwd: base, signal }), origin = await this.fs.resolve(base, { signal })
    if (!this.fs.contains(origin, target)) throw new Error('WORKBENCH_PATH')
    if (root.policy?.mode === 'read-only' || root.policy?.mode === 'workspace-write' && !this.fs.contains(await this.fs.resolve(root.policy.workspaceRoot, { signal }), target)) throw new Error('WORKBENCH_FILES_READONLY')
    const local = await native.realpath(base)
    if (this.fs.processPathFromHostPath && this.fs.processPathFromHostPath(local) !== local) throw new Error('WORKBENCH_FILES_LOCAL')
    const result = this.fs.processPath(target)
    if (!containsPath(local, await native.realpath(dirname(result)))) throw new Error('WORKBENCH_PATH')
    return result
  }

  private async restore(root: WorkbenchRoot, base: string, input: { action: 'undo' | 'redo'; token: string; version?: string }, signal: AbortSignal): Promise<FileOperationResult> {
    const entry = this.records.get(input.token)
    if (!entry || entry.root !== base || entry.undone === (input.action === 'undo')) throw new Error('WORKBENCH_UNDO_EXPIRED')
    if ('items' in entry) {
      await applyFormatBatch(this.fs, root, entry.items, input.action === 'undo', signal)
      entry.undone = !entry.undone
      return { path: entry.path, ...formattedPaths(entry.items, entry.undone) }
    }
    if ('destination' in entry) {
      const result = await operateFile(this.fs, root, { action: 'move', path: entry.undone ? entry.path : entry.destination, destination: entry.undone ? entry.destination : entry.path, version: input.version || entry.version }, signal)
      this.moved(base, result)
      entry.undone = !entry.undone; entry.version = result.version
      return { ...result, token: input.token }
    }
    const target = await this.writable(root, base, entry.path, signal)
    const expected = entry.undone ? entry.before : entry.after, next = entry.undone ? entry.after : entry.before
    if (await fingerprint(target, signal, this.digests) !== expected) throw new Error('WORKBENCH_UNDO_CONFLICT')
    if (next !== null) {
      if (expected !== null) throw new Error('WORKBENCH_UNDO_CONFLICT')
      if (await fingerprint(join(entry.backup, 'content'), signal, this.digests) !== next) throw new Error('WORKBENCH_UNDO_CONFLICT')
    }
    const folder = next === null && (await native.lstat(target)).isDirectory()
    signal.throwIfAborted()
    const completed = new AbortController().signal
    if (next === null) {
      await this.trash(target, folder, completed)
    } else {
      try { await copyExclusive(join(entry.backup, 'content'), target, completed) }
      catch (error) { throw new Error('WORKBENCH_HISTORY_PARTIAL', { cause: error }) }
    }
    entry.undone = !entry.undone
    return { path: entry.path, token: input.token }
  }

  private moved(root: string, result: FileOperationResult): void {
    // 硬链接移动会更新 ctime；同一份内容的旧移动记录也跟随新版本。
    if (!result.previousVersion) return
    for (const entry of this.records.values()) {
      if ('destination' in entry && entry.root === root && entry.version === result.previousVersion) entry.version = result.version
    }
  }

  private async release(token: string): Promise<void> {
    const record = this.records.get(token)
    if (record) { if ('backup' in record) await native.rm(record.backup, { recursive: true, force: true }); this.records.delete(token) }
  }
  async dispose(): Promise<void> { this.closed = true; await this.pending; for (const token of this.records.keys()) await this.release(token) }
}
