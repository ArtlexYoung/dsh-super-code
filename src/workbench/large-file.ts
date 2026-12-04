import { constants, createReadStream } from 'node:fs'
import { lstat, mkdtemp, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FileSystem, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { z } from 'zod'
import { decodeFile, detectEncoding, encodeFile, type FileEncoding } from './text-encoding.js'
import { containsPath } from './git/filesystem.js'

export const FILE_BLOCK_BYTES: number = 64 * 1024
export const MAX_BLOCK_FILE_BYTES: number = 8 * 1024 ** 3
const rewriting = new Set<string>()
const RANGE_BLOCKS = 32
const continuation = (byte: number | undefined): boolean => byte !== undefined && (byte & 0xc0) === 0x80
const blockOffset = z.number().int().min(0).max(MAX_BLOCK_FILE_BYTES).multipleOf(FILE_BLOCK_BYTES)
export const largeBlockSchema: z.ZodObject<{ offset: z.ZodNumber; version: z.ZodString; encoding: z.ZodOptional<z.ZodLiteral<'gbk'>> }> = z.object({ offset: blockOffset, version: z.string().min(1).max(4096), encoding: z.literal('gbk').optional() }).strict()
export const largeChangesSchema: z.ZodType<{ version: string; encoding?: 'gbk' | undefined; changes: { offset: number; text: string }[] }> = z.object({ version: z.string().min(1).max(4096), encoding: z.literal('gbk').optional(), changes: z.array(z.object({
  offset: blockOffset, text: z.string().max(FILE_BLOCK_BYTES * 4).refine(text => !text.includes('\0') && !/[\uD800-\uDFFF]/u.test(text)),
}).strict()).min(1).max(128) }).strict()
export interface LargeFileInfo { size: number; blockBytes: number; writable: boolean; encoding?: FileEncoding }
export interface LargeBlock { offset: number; start: number; end: number; text: string }

export async function largeFileVersion(fs: FileSystem, target: FsTarget, version?: string, signal?: AbortSignal): Promise<{ version: FsVersion; size: number }> {
  const info = await fs.stat(target, signal)
  if (!info || info.type !== 'file' || (version !== undefined && version !== info.version)) throw new Error('WORKBENCH_CONFLICT')
  if (info.size === undefined || info.size > MAX_BLOCK_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
  return { version: info.version, size: info.size }
}

async function writablePath(fs: FileSystem, root: FsTarget, target: FsTarget, policy: SandboxExecutionPolicy | undefined, signal?: AbortSignal): Promise<string> {
  if (policy?.mode === 'read-only') throw new Error('WORKBENCH_FILES_READONLY')
  if (policy?.mode === 'workspace-write' && !fs.contains(await fs.resolve(policy.workspaceRoot, { signal }), target)) throw new Error('WORKBENCH_FILES_READONLY')
  const path = fs.processPath(target), base = fs.processPath(root)
  if (fs.processPathFromHostPath(path) !== path || fs.processPathFromHostPath(base) !== base) throw new Error('WORKBENCH_FILES_LOCAL')
  const [resolvedRoot, resolvedPath, item] = await Promise.all([realpath(base), realpath(path), lstat(path)])
  if (!item.isFile() || !containsPath(resolvedRoot, resolvedPath)) throw new Error('WORKBENCH_PATH')
  if (policy?.mode === 'workspace-write' && !containsPath(await realpath(policy.workspaceRoot), resolvedPath)) throw new Error('WORKBENCH_FILES_READONLY')
  return resolvedPath
}

export async function describeLargeFile(fs: FileSystem, root: FsTarget, target: FsTarget, policy: SandboxExecutionPolicy | undefined, expected: string, signal?: AbortSignal, encodingOverride?: 'gbk'): Promise<LargeFileInfo> {
  const { size } = await largeFileVersion(fs, target, expected, signal)
  const writable = await writablePath(fs, root, target, policy, signal).then(() => true, () => false)
  signal?.throwIfAborted()
  const { encoding } = await largeText(fs, target, expected, size, signal, encodingOverride)
  await largeFileVersion(fs, target, expected, signal)
  return { size, blockBytes: FILE_BLOCK_BYTES, writable, ...(encoding === 'utf8' ? {} : { encoding }) }
}

interface LargeText { version: string; encoding: FileEncoding; gbkBoundaries: number[]; blocks: Map<number, LargeBlock> }
const textStates = new WeakMap<FileSystem, Map<string, LargeText>>()

export async function largeText(fs: FileSystem, target: FsTarget, version: string, size: number, signal?: AbortSignal, encodingOverride?: 'gbk'): Promise<LargeText> {
  const states = textStates.get(fs) ?? new Map<string, LargeText>()
  textStates.set(fs, states)
  const key = `${target.targetKey}\0${encodingOverride ?? ''}`
  const cached = states.get(key)
  if (cached?.version === version) return cached
  const head = !encodingOverride && size ? await fs.readByteRange(target, { offset: 0, length: Math.min(size, FILE_BLOCK_BYTES) }, signal) : new Uint8Array()
  const encoding = encodingOverride ?? detectEncoding(head, head.length === size)
  const state: LargeText = { version, encoding, gbkBoundaries: [0], blocks: new Map() }
  states.delete(key)
  states.set(key, state)
  if (states.size > 4) states.delete(states.keys().next().value!)
  return state
}

function boundary(bytes: Uint8Array, position: number, encoding: FileEncoding): number {
  if (position <= 0 || position >= bytes.length) return position
  if (encoding === 'utf16le' || encoding === 'utf16be') {
    const unit = (offset: number): number => encoding === 'utf16le'
      ? bytes[offset]! | bytes[offset + 1]! << 8 : bytes[offset]! << 8 | bytes[offset + 1]!
    const current = unit(position), previous = unit(position - 2)
    return previous === 13 && current === 10 || current >= 0xdc00 && current <= 0xdfff ? position + 2 : position
  }
  while (continuation(bytes[position])) position++
  return bytes[position - 1] === 13 && bytes[position] === 10 ? position + 1 : position
}

async function gbkBoundaries(fs: FileSystem, target: FsTarget, state: LargeText, size: number, last: number, signal?: AbortSignal): Promise<void> {
  const boundaries = state.gbkBoundaries
  while (boundaries.length <= last) {
    signal?.throwIfAborted()
    const firstBlock = boundaries.length - 1, start = boundaries[firstBlock]!
    const endBlock = Math.min(last, firstBlock + RANGE_BLOCKS)
    const end = Math.min(size, endBlock * FILE_BLOCK_BYTES + 1)
    const bytes = start < end ? await fs.readByteRange(target, { offset: start, length: end - start }, signal) : new Uint8Array()
    if (boundaries.length !== firstBlock + 1) continue
    let position = 0
    for (let block = firstBlock + 1; block <= endBlock; block++) {
      const limit = Math.min(size, block * FILE_BLOCK_BYTES) - start
      // GBK trail bytes overlap lead bytes. Walk character starts from the last known boundary.
      while (position < limit) {
        const byte = bytes[position]!
        const next = bytes[position + 1]
        position += next !== undefined && (byte >= 0x81 && byte <= 0xfe && next >= 0x40 && next <= 0xfe && next !== 0x7f || byte === 13 && next === 10) ? 2 : 1
      }
      boundaries.push(start + position)
    }
  }
}

export async function readLargeBlocks(fs: FileSystem, target: FsTarget, offset: number, count: number, version: string, signal?: AbortSignal, encodingOverride?: 'gbk'): Promise<LargeBlock[]> {
  const { size } = await largeFileVersion(fs, target, version, signal)
  if (size === 0 && offset === 0) return [{ offset, start: 0, end: 0, text: '' }]
  if (offset >= size) throw new Error('WORKBENCH_FILE_SIZE')
  const state = await largeText(fs, target, version, size, signal, encodingOverride)
  const { encoding } = state
  const cached = count === 1 ? state.blocks.get(offset) : undefined
  if (cached) {
    signal?.throwIfAborted()
    state.blocks.delete(offset)
    state.blocks.set(offset, cached)
    return [{ ...cached }]
  }
  const first = offset / FILE_BLOCK_BYTES, last = Math.min(first + count, Math.ceil(size / FILE_BLOCK_BYTES))
  if (encoding === 'gbk') await gbkBoundaries(fs, target, state, size, last, signal)
  const start = encoding === 'gbk' ? state.gbkBoundaries[first]! : Math.max(0, offset - 4)
  const end = encoding === 'gbk' ? state.gbkBoundaries[last]! : Math.min(last * FILE_BLOCK_BYTES + 3, size)
  const bytes = end > start ? await fs.readByteRange(target, { offset: start, length: end - start }, signal) : new Uint8Array()
  if (bytes.length !== end - start) throw new Error('WORKBENCH_CONFLICT')
  const blocks: LargeBlock[] = []
  for (let block = first; block < last; block++) {
    const nominal = block * FILE_BLOCK_BYTES
    const begin = encoding === 'gbk' ? state.gbkBoundaries[block]! : start + boundary(bytes, nominal - start, encoding)
    const finish = encoding === 'gbk' ? state.gbkBoundaries[block + 1]! : Math.min(size, start + boundary(bytes, (block + 1) * FILE_BLOCK_BYTES - start, encoding))
    const { text } = decodeFile(bytes.subarray(begin - start, finish - start), encoding, block === 0)
    blocks.push({ offset: nominal, start: begin, end: finish, text })
  }
  await largeFileVersion(fs, target, version, signal)
  if (count === 1 && blocks[0]) {
    state.blocks.set(offset, { ...blocks[0] })
    if (state.blocks.size > 32) state.blocks.delete(state.blocks.keys().next().value!)
  }
  return blocks
}

export async function readLargeBlock(fs: FileSystem, target: FsTarget, offset: number, version: string, signal?: AbortSignal, encodingOverride?: 'gbk'): Promise<LargeBlock> {
  return (await readLargeBlocks(fs, target, offset, 1, version, signal, encodingOverride))[0]!
}

export async function rewriteLargeFile(fs: FileSystem, root: FsTarget, target: FsTarget, policy: SandboxExecutionPolicy | undefined, version: string,
  chunks: (source: (start?: number, end?: number) => AsyncIterable<Buffer>) => AsyncIterable<string | Buffer>, signal?: AbortSignal): Promise<{ version: string; size: number }> {
  await largeFileVersion(fs, target, version, signal)
  const path = await writablePath(fs, root, target, policy, signal)
  if (rewriting.has(path)) throw new Error('WORKBENCH_FILE_BUSY')
  rewriting.add(path)
  let directory: string | undefined
  try {
    const mode = (await lstat(path)).mode & 0o777
    directory = await mkdtemp(join(dirname(path), '.super-code-'))
    const temporary = join(directory, 'content')
    const output = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    let written = 0
    try {
      const source = (start = 0, end?: number): AsyncIterable<Buffer> => createReadStream(path, { start, ...(end === undefined ? {} : { end: end - 1 }), signal })
      for await (const piece of chunks(source)) {
        signal?.throwIfAborted()
        const bytes = typeof piece === 'string' ? Buffer.from(piece) : piece
        if (written + bytes.length > MAX_BLOCK_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
        for (let offset = 0; offset < bytes.length;) {
          const { bytesWritten } = await output.write(bytes, offset, bytes.length - offset)
          if (!bytesWritten) throw new Error('WORKBENCH_REMOTE')
          offset += bytesWritten; written += bytesWritten
        }
      }
      await output.chmod(mode)
      await output.sync()
    } finally { await output.close() }
    await largeFileVersion(fs, target, version, signal)
    if (await writablePath(fs, root, target, policy, signal) !== path) throw new Error('WORKBENCH_CONFLICT')
    signal?.throwIfAborted()
    await rename(temporary, path)
    return await largeFileVersion(fs, target)
  } finally {
    rewriting.delete(path)
    if (directory) await rm(directory, { recursive: true, force: true })
  }
}

export async function saveLargeBlocks(fs: FileSystem, root: FsTarget, target: FsTarget, policy: SandboxExecutionPolicy | undefined,
  input: z.infer<typeof largeChangesSchema>, signal?: AbortSignal): Promise<{ version: string; size: number }> {
  const changes = [...input.changes].sort((a, b) => a.offset - b.offset)
  if (changes.reduce((bytes, item) => bytes + Buffer.byteLength(item.text), 0) > 2 * 1024 ** 2) throw new Error('WORKBENCH_LARGE_EDIT_LIMIT')
  if (changes.some((item, index) => item.offset === changes[index - 1]?.offset)) throw new Error('WORKBENCH_RANGE')
  const { size } = await largeFileVersion(fs, target, input.version, signal)
  const { encoding } = await largeText(fs, target, input.version, size, signal, input.encoding)
  const replacements: { start: number; end: number; bytes: Buffer }[] = []
  for (const change of changes) {
    const { start, end, text } = await readLargeBlock(fs, target, change.offset, input.version, signal, input.encoding)
    if (text === change.text) continue
    replacements.push({ start, end, bytes: encodeFile(change.text, encoding,
      change.offset === 0 && (encoding === 'utf16le' || encoding === 'utf16be')) })
  }
  if (!replacements.length) {
    await writablePath(fs, root, target, policy, signal)
    return largeFileVersion(fs, target, input.version, signal)
  }
  return rewriteLargeFile(fs, root, target, policy, input.version, async function* (source) {
    let previous = 0
    for (const { start, end, bytes } of replacements) {
      if (previous < start) yield* source(previous, start)
      yield bytes
      previous = end
    }
    yield* source(previous)
  }, signal)
}
