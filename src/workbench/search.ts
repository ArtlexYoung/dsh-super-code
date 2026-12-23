import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import type { WorkbenchFiles, WorkbenchRoot } from './files.js'
import { MAX_FILE_BYTES, pathSchema } from './files.js'
import { INDEX_DIRECTORY, type IndexEntry } from './project-index.js'
import { locationBatches, searchExpression, searchPathFilter, searchText } from './search-query.js'
import type { SearchLocation } from './search-query.js'
import { MAX_BLOCK_FILE_BYTES, largeFileVersion } from './large-file.js'
import { searchLargeText } from './large-search.js'
import { textFilter, mayContain } from './text-filter.js'
import { searchMisses } from './search-misses.js'

const searchSchema = z.object({ onlyFiles: z.array(pathSchema.min(1)).optional(), search: z.string().min(1).max(4096), replace: z.string().max(65536), caseSensitive: z.boolean(), wholeWord: z.boolean().optional(), regexp: z.boolean().optional(), directory: pathSchema.optional(), include: z.string().max(4096).optional(), exclude: z.string().max(4096).optional(), locations: z.boolean().optional(), buffers: z.array(pathSchema.min(1)).optional() }).strict()
export type ProjectMatch = { kind: 'file'; path: string; count: number; version: string; sample: string }
export type ProjectSearchEvent = ProjectMatch | { kind: 'matches'; path: string; version: string; matches: SearchLocation[]; invalidated?: boolean } | { kind: 'done'; skipped: number; scanned: number; largeSkipped?: number; changedSkipped?: number }
const READ_BATCH_SIZE = 6
const DIRECTORY_LOOKAHEAD = 4
const excluded = new Set(['.git', '.hg', '.svn', 'node_modules', '.env', '.venv', 'vendor', 'dist', 'build', 'coverage', '__pycache__', 'target'])

