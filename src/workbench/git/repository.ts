import * as native from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { PromiseFsClient } from 'isomorphic-git'
import { INDEX_DIRECTORY } from '../project-index.js'
import { library } from './library.js'
import { containsPath, gitFileSystem } from './filesystem.js'
import { gitRequestSchema, remoteUrl } from './request.js'
import type { GitRequest, GitResult, GitState } from './request.js'
import { repositoryDiff, repositoryContents, textStat, commitFiles, commitDiff } from './diff.js'
import { mergeHead, conflictPaths, mergeBranch, abortMerge, clearMerge } from './merge.js'
import { detectGit, NativeGit } from './native.js'
import type { ConfineGit } from './native.js'
import { gitPathVersion, observedGitPath, updateFileVersions } from './version.js'
import { resetBuiltinIndex } from './index-reset.js'
import { builtinHistory, type HistoryReader } from './history-reader.js'
import { lineHistory, lineHistoryDiff } from './history.js'
import { builtinConflict, repositoryMode, stageText, workingText, writeWorkingText } from './edits.js'
import { conflictBlocks, restoreTextHunk, stageTextHunk } from './text-diff.js'

const { git, http } = library
type Options = { fs: PromiseFsClient; dir: string; cache: object }

async function optionalFile(options: Options, file: string): Promise<Buffer> {
  try { return await options.fs.promises.readFile(join(options.dir, file)) }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return Buffer.alloc(0); throw error }
}

async function hasGitDirectory(options: Options): Promise<boolean> {
  const dotgit = await options.fs.promises.lstat(join(options.dir, '.git')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })
  if (dotgit && !dotgit.isDirectory()) throw new Error('WORKBENCH_GIT_LAYOUT')
  return !!dotgit
}

async function builtinHead(options: Options): Promise<string | null> {
  try { return await git.resolveRef({ ...options, ref: 'HEAD' }) }
  catch (error) { if (error instanceof git.Errors.NotFoundError) return null; throw error }
}

const INDEX_PATH = '.git/index'

async function builtinStatus(options: Options, signal: AbortSignal) {
  const indexPath = join(options.dir, INDEX_PATH)
  const disk = options.fs.promises
  const indexStat = async (): Promise<Stats | null> => {
    try { return await disk.lstat(indexPath) }
    catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw error }
  }
  const before = await indexStat()
  if (!before?.isFile()) {
    const rows = await git.statusMatrix({ ...options, cache: {}, refresh: false })
    const index = await optionalFile(options, INDEX_PATH)
    if (!before && await indexStat()) throw new Error('WORKBENCH_GIT_STALE')
    return { rows, index }
  }

  // The Git walker checks the index once per tracked file under its own lock.
  // Keep one index revision per scan, leaving worktree reads on the checked filesystem.
  const fs = { promises: {
    ...disk,
    lstat: async (path: string) => {
      signal.throwIfAborted()
      return path === indexPath ? before : disk.lstat(path)
    },
  } }
  const rows = await git.statusMatrix({ ...options, fs, cache: {}, refresh: false })
  const index = await optionalFile(options, INDEX_PATH)
  const after = await indexStat()
  if (!after || before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode ||
      before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new Error('WORKBENCH_GIT_STALE')
  signal.throwIfAborted()
  return { rows, index }
}

