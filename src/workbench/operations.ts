import * as native from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import { pathSchema } from './files.js'
import type { WorkbenchRoot } from './files.js'
import { containsPath } from './git/filesystem.js'
import { moveToTrash } from './trash.js'
import { moveFile, sameFileContent } from './file-move.js'

export const entryPath: z.ZodString = pathSchema.min(1).refine(path => !path.endsWith('/') && !path.includes('//'), 'WORKBENCH_PATH')
export type FileOperation = { action: 'createFile' | 'createDirectory' | 'trash'; path: string } | { action: 'copy'; path: string; destination: string } | { action: 'move'; path: string; destination: string; version?: string } | { action: 'absolutePath'; path: string }
export const operationSchema: z.ZodType<FileOperation> = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['createFile', 'createDirectory', 'trash']), path: entryPath }).strict(),
  z.object({ action: z.literal('copy'), path: entryPath, destination: entryPath }).strict(),
  z.object({ action: z.literal('move'), path: entryPath, destination: entryPath, version: z.string().min(1).max(4096).optional() }).strict(),
  z.object({ action: z.literal('absolutePath'), path: pathSchema }).strict(),
])

const DIRECTORY_COPY_BATCH_SIZE = 6

async function copy(root: string, source: string, destination: string, signal: AbortSignal): Promise<void> {
  const info = await native.lstat(source)
  if (info.isSymbolicLink() || !info.isFile() && !info.isDirectory()) throw new Error('WORKBENCH_FILE_LINK')
  if (info.isFile()) { await native.copyFile(source, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); return }
  const origin = await native.realpath(source)
  const target = join(await native.realpath(dirname(destination)), basename(destination))
  if (!containsPath(root, origin) || !containsPath(root, target)) throw new Error('WORKBENCH_PATH')
  if (containsPath(origin, target)) throw new Error('WORKBENCH_COPY_SELF')
  signal.throwIfAborted()
  await native.mkdir(target)
  const folders = [{ origin, target, mode: info.mode }]
  try {
    for (const folder of folders) {
      signal.throwIfAborted()
      const from = await native.realpath(folder.origin), to = await native.realpath(folder.target)
      if (from !== folder.origin || to !== folder.target) throw new Error('WORKBENCH_FILE_LINK')
      const names = await native.readdir(from)
      for (let start = 0; start < names.length; start += DIRECTORY_COPY_BATCH_SIZE) {
        signal.throwIfAborted()
        // 等本批都结束再报部分复制，避免下一次尝试与未完成的写入相撞。
        const results = await Promise.allSettled(names.slice(start, start + DIRECTORY_COPY_BATCH_SIZE).map(async name => {
          const origin = join(from, name), target = join(to, name)
          const item = await native.lstat(origin)
          signal.throwIfAborted()
          if (item.isDirectory()) {
            // 部分复制失败时，尚未恢复权限的子目录仍只允许所有者访问。
            await native.mkdir(target, { mode: 0o700 })
            return { origin, target, mode: item.mode }
          }
          if (!item.isFile()) throw new Error('WORKBENCH_FILE_LINK')
          await native.copyFile(origin, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
          await native.chmod(target, item.mode)
        }))
        for (const result of results) {
          if (result.status === 'rejected') throw result.reason
          if (result.value) folders.push(result.value)
        }
      }
    }
    // 根目录仍用创建目录时的默认权限，子目录在复制完成后恢复源权限。
    for (const folder of folders.slice(1).reverse()) {
      signal.throwIfAborted()
      if (await native.realpath(folder.target) !== folder.target) throw new Error('WORKBENCH_FILE_LINK')
      await native.chmod(folder.target, folder.mode)
    }
    signal.throwIfAborted()
  } catch (error) { throw new Error('WORKBENCH_COPY_PARTIAL', { cause: error }) }
}

export async function operateFile(fs: FileSystem, root: WorkbenchRoot, value: unknown, signal: AbortSignal): Promise<{ path: string; previousPath?: string; version?: string; previousVersion?: string }> {
  const input = operationSchema.parse(value)
  signal.throwIfAborted()
  const base = await fs.resolve(root.cwd, { signal })
  const resolve = async (path: string): Promise<FsTarget> => {
    const target = path ? await fs.resolve(path, { cwd: fs.processPath(base), signal }) : base
    if (!fs.contains(base, target)) throw new Error('WORKBENCH_PATH')
    return target
  }
  const target = await resolve(input.path)
  if (input.action === 'absolutePath') return { path: fs.processPath(target) }
  const local = await native.realpath(fs.processPath(base))
  if (fs.processPathFromHostPath && fs.processPathFromHostPath(local) !== local) throw new Error('WORKBENCH_FILES_LOCAL')
  if (['copy', 'trash', 'move'].includes(input.action) && (await native.lstat(join(local, input.path))).isSymbolicLink()) throw new Error('WORKBENCH_FILE_LINK')
  const writable = async (target: FsTarget): Promise<void> => {
    if (root.policy?.mode === 'read-only') throw new Error('WORKBENCH_FILES_READONLY')
    if (root.policy?.mode === 'workspace-write' && !fs.contains(await fs.resolve(root.policy.workspaceRoot, { signal }), target)) throw new Error('WORKBENCH_FILES_READONLY')
  }
  const destination = 'destination' in input ? await resolve(input.destination) : target
  await writable(destination)
  signal.throwIfAborted()
  try {
    const path = fs.processPath(target)
    if (input.action === 'move') {
      await writable(target)
      const to = fs.processPath(destination)
      if (!containsPath(local, await native.realpath(dirname(path))) || !containsPath(local, await native.realpath(dirname(to)))) throw new Error('WORKBENCH_PATH')
      const before = await native.lstat(path, { bigint: true })
      const previousVersion = (await fs.stat(target, signal))?.version
      if (input.version && previousVersion !== input.version) throw new Error('WORKBENCH_CONFLICT')
      await moveFile(path, to, signal, before)
      const moved = await fs.stat(destination, new AbortController().signal)
      // 移动末尾有外部写入时保留旧版本，让草稿的下一次保存仍进入冲突核对。
      const unchanged = sameFileContent(before, await native.lstat(to, { bigint: true }))
      return { path: input.destination, previousPath: input.path, previousVersion, version: unchanged ? moved?.version : previousVersion }
    }
    if (input.action === 'createFile') await fs.writeText(target, '', { kind: 'createIfAbsent' }, signal, root.policy)
    else if (input.action === 'createDirectory') await native.mkdir(path)
    else if (input.action === 'copy') {
      const to = fs.processPath(destination)
      if (!containsPath(local, await native.realpath(dirname(to)))) throw new Error('WORKBENCH_PATH')
      await copy(local, path, to, signal)
    } else {
      const info = await native.lstat(path)
      if (info.isSymbolicLink() || !info.isFile() && !info.isDirectory()) throw new Error('WORKBENCH_FILE_LINK')
      await moveToTrash(path, info.isDirectory(), signal)
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['EEXIST', 'ENOTEMPTY', 'FS_NOT_OBSERVED'].includes(String(error.code))) throw new Error('WORKBENCH_FILE_EXISTS', { cause: error })
    throw error
  }
  return { path: input.action === 'copy' ? input.destination : input.path }
}
