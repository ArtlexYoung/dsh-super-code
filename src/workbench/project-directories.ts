import { watch } from 'node:fs'
import { addAbortListener } from 'node:events'
import { basename, isAbsolute, join, posix, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { FileSystem, FsDirEntry, FsTarget } from '@deepseek-ai/dsh-fs'
import { INDEX_DIRECTORY } from './project-index.js'

const FALLBACK_REFRESH_MS = 5 * 60_000
const SNAPSHOT_MAX_AGE_MS = 30 * 60_000
const MAX_CACHED_ENTRIES = 250_000
const MAX_DIRECTORY_WATCHERS = 2048
const MAX_PENDING_NAMES = 256

export type ProjectChange = { kind: 'ready'; watching: boolean }
  | { kind: 'invalidate'; watching: boolean; names?: string[]; indexChanged?: false }
export type WatchProject = (directory: string, changed: (path?: string, renamed?: boolean) => void, failed: () => void) => (() => void) | undefined
interface DirectoryRead { revision: number; result: Promise<FsDirEntry[]>; abort: AbortController; users: number }

export const watchProject = (directory: string, changed: Parameters<WatchProject>[1], failed: Parameters<WatchProject>[2], recursive = true): (() => void) => {
  const watcher = watch(directory, { recursive, persistent: false }, (kind, path) => changed(path ?? undefined, kind === 'rename'))
  watcher.on('error', failed)
  watcher.on('close', failed)
  return () => { watcher.off('close', failed); watcher.close() }
}

/** 内存中的目录列表只包含由宿主文件系统核对过的元数据。 */
export class ProjectDirectories {
  private readonly entries = new Map<string, FsDirEntry[]>()
  private readonly reading = new Map<string, DirectoryRead>()
  private readonly listeners = new Set<(event?: ProjectChange) => void>()
  private readonly directoryWatchers = new Map<string, () => void>()
  private readonly names = new Set<string>()
  private namesUnknown = false
  private indexChanged = false
  private perDirectory = false
  private stopWatching?: () => void
  private revision = 0
  private manifest?: Map<string, string | undefined>
  private expires = Date.now() + SNAPSHOT_MAX_AGE_MS
  private entryCount = 0
  private disposed = false
  private holdoff?: ReturnType<typeof setTimeout>
  private readonly rootPath: string

  constructor(private readonly fs: FileSystem, root: FsTarget, start: WatchProject, private readonly skipped: ReadonlySet<string>) {
    this.rootPath = fs.processPath(root)
    // 只有文件系统明确确认宿主路径和执行环境路径相同时，才交给 Node 监听。
    if (!isAbsolute(this.rootPath) || fs.processPathFromHostPath?.(this.rootPath) !== this.rootPath) return
    try {
      this.perDirectory = start === watchProject && process.platform !== 'darwin' && process.platform !== 'win32'
      // Node 在部分平台用同步遍历模拟递归监听，只为实际读取过的目录建立非递归监听。
      if (this.perDirectory) {
        this.watchDirectory('')
        this.stopWatching = () => {
          for (const stop of this.directoryWatchers.values()) stop()
          this.directoryWatchers.clear()
        }
        return
      }
      this.stopWatching = start(this.rootPath, (path, renamed) => {
        if (path === undefined) this.invalidate()
        else this.changed(path.split(sep).join('/'), renamed)
      }, () => this.watchFailed())
    } catch { /* 当前文件系统不支持监听，后续使用实时的元数据。 */ }
  }

  private watchDirectory(directory: string): void {
    if (this.directoryWatchers.has(directory)) return
    if (this.directoryWatchers.size >= MAX_DIRECTORY_WATCHERS) throw new Error('Directory watch limit')
    const path = join(this.rootPath, directory)
    const stop = watchProject(path, (name, renamed) => {
      if (name === undefined) { this.invalidate(); return }
      // A nonrecursive watcher may report a rename of the watched directory itself.
      if (renamed && name === basename(path)) { this.watchFailed(); return }
      this.changed(posix.join(directory, name.split(sep).join('/')), renamed)
    }, () => this.watchFailed(), false)
    this.directoryWatchers.set(directory, stop)
  }

  private watchFailed(): void {
    this.stopWatching?.()
    this.stopWatching = undefined
    this.invalidate()
  }

  get watching(): boolean { return Boolean(this.stopWatching) }
  get generation(): number { return this.revision }
  get files(): Map<string, string | undefined> | undefined { return this.manifest }

  finish(generation: number, visited: Set<string>, files: Map<string, string | undefined>): void {
    if (this.watching && generation === this.revision && [...visited].every(path => this.entries.has(path))) this.manifest = files
  }

  begin(force: boolean): void {
    if (!this.watching || force || Date.now() >= this.expires) {
      this.clear()
      this.expires = Date.now() + SNAPSHOT_MAX_AGE_MS
    }
  }

  private remove(path: string): void {
    const cached = this.entries.get(path)
    if (!cached) return
    this.entries.delete(path)
    this.entryCount -= cached.length + 1
  }

  private clear(): void {
    this.revision++
    this.manifest = undefined
    this.entries.clear()
    this.entryCount = 0
  }

  private notify(indexChanged: boolean, name?: string | null): void {
    if (this.disposed) return
    this.indexChanged ||= indexChanged
    if (name === null || this.names.size >= MAX_PENDING_NAMES) this.namesUnknown = true
    if (name && !this.namesUnknown) this.names.add(name)
    if (this.holdoff) return
    this.holdoff = setTimeout(() => {
      this.holdoff = undefined
      const event: ProjectChange = { kind: 'invalidate', watching: this.watching,
        ...(this.namesUnknown ? {} : { names: [...this.names] }), ...(this.indexChanged ? {} : { indexChanged: false }) }
      this.names.clear()
      this.namesUnknown = false
      this.indexChanged = false
      for (const listener of this.listeners) listener(event)
    }, 125)
    this.holdoff.unref()
  }

  invalidate(): void { this.clear(); this.notify(true, null) }

  changed(path: string, renamed = false): void {
    if (!path || path === '.' || path.split('/').some(part => !part || part === '.' || part === '..')) {
      this.invalidate()
      return
    }
    if (path === INDEX_DIRECTORY || path.startsWith(INDEX_DIRECTORY + '/')) return
    this.revision++
    const parent = posix.dirname(path)
    const directory = parent === '.' ? '' : parent
    const previous = this.entries.get(directory)
    this.remove(directory)
    if (renamed && (this.entries.has(path) || this.directoryWatchers.has(path) || !previous || previous.some(entry => entry.type === 'directory' && entry.name === posix.basename(path)))) {
      for (const folder of this.entries.keys()) if (folder === path || folder.startsWith(path + '/')) this.remove(folder)
      for (const [folder, stop] of this.directoryWatchers) {
        if (folder !== path && !folder.startsWith(path + '/')) continue
        stop()
        this.directoryWatchers.delete(folder)
      }
    }
    const indexChanged = !path.split('/').some(part => this.skipped.has(part))
    if (indexChanged) this.manifest = undefined
    if (indexChanged || renamed) this.notify(indexChanged, renamed ? path : undefined)
  }

  async list(target: FsTarget, signal: AbortSignal): Promise<FsDirEntry[]> {
    signal.throwIfAborted()
    if (!this.watching) return this.fs.listDir(target, signal)
    const directory = relative(this.rootPath, this.fs.processPath(target)).split(sep).join('/')
    if (this.perDirectory && directory) {
      if (directory === '..' || directory.startsWith('../')) return this.fs.listDir(target, signal)
      try { this.watchDirectory(directory) }
      catch { this.watchFailed(); return this.fs.listDir(target, signal) }
    }
    const cached = this.entries.get(directory)
    if (cached) return cached
    let reading = this.reading.get(directory)
    if (reading?.revision !== this.revision) {
      const abort = new AbortController(), revision = this.revision
      const request: DirectoryRead = {
        revision, abort, users: 0,
        result: this.read(target, directory, revision, abort.signal).finally(() => {
          if (this.reading.get(directory) === request) this.reading.delete(directory)
        }),
      }
      this.reading.set(directory, request)
      reading = request
    }
    reading.users++
    let listener: ReturnType<typeof addAbortListener> | undefined
    const cancelled = new Promise<never>((_resolve, reject) => { listener = addAbortListener(signal, () => reject(signal.reason)) })
    try {
      const result = await Promise.race([reading.result, cancelled])
      signal.throwIfAborted()
      return result
    } finally {
      listener?.[Symbol.dispose]()
      if (--reading.users === 0 && signal.aborted) {
        if (this.reading.get(directory) === reading) this.reading.delete(directory)
        reading.abort.abort()
      }
    }
  }

  private async read(target: FsTarget, directory: string, revision: number, signal: AbortSignal): Promise<FsDirEntry[]> {
    const entries = await this.fs.listDir(target, signal)
    signal.throwIfAborted()
    if (!this.watching || this.revision !== revision || this.entryCount + entries.length + 1 > MAX_CACHED_ENTRIES) return entries
    // 一个别名可映射到别的目录或文件，原路径的事件无法总是定位到这个列表。
    if (entries.some(entry => posix.join(directory, entry.name) !== relative(this.rootPath, this.fs.processPath(entry.target)).split(sep).join('/'))) return entries
    this.remove(directory)
    this.entries.set(directory, entries)
    this.entryCount += entries.length + 1
    return entries
  }

  async *changes(signal: AbortSignal): AsyncGenerator<ProjectChange> {
    const queued: ProjectChange[] = []
    let wake = () => {}
    const notification = () => new Promise<void>(resolve => { wake = resolve })
    let next = notification()
    const changed = (event?: ProjectChange) => {
      if (event && queued.length < 8) queued.push(event)
      else if (event) queued.splice(0, queued.length, { kind: 'invalidate', watching: this.watching })
      wake()
    }
    this.listeners.add(changed)
    // 监听正常时，空闲项目只等待文件事件或取消。无监听的文件系统定期核对。
    try {
      yield { kind: 'ready', watching: this.watching }
      while (!signal.aborted && !this.disposed) {
        let cancelled: ReturnType<typeof addAbortListener> | undefined
        const stopped = new Promise<void>(resolve => { cancelled = addAbortListener(signal, () => resolve()) })
        const fallback = this.watching ? undefined : new AbortController()
        const timer = fallback && delay(FALLBACK_REFRESH_MS, undefined, { signal: fallback.signal, ref: false }).catch(() => {})
        try { await Promise.race(timer ? [next, stopped, timer] : [next, stopped]) }
        finally {
          cancelled?.[Symbol.dispose]()
          fallback?.abort()
        }
        next = notification()
        if (!signal.aborted && !this.disposed) {
          const events = queued.splice(0)
          if (!events.length) yield { kind: 'invalidate', watching: this.watching }
          for (const event of events) yield event
        }
        if (queued.length) wake()
      }
    } finally { this.listeners.delete(changed) }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopWatching?.()
    this.stopWatching = undefined
    clearTimeout(this.holdoff)
    this.clear()
    for (const reading of this.reading.values()) reading.abort.abort()
    this.reading.clear()
    for (const listener of this.listeners) listener()
    this.listeners.clear()
  }
}
