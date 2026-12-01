import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { GitRepository } from '../../../src/workbench/git/repository.js'
import { library } from '../../../src/workbench/git/library.js'
import { validationRoot } from '../../validation-root.js'

test('内置 Git 整批取消暂存只发布完整索引，保留未选中的暂存项和工作区内容', async t => {
  await fs.mkdir(validationRoot, { recursive: true })
  const root = await fs.mkdtemp(join(validationRoot, 'git-unstage-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const git = (args: string[], input?: string) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', input })
  git(['init', '-q', '-b', 'main'])
  await fs.mkdir(join(root, 'nested'))
  await fs.writeFile(join(root, 'nested/script'), '#!/bin/sh\n', { mode: 0o755 })
  await fs.writeFile(join(root, 'retained'), 'initial\n')
  await fs.writeFile(join(root, 'conflict'), 'base\n')
  const author = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid']
  git(['add', '.'])
  git([...author, 'commit', '-qm', 'baseline'])
  const base = git(['rev-parse', 'HEAD']).trim()
  git([...author, 'commit', '--allow-empty', '-qm', 'next'])
  const next = git(['rev-parse', 'HEAD']).trim()
  await fs.unlink(join(root, 'nested/script'))
  await fs.writeFile(join(root, 'retained'), 'staged\n')
  await fs.writeFile(join(root, 'new'), 'staged\n')
  git(['add', '-A'])
  const blob = git(['rev-parse', 'HEAD:conflict']).trim()
  git(['update-index', '--index-info'], `0 ${'0'.repeat(40)}\tconflict\n100644 ${blob} 1\tconflict\n100644 ${blob} 2\tconflict\n`)
  await fs.writeFile(join(root, 'new'), 'working copy\n')
  const retained = git(['ls-files', '--stage', '--', 'retained', 'conflict'])
  const index = join(root, '.git/index'), lock = index + '.lock'
  await fs.chmod(index, 0o600)
  const original = await fs.readFile(index)
  const repo = new GitRepository(root, join(root, 'missing-git'))
  const signal = new AbortController().signal
  const status = await repo.execute({ action: 'status' }, undefined, signal)
  assert.equal(status.kind, 'state')
  const request = { action: 'unstage', paths: ['new', 'nested/script'], version: status.state.version }
  const execute = (operationSignal = signal) => repo.execute(request, undefined, operationSignal)

  await fs.writeFile(lock, 'external writer')
  await assert.rejects(execute(), /WORKBENCH_GIT_BUSY/)
  assert.equal(await fs.readFile(lock, 'utf8'), 'external writer')
  await fs.unlink(lock)
  await assert.rejects(repo.execute({ ...request, version: 'a'.repeat(64) }, undefined, signal), /WORKBENCH_GIT_STALE/)
  assert.deepEqual(await fs.readFile(index), original)

  const indexStat = library.FileSystem.prototype.lstat
  const cancel = new AbortController()
  let fullWrite = 0
  let afterWrite: (() => void) | undefined = () => cancel.abort(new Error('cancel after preparing the index'))
  t.mock.method(library.FileSystem.prototype, 'lstat', async function (this: InstanceType<typeof library.FileSystem>, filename: string) {
    const stats = await indexStat.call(this, filename)
    if (filename !== index || !(await fs.stat(lock)).size) return stats
    fullWrite++
    afterWrite?.()
    return stats
  })
  await assert.rejects(execute(cancel.signal), /cancel after preparing the index/)
  assert.deepEqual(await fs.readFile(index), original)
  await assert.rejects(fs.lstat(lock), { code: 'ENOENT' })

  afterWrite = () => { throw new Error('failed after preparing the index') }
  await assert.rejects(execute(), /failed after preparing the index/)
  assert.deepEqual(await fs.readFile(index), original)
  await assert.rejects(fs.lstat(lock), { code: 'ENOENT' })

  afterWrite = () => git(['update-ref', 'HEAD', base])
  await assert.rejects(execute(), /WORKBENCH_GIT_STALE/)
  assert.deepEqual(await fs.readFile(index), original)
  await assert.rejects(fs.lstat(lock), { code: 'ENOENT' })
  git(['update-ref', 'HEAD', next])

  afterWrite = undefined
  const [batch, queued] = await Promise.allSettled([execute(), execute()])
  assert.equal(batch.status, 'fulfilled')
  assert.equal(queued.status, 'rejected')
  assert.match(String(queued.reason), /WORKBENCH_GIT_STALE/)
  assert.equal(fullWrite, 4)
  assert.equal(git(['ls-files', '--stage', '--', 'retained', 'conflict']), retained)
  assert.equal(git(['ls-files', '--stage', '--', 'nested/script']), `100755 ${git(['rev-parse', 'HEAD:nested/script']).trim()} 0\tnested/script\n`)
  assert.equal(git(['ls-files', '--stage', '--', 'new']), '')
  assert.equal((await fs.stat(index)).mode & 0o777, 0o600)
  assert.equal(await fs.readFile(join(root, 'new'), 'utf8'), 'working copy\n')
  await assert.rejects(fs.lstat(join(root, 'nested/script')), { code: 'ENOENT' })
  await assert.rejects(fs.lstat(lock), { code: 'ENOENT' })
})

test('内置 Git 取消暂存可为选中的路径重建缺失的索引', async t => {
  await fs.mkdir(validationRoot, { recursive: true })
  const root = await fs.mkdtemp(join(validationRoot, 'git-missing-index-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  await fs.writeFile(join(root, 'first'), 'first\n')
  await fs.writeFile(join(root, 'second'), 'second\n')
  git('add', '.')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'baseline')
  await fs.unlink(join(root, '.git/index'))
  const repo = new GitRepository(root, join(root, 'missing-git'))
  const signal = new AbortController().signal
  const status = await repo.execute({ action: 'status' }, undefined, signal)
  assert.equal(status.kind, 'state')
  await repo.execute({ action: 'unstage', paths: ['first'], version: status.state.version }, undefined, signal)
  assert.equal(git('ls-files'), 'first\n')
  assert.equal(await fs.readFile(join(root, 'second'), 'utf8'), 'second\n')
})
