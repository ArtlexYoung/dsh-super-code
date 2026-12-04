import { createHash } from 'node:crypto'
import type { FileSystem, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import type { WorkbenchRoot } from './files.js'

export const INDEX_BYTES: number = 16 * 1024 * 1024
const OWNER = 'dsh-super-code-workbench'
export const INDEX_DIRECTORY = '.dsh-super-code/index'
const CACHE_PATH = `${INDEX_DIRECTORY}/workbench-v3.json`
const FORMAT = 3
const PARTITION_FORMAT = 4
export const INDEX_PARTITIONS = 32
export const PARTITION_BYTES: number = 4 * 1024 * 1024
const HEADER_BYTES = 1024
const DELTA_BYTES = 64 * 1024
const DELTA_MIN_SNAPSHOT_BYTES = 2 * DELTA_BYTES
const FILTER_WORDS = 64
const MAX_FILTER_WORD = 0xffffffff
const MAX_SYMBOL_CHARS = 2 * 1024 * 1024
const path = z.string().min(1).max(4096).refine(value => !/[\\\0]/.test(value) && !value.startsWith('/') && !/^[a-z]:/i.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..') && !value.startsWith(`${INDEX_DIRECTORY}/`))
const version = z.string().min(1).max(4096)
const filter = z.array(z.number().int().min(0).max(MAX_FILTER_WORD)).length(FILTER_WORDS)
const key = z.string().regex(/^[a-z]+:[a-f0-9]{64}$/)
const position = z.number().int().nonnegative().max(MAX_SYMBOL_CHARS)
const name = z.string().min(1).max(MAX_SYMBOL_CHARS)
// 元组中的符号类型使用下列固定顺序的编号。改变顺序时必须更新磁盘格式版本。
const kind = z.enum(['function', 'variable', 'property', 'selector', 'tag', 'schema'])
const symbolKinds = kind.options
const symbol = z.object({ name, offset: position, line: position, character: position, kind }).strict()
export interface IndexSymbol { name: string; offset: number; line: number; character: number; kind: 'function' | 'variable' | 'property' | 'selector' | 'tag' | 'schema' }
export interface IndexEntry { path: string; version: string; filter: number[]; key?: string; symbols?: IndexSymbol[] }
const orderedOffsets = <T>(symbols: T[], offset: (symbol: T) => number): boolean => symbols.every((symbol, i) => !i || offset(symbols[i - 1]!) <= offset(symbol))
const entry: z.ZodType<IndexEntry> = z.object({ path, version, filter, key: key.optional(), symbols: z.array(symbol).optional() })
  .strict().refine(value => (value.key === undefined) === (value.symbols === undefined) && (!value.symbols || orderedOffsets(value.symbols, symbol => symbol.offset)))
export const indexEntries: z.ZodType<IndexEntry[]> = z.array(entry)
type PackedSymbol = [string, number, number, number, number]

function unsignedInteger(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum
}

function validFilter(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === FILTER_WORDS && value.every(word => unsignedInteger(word, MAX_FILTER_WORD))
}

function validPackedSymbols(value: unknown): value is PackedSymbol[] {
  if (!Array.isArray(value)) return false
  let previousOffset = 0
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 5) return false
    const [name, offset, line, character, kind]: unknown[] = item
    if (typeof name !== 'string' || !name.length || name.length > MAX_SYMBOL_CHARS || !unsignedInteger(kind, symbolKinds.length - 1)) return false
    if (!unsignedInteger(offset, MAX_SYMBOL_CHARS) || offset < previousOffset || !unsignedInteger(line, MAX_SYMBOL_CHARS) || !unsignedInteger(character, MAX_SYMBOL_CHARS)) return false
    previousOffset = offset
  }
  return true
}

// 磁盘 JSON 已生成元组。校验位图和符号时直接检查这些值，避免为每个数字或符号再复制一份。
const packedEntry = z.tuple([path, version, z.custom<number[]>(validFilter), key.nullable(), z.custom<PackedSymbol[]>(validPackedSymbols).nullable()])
  .refine(([, , , key, symbols]) => (key === null) === (symbols === null))
type PackedEntry = z.infer<typeof packedEntry>
const packedFilter = z.string().length(344).regex(/^[A-Za-z0-9+/]{342}==$/)
const partitionEntry = z.tuple([path, version, packedFilter, key.nullable(), z.custom<PackedSymbol[]>(validPackedSymbols).nullable()])
  .refine(([, , , key, symbols]) => (key === null) === (symbols === null))
