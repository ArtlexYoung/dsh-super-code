import { constants, createReadStream } from 'node:fs'
import { lstat, mkdtemp, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FileSystem, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { z } from 'zod'
import { containsPath } from './git/filesystem.js'

export const FILE_BLOCK_BYTES: number = 64 * 1024
export const MAX_BLOCK_FILE_BYTES: number = 8 * 1024 ** 3
const rewriting = new Set<string>()
const textDecoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true })
const continuation = (byte: number | undefined): boolean => byte !== undefined && (byte & 0xc0) === 0x80
const blockOffset = z.number().int().min(0).max(MAX_BLOCK_FILE_BYTES).multipleOf(FILE_BLOCK_BYTES)
export const largeBlockSchema: z.ZodObject<{ offset: z.ZodNumber; version: z.ZodString }> = z.object({ offset: blockOffset, version: z.string().min(1).max(4096) }).strict()
export const largeChangesSchema: z.ZodType<{ version: string; changes: { offset: number; text: string }[] }> = z.object({ version: z.string().min(1).max(4096), changes: z.array(z.object({
  offset: blockOffset, text: z.string().max(FILE_BLOCK_BYTES * 4).refine(text => !text.includes('\0') && !/[\uD800-\uDFFF]/u.test(text)),
}).strict()).min(1).max(128) }).strict()
export interface LargeFileInfo { size: number; blockBytes: number; writable: boolean }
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

export async function describeLargeFile(fs: FileSystem, root: FsTarget, target: FsTarget, policy: SandboxExecutionPolicy | undefined, expected: string, signal?: AbortSignal): Promise<LargeFileInfo> {
  const { size } = await largeFileVersion(fs, target, expected, signal)
  const writable = await writablePath(fs, root, target, policy, signal).then(() => true, () => false)
  signal?.throwIfAborted()
  return { size, blockBytes: FILE_BLOCK_BYTES, writable }
}

export function largeBlockBounds(bytes: Uint8Array, offset: number): [number, number] {
  let first = offset > 0 && bytes[offset - 1] === 13 && bytes[offset] === 10 ? offset + 1 : offset
  let last = Math.min(offset + FILE_BLOCK_BYTES, bytes.length)
  while (first < offset + 3 && continuation(bytes[first])) first++
  while (continuation(bytes[last])) last++
  if (bytes[last - 1] === 13 && bytes[last] === 10) last++
  return [first - offset, last - offset]
}

export async function readLargeBlock(fs: FileSystem, target: FsTarget, offset: number, version: string, signal?: AbortSignal): Promise<LargeBlock> {
  const { size } = await largeFileVersion(fs, target, version, signal)
  if (size === 0 && offset === 0) return { offset, start: 0, end: 0, text: '' }
  if (offset >= size) throw new Error('WORKBENCH_FILE_SIZE')
  // Inspect the preceding byte so a CRLF at a block boundary stays in one block.
  const preceding = offset > 0 ? 1 : 0
  const range = await fs.readByteRange(target, { offset: offset - preceding, length: FILE_BLOCK_BYTES + 3 + preceding }, signal)
  const [first, last] = largeBlockBounds(range, preceding)
  const bytes = range.subarray(preceding)
  if (offset === 0 && first !== 0) throw new Error('WORKBENCH_NOT_TEXT')
  let text: string
  try { text = textDecoder.decode(bytes.subarray(first, last)) } catch (cause) { throw new Error('WORKBENCH_NOT_TEXT', { cause }) }
  if (text.includes('\0')) throw new Error('WORKBENCH_NOT_TEXT')
  await largeFileVersion(fs, target, version, signal)
  return { offset, start: offset + first, end: offset + last, text }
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
  return rewriteLargeFile(fs, root, target, policy, input.version, async function* (source) {
    let previous = 0
    for (const change of changes) {
      const { start, end } = await readLargeBlock(fs, target, change.offset, input.version, signal)
      if (previous < start) yield* source(previous, start)
      yield change.text
      previous = end
    }
    yield* source(previous)
  }, signal)
}
