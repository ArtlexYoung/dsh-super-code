import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import type { WorkbenchRoot } from './files.js'
import { pathSchema, MAX_FILE_BYTES } from './file-rules.js'
import { rewriteLargeFile } from './large-file.js'

export type FileEncoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be'
export type FileFormat = { kind: 'eol'; value: 'lf' | 'crlf' | 'cr' } | { kind: 'encoding'; value: FileEncoding } | { kind: 'indent'; value: 'tabs' | '2' | '4' | '8' }
export const encodingSchema: z.ZodType<FileEncoding> = z.enum(['utf8', 'utf8bom', 'utf16le', 'utf16be'])
export const fileFormatSchema: z.ZodType<FileFormat> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('eol'), value: z.enum(['lf', 'crlf', 'cr']) }).strict(),
  z.object({ kind: z.literal('encoding'), value: encodingSchema }).strict(),
  z.object({ kind: z.literal('indent'), value: z.enum(['tabs', '2', '4', '8']) }).strict(),
])

export function decodeFile(bytes: Uint8Array): { text: string; encoding: FileEncoding } {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf16be'
    : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf8bom' : 'utf8'
  const decoder = new TextDecoder(encoding === 'utf16le' ? 'utf-16le' : encoding === 'utf16be' ? 'utf-16be' : 'utf8', { fatal: true, ignoreBOM: encoding === 'utf8bom' })
  let text: string
  try { text = decoder.decode(bytes) } catch (cause) { throw new Error('WORKBENCH_NOT_TEXT', { cause }) }
  if (text.includes('\0')) throw new Error('WORKBENCH_NOT_TEXT')
  return { text, encoding }
}

export function encodeFile(text: string, encoding: FileEncoding): Buffer {
  if (/[\uD800-\uDFFF]/u.test(text)) throw new Error('WORKBENCH_NOT_TEXT')
  if (encoding === 'utf8') return Buffer.from(text)
  const value = '\ufeff' + text
  if (encoding === 'utf8bom') return Buffer.from(value)
  const bytes = Buffer.from(value, 'utf16le')
  return encoding === 'utf16be' ? bytes.swap16() : bytes
}

export function transformFile(bytes: Uint8Array, format: FileFormat): Buffer {
  const decoded = decodeFile(bytes)
  const { encoding } = decoded
  // The normal UTF-8 editor keeps the signature in its buffer for exact saves.
  const text = encoding === 'utf8bom' ? decoded.text.slice(1) : decoded.text
  if (format.kind === 'encoding') return encodeFile(text, format.value)
  if (format.kind === 'eol') return encodeFile(text.replace(/\r\n?|\n/g, { lf: '\n', crlf: '\r\n', cr: '\r' }[format.value]), encoding)
  let source = 0, count = 0
  for (const match of text.matchAll(/(?:^|[\r\n])([ \t]+)(?=[^ \t\r\n])/g)) {
    const prefix = match[1]!
    if (!prefix.includes('\t') && prefix.length > 1) source = Math.min(source || prefix.length, prefix.length)
    if (++count === 128) break
  }
  source ||= 4
  const size = format.value === 'tabs' ? 4 : Number(format.value)
  const converted = text.replace(/(^|[\r\n])([ \t]+)(?=[^ \t\r\n])/g, (_match, prefix: string, whitespace: string) => {
    let width = 0
    for (const character of whitespace) width += character === '\t' ? source - width % source : 1
    const levels = Math.floor(width / source), remainder = width % source
    return prefix + (format.value === 'tabs' ? '\t'.repeat(levels) : ' '.repeat(levels * size)) + ' '.repeat(remainder)
  })
  return encodeFile(converted, encoding)
}

export interface FormatBatchItem { path: string; before: Buffer; after: Buffer; version: string }
const ignored = new Set(['.git', '.svn', '.hg', 'node_modules', 'vendor', '.venv', 'dist', 'build'])
const maxBatchBytes = 32 * 1024 ** 2
const maxBatchFiles = 500