type PartitionEntry = z.infer<typeof partitionEntry>
const envelopeHeader = { owner: z.literal(OWNER), root: z.string(), checksum: z.string() }
const envelope = z.object({ ...envelopeHeader, format: z.literal(FORMAT), entries: z.array(packedEntry) }).strict()
const partitionEnvelope = z.object({ ...envelopeHeader, format: z.literal(PARTITION_FORMAT), partition: z.number().int().nonnegative(), entries: z.array(partitionEntry) }).strict()
const removedEntry = z.tuple([path])
const deltaHeader = { ...envelopeHeader, format: z.literal(1), snapshot: version }
const legacyDeltaEnvelope = z.object({ ...deltaHeader, changes: z.array(z.union([removedEntry, packedEntry])) }).strict()
const partitionDeltaEnvelope = z.object({ ...deltaHeader, changes: z.array(z.union([removedEntry, partitionEntry])) }).strict()
const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
export const partitionName = (partition: number): string => `workbench-v4-${partition}.json`
const pack = ({ path, version, filter, key, symbols }: IndexEntry): PackedEntry => [path, version, filter, key ?? null,
  symbols?.map(({ name, offset, line, character, kind }) => [name, offset, line, character, symbolKinds.indexOf(kind)]) ?? null]
function unpack([path, version, storedFilter, key, symbols]: PackedEntry | PartitionEntry): IndexEntry {
  const filter = typeof storedFilter === 'string' ? unpackFilter(storedFilter) : storedFilter
  if (key === null || symbols === null) return { path, version, filter }
  return { path, version, filter, key, symbols: symbols.map(([name, offset, line, character, kind]) => ({ name, offset, line, character, kind: symbolKinds[kind]! })) }
}
function packPartition(entry: PackedEntry): PartitionEntry {
  const [path, version, filter, key, symbols] = entry
  const bytes = Buffer.allocUnsafe(FILTER_WORDS * 4)
  filter.forEach((word, index) => bytes.writeUInt32LE(word, index * 4))
  return [path, version, bytes.toString('base64'), key, symbols]
}
function unpackFilter(filter: string): number[] {
  const bytes = Buffer.from(filter, 'base64')
  return Array.from({ length: FILTER_WORDS }, (_, index) => bytes.readUInt32LE(index * 4))
}

class IndexChanges {
  readonly entries = new Map<string, string>()
  bytes = 0

  set(path: string, change: string): void {
    const previous = this.entries.get(path)
    const previousBytes = previous === undefined ? 0 : Buffer.byteLength(previous) + 1
    this.bytes += Buffer.byteLength(change) + 1 - previousBytes
    this.entries.set(path, change)
  }
}

/** 缓存只拥有元数据；读取失败或预算不足均回到完整扫描。 */
export class ProjectIndex {
  private readonly entries = new Map<string, { entry: IndexEntry; serialized: string; bytes: number }>()
  private readonly filters = new Set<string>()
  private bytes = 0
  private symbolBytes = 0
  // 超出变更记录预算后直接保存快照，内存里无需继续记录每个路径。
  private changes: IndexChanges | undefined = new IndexChanges()
  private writePending = false
  private writable = true
  private version?: FsVersion
  private snapshotBytes = 0
  private delta?: { target: FsTarget; version?: FsVersion; changes: IndexChanges }
  private deltaInspected = false
  private pending: Promise<unknown> = Promise.resolve()
  private constructor(private readonly fs: FileSystem, private readonly base: FsTarget, private readonly target: FsTarget,
    private readonly cachePath: string, private readonly limit: number, private readonly partition?: number) {}

  static async open(fs: FileSystem, root: WorkbenchRoot, signal: AbortSignal, partition?: number): Promise<ProjectIndex> {
    const base = await fs.resolve(root.cwd, { signal })
    const cachePath = partition === undefined ? CACHE_PATH : `${INDEX_DIRECTORY}/${partitionName(partition)}`
    const limit = partition === undefined ? INDEX_BYTES : PARTITION_BYTES
    let target
    try { target = await fs.resolve(cachePath, { cwd: fs.processPath(base), signal }) }
    catch { signal.throwIfAborted(); const index = new ProjectIndex(fs, base, base, cachePath, limit, partition); index.writable = false; return index }
    const index = new ProjectIndex(fs, base, target, cachePath, limit, partition)
    if (!fs.contains(base, target)) { index.writable = false; return index }
    try {
      const info = await fs.stat(target, signal)
      if (!info) return index
      index.writable = false
      if (info.type !== 'file' || info.size !== undefined && info.size > limit) return index
      const text = new TextDecoder('utf8', { fatal: true }).decode(await fs.readBytes(target, signal, limit))
      signal.throwIfAborted()
      const value: unknown = JSON.parse(text)
      const parsed = partition === undefined ? envelope.safeParse(value) : partitionEnvelope.safeParse(value)
      if (!parsed.success || parsed.data.root !== digest(base.targetKey) || parsed.data.checksum !== digest(JSON.stringify(parsed.data.entries))) return index
      if ('partition' in parsed.data && parsed.data.partition !== partition) return index
      for (const item of parsed.data.entries) index.set(unpack(item))
      index.version = info.version; index.writable = true
      index.snapshotBytes = Buffer.byteLength(text)
      if (index.snapshotBytes >= DELTA_MIN_SNAPSHOT_BYTES) await index.loadDelta(signal, true)
      index.changes = new IndexChanges()
    } catch { signal.throwIfAborted(); index.writable = false }
    return index
  }

