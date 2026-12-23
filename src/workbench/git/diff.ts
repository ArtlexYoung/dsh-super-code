import type { PromiseFsClient } from 'isomorphic-git'
import { library } from './library.js'
import { MAX_FILE_BYTES } from '../files.js'
import type { GitDiff, GitStat } from './request.js'
import { compareText, MAX_DIFF_LINES } from './text-diff.js'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
export async function repositoryContents(options: { fs: PromiseFsClient; dir: string; head: string | null }, file: string, side: 'staged' | 'worktree' | 'total', conflict = false): Promise<{ before: Uint8Array; after: Uint8Array }> {
  const { git } = library
  const head = () => git.TREE({ ref: options.head || EMPTY_TREE })
  const trees = side === 'staged' ? [head(), git.STAGE()] : [side === 'total' || conflict ? head() : git.STAGE(), git.WORKDIR({ refresh: false })]
  return treeContents(options, file, trees)
}

export async function repositoryDiff(options: { fs: PromiseFsClient; dir: string; head: string | null }, file: string, side: 'staged' | 'worktree' | 'total', conflict = false): Promise<GitDiff> {
  const { before, after } = await repositoryContents(options, file, side, conflict)
  return textDiff(file, before, after)
}

type Options = { fs: PromiseFsClient; dir: string }
async function treeContents(options: Options, file: string, trees: ReturnType<typeof library.git.TREE>[]): Promise<{ before: Uint8Array; after: Uint8Array }> {
  const { git } = library
  const rows: { before: Uint8Array; after: Uint8Array }[] = await git.walk({ ...options, trees,
    map: async (path, entries) => {
      if (path !== file) return path === '.' || file.startsWith(path + '/') ? undefined : null
      const values = await Promise.all(entries.map(async entry => {
        if (!entry || await entry.type() !== 'blob') return new Uint8Array()
        const content = await entry.content() ?? (await git.readBlob({ ...options, oid: await entry.oid() })).blob
        if ((content?.byteLength ?? 0) > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
        return content || new Uint8Array()
      }))
      return { before: values[0], after: values[1] }
    },
  })
  return rows[0] || { before: new Uint8Array(), after: new Uint8Array() }
}

export async function commitFiles(options: Options, oid: string, file?: string, base?: string): Promise<string[]> {
  const { git } = library
  const { commit } = await git.readCommit({ ...options, oid })
  const files = await git.walk({ ...options, trees: [git.TREE({ ref: base || commit.parent[0] || EMPTY_TREE }), git.TREE({ ref: oid })],
    map: async (path, [before, after]) => {
      if (path === '.') return undefined
      if (file && path !== file && !file.startsWith(`${path}/`)) return null
      if (await (after || before)!.type() === 'tree') {
        return before && after && await before.oid() === await after.oid() ? null : undefined
      }
      return await before?.oid() === await after?.oid() && await before?.mode() === await after?.mode() ? undefined : path
    },
  })
  return files
}

export async function commitDiff(options: Options, oid: string, file: string, base?: string): Promise<GitDiff> {
  const { git } = library
  const { commit } = await git.readCommit({ ...options, oid })
  const { before, after } = await treeContents(options, file, [git.TREE({ ref: base || commit.parent[0] || EMPTY_TREE }), git.TREE({ ref: oid })])
  return textDiff(file, before, after)
}

/** 侧栏只统计可见文件，不构造逐行对比视图。 */
export function textStat(file: string, old: Uint8Array, current: Uint8Array): GitStat {
  const result = { path: file, added: 0, removed: 0, binary: false }
  if (old.byteLength > MAX_FILE_BYTES || current.byteLength > MAX_FILE_BYTES) return { ...result, limited: true }
  let before: string, after: string
  try {
    const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true })
    before = decoder.decode(old); after = decoder.decode(current)
    if (before.includes('\0') || after.includes('\0')) return { ...result, binary: true }
  } catch { return { ...result, binary: true } }
  const changes = library.diff.diffLines(before, after, { timeout: 100, maxEditLength: MAX_DIFF_LINES })
  if (!changes) return { ...result, limited: true }
  for (const part of changes) {
    if (part.added) result.added += part.count || 0
    if (part.removed) result.removed += part.count || 0
  }
  return result
}

// Bound dimensions before the UI asks the browser to decode a repository image.
function imagePreview(bytes: Uint8Array): string | null {
  if (bytes.length < 24) return null
  const data = Buffer.from(bytes)
  let mime = '', width = 0, height = 0
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && data.toString('ascii', 12, 16) === 'IHDR') {
    mime = 'png'; width = data.readUInt32BE(16); height = data.readUInt32BE(20)
  } else if (data.readUInt16BE() === 0xffd8) {
    for (let n = 2; n + 9 < data.length && data[n] === 255;) {
      const marker = data[n + 1]!, length = data.readUInt16BE(n + 2)
      if (length < 2 || marker === 218) break
      if ([192, 193, 194].includes(marker)) {
        mime = 'jpeg'; height = data.readUInt16BE(n + 5); width = data.readUInt16BE(n + 7); break
      }
      n += 2 + length
    }
  } else if (data.length >= 30 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    const format = data.toString('ascii', 12, 16)
    mime = 'webp'
    if (format === 'VP8X' && !(data[20]! & 2)) { width = 1 + data.readUIntLE(24, 3); height = 1 + data.readUIntLE(27, 3) }
    if (format === 'VP8L') { width = (data.readUInt32LE(21) & 16383) + 1; height = ((data.readUInt32LE(21) >>> 14) & 16383) + 1 }
    if (format === 'VP8 ') { width = data.readUInt16LE(26) & 16383; height = data.readUInt16LE(28) & 16383 }
  }
  if (!width || !height || width > 8192 || height > 8192 || width * height > 12000000) return null
  return 'data:image/' + mime + ';base64,' + data.toString('base64')
}

export function textDiff(file: string, old: Uint8Array, current: Uint8Array): GitDiff {
  if (old.byteLength > MAX_FILE_BYTES || current.byteLength > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
  let before: string, after: string
  try {
    const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true })
    before = decoder.decode(old); after = decoder.decode(current)
    if (before.includes('\0') || after.includes('\0')) throw new Error('binary')
  } catch {
    const images = /\.(png|jpe?g|webp)$/i.test(file) ? { before: imagePreview(old), after: imagePreview(current) } : undefined
    return { path: file, binary: true, before: '', after: '', lines: [], ...(images?.before || images?.after ? { images } : {}) }
  }
  const changes = library.diff.diffLines(before, after, { timeout: 500, maxEditLength: MAX_DIFF_LINES })
  return compareText(file, before, after, changes)
}
