import { execFile, spawn } from 'node:child_process'
import * as fs from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { GitChange, GitRequest, GitState } from './request.js'
import { textDiff } from './diff.js'
import type { GitDiff } from './request.js'
import { remoteUrl } from './request.js'
import { MAX_FILE_BYTES } from '../files.js'
import { INDEX_DIRECTORY } from '../project-index.js'
import { updateFileVersions } from './version.js'
import type { HistoryReader } from './history-reader.js'
import { batchedHistory, GitObjectBatch } from './native-history.js'
import type { GitConflict } from './request.js'
import { filePatch, fileText, workingText } from './edits.js'
import { gitFileSystem } from './filesystem.js'
import { conflictBlocks, restoreTextHunk, stageTextHunk } from './text-diff.js'

export type ConfineGit = (argv: readonly string[], policy: SandboxExecutionPolicy, signal: AbortSignal) => readonly string[] | Promise<readonly string[]>
interface CommandResult { code: number; stdout: Buffer; stderr: string }

export async function detectGit(executable: string): Promise<boolean> {
  return new Promise(resolve => { execFile(executable, ['--version'], { timeout: 3000, maxBuffer: 4096, windowsHide: true }, (error, stdout) => resolve(!error && /^git version /m.test(stdout))) })
}

function commandError(stderr: string): Error {
  const code = /index\.lock|Unable to create.*\.lock/.test(stderr) ? 'BUSY'
    : /Not possible to fast-forward/.test(stderr) ? 'DIVERGED'
    : /not fully merged/.test(stderr) ? 'BRANCH_UNMERGED'
    : /non-fast-forward|fetch first|rejected/.test(stderr) ? 'PUSH_REJECTED'
    : /Authentication failed|could not read Username|Permission denied|401|403/.test(stderr) ? 'AUTH'
    : /identity unknown|unable to auto-detect email/.test(stderr) ? 'AUTHOR' : 'NATIVE'
  return new Error(`WORKBENCH_GIT_${code}`)
}

/** 原生 Git 只接受固定参数；凭据与提交正文经环境和 stdin 传递。 */
export class NativeGit {
  constructor(private readonly root: string, private readonly executable: string, private readonly signal: AbortSignal,
    private readonly policy: SandboxExecutionPolicy | undefined = undefined, private readonly confine: ConfineGit | undefined = undefined) {}