  get(path: string, version: string | undefined): IndexEntry | undefined {
    const item = this.entries.get(path)
    return version !== undefined && item?.entry.version === version ? item.entry : undefined
  }

  set(value: IndexEntry): void {
    const old = this.entries.get(value.path)
    // 搜索更新过滤器时保留同版本的符号，版本变化则一起失效。
    const next = old?.entry.version === value.version ? { ...old.entry, ...value } : value
    const packed = pack(next)
    const serialized = JSON.stringify(this.partition === undefined ? packed : packPartition(packed)), bytes = Buffer.byteLength(serialized) + 1
    const entryLimit = this.limit - HEADER_BYTES
    if (old?.serialized === serialized) return
    // 已缓存的符号占满预算时，继续接纳新文件会导致每次重开都淘汰上一轮的命中项。
    if (this.symbolBytes - (old?.entry.symbols ? old.bytes : 0) + bytes > entryLimit) return
    if (old) this.remove(value.path)
    while (this.bytes + bytes > entryLimit) this.remove(this.filters.values().next().value!)
    this.entries.set(value.path, { entry: next, serialized, bytes })
    if (next.symbols) this.symbolBytes += bytes
    else this.filters.add(value.path)
    this.bytes += bytes
    this.recordChange(value.path, serialized)
  }

  private remove(path: string): void {
    const value = this.entries.get(path)!
    this.entries.delete(path); this.filters.delete(path); this.bytes -= value.bytes
    if (value.entry.symbols) this.symbolBytes -= value.bytes
    this.recordChange(path, JSON.stringify([path]))
  }

  private recordChange(path: string, change: string): void {
    if (!this.changes) return
    this.changes.set(path, change)
    if (this.changes.bytes > DELTA_BYTES) this.changes = undefined
  }

  retain(paths: Pick<ReadonlySet<string>, 'has'>): void {
    for (const path of this.entries.keys()) if (!paths.has(path)) this.remove(path)
  }

  forgetVersion(path: string, version: string | undefined): void {
    if (version !== undefined && this.entries.get(path)?.entry.version === version) this.remove(path)
  }

  deferWrite(): void {
    if (this.changes?.bytes !== 0) this.writePending = true
  }

  retryWrite(root: WorkbenchRoot, signal: AbortSignal): void {
    if (this.writePending) void this.flush(root, signal).catch(() => {})
  }

  flush(root: WorkbenchRoot, signal: AbortSignal): Promise<boolean> {
    const work = this.pending.then(async () => {
      signal.throwIfAborted()
      if (!this.writable || root.policy?.mode === 'read-only') return false
      if (this.changes?.bytes === 0) return true
      let pending: { changes: IndexChanges | undefined } | undefined
      try {
        if (root.policy?.mode === 'workspace-write' && !this.fs.contains(await this.fs.resolve(root.policy.workspaceRoot, { signal }), this.target)) return false
        const target = await this.fs.resolve(this.cachePath, { cwd: this.fs.processPath(this.base), signal })
        if (target.targetKey !== this.target.targetKey || !this.fs.contains(this.base, target)) return false
        if (this.snapshotBytes >= DELTA_MIN_SNAPSHOT_BYTES && !this.deltaInspected) await this.loadDelta(signal, false)
        pending = { changes: this.changes }
        this.changes = new IndexChanges()
        this.writePending = false
        await this.persist(root, target, pending.changes, signal)
        return true
      } catch {
        if (pending && this.changes) {
          if (!pending.changes) this.changes = undefined
          else {
            const newer = this.changes.entries
            for (const [path, change] of pending.changes.entries) if (!newer.has(path)) this.recordChange(path, change)
          }
        }
        this.writePending = true; signal.throwIfAborted(); return false
      }
    })
    this.pending = work.catch(() => {})
    return work
  }

