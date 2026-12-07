import { pathSchema, MAX_FILE_BYTES } from './file-rules.js'
export { pathSchema, MAX_FILE_BYTES } from './file-rules.js'
/** 工作台只操作会话工作目录，通过宿主文件系统保留沙箱和版本检查。 */
import { z } from 'zod'
import type { FileSystem, FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { INDEX_DIRECTORY, ProjectIndex, indexEntries } from './project-index.js'
import { describeLargeFile, FILE_BLOCK_BYTES, largeBlockSchema, largeChangesSchema, readLargeBlock, rewriteLargeFile, saveLargeBlocks } from './large-file.js'
import { decodeFile, encodeFile, encodingSchema } from './file-format.js'
import type { FileEncoding } from './file-format.js'
import { LargeFileLines, largeLineSchema } from './large-lines.js'
import type { LargeLineLocation } from './large-lines.js'
import { formatJson, jsonStyleSchema } from './json-format.js'
import type { LargeBlock, LargeFileInfo } from './large-file.js'
import type { IndexEntry } from './project-index.js'

const jsonLineEnding = (text: string): string => text.match(/\r\n|\n|\r/)?.[0] ?? '\n'
const skipped = new Set(['.git', '.hg', '.svn', 'node_modules', '.env', '.venv', 'vendor', 'dist', 'build', 'coverage', '__pycache__', 'target'])
const sourceExtension = /\.(?:[cm]?[jt]sx?|py|pyi|go|rs|c|h|cc|cpp|cxx|hpp|java|cs|kt|kts|swift|rb|php|sh|bash|zsh|json|ya?ml|html?|vue|svelte|css|scss|sql|md|toml)$/i
export interface WorkbenchProject { files: string[]; truncated: boolean; cached?: Record<string, IndexEntry> }
const saveSchema = z.object({ path: pathSchema.min(1), version: z.string().min(1).max(4096), text: z.string().refine(text => !text.includes('\0'), 'WORKBENCH_NOT_TEXT'), encoding: encodingSchema.optional() }).strict()

export interface WorkbenchRoot { cwd: string; policy?: SandboxExecutionPolicy }
export interface WorkbenchFile { path: string; text: string; version: string; encoding?: FileEncoding }
export type JsonFormatResult = { text: string } | { version: string; size: number; large?: LargeFileInfo }
export interface WorkbenchEntry { name: string; path: string; type: 'file' | 'directory'; size?: number }

export class WorkbenchFiles {
  private readonly lines: LargeFileLines
  private readonly indexes = new Map<string, { result: Promise<ProjectIndex>; signal: AbortSignal }>()
  constructor(private readonly fs: FileSystem, private readonly rootOf: (sessionId: string, signal?: AbortSignal) => Promise<WorkbenchRoot>) { this.lines = new LargeFileLines(fs) }

  async index(root: WorkbenchRoot, signal: AbortSignal): Promise<ProjectIndex> {
    const { targetKey } = await this.fs.resolve(root.cwd, { signal })
    signal.throwIfAborted()
    let work = this.indexes.get(targetKey)
    if (!work) {
      work = { result: ProjectIndex.open(this.fs, root, signal), signal }
      this.indexes.set(targetKey, work)
      // 只限制可复用缓存的项目数，项目扫描不受影响。
      if (this.indexes.size > 4) this.indexes.delete(this.indexes.keys().next().value!)
    }
    const index = await work.result.catch((error: unknown) => {
      if (this.indexes.get(targetKey) === work) this.indexes.delete(targetKey)
      signal.throwIfAborted()
      // 发起读取的请求取消后，仍在等待的请求共用下一次读取。
      if (work.signal.aborted) return this.index(root, signal)
      throw error
    })
    signal.throwIfAborted()
    return index
  }

  async storeIndex(sessionId: string, value: unknown, signal: AbortSignal): Promise<{ persisted: boolean }> {
    signal.throwIfAborted()
    const entries = indexEntries.parse(value), root = await this.rootOf(sessionId, signal), base = await this.fs.resolve(root.cwd, { signal }), index = await this.index(root, signal)
    const cwd = this.fs.processPath(base), verified: IndexEntry[] = []
    try {
      for (let offset = 0; offset < entries.length; offset += 8) {
        signal.throwIfAborted()
        const checked = await Promise.all(entries.slice(offset, offset + 8).map(async entry => {
          const target = await this.fs.resolve(entry.path, { cwd, signal })
          if (!this.fs.contains(base, target)) return
          const info = await this.fs.stat(target, signal)
          if (info?.type === 'file' && info.version === entry.version) return entry
        }))
        for (const entry of checked) if (entry) verified.push(entry)
      }
    } catch { signal.throwIfAborted(); return { persisted: false } }
    signal.throwIfAborted()
    for (const entry of verified) index.set(entry)
    return { persisted: await index.flush(root, signal) }
  }

  private async locate(sessionId: string, path: string, signal?: AbortSignal): Promise<{ root: FsTarget; target: FsTarget; policy: SandboxExecutionPolicy | undefined }> {
    pathSchema.parse(path)
    const { cwd, policy } = await this.rootOf(sessionId, signal)
    const root = await this.fs.resolve(cwd, { signal })
    return { root, target: path ? await this.resolveTarget(root, path, signal) : root, policy }
  }

  private async resolveTarget(root: FsTarget, path: string, signal?: AbortSignal): Promise<FsTarget> {
    const target = await this.fs.resolve(path, { cwd: this.fs.processPath(root), signal })
    if (!this.fs.contains(root, target)) throw new Error('WORKBENCH_PATH')
    return target
  }

  async list(sessionId: string, path: string, signal?: AbortSignal): Promise<{ entries: WorkbenchEntry[]; truncated: boolean }> {
    const { root, target } = await this.locate(sessionId, path, signal)
    const entries = (await this.fs.listDir(target, signal)).flatMap(entry => (entry.type === 'file' || entry.type === 'directory') && this.fs.contains(root, entry.target)
      ? [{ name: entry.name, path: path ? `${path}/${entry.name}` : entry.name, type: entry.type, size: entry.size }] : [])
    entries.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name))
    return { entries, truncated: false }
  }

  async open(sessionId: string, path: string, signal?: AbortSignal): Promise<WorkbenchFile | (Omit<WorkbenchFile, 'text'> & { large: LargeFileInfo })> {
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file') throw new Error('WORKBENCH_NOT_FILE')
    if ((info.size ?? 0) <= MAX_FILE_BYTES) return this.readSmallFile(path, target, info, signal)
    return { path, version: info.version, large: await describeLargeFile(this.fs, root, target, policy, info.version, signal) }
  }

  async largeBlock(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<LargeBlock> {
    const block = largeBlockSchema.parse(input)
    const { target } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    return readLargeBlock(this.fs, target, block.offset, block.version, signal)
  }

  async largeLine(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<LargeLineLocation> {
    const request = largeLineSchema.parse(input)
    const { target } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    return this.lines.locate(target, request, signal)
  }

  async saveLarge(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<{ version: string; size: number }> {
    const changes = largeChangesSchema.parse(input)
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    return saveLargeBlocks(this.fs, root, target, policy, changes, signal)
  }

  async formatJson(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<JsonFormatResult> {
    const request = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('buffer'), text: z.string().max(MAX_FILE_BYTES), style: jsonStyleSchema }).strict(),
      z.object({ kind: z.literal('file'), version: z.string().min(1).max(4096), style: jsonStyleSchema }).strict(),
    ]).parse(input)
    if (!/\.json$/i.test(path)) throw new Error('WORKBENCH_JSON_INVALID')
    if (request.kind === 'buffer') {
      const output: string[] = []
      let length = 0
      for await (const chunk of formatJson([request.text], request.style, signal, request.style === 'idea' ? jsonLineEnding(request.text) : undefined)) {
        length += Buffer.byteLength(chunk)
        if (length > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
        output.push(chunk)
      }
      return { text: output.join('') }
    }
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    const result = await rewriteLargeFile(this.fs, root, target, policy, request.version, async function* (source) {
      if (request.style !== 'idea') { yield* formatJson(source(), request.style, signal); return }
      let head = ''
      for await (const chunk of source(0, FILE_BLOCK_BYTES + 1)) head += chunk.toString()
      const lineEnding = jsonLineEnding(head)
      yield* formatJson(source(), request.style, signal, lineEnding)
    }, signal)
    return result.size > MAX_FILE_BYTES ? { ...result, large: { size: result.size, blockBytes: FILE_BLOCK_BYTES, writable: true } } : result
  }

  async read(sessionId: string, path: string, signal?: AbortSignal, projectRoot?: FsTarget): Promise<WorkbenchFile> {
    pathSchema.min(1).parse(path)
    const target = projectRoot ? await this.resolveTarget(projectRoot, path, signal) : (await this.locate(sessionId, path, signal)).target
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file') throw new Error('WORKBENCH_NOT_FILE')
    return this.readSmallFile(path, target, info, signal)
  }

  private async readSmallFile(path: string, target: FsTarget, info: FsInfo, signal?: AbortSignal): Promise<WorkbenchFile> {
    if (info.size !== undefined && info.size > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
    let bytes: Uint8Array
    try { bytes = await this.fs.readBytes(target, signal, MAX_FILE_BYTES) }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'FS_TOO_LARGE') throw new Error('WORKBENCH_FILE_SIZE', { cause: error })
      throw error
    }
    const { text, encoding } = decodeFile(bytes)
    if ((await this.fs.stat(target, signal))?.version !== info.version) throw new Error('WORKBENCH_CONFLICT')
    return { path, text, version: info.version, ...(encoding === 'utf8' ? {} : { encoding }) }
  }

  async save(sessionId: string, content: unknown, signal?: AbortSignal): Promise<WorkbenchFile> {
    const input = saveSchema.parse(content)
    if (Buffer.byteLength(input.text) > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
    const { root, target, policy } = await this.locate(sessionId, input.path, signal)
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file' || info.version !== input.version) throw new Error('WORKBENCH_CONFLICT')
    if (input.encoding === 'utf16le' || input.encoding === 'utf16be') {
      const bytes = encodeFile(input.text, input.encoding)
      if (bytes.length > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
      const result = await rewriteLargeFile(this.fs, root, target, policy, input.version, async function* () { yield bytes }, signal)
      return { path: input.path, text: input.text, version: result.version, encoding: input.encoding }
    }
    const result = await this.fs.writeText(target, input.text, { kind: 'replaceIfVersion', version: info.version }, signal, policy)
    return { path: input.path, text: input.text, version: result.version }
  }

  async project(sessionId: string, signal?: AbortSignal): Promise<WorkbenchProject> {
    const { root } = await this.locate(sessionId, '', signal)
    const options = await this.rootOf(sessionId, signal), active = signal ?? new AbortController().signal
    const cache = await this.index(options, active), cached: Record<string, IndexEntry> = Object.create(null)
    const queue = [{ target: root, path: '' }], seen = new Set([root.targetKey]), files: string[] = []
    const stopReads = new AbortController(), readSignal = AbortSignal.any([active, stopReads.signal])
    const pending = new Map<string, Promise<{ entries: Awaited<ReturnType<FileSystem['listDir']>> } | { error: unknown }>>()
    const directoryLookahead = 4
    try {
      while (queue.length) {
        active.throwIfAborted()
        // 沿用深度优先的处理顺序。预读失败等到该目录被取出后再返回。
        for (const folder of queue.slice(-directoryLookahead).reverse()) {
          if (pending.size === directoryLookahead) break
          if (pending.has(folder.target.targetKey)) continue
          pending.set(folder.target.targetKey, this.fs.listDir(folder.target, readSignal).then(entries => ({ entries }), (error: unknown) => ({ error })))
        }
        const folder = queue.pop()!
        const result = await pending.get(folder.target.targetKey)!
        pending.delete(folder.target.targetKey)
        active.throwIfAborted()
        if ('error' in result) throw result.error
        const { entries } = result
        // 虚拟环境可以取任意目录名，按 Python 的环境标记识别，避免索引依赖副本。
        if (folder.path && entries.some(entry => entry.name === 'pyvenv.cfg' && entry.type === 'file')) continue
        for (const entry of entries) {
          active.throwIfAborted()
          if (skipped.has(entry.name) || !this.fs.contains(root, entry.target)) continue
          const path = folder.path ? `${folder.path}/${entry.name}` : entry.name
          if (path === INDEX_DIRECTORY) continue
          if (entry.type === 'directory' && !seen.has(entry.target.targetKey)) {
            seen.add(entry.target.targetKey); queue.push({ target: entry.target, path })
          } else if (entry.type === 'file' && sourceExtension.test(entry.name) && (entry.size ?? 0) <= MAX_FILE_BYTES) {
            files.push(path)
            const found = cache.get(path, entry.version)
            if (found?.symbols) cached[path] = found
          }
        }
      }
    } finally { stopReads.abort() }
    cache.retryWrite(options, active)
    return { files, truncated: false, ...(Object.keys(cached).length ? { cached } : {}) }
  }
}