async function snapshot(options: Options, writable: boolean, signal: AbortSignal, details = true): Promise<GitState> {
  const state: GitState = { exists: await hasGitDirectory(options), version: '', branch: null, head: null, writable, changes: [], branches: [], remotes: [], history: [], author: { name: '', email: '' }, backend: 'builtin', merging: false, remoteBranches: [] }
  const hash = createHash('sha256')
  if (state.exists) {
    const { rows, index } = await builtinStatus(options, signal)
    state.changes = rows.filter(([path, head, worktree, stage]) => {
      if (head === 0 && stage === 0 && path.startsWith(`${INDEX_DIRECTORY}/`)) return false
      return head !== worktree || head !== stage
    }).map(([path, head, worktree, stage]) => ({ path, head, worktree, stage }))
    state.branch = await git.currentBranch(options) || null
    state.head = await builtinHead(options)
    state.branches = await git.listBranches(options)
    state.merging = !!await mergeHead(options)
    if (state.merging) {
      const conflicts = await conflictPaths(options)
      for (const path of conflicts) {
        const change = state.changes.find(item => item.path === path)
        if (change) change.conflict = true
        else state.changes.push({ path, head: 1, worktree: 2, stage: 1, conflict: true })
      }
    }
    // 带内嵌凭据的旧地址不返回给浏览器，也不用于远程调用。
    state.remotes = (await git.listRemotes(options)).map(item => {
      try { return { remote: item.remote, url: remoteUrl(item.url) } } catch { return { remote: item.remote, url: '' } }
    })
    for (const remote of state.remotes) state.remoteBranches.push(...(await git.listBranches({ ...options, remote: remote.remote })).filter(branch => branch !== 'HEAD').map(branch => `${remote.remote}/${branch}`))
    for (const ref of [...state.branches.map(branch => `refs/heads/${branch}`), ...state.remoteBranches.map(branch => `refs/remotes/${branch}`)]) {
      hash.update(ref).update(await git.resolveRef({ ...options, ref }))
    }
    if (details && state.head) state.history = (await git.log({ ...options, depth: 30 })).map(({ oid, commit }) => ({ oid, message: commit.message, author: commit.author.name, timestamp: commit.author.timestamp }))
    if (details) state.author = { name: await git.getConfig({ ...options, path: 'user.name' }) || '', email: await git.getConfig({ ...options, path: 'user.email' }) || '' }
    for (const file of ['.git/HEAD', INDEX_PATH, '.git/config', '.git/MERGE_HEAD']) hash.update(file === INDEX_PATH ? index : await optionalFile(options, file))
    await updateFileVersions(hash, options.dir, state, path => options.fs.promises.lstat(path), signal)
  }
  hash.update(JSON.stringify([state.head, state.branch, state.branches, state.remoteBranches, state.remotes, state.merging]))
  state.version = hash.digest('hex')
  return state
}

const READ_ACTIONS = new Set(['status', 'stats', 'diff', 'conflict', 'historyPage', 'branchDiff', 'commitFiles', 'historyDiff', 'lineHistory', 'lineHistoryDiff'])
type MutationRequest = Exclude<GitRequest, { action: 'status' | 'stats' | 'diff' | 'conflict' | 'init' | 'historyPage' | 'branchDiff' | 'commitFiles' | 'historyDiff' | 'lineHistory' | 'lineHistoryDiff' }>

function isMutation(request: GitRequest): request is MutationRequest {
  return request.action !== 'init' && !READ_ACTIONS.has(request.action)
}

function validateVersion(state: GitState, version: string): void {
  if (!state.exists) throw new Error('WORKBENCH_GIT_MISSING')
  if (state.version !== version) throw new Error('WORKBENCH_GIT_STALE')
}

function validatePaths(state: GitState, request: MutationRequest): void {
  if (!('paths' in request)) return
  const changed = new Set(state.changes.map(file => file.path))
  if (request.paths.some(path => !changed.has(path))) throw new Error('WORKBENCH_GIT_STALE')
}

/** 读取可并行；写入等待先前读取，后续读取等待写入结束。 */
export class GitRepository {
  private pending: Promise<unknown> = Promise.resolve()
  private readonly readers = new Set<Promise<unknown>>()
  private readonly nativeAvailable: Promise<boolean>
  private cache: object = {}
  private lastStatus?: { root: string; state: GitState }
  constructor(private readonly root: string, private readonly executable: string = 'git', private readonly confine: ConfineGit | undefined = undefined) { this.nativeAvailable = detectGit(executable) }

