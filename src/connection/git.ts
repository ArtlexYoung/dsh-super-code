import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readlink, realpath } from 'node:fs/promises'
import { resolve, relative, sep, isAbsolute } from 'node:path'
import type { GitSnapshot, WorkspaceChanges } from './types.js'
const exec = promisify(execFile)
const fingerprintVersion = 'v3:'
const untrackedBodies = new Map<string, { version: string; bytes: Buffer }>()
let untrackedBytes = 0
const fileVersion = (info: import('node:fs').BigIntStats): string =>
  [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':')
async function git(cwd: string, args: string[]): Promise<string> {
  const result = await exec('git', ['--no-optional-locks', '-C', cwd, ...args], {
    timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  return result.stdout
}
/** Bound untracked observations and never follow symlinks into another workspace. */
async function untrackedFingerprint(cwd: string, root: string, paths: string[]): Promise<string> {
  if (paths.length > 160) throw new Error('Untracked observation limit')
  const hash = createHash('sha256')
  let bytes = 0
  for (const path of paths) {
    const absolute = resolve(cwd, path), fromRoot = relative(root, absolute)
    if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) throw new Error('Outside worktree')
    const info = await lstat(absolute, { bigint: true })
    if (info.isSymbolicLink()) { hash.update(JSON.stringify([path, 'link', await readlink(absolute)])); continue }
    const size = Number(info.size)
    bytes += size
    if (!info.isFile() || bytes > 1024 * 1024) throw new Error('Untracked observation limit')
    const version = fileVersion(info), cached = untrackedBodies.get(absolute)
    let content = cached?.version === version ? cached.bytes : undefined
    if (!content) {
      const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        if (fileVersion(await file.stat({ bigint: true })) !== version) throw new Error('File changed during observation')
        const buffer = Buffer.alloc(size + 1)
        let offset = 0
        while (offset <= size) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
          if (!bytesRead) break
          offset += bytesRead
        }
        if (offset !== size || fileVersion(await file.stat({ bigint: true })) !== version) throw new Error('File changed during observation')
        content = buffer.subarray(0, size)
      } finally { await file.close() }
    }
    untrackedBytes -= untrackedBodies.get(absolute)?.bytes.length ?? 0
    untrackedBodies.delete(absolute)
    untrackedBodies.set(absolute, { version, bytes: content })
    untrackedBytes += content.length
    while (untrackedBytes > 4 * 1024 ** 2 || untrackedBodies.size > 512) {
      const oldest = untrackedBodies.keys().next().value!
      untrackedBytes -= untrackedBodies.get(oldest)!.bytes.length
      untrackedBodies.delete(oldest)
    }
    // Include Git's executable bit as well as length-delimited file contents.
    hash.update(JSON.stringify([path, 'file', size, Number(info.mode & 0o100n)]))
    hash.update(content)
  }
  return hash.digest('hex')
}
function untrackedPaths(status: string, cwd: string, root: string): string[] {
  const records = status.split('\0'), paths: Buffer[] = []
  for (let i = 0; i < records.length; i++) {
    const row = records[i]!
    // With -z, a rename/copy is followed by a separate original path.
    if (/^[RC]|^.[RC]/.test(row)) { i++; continue }
    if (row.startsWith('?? ')) {
      const name = relative(cwd, resolve(root, row.slice(3))).split(sep).join('/')
      if (name === '..' || name.startsWith('../') || isAbsolute(name)) throw new Error('Outside observed directory')
      paths.push(Buffer.from(name))
    }
  }
  return paths.sort(Buffer.compare).map(path => path.toString())
}
export async function gitWorktreeRoot(cwd: string): Promise<string | false> {
  // Git adds one LF; any whitespace before it belongs to the directory name.
  try { return (await git(cwd, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '') } catch { return false }
}
export async function gitSnapshot(cwd: string): Promise<GitSnapshot> {
  try {
    cwd = await realpath(cwd)
    const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '')
    const args = ['--no-ext-diff', '--no-textconv']
    const [head, status] = await Promise.all([
      git(cwd, ['rev-parse', '--verify', 'HEAD']).catch(() => 'unborn'),
      git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']),
    ])
    const records = status.split('\0').filter(Boolean)
    const tracked = records.some(row => !row.startsWith('?? '))
    const [diff, staged, untracked] = await Promise.all([
      tracked ? git(cwd, ['diff', ...args, '--', '.']) : '',
      tracked ? git(cwd, ['diff', ...args, '--cached', '--', '.']) : '',
      untrackedFingerprint(cwd, root, untrackedPaths(status, cwd, root)),
    ])
    return { available: true, root, head, fingerprint: fingerprintVersion + createHash('sha256').update(JSON.stringify([head, status, diff, staged, untracked])).digest('hex'),
      dirty: records.slice(0, 160).map(row => row.slice(0, 1024)) }
  } catch { return { available: false, root: '', head: '', fingerprint: '', dirty: [] } }
}
const observing = new Map<string, Promise<{ current: GitSnapshot; stat: string }>>()

export async function workspaceChanges(cwd: string, baseline: GitSnapshot): Promise<WorkspaceChanges> {
  let observation = observing.get(cwd)
  if (!observation) {
    observation = (async () => {
      const current = await gitSnapshot(cwd)
      const args = ['diff', '--no-ext-diff', '--no-textconv', '--stat', ...(current.head === 'unborn' ? [] : ['HEAD']), '--', '.']
      const stat = current.available && current.dirty.some(row => !row.startsWith('?? ')) ? await git(cwd, args).catch(() => '') : ''
      return { current, stat }
    })().finally(() => { observing.delete(cwd) })
    observing.set(cwd, observation)
  }
  const { current, stat } = await observation
  // Old persisted baselines lack index/content or executable identity and cannot be compared reliably.
  const available = baseline.available && current.available && baseline.fingerprint.startsWith(fingerprintVersion)
  return { available, baselineDirty: baseline.dirty, currentDirty: current.dirty,
    changedSinceStart: available && baseline.fingerprint !== current.fingerprint, headChanged: available && baseline.head !== current.head,
    diffStat: stat.slice(0, 8000), truncated: !available || stat.length > 8000 || current.dirty.length >= 160, attribution: 'workspace-observation' }
}