async function resolve(fs: FileSystem, root: WorkbenchRoot, path: string, signal: AbortSignal): Promise<{ base: FsTarget; target: FsTarget }> {
  pathSchema.parse(path)
  const base = await fs.resolve(root.cwd, { signal })
  const target = path ? await fs.resolve(path, { cwd: fs.processPath(base), signal }) : base
  if (!fs.contains(base, target)) throw new Error('WORKBENCH_PATH')
  return { base, target }
}

export async function prepareFormatBatch(fs: FileSystem, root: WorkbenchRoot, path: string, format: FileFormat, recursive: boolean, version: string | undefined, signal: AbortSignal): Promise<{ items: FormatBatchItem[]; skipped: number }> {
  const items: FormatBatchItem[] = []
  const pending = [path]; let skipped = 0, bytes = 0, count = 0
  while (pending.length) {
    signal.throwIfAborted()
    const entry = pending.pop()!, { target } = await resolve(fs, root, entry, signal)
    const info = await fs.stat(target, signal)
    if (info?.type === 'directory' && recursive) {
      for (const child of await fs.listDir(target, signal)) {
        if (!['directory', 'file'].includes(child.type) || ignored.has(child.name)) continue
        pending.push(entry ? `${entry}/${child.name}` : child.name)
      }
      continue
    }
    if (!info || info.type !== 'file' || version && info.version !== version) throw new Error('WORKBENCH_CONFLICT')
    if (++count > maxBatchFiles) throw new Error('WORKBENCH_FORMAT_LIMIT')
    if ((info.size ?? 0) > MAX_FILE_BYTES) {
      if (!recursive) throw new Error('WORKBENCH_FILE_SIZE')
      skipped++; continue
    }
    const before = Buffer.from(await fs.readBytes(target, signal, MAX_FILE_BYTES))
    let after: Buffer
    try { after = transformFile(before, format) }
    catch (error) { if (!recursive || !(error instanceof Error) || error.message !== 'WORKBENCH_NOT_TEXT') throw error; skipped++; continue }
    if (before.equals(after)) continue
    bytes += before.length + after.length
    if (bytes > maxBatchBytes || after.length > MAX_FILE_BYTES) throw new Error('WORKBENCH_FORMAT_LIMIT')
    items.push({ path: entry, before, after, version: info.version })
  }
  return { items, skipped }
}

export async function applyFormatBatch(fs: FileSystem, root: WorkbenchRoot, items: FormatBatchItem[], reverse: boolean, signal: AbortSignal): Promise<void> {
  const targets: { base: FsTarget; target: FsTarget; item: FormatBatchItem }[] = []
  for (const item of items) {
    const { base, target } = await resolve(fs, root, item.path, signal)
    const info = await fs.stat(target, signal)
    if (info?.type !== 'file') throw new Error('WORKBENCH_CONFLICT')
    if (info.version !== item.version) {
      // Undoing a later conversion restores the bytes with a new disk version.
      const expected = reverse ? item.after : item.before
      if (info.size !== expected.length || !expected.equals(await fs.readBytes(target, signal, MAX_FILE_BYTES))) throw new Error('WORKBENCH_CONFLICT')
      item.version = info.version
    }
    targets.push({ base, target, item })
  }
  signal.throwIfAborted()
  const completed: typeof targets = []
  const write = async ({ base, target, item }: typeof targets[number], undo: boolean): Promise<void> => {
    const result = await rewriteLargeFile(fs, base, target, root.policy, item.version, async function* () { yield undo ? item.before : item.after })
    item.version = result.version
  }
  try {
    for (const entry of targets) { await write(entry, reverse); completed.push(entry) }
  } catch (error) {
    const restored = await Promise.allSettled(completed.reverse().map(entry => write(entry, !reverse)))
    if (restored.some(result => result.status === 'rejected')) throw new Error('WORKBENCH_FORMAT_PARTIAL', { cause: error })
    throw error
  }
}