  async execute(input: unknown, policy: SandboxExecutionPolicy | undefined, signal: AbortSignal): Promise<GitResult> {
    const request = gitRequestSchema.parse(input)
    const reading = READ_ACTIONS.has(request.action)
    const task = (reading ? this.pending : Promise.all([this.pending, ...this.readers])).then(() => this.run(request, policy, signal))
    if (reading) {
      const settled = task.catch(() => undefined)
      this.readers.add(settled)
      void settled.then(() => this.readers.delete(settled))
    } else this.pending = task.catch(() => undefined)
    return task
  }

  private async run(request: GitRequest, policy: SandboxExecutionPolicy | undefined, signal: AbortSignal): Promise<GitResult> {
    signal.throwIfAborted()
    const root = await native.realpath(this.root)
    if (policy?.mode === 'workspace-write') policy = { ...policy, workspaceRoot: await native.realpath(policy.workspaceRoot) }
    const options = { fs: gitFileSystem(root, policy, signal), dir: root, cache: this.cache }
    const writable = !policy || policy.mode === 'danger-full-access' || policy.mode === 'workspace-write' && containsPath(policy.workspaceRoot, root)
    const engine = await this.nativeAvailable ? new NativeGit(root, this.executable, signal, policy, this.confine) : null
    const read = (details = true) => engine ? engine.snapshot(writable, details) : snapshot(options, writable, signal, details)
    if (!engine && writable && isMutation(request)) {
      await this.mutateBuiltin(request, options, signal)
      const state = await read()
      state.visibleStats = true
      this.lastStatus = { root, state }
      return { kind: 'state', state }
    }
    const visible = request.action === 'stats' && request.visible
    const previous = this.lastStatus
    const reusable = visible && previous?.root === root && previous.state.version === request.version
    const state = reusable ? previous.state : await read(!['diff', 'conflict', 'stats', 'lineHistory', 'lineHistoryDiff'].includes(request.action))
    signal.throwIfAborted()
    if (request.action === 'status') {
      state.visibleStats = true
      this.lastStatus = { root, state }
      return { kind: 'state', state }
    }
    if (request.action === 'init') {
      if (state.exists) throw new Error('WORKBENCH_GIT_EXISTS')
      if (!writable) throw new Error('WORKBENCH_GIT_READONLY')
      if (engine) await engine.mutate(request, state)
      else await git.init({ ...options, defaultBranch: request.branch })
      const initialized = await read()
      initialized.visibleStats = true
      this.lastStatus = { root, state: initialized }
      return { kind: 'state', state: initialized }
    }
    validateVersion(state, request.version)
    if (request.action === 'conflict') {
      const conflict = engine ? await engine.conflict(request.path, state) : await builtinConflict(options, state, request.path)
      if ((await read(false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
      return { kind: 'conflict', conflict }
    }
    if (request.action === 'lineHistory' || request.action === 'lineHistoryDiff') {
      const query = async (reader: HistoryReader): Promise<GitResult> => request.action === 'lineHistory'
        ? { kind: 'lineHistory', history: await lineHistory(reader, state.head, request, signal) }
        : { kind: 'diff', diff: await lineHistoryDiff(reader, state.head, request.entry, signal) }
      const result = engine ? await engine.withHistory(query) : await query(builtinHistory(options))
      if ((await read(false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
      return result
    }
    if (request.action === 'stats') {
      if (request.paths.some(path => observedGitPath(state, path) === undefined)) throw new Error('WORKBENCH_GIT_STALE')
      const verifyVisible = async (): Promise<void> => {
        const [head, ...versions] = await Promise.all([
          engine ? engine.currentHead() : builtinHead(options),
          ...request.paths.map(path => gitPathVersion(join(root, path), file => options.fs.promises.lstat(file))),
        ])
        if (head !== state.head || versions.some((version, index) => version !== observedGitPath(state, request.paths[index]!))) {
          throw new Error('WORKBENCH_GIT_STALE')
        }
      }
      if (reusable) await verifyVisible()
      const stats = []
      for (const path of request.paths) {
        signal.throwIfAborted()
        try {
          const { before, after } = engine ? await engine.contents(path, 'total', state) : await repositoryContents({ ...options, head: state.head }, path, 'total')
          stats.push(textStat(path, before, after))
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'WORKBENCH_FILE_SIZE') throw error
          stats.push({ path, added: 0, removed: 0, binary: false, limited: true })
        }
      }
      if (reusable) await verifyVisible()
      return { kind: 'stats', version: state.version, stats }
    }
    if (request.action === 'diff') {
      const file = state.changes.find(file => file.path === request.path)
      if (!file) throw new Error('WORKBENCH_GIT_STALE')
      return { kind: 'diff', diff: engine ? await engine.diff(request.path, request.side, state) : await repositoryDiff({ ...options, head: state.head }, request.path, request.side, file.conflict) }
    }
    const historyPage = async (offset: number) => {
      if (!state.head) return []
      if (!offset) return state.history
      if (engine) return engine.historyPage(state.head, offset)
      const rows = await library.git.log({ ...options, ref: state.head, depth: offset + 30 })
      return rows.slice(offset).map(({ oid, commit }) => ({ oid, author: commit.author.name, message: commit.message, timestamp: commit.author.timestamp }))
    }
    if (request.action === 'historyPage') {
      const query = request.filter.trim().toLowerCase()
      const rows: GitState['history'] = [], page = await historyPage(request.offset)
      for (const item of page) {
        signal.throwIfAborted()
        if (query && ![item.oid, item.message, item.author].some(value => value.toLowerCase().includes(query))) continue
        if (request.file && !(engine ? await engine.commitFiles(item.oid) : await commitFiles(options, item.oid, request.file)).includes(request.file)) continue
        rows.push(item)
      }
      return { kind: 'historyPage', rows, offset: request.offset, more: page.length === 30 }
    }
    if (request.action === 'branchDiff') {
      const oid = state.head
      if (!oid || !state.branches.includes(request.branch)) throw new Error('WORKBENCH_GIT_STALE')
      const ref = 'refs/heads/' + request.branch
      const bases = engine ? await engine.branchBases(ref, oid) : await library.git.findMergeBase({ ...options,
        oids: [oid, await library.git.resolveRef({ ...options, ref })] })
      const base = bases[0]
      if (!base || bases.length !== 1) throw new Error('WORKBENCH_GIT_NO_BASE')
      if (request.path && base !== request.base) throw new Error('WORKBENCH_GIT_STALE')
      const files = engine ? await engine.commitFiles(oid, base) : await commitFiles(options, oid, request.path, base)
      if (!request.path) return { kind: 'commitFiles', oid, files, base, branch: request.branch }
      if (!files.includes(request.path)) throw new Error('WORKBENCH_GIT_PATH')
      return { kind: 'diff', diff: engine ? await engine.commitDiff(oid, request.path, base) : await commitDiff(options, oid, request.path, base) }
    }
    if (request.action === 'commitFiles' || request.action === 'historyDiff') {
      if (!(await historyPage(request.offset || 0)).some(item => item.oid === request.oid)) throw new Error('WORKBENCH_GIT_STALE')
      const files = engine ? await engine.commitFiles(request.oid) : await commitFiles(options, request.oid, request.action === 'historyDiff' ? request.path : undefined)
      if (request.action === 'commitFiles') return { kind: 'commitFiles', oid: request.oid, files }
      if (!files.includes(request.path)) throw new Error('WORKBENCH_GIT_PATH')
      return { kind: 'diff', diff: engine ? await engine.commitDiff(request.oid, request.path) : await commitDiff(options, request.oid, request.path) }
    }
    if (!state.writable || !engine) throw new Error('WORKBENCH_GIT_READONLY')
    validatePaths(state, request)
    await engine.mutate(request, state)
    const modified = await read()
    modified.visibleStats = true
    this.lastStatus = { root, state: modified }
    return { kind: 'state', state: modified }
  }

  private async mutateBuiltin(request: MutationRequest, options: Options, signal: AbortSignal): Promise<void> {
    if (!await hasGitDirectory(options)) throw new Error('WORKBENCH_GIT_MISSING')
    signal.throwIfAborted()
    // 在锁内核对前端收到的版本，避免写入前重复扫描同一工作树。
    const lockPath = join(options.dir, '.git/index.lock')
    const lock = await native.open(lockPath, 'wx').catch((error: NodeJS.ErrnoException) => { if (error.code === 'EEXIST') throw new Error('WORKBENCH_GIT_BUSY'); throw error })
    const identity = await lock.stat()
    try {
      const state = await snapshot(options, true, signal, false)
      signal.throwIfAborted()
      validateVersion(state, request.version)
      validatePaths(state, request)
      if (request.action !== 'unstage') {
        await this.mutate(request, options, state, signal)
        return
      }
      const indexPath = join(options.dir, '.git/index')
      const changed = await resetBuiltinIndex(options, state.head, request.paths, signal, async contents => {
        const original = await options.fs.promises.lstat(indexPath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null
          throw error
        })
        if (original) await lock.chmod(original.mode & 0o777)
        await lock.writeFile(contents, { signal })
      })
      if (!changed) return
      if (await builtinHead(options) !== state.head) throw new Error('WORKBENCH_GIT_STALE')
      // Publish only the complete batch. Closing the lock first also permits rename on Windows.
      await lock.close()
      const current = await native.lstat(lockPath)
      if (current.dev !== identity.dev || current.ino !== identity.ino) throw new Error('WORKBENCH_GIT_BUSY')
      signal.throwIfAborted()
      await native.rename(lockPath, indexPath)
      options.cache = this.cache = {}
    } finally {
      await lock.close()
      const current = await native.lstat(lockPath).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })
      if (current?.dev === identity.dev && current.ino === identity.ino) await native.unlink(lockPath)
    }
  }

  private async mutate(request: MutationRequest, options: Options, state: GitState, signal: AbortSignal): Promise<void> {
    switch (request.action) {
      case 'stageHunk': {
        const file = state.changes.find(file => file.path === request.path)
        if (!file || file.worktree === file.stage) throw new Error('WORKBENCH_GIT_STALE')
        if (file.conflict) throw new Error('WORKBENCH_GIT_CONFLICT')
        const working = await workingText(options, file.path)
        const mode = file.stage ? await repositoryMode(options, file.path, state.head) : working.mode & 0o111 ? 0o100755 : 0o100644
        const diff = await repositoryDiff({ ...options, head: state.head }, file.path, 'worktree')
        const text = stageTextHunk(diff, request.hunk)
        if ((await snapshot(options, state.writable, signal, false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
        await stageText(options, file.path, !text && working.text === null ? null : text, mode)
        return
      }
      case 'restoreHunk': {
        const file = state.changes.find(file => file.path === request.path)
        if (!file || file.conflict) throw new Error('WORKBENCH_GIT_CONFLICT')
        const mode = await repositoryMode(options, file.path, state.head)
        const diff = await repositoryDiff({ ...options, head: state.head }, file.path, request.side)
        const text = restoreTextHunk(diff, request.hunk), baseExists = request.side === 'worktree' ? !!file.stage : !!file.head
        const value = !text && !baseExists ? null : text
        if ((await snapshot(options, state.writable, signal, false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
        if (request.side === 'staged') await stageText(options, file.path, value, mode)
        else await writeWorkingText(options, file.path, value, mode)
        return
      }
      case 'resolveConflict': {
        await builtinConflict(options, state, request.path)
        if (request.text !== null && conflictBlocks(request.text).length) throw new Error('WORKBENCH_GIT_UNRESOLVED')
        const mode = await repositoryMode(options, request.path, state.head)
        if ((await snapshot(options, state.writable, signal, false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
        await writeWorkingText(options, request.path, request.text, mode)
        await stageText(options, request.path, request.text, mode)
        return
      }
      case 'stage': {
        const selected = new Set(request.paths)
        const files = state.changes.filter(file => selected.has(file.path))
        const removed = files.filter(file => file.worktree === 0).map(file => file.path)
        const added = files.filter(file => file.worktree !== 0).map(file => file.path)
        if (removed.length) await git.remove({ ...options, filepath: removed })
        if (added.length) await git.add({ ...options, filepath: added })
        return
      }
      case 'commit': {
        if (!state.merging && !state.changes.some(file => file.head !== file.stage)) throw new Error('WORKBENCH_GIT_EMPTY_COMMIT')
        if (state.changes.some(file => file.conflict)) throw new Error('WORKBENCH_GIT_CONFLICT')
        const parent = state.merging ? [state.head!, (await mergeHead(options))!] : undefined
        await git.commit({ ...options, message: request.message, author: request.author, parent })
        if (state.merging) await clearMerge(options)
        return
      }
      case 'branch':
        if (!state.head) throw new Error('WORKBENCH_GIT_NO_HEAD')
        await git.branch({ ...options, ref: request.branch }); return
      case 'deleteBranch': {
        if (request.branch === state.branch || !state.head) throw new Error('WORKBENCH_GIT_BRANCH')
        const ancestor = await git.resolveRef({ ...options, ref: `refs/heads/${request.branch}` })
        if (state.head !== ancestor && !await git.isDescendent({ ...options, oid: state.head, ancestor })) throw new Error('WORKBENCH_GIT_BRANCH_UNMERGED')
        await git.deleteBranch({ ...options, ref: request.branch }); return
      }
      case 'merge':
        await mergeBranch(options, state, request.branch, request.author); return
      case 'abortMerge': await abortMerge(options, state); return
      case 'checkout':
        if (state.changes.length || state.merging) throw new Error('WORKBENCH_GIT_DIRTY')
        if (!state.branches.includes(request.branch)) throw new Error('WORKBENCH_GIT_BRANCH')
        await git.checkout({ ...options, ref: request.branch }); return
      case 'remote':
        await git.addRemote({ ...options, remote: request.remote, url: remoteUrl(request.url), force: true }); return
      case 'fetch': case 'pull': case 'push': {
        const item = state.remotes.find(item => item.remote === request.remote)
        if (!item?.url) throw new Error('WORKBENCH_GIT_URL')
        if ((request.action === 'pull' || request.action === 'push') && !state.branch) throw new Error('WORKBENCH_GIT_BRANCH')
        if (request.action === 'pull' && (state.changes.length || state.merging)) throw new Error('WORKBENCH_GIT_DIRTY')
        const network = { ...options, remote: request.remote, url: item.url,
          http: { request: (input: Parameters<typeof http.request>[0]) => http.request({ ...input, signal, fetchOptions: { ...input.fetchOptions, maxRedirects: 0 } }) },
          onAuth: () => request.auth || { cancel: true }, onAuthFailure: () => ({ cancel: true as const }),
        }
        try {
          if (request.action === 'push') await git.push({ ...network, ref: state.branch!, force: false })
          else if (request.action === 'pull') {
            if (state.head) await git.fastForward({ ...network, ref: state.branch! })
            else {
              await git.fetch({ ...network, ref: state.branch! })
              await git.checkout({ ...options, ref: state.branch!, remote: request.remote })
            }
          }
          else await git.fetch(network)
        } catch (error) {
          signal.throwIfAborted()
          // 上游网络错误可能包含地址或认证值；只向前端返回稳定分类。
          if (error instanceof git.Errors.FastForwardError) throw new Error('WORKBENCH_GIT_DIVERGED')
          if (error instanceof git.Errors.UserCanceledError || error instanceof git.Errors.HttpError && [401, 403].includes(error.data.statusCode)) throw new Error('WORKBENCH_GIT_AUTH')
          if (error instanceof git.Errors.PushRejectedError) throw new Error('WORKBENCH_GIT_PUSH_REJECTED')
          throw new Error('WORKBENCH_GIT_NETWORK')
        }
        return
      }
    }
  }
}
