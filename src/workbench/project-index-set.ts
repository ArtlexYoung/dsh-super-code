import { setImmediate } from 'node:timers/promises'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { WorkbenchRoot } from './files.js'
import { INDEX_DIRECTORY, INDEX_PARTITIONS, partitionName, ProjectIndex } from './project-index.js'
import type { IndexEntry } from './project-index.js'

const PARTITION_THRESHOLD = 2048

function partitionOf(path: string): number {
  let hash = 2166136261
  for (let i = 0; i < path.length; i++) hash = Math.imul(hash ^ path.charCodeAt(i), 16777619)
  // 取混合后的低位，让具有相同文件扩展名的条目也能均匀分布。
  hash ^= hash >>> 16
  return (hash >>> 0) % INDEX_PARTITIONS
}

/** 小项目沿用旧缓存。大项目按路径分区，单个文件更新只改所属分区。 */
export class ProjectIndexSet {
  private partitions?: ProjectIndex[]
  private opening?: { result: Promise<void>; signal: AbortSignal }
  private inspected = false

  private constructor(private readonly fs: FileSystem, private readonly root: WorkbenchRoot,
    private readonly legacy: ProjectIndex) {}

  static async open(fs: FileSystem, root: WorkbenchRoot, signal: AbortSignal): Promise<ProjectIndexSet> {
    const legacy = await ProjectIndex.open(fs, root, signal)
    return new ProjectIndexSet(fs, root, legacy)
  }

  async prepare(base: FsTarget, count: number, signal: AbortSignal): Promise<void> {
    while (!this.partitions) {
      signal.throwIfAborted()
      if (this.inspected && count < PARTITION_THRESHOLD) return
      const pending = this.opening ?? { result: this.loadPartitions(base, count, signal), signal }
      this.opening = pending
      try { await pending.result }
      catch (error) {
        signal.throwIfAborted()
        if (!pending.signal.aborted) throw error
        continue
      } finally { if (this.opening === pending) this.opening = undefined }
      signal.throwIfAborted()
      if (this.inspected && count < PARTITION_THRESHOLD) return
    }
  }

  private async loadPartitions(base: FsTarget, count: number, signal: AbortSignal): Promise<void> {
    if (count < PARTITION_THRESHOLD) {
      const found = await this.hasPartitions(base, signal)
      if (!found) { this.inspected = true; return }
    }
    const partitions = []
    for (let slot = 0; slot < INDEX_PARTITIONS; slot++) {
      // 依次读小文件。每个分区结束后允许宿主处理其他 RPC。
      partitions.push(await ProjectIndex.open(this.fs, this.root, signal, slot))
      await setImmediate(undefined, { signal })
    }
    signal.throwIfAborted()
    this.partitions = partitions
  }

  private async hasPartitions(base: FsTarget, signal: AbortSignal): Promise<boolean> {
    try {
      const target = await this.fs.resolve(INDEX_DIRECTORY, { cwd: this.fs.processPath(base), signal })
      if (!this.fs.contains(base, target) || (await this.fs.stat(target, signal))?.type !== 'directory') return false
      const names = new Set((await this.fs.listDir(target, signal)).map(entry => entry.name))
      return Array.from({ length: INDEX_PARTITIONS }, (_, slot) => partitionName(slot)).some(name => names.has(name))
    } catch { signal.throwIfAborted(); return false }
  }

  get(path: string, version: string | undefined): IndexEntry | undefined {
    const current = this.partitions?.[partitionOf(path)]?.get(path, version)
    if (current?.symbols) return current
    const previous = this.legacy.get(path, version)
    return previous?.symbols ? previous : current ?? previous
  }

  set(value: IndexEntry): void {
    if (!this.partitions) { this.legacy.set(value); return }
    const partition = this.partitions[partitionOf(value.path)]!
    partition.set(value.symbols ? value : { ...this.get(value.path, value.version), ...value })
  }

  retain(paths: Set<string>): void {
    for (const index of this.partitions ?? [this.legacy]) index.retain(paths)
  }

  forgetRemoved(path: string, version: string | undefined): void {
    const index = this.partitions?.[partitionOf(path)] ?? this.legacy
    index.forgetVersion(path, version)
    index.deferWrite()
  }

  deferWrite(): void {
    for (const index of this.partitions ?? [this.legacy]) index.deferWrite()
  }

  retryWrite(root: WorkbenchRoot, signal: AbortSignal): void {
    for (const index of this.partitions ?? [this.legacy]) index.retryWrite(root, signal)
  }

  async flush(root: WorkbenchRoot, signal: AbortSignal): Promise<boolean> {
    let persisted = true
    for (const index of this.partitions ?? [this.legacy]) if (!await index.flush(root, signal)) persisted = false
    return persisted
  }
}
