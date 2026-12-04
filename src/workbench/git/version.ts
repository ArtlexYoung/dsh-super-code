import { join } from 'node:path'
import type { Hash } from 'node:crypto'
import type { Stats } from 'node:fs'
import type { GitState } from './request.js'

const STAT_BATCH_SIZE = 32

const worktreeVersions = new WeakMap<GitState, Map<string, string>>()

export async function gitPathVersion(path: string, read: (path: string) => Promise<Stats>): Promise<string> {
  const info = await read(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })
  return JSON.stringify(info && [info.dev, info.ino, info.mode, info.size, info.mtimeMs, info.ctimeMs])
}

export function observedGitPath(state: GitState, path: string): string | undefined {
  return worktreeVersions.get(state)?.get(path)
}

/** Read changed-path metadata in bounded batches, retaining it for visible-row statistics. */
export async function updateFileVersions(hash: Hash, root: string, state: GitState, read: (path: string) => Promise<Stats>, signal: AbortSignal): Promise<void> {
  const observed = new Map<string, string>()
  for (let start = 0; start < state.changes.length; start += STAT_BATCH_SIZE) {
    signal.throwIfAborted()
    const changes = state.changes.slice(start, start + STAT_BATCH_SIZE)
    const versions = await Promise.all(changes.map(file => gitPathVersion(join(root, file.path), read)))
    for (const [index, file] of changes.entries()) {
      const version = versions[index]!
      observed.set(file.path, version)
      // Keep the existing repository version format for renderers with the previous route.
      hash.update('[' + JSON.stringify(file) + ',' + version + ']')
    }
  }
  worktreeVersions.set(state, observed)
}