  private async command(args: string[], extraEnv?: NodeJS.ProcessEnv) {
    this.signal.throwIfAborted()
    let argv: readonly string[] = [this.executable, '--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-C', this.root, ...args]
    // status 等读取也可能启动仓库配置的 filter，所有受限命令使用同一沙箱。
    if (this.policy && this.policy.mode !== 'danger-full-access') {
      if (!this.confine) throw new Error('WORKBENCH_GIT_SANDBOX')
      argv = await this.confine(argv, this.policy, this.signal)
      this.signal.throwIfAborted()
    }
    const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...extraEnv }
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key]
    return { argv, env }
  }

  private async run(args: string[], options: { input?: string; env?: NodeJS.ProcessEnv; write?: boolean; optional?: boolean; limit?: number } = {}): Promise<CommandResult> {
    this.signal.throwIfAborted()
    if (options.write && this.policy?.mode === 'read-only') throw new Error('WORKBENCH_GIT_READONLY')
    const { argv, env } = await this.command(args, options.env)
    return new Promise((resolve, reject) => {
      const stdout: Buffer[] = [], stderr: Buffer[] = []
      let bytes = 0
      const child = spawn(argv[0]!, argv.slice(1), { cwd: this.root, env, signal: this.signal, windowsHide: true })
      child.stdout.on('data', (data: Buffer) => {
        bytes += data.length
        if (options.limit !== undefined && bytes > options.limit) { child.kill(); reject(new Error('WORKBENCH_FILE_SIZE')); return }
        stdout.push(data)
      })
      child.stderr.on('data', (data: Buffer) => stderr.push(data))
      child.on('error', () => reject(this.signal.aborted ? this.signal.reason : new Error('WORKBENCH_GIT_NATIVE')))
      child.on('close', code => {
        if (this.signal.aborted) { reject(this.signal.reason); return }
        if (code === null) { reject(new Error('WORKBENCH_GIT_NATIVE')); return }
        const result = { code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8') }
        if (result.code && !options.optional) reject(commandError(result.stderr)); else resolve(result)
      })
      child.stdin?.on('error', error => { if ((error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error) })
      child.stdin?.end(options.input)
    })
  }

  private async text(args: string[], optional = false): Promise<string> { return (await this.run(args, { optional })).stdout.toString('utf8').replace(/\n$/, '') }

  async snapshot(writable: boolean, details = true): Promise<GitState> {
    const state: GitState = { exists: false, version: '', branch: null, head: null, writable, changes: [], branches: [], remotes: [], history: [], author: { name: '', email: '' }, backend: 'native', merging: false, remoteBranches: [] }
    const [repository, gitdir] = await Promise.all([
      this.run(['rev-parse', '--show-toplevel'], { optional: true }), this.text(['rev-parse', '--absolute-git-dir'], true),
    ])
    const hash = createHash('sha256')
    if (repository.code) {
      if (await fs.lstat(join(this.root, '.git')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })) throw new Error('WORKBENCH_GIT_LAYOUT')
      state.version = hash.update('missing').digest('hex'); return state
    }
    if (await fs.realpath(repository.stdout.toString('utf8').replace(/\n$/, '')) !== this.root) throw new Error('WORKBENCH_GIT_ROOT')
    state.exists = true
    const [headFile, refs, statusResult, config] = await Promise.all([
      fs.readFile(join(gitdir, 'HEAD'), 'utf8'),
      this.text(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes']),
      this.run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']),
      this.text(['config', '--null', '--get-regexp', '^(remote\\..*\\.url|user\\.(name|email))$'], true),
    ])
    const headRef = headFile.startsWith('ref: ') ? headFile.slice(5).trim() : null
    state.branch = headRef?.replace(/^refs\/heads\//, '') || null
    state.head = headRef ? refs.split('\n').find(line => line.startsWith(`${headRef} `))?.slice(headRef.length + 1) || null : headFile.trim() || null
    const references = refs.split('\n').filter(Boolean).map(line => line.slice(0, line.lastIndexOf(' ')))
    state.branches = references.filter(ref => ref.startsWith('refs/heads/')).map(ref => ref.slice(11))
    state.remoteBranches = references.filter(ref => ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')).map(ref => ref.slice(13))
    state.merging = !!await fs.readFile(join(gitdir, 'MERGE_HEAD'), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error })
    const status = statusResult.stdout.toString('utf8')
    const changes = new Map<string, GitChange>()
    for (const record of status.split('\0').filter(Boolean)) {
      const x = record[0]!, y = record[1]!, path = record.slice(3)
      const old = changes.get(path)
      // The editor rewrites its index in the background. Only hide untracked cache files.
      if (x === '?' && !old && path.startsWith(`${INDEX_DIRECTORY}/`)) continue
      const head = x === 'A' || x === '?' ? 0 : 1
      const stage = x === 'D' || x === '?' ? 0 : x === ' ' ? head : 2
      const worktree = y === 'D' || x === 'D' && y === ' ' ? 0 : y === ' ' ? stage : 3
      changes.set(path, old && x === '?' ? { ...old, worktree: 3 } : { path, head, stage, worktree, conflict: x === 'U' || y === 'U' || x === 'A' && y === 'A' || x === 'D' && y === 'D' })
    }
    state.changes = [...changes.values()]
    for (const entry of config.split('\0').filter(Boolean)) {
      const separator = entry.indexOf('\n'), key = entry.slice(0, separator), value = entry.slice(separator + 1)
      if (key === 'user.name') { state.author.name = value; continue }
      if (key === 'user.email') { state.author.email = value; continue }
      const match = /^remote\.(.+)\.url$/.exec(key)
      if (!match) continue
      let url = ''; try { url = remoteUrl(value, true) } catch { /* 非支持地址不回传认证信息。 */ }
      state.remotes.push({ remote: match[1]!, url })
    }
    if (details && state.head) state.history = (await this.text(['log', '-30', '-z', '--format=%H%n%an%n%at%n%B'])).split('\0').filter(Boolean).map(record => {
      const [oid, author, timestamp, ...message] = record.split('\n')
      return { oid: oid!, author: author!, timestamp: Number(timestamp), message: message.join('\n') }
    })
    hash.update(JSON.stringify([state.head, state.branch, state.branches, state.remoteBranches, state.remotes, state.merging]))
    hash.update(refs)
    for (const name of ['index', 'config', 'MERGE_HEAD']) hash.update(await fs.readFile(join(gitdir, name)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return Buffer.alloc(0); throw error }))
    await updateFileVersions(hash, this.root, state, path => fs.lstat(path), this.signal)
    state.version = hash.digest('hex'); return state
  }

  async currentHead(): Promise<string | null> {
    const result = await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { optional: true })
    if (result.code === 1) return null // Unborn branch.
    if (result.code) throw new Error('WORKBENCH_GIT_STALE')
    return result.stdout.toString('utf8').trim()
  }

  async contents(file: string, side: 'staged' | 'worktree' | 'total', state: GitState): Promise<{ before: Buffer; after: Buffer }> {
    const entry = state.changes.find(change => change.path === file)
    if (!entry) throw new Error('WORKBENCH_GIT_STALE')
    const staged = side === 'total' ? Buffer.alloc(0) : entry.conflict ? await this.blob(`HEAD:${file}`, true) : entry.stage ? await this.blob(`:${file}`) : Buffer.alloc(0)
    const before = side === 'staged' || side === 'total' ? entry.head ? await this.blob(`${state.head}:${file}`) : Buffer.alloc(0) : staged
    let after = staged
    if (side !== 'staged') {
      const info = await fs.lstat(join(this.root, file)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })
      if (info && info.size > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
      after = !info ? Buffer.alloc(0) : info.isSymbolicLink() ? Buffer.from(await fs.readlink(join(this.root, file))) : await fs.readFile(join(this.root, file))
    }
    return { before, after }
  }

  async diff(file: string, side: 'staged' | 'worktree' | 'total', state: GitState): Promise<GitDiff> {
    const { before, after } = await this.contents(file, side, state)
    return textDiff(file, before, after)
  }

  private working(file: string): ReturnType<typeof workingText> {
    return workingText({ fs: gitFileSystem(this.root, this.policy, this.signal), dir: this.root, cache: {} }, file)
  }

  private async indexEntries(path: string): Promise<{ mode: number; oid: string; stage: number }[]> {
    return (await this.run(['ls-files', '--stage', '-z', '--', path])).stdout.toString('utf8').split('\0').filter(Boolean).map(record => {
      const [mode, oid, stage] = record.slice(0, record.indexOf('\t')).split(' ')
      return { mode: Number.parseInt(mode!, 8), oid: oid!, stage: Number(stage) }
    })
  }

  async conflict(path: string, state: GitState): Promise<GitConflict> {
    if (!state.changes.some(file => file.path === path && file.conflict)) throw new Error('WORKBENCH_GIT_STALE')
    const entries = await this.indexEntries(path)
    const read = async (stage: number) => {
      const entry = entries.find(item => item.stage === stage)
      return entry ? fileText(await this.blob(entry.oid), entry.mode) : null
    }
    const [ours, theirs, result] = await Promise.all([read(2), read(3), this.working(path)])
    const base = await read(1).catch(() => null)
    return { path, ours, theirs, base, result: result.text, version: state.version }
  }

  private async checkEdit(state: GitState): Promise<void> {
    const lock = await this.text(['rev-parse', '--git-path', 'index.lock'])
    if (await fs.lstat(isAbsolute(lock) ? lock : join(this.root, lock)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error })) throw new Error('WORKBENCH_GIT_BUSY')
    if ((await this.snapshot(state.writable, false)).version !== state.version) throw new Error('WORKBENCH_GIT_STALE')
  }

  private async applyText(path: string, before: string | null, after: string | null, mode: number, cached = false): Promise<void> {
    const patch = filePatch(path, before, after, mode)
    if (patch) await this.run(['apply', '--whitespace=nowarn', ...(cached ? ['--cached'] : []), '-'], { input: patch, write: true })
  }

  private async restoreHunk(request: Extract<GitRequest, { action: 'restoreHunk' }>, state: GitState): Promise<void> {
    const file = state.changes.find(file => file.path === request.path)
    if (!file || file.conflict) throw new Error('WORKBENCH_GIT_CONFLICT')
    const entries = await this.indexEntries(file.path), current = await this.working(file.path)
    const head = state.head ? await this.historyFile(state.head, file.path) : null
    const mode = entries[0]?.mode ?? head?.mode ?? current.mode
    for (const value of [mode, head?.mode ?? mode]) if ((value & 0o170000) !== 0o100000) throw new Error('WORKBENCH_GIT_TEXT_FILE')
    const diff = await this.diff(file.path, request.side, state), text = restoreTextHunk(diff, request.hunk)
    const baseExists = request.side === 'worktree' ? !!file.stage : !!file.head
    const exists = request.side === 'staged' ? !!file.stage : current.text !== null
    await this.checkEdit(state)
    await this.applyText(file.path, exists ? diff.after : null, !text && !baseExists ? null : text, mode, request.side === 'staged')
  }

  private async stageHunk(request: Extract<GitRequest, { action: 'stageHunk' }>, state: GitState): Promise<void> {
    const file = state.changes.find(file => file.path === request.path)
    if (!file || file.worktree === file.stage) throw new Error('WORKBENCH_GIT_STALE')
    if (file.conflict) throw new Error('WORKBENCH_GIT_CONFLICT')
    const [entries, working, diff] = await Promise.all([this.indexEntries(file.path), this.working(file.path), this.diff(file.path, 'worktree', state)])
    const mode = entries[0]?.mode ?? working.mode
    if ((mode & 0o170000) !== 0o100000) throw new Error('WORKBENCH_GIT_TEXT_FILE')
    const text = stageTextHunk(diff, request.hunk)
    const staged = !text && working.text === null ? null : await this.stageHunkText(file.path, diff.before, text)
    await this.checkEdit(state)
    await this.applyText(file.path, file.stage ? diff.before : null, staged, mode, true)
  }

  private async stageHunkText(path: string, before: string, text: string): Promise<string> {
    const filtered = (await this.run(['hash-object', '--path', path, '--stdin'], { input: text })).stdout.toString('utf8').trim()
    const algorithm = filtered.length === 64 ? 'sha256' : 'sha1'
    const oid = (value: string) => createHash(algorithm).update(`blob ${Buffer.byteLength(value)}\0`).update(value).digest('hex')
    if (oid(text) === filtered) return text
    // 暂存区原文是 LF 时，仅有来自选中块的新行需要规范化。
    const normalized = text.replaceAll('\r\n', '\n')
    if (!before.includes('\r\n') && oid(normalized) === filtered) return normalized
    throw new Error('WORKBENCH_GIT_STAGE_FILTER')
  }

  private async resolveConflict(request: Extract<GitRequest, { action: 'resolveConflict' }>, state: GitState): Promise<void> {
    await this.conflict(request.path, state)
    if (request.text !== null && conflictBlocks(request.text).length) throw new Error('WORKBENCH_GIT_UNRESOLVED')
    const entries = await this.indexEntries(request.path), current = await this.working(request.path)
    const mode = entries.find(entry => entry.stage === 2)?.mode ?? entries.find(entry => entry.stage === 3)?.mode ?? current.mode
    const oid = request.text === null ? null : (await this.run(['hash-object', '-w', '--path', request.path, '--stdin'], { input: request.text, write: true })).stdout.toString('utf8').trim()
    await this.checkEdit(state)
    await this.applyText(request.path, current.text, request.text, mode)
    if (oid === null) await this.run(['update-index', '--force-remove', '--', request.path], { write: true })
    else await this.run(['update-index', '-z', '--index-info'], { input: `0 ${'0'.repeat(40)}\t${request.path}\0${(mode & 0o111 ? 0o100755 : 0o100644).toString(8)} ${oid}\t${request.path}\0`, write: true })
  }

  private async blob(ref: string, optional = false): Promise<Buffer> {
    return (await this.run(['show', '--no-textconv', ref], { optional, limit: MAX_FILE_BYTES })).stdout
  }

  async historyPage(head: string, offset: number): Promise<GitState['history']> {
    return (await this.text(['log', '-30', '--skip=' + offset, '-z', '--format=%H%n%an%n%at%n%B', head])).split('\0').filter(Boolean).map(record => {
      const [oid, author, timestamp, ...message] = record.split('\n')
      return { oid: oid!, author: author!, timestamp: Number(timestamp), message: message.join('\n') }
    })
  }

  async branchBases(ref: string, head: string): Promise<string[]> {
    return (await this.text(['merge-base', '--all', ref, head], true)).trim().split(/\s+/).filter(Boolean)
  }

  async commitFiles(oid: string, base?: string): Promise<string[]> {
    const parent = base || (await this.text(['rev-list', '--parents', '-n', '1', oid])).split(' ')[1]
    const args = parent ? [parent, oid] : ['--root', oid]
    const files = (await this.text(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', ...args])).split('\0').filter(Boolean)
    return files
  }

  async commitDiff(oid: string, file: string, base?: string): Promise<GitDiff> {
    const parent = base || (await this.text(['rev-list', '--parents', '-n', '1', oid])).split(' ')[1]
    return textDiff(file, parent ? await this.blob(`${parent}:${file}`, true) : Buffer.alloc(0), await this.blob(`${oid}:${file}`, true))
  }

  private async historyFile(oid: string, path: string) {
    const result = await this.run(['ls-tree', '-z', oid, '--', path])
    const entry = result.stdout.toString('utf8').split('\t')[0]!, [mode, type, id] = entry.split(' ')
    if (type !== 'blob') return null
    return { oid: id!, mode: Number.parseInt(mode!, 8), content: async () => (await this.run(['cat-file', 'blob', id!], { limit: MAX_FILE_BYTES })).stdout }
  }

  async withHistory<T>(query: (reader: HistoryReader) => Promise<T>): Promise<T> {
    let batch: GitObjectBatch | undefined
    const reader = batchedHistory(async (oid, type) => {
      if (!batch) {
        const { argv, env } = await this.command(['cat-file', '--batch'])
        const child = spawn(argv[0]!, argv.slice(1), { cwd: this.root, env, signal: this.signal, windowsHide: true })
        batch = new GitObjectBatch(child, this.signal, commandError)
      }
      try { return await batch.read(oid, type) }
      catch (error) {
        await batch.close(true)
        batch = undefined
        throw error
      }
    }, (oid, path) => this.historyFile(oid, path), async (parent, oid) =>
      (await this.run(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '--diff-filter=D', '-r', '-z', parent, oid, '--'])).stdout.toString('utf8').split('\0').filter(Boolean))
    try { return await query(reader) }
    finally { await batch?.close() }
  }

  async mutate(request: GitRequest, state: GitState): Promise<void> {
    const write = { write: true }
    switch (request.action) {
      case 'restoreHunk': await this.restoreHunk(request, state); return
      case 'stageHunk': await this.stageHunk(request, state); return
      case 'resolveConflict': await this.resolveConflict(request, state); return
      case 'init': await this.run(['init', '-b', request.branch], write); return
      case 'stage': await this.run(['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { ...write, input: request.paths.join('\0') + '\0' }); return
      case 'unstage': await this.run(state.head ? ['reset', '-q', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'] : ['rm', '--cached', '-f', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], { ...write, input: request.paths.join('\0') + '\0' }); return
      case 'commit':
        if (!state.merging && !state.changes.some(file => file.head !== file.stage)) throw new Error('WORKBENCH_GIT_EMPTY_COMMIT')
        if (state.changes.some(file => file.conflict)) throw new Error('WORKBENCH_GIT_CONFLICT')
        await this.run(['commit', '-F', '-'], { ...write, input: request.message, env: this.author(request.author) }); return
      case 'branch': await this.run(['branch', '--', request.branch], write); return
      case 'deleteBranch': await this.run(['branch', '-d', '--', request.branch], write); return
      case 'checkout':
        if (state.changes.length || state.merging) throw new Error('WORKBENCH_GIT_DIRTY')
        if (!state.branches.includes(request.branch)) throw new Error('WORKBENCH_GIT_BRANCH')
        await this.run(['checkout', request.branch, '--'], write); return
      case 'merge': {
        if (state.changes.length || state.merging) throw new Error('WORKBENCH_GIT_DIRTY')
        if (!state.branch || ![...state.branches, ...state.remoteBranches].includes(request.branch)) throw new Error('WORKBENCH_GIT_BRANCH')
        const ref = state.branches.includes(request.branch) ? `refs/heads/${request.branch}` : `refs/remotes/${request.branch}`
        const result = await this.run(['merge', '--no-edit', '--', ref], { ...write, env: this.author(request.author), optional: true })
        if (result.code && !await this.text(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], true)) throw commandError(result.stderr)
        return
      }
      case 'abortMerge':
        if (!state.merging) throw new Error('WORKBENCH_GIT_NO_MERGE')
        await this.run(['merge', '--abort'], write); return
      case 'remote':
        await this.run(state.remotes.some(item => item.remote === request.remote) ? ['remote', 'set-url', request.remote, remoteUrl(request.url, true)] : ['remote', 'add', request.remote, remoteUrl(request.url, true)], write); return
      case 'fetch': case 'pull': case 'push': {
        const remote = state.remotes.find(item => item.remote === request.remote)
        if (!remote?.url) throw new Error('WORKBENCH_GIT_URL')
        if (request.action === 'pull' && (state.changes.length || state.merging)) throw new Error('WORKBENCH_GIT_DIRTY')
        if (request.action !== 'fetch' && !state.branch) throw new Error('WORKBENCH_GIT_BRANCH')
        const env: NodeJS.ProcessEnv = {}
        if (request.auth) {
          if (!/^https?:/.test(remote.url)) throw new Error('WORKBENCH_GIT_AUTH_PROTOCOL')
          env.GIT_CONFIG_COUNT = '2'; env.GIT_CONFIG_KEY_0 = `http.${remote.url}.extraHeader`
          env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`${request.auth.username}:${request.auth.password}`).toString('base64')}`
          env.GIT_CONFIG_KEY_1 = 'http.followRedirects'; env.GIT_CONFIG_VALUE_1 = 'false'
        }
        const args = request.action === 'fetch' ? ['fetch', request.remote]
          : request.action === 'pull' ? ['pull', '--ff-only', request.remote, state.branch!]
          : ['push', request.remote, `refs/heads/${state.branch}:refs/heads/${state.branch}`]
        await this.run(args, { ...write, env }); return
      }
      default: throw new Error('WORKBENCH_GIT_REQUEST')
    }
  }

  private author(author: { name: string; email: string }): NodeJS.ProcessEnv {
    return { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email }
  }
}
