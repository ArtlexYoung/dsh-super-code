import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { validationRoot } from '../../validation-root.js'
import { GitRepository } from '../../../src/workbench/git/repository.js'
import { library } from '../../../src/workbench/git/library.js'

const exec = promisify(execFile)
const author = { name: 'Test Developer', email: 'developer@example.invalid' }
for (const backend of ['native', 'builtin'] as const) {
  test(`${backend}：按路径查找第 81 条提交，图片暂存和磁盘分别取值`, async t => {
    await fs.mkdir(validationRoot, { recursive: true })
    const dir = await fs.mkdtemp(join(validationRoot, 'git-pages-'))
    t.after(() => fs.rm(dir, { recursive: true, force: true }))
    await library.git.init({ fs, dir, defaultBranch: 'main' })
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4XcAAAAASUVORK5CYII=', 'base64')
    const write = async (filepath: string, value: Buffer) => {
      await fs.writeFile(join(dir, filepath), value)
      await library.git.add({ fs, dir, filepath })
    }
    await write('only-first.png', png)
    const oid = await library.git.commit({ fs, dir, message: 'origin picture', author })
    for (let i = 0; i < 80; i++) await library.git.commit({ fs, dir, message: 'later ' + i, author })
    const staged = Buffer.concat([png, Buffer.from('staged')]), disk = Buffer.concat([png, Buffer.from('disk')])
    await write('only-first.png', staged)
    await fs.writeFile(join(dir, 'only-first.png'), disk)
    const repo = new GitRepository(dir, backend === 'builtin' ? join(dir, 'absent-git') : 'git')
    const signal = new AbortController().signal
    const request = (input: unknown) => repo.execute(input, undefined, signal)
    const status = await request({ action: 'status' })
    assert.ok(status.kind === 'state')
    const { version } = status.state
    for (const options of [{ filter: 'origin picture' }, { filter: '', file: 'only-first.png' }]) {
      const result = await request({ action: 'historyPage', offset: 60, version, ...options })
      assert.ok(result.kind === 'historyPage')
      assert.deepEqual(result.rows.map(row => row.oid), [oid])
    }
    const deep = await request({ action: 'historyDiff', offset: 60, version, oid, path: 'only-first.png' })
    assert.ok(deep.kind === 'diff' && deep.diff.images?.after?.endsWith(png.toString('base64')))
    for (const [side, image] of [['staged', staged], ['total', disk]] as const) {
      const diff = await request({ action: 'diff', version, path: 'only-first.png', side })
      assert.ok(diff.kind === 'diff' && diff.diff.images?.after?.endsWith(image.toString('base64')))
    }
  })
  test(`${backend}：真实仓库的分支、文件对比、合并冲突、解决和取消`, async t => {
    await fs.mkdir(validationRoot, { recursive: true })
    const root = await fs.mkdtemp(join(validationRoot, `git-${backend}-`))
    t.after(() => fs.rm(root, { recursive: true, force: true }))
    const repo = new GitRepository(root, backend === 'builtin' ? join(root, 'absent-git') : 'git')
    const signal = new AbortController().signal
    const request = (input: unknown) => repo.execute(input, undefined, signal)
    const state = async () => { const result = await request({ action: 'status' }); assert.equal(result.kind, 'state'); if (result.kind !== 'state') throw new Error('state'); return result.state }
    const act = async (input: object) => request({ ...input, version: (await state()).version })
    const commit = async (message: string) => {
      const files = (await state()).changes.map(file => file.path)
      await act({ action: 'stage', paths: files })
      await act({ action: 'commit', message, author })
      assert.equal((await state()).changes.length, 0)
    }
    assert.equal((await state()).backend, backend)
    await request({ action: 'init', branch: 'main' })
    await fs.writeFile(join(root, '中文 文件.ts'), 'export const value = 1;\n')
    await fs.writeFile(join(root, 'a.txt'), 'base\n')
    await commit('base')
    await fs.writeFile(join(root, 'a.txt'), 'edited\n')
    const beforeIndex = await state()
    const indexDirectory = join(root, '.dsh-super-code/index')
    await fs.mkdir(join(indexDirectory, 'index.tmpdir'), { recursive: true })
    await fs.writeFile(join(indexDirectory, 'index.tmpdir/index.tmp'), 'temporary index')
    assert.deepEqual((await state()).changes.map(file => file.path), ['a.txt'])
    await fs.rename(join(indexDirectory, 'index.tmpdir/index.tmp'), join(indexDirectory, 'workbench-v3.json'))
    const afterIndex = await request({ action: 'diff', path: 'a.txt', side: 'worktree', version: beforeIndex.version })
    assert.equal(afterIndex.kind === 'diff' && afterIndex.diff.after, 'edited\n')
    await fs.writeFile(join(root, '.dsh-super-code/notes.md'), 'project notes')
    assert.deepEqual((await state()).changes.map(file => file.path).sort(), ['.dsh-super-code/notes.md', 'a.txt'])
    await fs.unlink(join(root, '.dsh-super-code/notes.md'))
    const cachePath = '.dsh-super-code/index/workbench-v3.json'
    await exec('git', ['-C', root, 'add', '--', cachePath])
    assert.deepEqual((await state()).changes.map(file => file.path).sort(), [cachePath, 'a.txt'])
    await act({ action: 'unstage', paths: [cachePath] })
    await fs.writeFile(join(root, 'a.txt'), 'base\n')
    await fs.rm(indexDirectory, { recursive: true })
    const base = (await state()).head!
    const files = await act({ action: 'commitFiles', oid: base })
    assert.deepEqual(files.kind === 'commitFiles' && files.files, ['a.txt', '中文 文件.ts'])
    const diff = await act({ action: 'historyDiff', oid: base, path: '中文 文件.ts' })
    assert.equal(diff.kind === 'diff' && diff.diff.before, '')
    assert.equal(diff.kind === 'diff' && diff.diff.after, 'export const value = 1;\n')
    await act({ action: 'branch', branch: 'feature' })
    await act({ action: 'checkout', branch: 'feature' })
    assert.equal((await state()).branch, 'feature')
    await fs.writeFile(join(root, 'new.txt'), 'new\n')
    await commit('feature')
    await act({ action: 'checkout', branch: 'main' })
    await fs.writeFile(join(root, 'main.txt'), 'main\n')
    await commit('main')
    const comparison = await act({ action: 'branchDiff', branch: 'feature' })
    assert.deepEqual(comparison.kind === 'commitFiles' && comparison.files, ['main.txt'])
    if (comparison.kind !== 'commitFiles') throw new Error('Missing branch comparison')
    assert.equal(comparison.base, base)
    const branchFile = await act({ action: 'branchDiff', branch: 'feature', base, path: 'main.txt' })
    assert.equal(branchFile.kind === 'diff' && branchFile.diff.after, 'main\n')
    await act({ action: 'merge', branch: 'feature', author })
    assert.equal(await fs.readFile(join(root, 'new.txt'), 'utf8'), 'new\n')
    assert.equal((await state()).changes.length, 0)
    const merged = await library.git.readCommit({ fs, dir: root, oid: (await state()).head! })
    assert.equal(merged.commit.parent.length, 2)
    const mergeState = await state()
    const mergedFiles = await request({ action: 'commitFiles', oid: mergeState.head, version: mergeState.version })
    assert.deepEqual(mergedFiles.kind === 'commitFiles' && mergedFiles.files, ['new.txt'])
    const history = (path: string, version = mergeState.version) => ({ action: 'historyDiff', oid: mergeState.head, path, version })
    await assert.rejects(request(history('main.txt')), /WORKBENCH_GIT_PATH/)
    const stopped = new AbortController()
    stopped.abort()
    await assert.rejects(repo.execute(history('new.txt'), undefined, stopped.signal), { name: 'AbortError' })
    await fs.writeFile(join(root, 'main.txt'), 'external worktree change\n')
    await assert.rejects(request(history('new.txt')), /WORKBENCH_GIT_STALE/)
    const mergeDiff = await request(history('new.txt', (await state()).version))
    assert.equal(mergeDiff.kind === 'diff' && mergeDiff.diff.after, 'new\n')
    await fs.writeFile(join(root, 'main.txt'), 'main\n')
    await act({ action: 'deleteBranch', branch: 'feature' })
    assert.deepEqual((await state()).branches, ['main'])

    await act({ action: 'branch', branch: 'conflict' })
    await act({ action: 'checkout', branch: 'conflict' })
    await fs.writeFile(join(root, 'a.txt'), 'theirs\n')
    await commit('theirs')
    const theirs = (await state()).head!
    await act({ action: 'checkout', branch: 'main' })
    await fs.writeFile(join(root, 'a.txt'), 'ours\n')
    await commit('ours')
    const ours = (await state()).head!
    await assert.rejects(act({ action: 'deleteBranch', branch: 'conflict' }), /WORKBENCH_GIT_BRANCH_UNMERGED/)
    await act({ action: 'merge', branch: 'conflict', author })
    assert.equal((await state()).merging, true)
    assert.equal((await state()).changes.find(file => file.path === 'a.txt')?.conflict, true)
    assert.match(await fs.readFile(join(root, 'a.txt'), 'utf8'), /<<<<<<< /)
    const conflicted = await act({ action: 'conflict', path: 'a.txt' })
    assert.equal(conflicted.kind === 'conflict' && conflicted.conflict.base, 'base\n')
    const conflictDiff = await act({ action: 'diff', path: 'a.txt', side: 'worktree' })
    assert.equal(conflictDiff.kind === 'diff' && conflictDiff.diff.before, 'ours\n')
    assert.match(conflictDiff.kind === 'diff' ? conflictDiff.diff.after : '', /<<<<<<< /)
    await assert.rejects(act({ action: 'commit', message: 'unresolved', author }), /WORKBENCH_GIT_CONFLICT/)
    const beforeStatus = await fs.readFile(join(root, '.git/index'))
    await state()
    assert.deepEqual(await fs.readFile(join(root, '.git/index')), beforeStatus)
    await act({ action: 'abortMerge' })
    assert.equal(await fs.readFile(join(root, 'a.txt'), 'utf8'), 'ours\n')
    assert.equal((await state()).changes.length, 0)
    assert.equal((await state()).merging, false)
    await act({ action: 'merge', branch: 'conflict', author })
    await fs.writeFile(join(root, 'a.txt'), 'resolved\n')
    await act({ action: 'stage', paths: ['a.txt'] })
    assert.equal((await state()).changes.some(file => file.conflict), false)
    await act({ action: 'commit', message: 'resolve', author })
    const result = await library.git.readCommit({ fs, dir: root, oid: (await state()).head! })
    assert.deepEqual(result.commit.parent, [ours, theirs])
    assert.equal((await state()).merging, false)
    assert.equal((await state()).changes.length, 0)
    // 另一种实现独立读取最终状态，不能只相信面板的返回值。
    assert.equal((await exec('git', ['-C', root, 'status', '--porcelain'])).stdout, '')
  })
}

test('原生 Git 钩子失败时不改用内置引擎重放提交', async t => {
  await fs.mkdir(validationRoot, { recursive: true })
  const root = await fs.mkdtemp(join(validationRoot, 'git-hook-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const repo = new GitRepository(root)
  const request = (input: unknown) => repo.execute(input, undefined, new AbortController().signal)
  const state = async () => { const result = await request({ action: 'status' }); if (result.kind !== 'state') throw new Error('state'); return result.state }
  await request({ action: 'init', branch: 'main' })
  await fs.writeFile(join(root, 'a'), 'a')
  await request({ action: 'stage', paths: ['a'], version: (await state()).version })
  await fs.writeFile(join(root, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  await assert.rejects(request({ action: 'commit', message: 'blocked', author, version: (await state()).version }), /WORKBENCH_GIT_NATIVE/)
  assert.equal((await state()).head, null)
  assert.equal((await state()).backend, 'native')
})