  private async loadDelta(signal: AbortSignal, restore: boolean): Promise<void> {
    try {
      const target = await this.fs.resolve(`${this.cachePath}.delta`, { cwd: this.fs.processPath(this.base), signal })
      if (!this.fs.contains(this.base, target) || target.targetKey === this.target.targetKey) return
      const info = await this.fs.stat(target, signal)
      const delta = { target, version: info?.version, changes: new IndexChanges() }
      if (info) {
        if (info.type !== 'file' || (info.size ?? 0) > DELTA_BYTES) return
        const text = new TextDecoder('utf8', { fatal: true }).decode(await this.fs.readBytes(target, signal, DELTA_BYTES))
        signal.throwIfAborted()
        const value: unknown = JSON.parse(text)
        const parsed = (this.partition === undefined ? legacyDeltaEnvelope : partitionDeltaEnvelope).safeParse(value)
        if (!parsed.success) return
        const { root, snapshot, changes, checksum } = parsed.data
        if (root !== digest(this.base.targetKey) || checksum !== digest(JSON.stringify(changes))) return
        // 快照替换完成后，上一份快照的变更记录自动失效。
        if (restore && snapshot === this.version) {
          for (const [path] of changes) if (this.entries.has(path)) this.remove(path)
          for (const item of changes) {
            if (item.length === 5) this.set(unpack(item))
            delta.changes.set(item[0], JSON.stringify(item))
          }
        }
      }
      this.delta = delta
    } catch { signal.throwIfAborted() }
    finally { this.deltaInspected = !signal.aborted }
  }

  private async persist(root: WorkbenchRoot, target: FsTarget, changes: IndexChanges | undefined, signal: AbortSignal): Promise<void> {
    const delta = this.delta
    if (delta) {
      const deltaTarget = await this.fs.resolve(`${this.cachePath}.delta`, { cwd: this.fs.processPath(this.base), signal })
      if (deltaTarget.targetKey !== delta.target.targetKey || !this.fs.contains(this.base, deltaTarget)) throw new Error('WORKBENCH_INDEX_DELTA_CHANGED')
      const workspace = root.policy?.mode === 'workspace-write' ? await this.fs.resolve(root.policy.workspaceRoot, { signal }) : this.base
      if (!this.fs.contains(workspace, deltaTarget)) throw new Error('WORKBENCH_INDEX_DELTA_PATH')
      if (changes && this.snapshotBytes >= DELTA_MIN_SNAPSHOT_BYTES) {
        const combined = new IndexChanges()
        for (const [path, change] of delta.changes.entries) combined.set(path, change)
        for (const [path, change] of changes.entries) combined.set(path, change)
        const entries = `[${Array.from(combined.entries.values()).join(',')}]`
        const header = JSON.stringify({ owner: OWNER, root: digest(this.base.targetKey), format: 1, snapshot: this.version, checksum: digest(entries) })
        const content = `${header.slice(0, -1)},"changes":${entries}}`
        if (Buffer.byteLength(content) <= DELTA_BYTES) {
          if ((await this.fs.stat(target, signal))?.version !== this.version) throw new Error('WORKBENCH_INDEX_SNAPSHOT_CHANGED')
          const result = await this.fs.writeText(deltaTarget, content, delta.version ? { kind: 'replaceIfVersion', version: delta.version } : { kind: 'createIfAbsent' }, signal, root.policy)
          this.delta = { target: deltaTarget, version: result.version, changes: combined }
          return
        }
      }
      if ((await this.fs.stat(deltaTarget, signal))?.version !== delta.version) throw new Error('WORKBENCH_INDEX_DELTA_CHANGED')
    }
    const entries = `[${Array.from(this.entries.values(), value => value.serialized).join(',')}]`
    const header = JSON.stringify({ owner: OWNER, root: digest(this.base.targetKey), checksum: digest(entries),
      ...(this.partition === undefined ? { format: FORMAT } : { format: PARTITION_FORMAT, partition: this.partition }) })
    const content = `${header.slice(0, -1)},"entries":${entries}}`
    const result = await this.fs.writeText(target, content, this.version ? { kind: 'replaceIfVersion', version: this.version } : { kind: 'createIfAbsent' }, signal, root.policy)
    this.version = result.version
    this.snapshotBytes = Buffer.byteLength(content)
    if (delta) delta.changes = new IndexChanges()
  }
}
