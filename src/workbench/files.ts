/** 工作台只操作会话工作目录，通过宿主文件系统保留沙箱和版本检查。 */
import { addAbortListener } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { z } from 'zod'
import type { FileSystem, FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { INDEX_DIRECTORY, indexEntries } from './project-index.js'
import { describeLargeFile, FILE_BLOCK_BYTES, largeBlockSchema, largeChangesSchema, largeFileVersion, largeText, readLargeBlock, rewriteLargeFile, saveLargeBlocks } from './large-file.js'
import { decodeFile, encodeFile, encodingSchema, signature, textDecoder } from './text-encoding.js'
import type { FileEncoding } from './text-encoding.js'
import { LargeFileLines, largeLineSchema } from './large-lines.js'
import type { LargeLineLocation } from './large-lines.js'
import { formatJson, jsonStyleSchema } from './json-format.js'
import type { LargeBlock, LargeFileInfo } from './large-file.js'
import type { IndexEntry } from './project-index.js'
import { ProjectIndexSet } from './project-index-set.js'
import { ProjectDirectories } from './project-directories.js'
import type { ProjectChange, WatchProject } from './project-directories.js'

export const MAX_FILE_BYTES: number = 2 * 1024 * 1024
const jsonLineEnding = (text: string): string => text.match(/\r\n|\n|\r/)?.[0] ?? '\n'
const skipped = new Set(['.git', '.hg', '.svn', 'node_modules', '.env', '.venv', 'vendor', 'dist', 'build', 'coverage', '__pycache__', 'target'])
const sourceExtension = /\.(?:[cm]?[jt]sx?|py|pyi|go|rs|c|h|cc|cpp|cxx|hpp|java|cs|kt|kts|swift|rb|php|sh|bash|zsh|json|ya?ml|html?|vue|svelte|css|scss|sql|md|toml)$/i
export interface WorkbenchProject { files: string[]; truncated: boolean; cached?: Record<string, IndexEntry> }
export interface ProjectFile { path: string; version?: string; cached?: IndexEntry }
export type ProjectSnapshotEvent =
  | { kind: 'files'; files: ProjectFile[] }
  | { kind: 'removed'; paths: string[] }
  | { kind: 'done'; revision: string; reset: boolean }
export const pathSchema: z.ZodString = z.string().max(4096).refine(value => !value.includes('\\') && !value.includes('\0') && !value.startsWith('/') && !/^[a-z]:/i.test(value) && !value.split('/').some(part => part === '..' || part === '.'), 'WORKBENCH_PATH')
const saveSchema = z.object({ path: pathSchema.min(1), version: z.string().min(1).max(4096), text: z.string().refine(text => !text.includes('\0'), 'WORKBENCH_NOT_TEXT'), encoding: encodingSchema.optional() }).strict()

export interface WorkbenchRoot { cwd: string; policy?: SandboxExecutionPolicy }
export interface WorkbenchFile { path: string; text: string; version: string; encoding?: FileEncoding }
export type OpenWorkbenchFile = WorkbenchFile | (Omit<WorkbenchFile, 'text'> & { large: LargeFileInfo })
export type JsonFormatResult = { text: string } | ({ version: string; size: number } & ({ large: LargeFileInfo } | { text: string; encoding: FileEncoding }))
export interface WorkbenchEntry { name: string; path: string; type: 'file' | 'directory'; size?: number }

export class WorkbenchFiles {
  private readonly lines: LargeFileLines
  private readonly texts = new Map<string, { version: string; file?: Omit<WorkbenchFile, 'path'>; cost: number }>()
  private textBytes = 0
  private readonly indexes = new Map<string, { result: Promise<ProjectIndexSet>; signal?: AbortSignal }>()
  private readonly directorySnapshots = new Map<string, ProjectDirectories>()
  private readonly projectRevisions = new Map<string, { root: string; files: Map<string, string | undefined> }>()
  constructor(private readonly fs: FileSystem, private readonly rootOf: (sessionId: string, signal?: AbortSignal) => Promise<WorkbenchRoot>,
    private readonly watch: WatchProject | undefined = undefined) { this.lines = new LargeFileLines(fs) }

  private directories(root: FsTarget): ProjectDirectories | undefined {
    if (!this.watch) return
    const key = root.targetKey
    const directories = this.directorySnapshots.get(key) ?? new ProjectDirectories(this.fs, root, this.watch, skipped)
    this.directorySnapshots.delete(key)
    this.directorySnapshots.set(key, directories)
    if (this.directorySnapshots.size > 4) {
      const oldest = this.directorySnapshots.keys().next().value!
      this.directorySnapshots.get(oldest)?.dispose()
      this.directorySnapshots.delete(oldest)
    }
    return directories
  }

  projectDirectories(root: FsTarget, force = false): ProjectDirectories | undefined {
    const directories = this.directories(root)
    directories?.begin(force)
    return directories
  }

  async *projectChanges(sessionId: string, signal: AbortSignal): AsyncGenerator<ProjectChange> {
    const { root } = await this.locate(sessionId, '', signal)
    const directories = this.directories(root)
    if (directories) yield* directories.changes(signal)
  }

  invalidate(root: FsTarget, path: string, renamed = false): void {
    this.directorySnapshots.get(root.targetKey)?.changed(path, renamed)
  }

  dispose(): void {
    for (const directories of this.directorySnapshots.values()) directories.dispose()
    this.directorySnapshots.clear()
    this.indexes.clear()
    this.texts.clear()
    this.textBytes = 0
    this.projectRevisions.clear()
  }

  async index(root: WorkbenchRoot, signal: AbortSignal): Promise<ProjectIndexSet> {
    const { targetKey } = await this.fs.resolve(root.cwd, { signal }).catch((error: unknown) => { signal.throwIfAborted(); throw error })
    signal.throwIfAborted()
    let work = this.indexes.get(targetKey)
    if (!work || work.signal?.aborted) {
      const result = ProjectIndexSet.open(this.fs, root, signal)
      const entry: { result: Promise<ProjectIndexSet>; signal?: AbortSignal } = { result, signal }
      work = entry
      void result.then(() => {
        // 请求只拥有正在读取的缓存。读取结束后，后续批次继续复用这份索引。
        entry.signal = undefined
      }, () => { if (this.indexes.get(targetKey) === entry) this.indexes.delete(targetKey) })
      this.indexes.set(targetKey, work)
      // 只限制可复用缓存的项目数，项目扫描不受影响。
      if (this.indexes.size > 4) this.indexes.delete(this.indexes.keys().next().value!)
    }
    let listener: ReturnType<typeof addAbortListener> | undefined
    const cancelled = new Promise<never>((_resolve, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    try {
      const index = await Promise.race([work.result, cancelled])
      signal.throwIfAborted()
      return index
    } catch (error) {
      signal.throwIfAborted()
      if (this.indexes.get(targetKey) === work) this.indexes.delete(targetKey)
      // A remaining caller can restart a read owned by a cancelled request.
      if (work.signal?.aborted) return this.index(root, signal)
      throw error
    } finally { listener?.[Symbol.dispose]() }
  }

  async storeIndex(sessionId: string, value: unknown, signal: AbortSignal, mode: 'defer' | 'persist' = 'persist'): Promise<{ persisted: boolean }> {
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
    if (mode === 'defer') {
      index.deferWrite()
      return { persisted: false }
    }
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
    const directories = this.projectDirectories(root), active = signal ?? new AbortController().signal
    const listing = await (directories?.list(target, active) ?? this.fs.listDir(target, signal))
    const entries = listing.flatMap(entry => (entry.type === 'file' || entry.type === 'directory') && this.fs.contains(root, entry.target)
      ? [{ name: entry.name, path: path ? `${path}/${entry.name}` : entry.name, type: entry.type, size: entry.size }] : [])
    entries.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name))
    return { entries, truncated: false }
  }

  async open(sessionId: string, path: string, signal?: AbortSignal, encoding?: 'gbk'): Promise<OpenWorkbenchFile> {
    return (await this.openIfChanged(sessionId, path, undefined, signal, encoding))!
  }

  async openIfChanged(sessionId: string, path: string, version: string | undefined, signal?: AbortSignal, encoding?: 'gbk'): Promise<OpenWorkbenchFile | null> {
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file') throw new Error('WORKBENCH_NOT_FILE')
    signal?.throwIfAborted()
    if (version === info.version) return null
    if ((info.size ?? 0) <= MAX_FILE_BYTES) return this.readText(target, path, info, signal, encoding)
    return { path, version: info.version, large: await describeLargeFile(this.fs, root, target, policy, info.version, signal, encoding) }
  }

  async largeBlock(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<LargeBlock> {
    const block = largeBlockSchema.parse(input)
    const { target } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    return readLargeBlock(this.fs, target, block.offset, block.version, signal, block.encoding)
  }

  async largeLine(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<LargeLineLocation> {
    const request = largeLineSchema.parse(input)
    const { target } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    return this.lines.locate(target, request, signal)
  }

  async saveLarge(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<{ version: string; size: number }> {
    const changes = largeChangesSchema.parse(input)
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    const result = await saveLargeBlocks(this.fs, root, target, policy, changes, signal)
    if (result.version !== changes.version) this.invalidate(root, path)
    return result
  }

  async formatJson(sessionId: string, path: string, input: unknown, signal?: AbortSignal): Promise<JsonFormatResult> {
    signal?.throwIfAborted()
    const request = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('buffer'), text: z.string().max(MAX_FILE_BYTES), style: jsonStyleSchema, encoding: encodingSchema.optional() }).strict(),
      z.object({ kind: z.literal('file'), version: z.string().min(1).max(4096), style: jsonStyleSchema, encoding: z.literal('gbk').optional() }).strict(),
    ]).parse(input)
    if (!/\.json$/i.test(path)) throw new Error('WORKBENCH_JSON_INVALID')
    if (request.kind === 'buffer') {
      const output: string[] = []
      const encoding = request.encoding ?? 'utf8'
      let length = encoding === 'utf8bom' ? 0 : signature(encoding).length
      for await (const chunk of formatJson([request.text], request.style, signal, request.style === 'idea' ? jsonLineEnding(request.text) : undefined)) {
        length += encodeFile(chunk, encoding, false).length
        if (length > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
        output.push(chunk)
      }
      return { text: output.join('') }
    }
    const { root, target, policy } = await this.locate(sessionId, pathSchema.min(1).parse(path), signal)
    const { size } = await largeFileVersion(this.fs, target, request.version, signal)
    const { encoding } = await largeText(this.fs, target, request.version, size, signal, request.encoding)
    let output: string[] | undefined = [], outputBytes = 0
    const result = await rewriteLargeFile(this.fs, root, target, policy, request.version, async function* (source) {
      const decode = textDecoder(encoding)
      const text = async function* (): AsyncGenerator<string> {
        for await (const chunk of source()) yield decode(chunk)
        yield decode()
      }
      let lineEnding = '\n'
      if (request.style === 'idea' && size) {
        const head = textDecoder(encoding)
        let preview = ''
        for await (const chunk of source(0, Math.min(size, FILE_BLOCK_BYTES + 4))) preview += head(chunk)
        lineEnding = jsonLineEnding(preview)
      }
      for await (const chunk of formatJson(text(), request.style, signal, lineEnding)) {
        const bytes = encodeFile(chunk, encoding, false)
        if (output) {
          outputBytes += bytes.length
          if (outputBytes > MAX_FILE_BYTES) output = undefined
          else output.push(chunk)
        }
        yield bytes
      }
    }, signal)
    this.invalidate(root, path)
    if (!output) return { ...result, large: { size: result.size, blockBytes: FILE_BLOCK_BYTES, writable: true, ...(encoding === 'utf8' ? {} : { encoding }) } }
    const text = output.join('')
    return { ...result, text: encoding === 'utf16le' || encoding === 'utf16be' ? text.slice(1) : text, encoding }
  }

  async read(sessionId: string, path: string, signal?: AbortSignal, projectRoot?: FsTarget, encodingOverride?: 'gbk'): Promise<WorkbenchFile> {
    pathSchema.min(1).parse(path)
    const target = projectRoot ? await this.resolveTarget(projectRoot, path, signal) : (await this.locate(sessionId, path, signal)).target
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file') throw new Error('WORKBENCH_NOT_FILE')
    return this.readText(target, path, info, signal, encodingOverride)
  }

  private async readText(target: FsTarget, path: string, info: FsInfo, signal?: AbortSignal, encodingOverride?: 'gbk'): Promise<WorkbenchFile> {
    signal?.throwIfAborted()
    const key = JSON.stringify([target.targetKey, encodingOverride])
    const cached = this.texts.get(key)
    if (cached?.version === info.version) {
      this.texts.delete(key)
      this.texts.set(key, cached)
      if (!cached.file) throw new Error('WORKBENCH_NOT_TEXT')
      return { path, ...cached.file }
    }
    if (info.size !== undefined && info.size > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
    let bytes: Uint8Array
    try { bytes = await this.fs.readBytes(target, signal, MAX_FILE_BYTES) }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'FS_TOO_LARGE') throw new Error('WORKBENCH_FILE_SIZE', { cause: error })
      throw error
    }
    if ((await this.fs.stat(target, signal))?.version !== info.version) throw new Error('WORKBENCH_CONFLICT')
    signal?.throwIfAborted()
    let file: Omit<WorkbenchFile, 'path'> | undefined
    try {
      const { text, encoding } = decodeFile(bytes, encodingOverride)
      file = { text, version: info.version, ...(encoding === 'utf8' ? {} : { encoding }) }
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'WORKBENCH_NOT_TEXT') throw error
      this.rememberText(key, info.version)
      throw error
    }
    this.rememberText(key, info.version, file)
    return { path, ...file }
  }

  private rememberText(key: string, version: string, file?: Omit<WorkbenchFile, 'path'>): void {
    // Bound decoded text independently of the on-disk symbol index.
    this.textBytes -= this.texts.get(key)?.cost ?? 0
    this.texts.delete(key)
    const cost = (file?.text.length ?? 0) * 2 + key.length * 2 + version.length * 2 + 256
    this.texts.set(key, { version, ...(file ? { file } : {}), cost })
    this.textBytes += cost
    while (this.textBytes > 48 * 1024 ** 2) {
      const oldest = this.texts.keys().next().value!
      this.textBytes -= this.texts.get(oldest)!.cost
      this.texts.delete(oldest)
    }
  }

  async save(sessionId: string, content: unknown, signal?: AbortSignal): Promise<WorkbenchFile> {
    const input = saveSchema.parse(content)
    const { root, target, policy } = await this.locate(sessionId, input.path, signal)
    const info = await this.fs.stat(target, signal)
    if (!info || info.type !== 'file' || info.version !== input.version) throw new Error('WORKBENCH_CONFLICT')
    if (input.encoding === 'utf16le' || input.encoding === 'utf16be' || input.encoding === 'gbk') {
      const bytes = encodeFile(input.text, input.encoding)
      if (bytes.length > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
      const result = await rewriteLargeFile(this.fs, root, target, policy, input.version, async function* () { yield bytes }, signal)
      this.invalidate(root, input.path)
      return { path: input.path, text: input.text, version: result.version, encoding: input.encoding }
    }
    if (Buffer.byteLength(input.text) > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
    const result = await this.fs.writeText(target, input.text, { kind: 'replaceIfVersion', version: info.version }, signal, policy)
    this.invalidate(root, input.path)
    return { path: input.path, text: input.text, version: result.version }
  }

  async project(sessionId: string, signal?: AbortSignal, force = false): Promise<WorkbenchProject> {
    const active = signal ?? new AbortController().signal
    const { files, cache } = await this.projectListing(sessionId, active, force)
    const cached: Record<string, IndexEntry> = Object.create(null)
    for (const [path, version] of files) {
      const entry = cache.get(path, version)
      if (entry?.symbols) cached[path] = entry
    }
    return { files: [...files.keys()], truncated: false, ...(Object.keys(cached).length ? { cached } : {}) }
  }

  async *projectSnapshot(sessionId: string, previous: string | undefined, force: boolean, signal: AbortSignal): AsyncGenerator<ProjectSnapshotEvent> {
    const { root, options, files, cache } = await this.projectListing(sessionId, signal, force)
    const known = previous === undefined ? undefined : this.projectRevisions.get(previous)
    const base = known?.root === root.targetKey ? known.files : undefined
    if (base === files) {
      this.projectRevisions.delete(previous!)
      this.projectRevisions.set(previous!, known!)
      yield { kind: 'done', revision: previous!, reset: false }
      return
    }
    let batch: ProjectFile[] = [], bytes = 0, checked = 0
    for (const [path, version] of files) {
      signal.throwIfAborted()
      if (++checked % 1024 === 0) await setImmediate(undefined, { signal })
      if (version !== undefined && base?.get(path) === version) continue
      const entry = cache.get(path, version), cached = entry?.symbols ? entry : undefined
      const size = (path.length + (version?.length ?? 0)) * 3 + 80 + (cached ? 896 + cached.symbols!.reduce((sum, symbol) => sum + 100 + symbol.name.length * 6, 0) : 0)
      if (batch.length && bytes + size > 256 * 1024) {
        yield { kind: 'files', files: batch }
        batch = []; bytes = 0
      }
      batch.push({ path, version, cached }); bytes += size
    }
    if (batch.length) yield { kind: 'files', files: batch }
    if (base) {
      let paths: string[] = []
      for (const [path, version] of base) {
        signal.throwIfAborted()
        if (++checked % 1024 === 0) await setImmediate(undefined, { signal })
        if (files.has(path)) continue
        cache.forgetRemoved(path, version)
        paths.push(path)
        if (paths.length < 256) continue
        yield { kind: 'removed', paths }
        paths = []
      }
      if (paths.length) yield { kind: 'removed', paths }
    }
    signal.throwIfAborted()
    cache.retryWrite(options, signal)
    const revision = base && !bytes && files.size === base.size ? previous! : randomUUID()
    this.projectRevisions.delete(revision)
    this.projectRevisions.set(revision, { root: root.targetKey, files })
    if (this.projectRevisions.size > 8) this.projectRevisions.delete(this.projectRevisions.keys().next().value!)
    yield { kind: 'done', revision, reset: !base }
  }

  private async projectListing(sessionId: string, active: AbortSignal, force: boolean): Promise<{
    root: FsTarget; options: WorkbenchRoot; files: Map<string, string | undefined>; cache: ProjectIndexSet
  }> {
    const options = await this.rootOf(sessionId, active), root = await this.fs.resolve(options.cwd, { signal: active })
    const cache = await this.index(options, active)
    const directories = this.projectDirectories(root, force)
    if (directories?.files) {
      cache.retryWrite(options, active)
      return { root, options, files: directories.files, cache }
    }
    const generation = directories?.generation
    const queue = [{ target: root, path: '' }], seen = new Set([root.targetKey]), files = new Map<string, string | undefined>()
    const visited = new Set<string>()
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
          const reading = directories?.list(folder.target, readSignal) ?? this.fs.listDir(folder.target, readSignal)
          pending.set(folder.target.targetKey, reading.then(entries => ({ entries }), (error: unknown) => ({ error })))
        }
        const folder = queue.pop()!
        const result = await pending.get(folder.target.targetKey)!
        pending.delete(folder.target.targetKey)
        active.throwIfAborted()
        if ('error' in result) throw result.error
        const { entries } = result
        visited.add(folder.path)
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
            files.set(path, entry.version)
          }
        }
      }
    } finally { stopReads.abort() }
    await cache.prepare(root, files.size, active)
    cache.retryWrite(options, active)
    if (generation !== undefined) directories?.finish(generation, visited, files)
    return { root, options, files, cache }
  }
}