/** 搜索与替换共用文本扫描；位置按批返回，未保存缓冲由调用视图计算。 */
export async function* searchProject(fs: FileSystem, files: WorkbenchFiles, root: WorkbenchRoot, sessionId: string, value: unknown, signal: AbortSignal): AsyncGenerator<ProjectSearchEvent> {
  const input = searchSchema.parse(value)
  const expression = searchExpression(input)
  const scope = searchPathFilter(input), buffers = new Set(input.buffers)
  const selected = input.onlyFiles && new Set(input.onlyFiles)
  const parents = new Set<string>()
  for (const path of selected || []) {
    let offset = path.indexOf('/')
    while (offset >= 0) { parents.add(path.slice(0, offset)); offset = path.indexOf('/', offset + 1) }
  }
  const cache = await files.index(root, signal), retained = new Set<string>()
  const misses = searchMisses(cache, input)
  const base = await fs.resolve(root.cwd, { signal }), queue: { target: FsTarget; path: string }[] = [{ target: base, path: '' }], seen = new Set([base.targetKey])
  await cache.prepare(base, 0, signal)
  let scanned = 0, skipped = 0, largeSkipped = 0, changedSkipped = 0
  const stopReads = new AbortController(), readSignal = AbortSignal.any([signal, stopReads.signal])
  const directories = files.projectDirectories(base)
  const pendingDirectories = new Map<number, Promise<{ entries: Awaited<ReturnType<FileSystem['listDir']>> } | { error: unknown }>>()
  let scheduled = 0
  try {
    for (let cursor = 0; cursor < queue.length; cursor++) {
      signal.throwIfAborted()
      const folder = queue[cursor]!
      // 保持目录的遍历顺序，同时预读后面几个已发现的目录。
      for (; scheduled < Math.min(queue.length, cursor + DIRECTORY_LOOKAHEAD); scheduled++) {
        const target = queue[scheduled]!.target
        const reading = directories?.list(target, readSignal) ?? fs.listDir(target, readSignal)
        pendingDirectories.set(scheduled, reading.then(entries => ({ entries }), (error: unknown) => ({ error })))
      }
      const result = await pendingDirectories.get(cursor)!
      pendingDirectories.delete(cursor)
      signal.throwIfAborted()
      if ('error' in result) throw result.error
      const { entries } = result
      if (folder.path && entries.some(entry => entry.name === 'pyvenv.cfg' && entry.type === 'file')) continue
      const candidates: { path: string; cached: IndexEntry | undefined; version: string | undefined; size: number }[] = []
      for (const entry of entries) {
        signal.throwIfAborted()
        if (excluded.has(entry.name) || !fs.contains(base, entry.target)) continue
        const path = folder.path ? `${folder.path}/${entry.name}` : entry.name
        if (path === INDEX_DIRECTORY) continue
        if (entry.type === 'directory' && (!selected || parents.has(path)) && scope.directory(path) && !seen.has(entry.target.targetKey)) { seen.add(entry.target.targetKey); queue.push({ target: entry.target, path }); continue }
        if (entry.type !== 'file' || (selected && !selected.has(path)) || !scope.file(path)) continue
        retained.add(path)
        candidates.push({ path, version: entry.version, size: entry.size ?? 0, cached: cache.get(path, entry.version) })
      }
      for (let start = 0; start < candidates.length; start += READ_BATCH_SIZE) {
        const batch = candidates.slice(start, start + READ_BATCH_SIZE)
        // Start the reads together, but stream each result as soon as its turn arrives.
        const reads = batch.map(({ path, cached, size, version }) => {
          if (size > MAX_FILE_BYTES) return null
          if (!buffers.has(path) && (misses.has(path, version) || cached && !input.regexp && !mayContain(Uint32Array.from(cached.filter), input.search))) return null
          return files.read(sessionId, path, readSignal, base).then(file => ({ file }), (error: unknown) => ({ error }))
        })
        for (const [index, { path, cached, version, size }] of batch.entries()) {
          signal.throwIfAborted()
          if (size > MAX_FILE_BYTES) {
            if (!input.locations || input.regexp || size > MAX_BLOCK_FILE_BYTES || buffers.has(path)) { skipped++; largeSkipped++; continue }
            let searchVersion = version
            try {
              const target = await fs.resolve(path, { cwd: fs.processPath(base), signal })
              if (!fs.contains(base, target)) throw new Error('WORKBENCH_PATH')
              const checked = await largeFileVersion(fs, target, version, signal)
              searchVersion = checked.version
              for await (const matches of searchLargeText(fs, target, searchVersion, checked.size, input, signal)) {
                yield { kind: 'matches', path, version: searchVersion, matches }
              }
              scanned++
            } catch (error) {
              signal.throwIfAborted()
              if (!(error instanceof Error) || !['WORKBENCH_CONFLICT', 'WORKBENCH_NOT_TEXT', 'WORKBENCH_FILE_SIZE'].includes(error.message)) throw error
              if (error.message === 'WORKBENCH_CONFLICT') {
                changedSkipped++
                yield { kind: 'matches', path, version: searchVersion ?? '', matches: [], invalidated: true }
              }
              if (error.message === 'WORKBENCH_NOT_TEXT') yield { kind: 'matches', path, version: searchVersion ?? '', matches: [], invalidated: true }
              skipped++
            }
            continue
          }
          const read = reads[index]!
          if (!read) { scanned++; continue }
          const result = await read
          signal.throwIfAborted()
          if ('error' in result) {
            const { error } = result
            if (error instanceof Error && (['WORKBENCH_FILE_SIZE', 'WORKBENCH_NOT_TEXT'].includes(error.message) || 'code' in error && error.code === 'FS_NOT_TEXT')) { skipped++; continue }
            throw error
          }
          const { file } = result
          scanned++
          if (cached?.version !== file.version) cache.set({ path, version: file.version, filter: Array.from(textFilter(file.text)) })
          if (input.locations) {
            if (buffers.has(path)) { yield { kind: 'matches', path, version: file.version, matches: [] }; continue }
            let matched = false
            for (const matches of locationBatches(file.text, input.search, input.caseSensitive, input)) {
              signal.throwIfAborted()
              matched = true
              yield { kind: 'matches', path, version: file.version, matches }
            }
            if (!matched) misses.remember(path, file.version)
            continue
          }
          const text = searchText(file.text)
          let count = 0, sample = ''
          for (const match of text.matchAll(expression)) { if (!count) sample = text.slice(Math.max(0, text.lastIndexOf('\n', match.index) + 1), match.index + match[0].length + 120).split('\n')[0]!.slice(0, 240); count++; if (count % 1000 === 0) signal.throwIfAborted() }
          if (count) yield { kind: 'file', path, count, version: file.version, sample }
          if (!count) misses.remember(path, file.version)
        }
      }
    }
  } finally { stopReads.abort() }
  if (!selected && !input.directory && !input.include && !input.exclude) cache.retain(retained)
  await cache.flush(root, signal)
  yield { kind: 'done', scanned, skipped, ...(largeSkipped ? { largeSkipped } : {}), ...(changedSkipped ? { changedSkipped } : {}) }
}
