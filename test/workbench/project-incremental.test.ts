import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import { WorkbenchFiles } from '../../src/workbench/files.js'
import type { ProjectSnapshotEvent } from '../../src/workbench/files.js'
import type { WatchProject } from '../../src/workbench/project-directories.js'
import { watchProject } from '../../src/workbench/project-directories.js'
import { INDEX_DIRECTORY, INDEX_PARTITIONS, PARTITION_BYTES } from '../../src/workbench/project-index.js'
import { searchProject } from '../../src/workbench/search.js'
import { readingFixture } from './reading/fixture.js'

function snapshotOf(events: ProjectSnapshotEvent[]) {
  const final = events.at(-1)
  assert.equal(final?.kind, 'done')
  return {
    revision: final.revision, reset: final.reset,
    changes: events.flatMap(event => event.kind === 'files' ? event.files : []),
    removed: events.flatMap(event => event.kind === 'removed' ? event.paths : []),
  }
}

test('同目录跨会话复用元数据，只重新枚举通知命中的目录；监听失效后完整核对', { timeout: 6000 }, async t => {
  const { root, ctx } = await readingFixture(t)
  for (const dirname of ['main', 'main/nested', 'other']) await mkdir(join(root, dirname))
  await writeFile(join(root, 'main/nested/code.ts'), 'export const code = 1')
  await writeFile(join(root, 'main/top.ts'), 'export const top = 1')
  await writeFile(join(root, 'other/keep.ts'), 'export const keep = 1')
  let changed!: Parameters<WatchProject>[1], failed!: () => void, closes = 0, watches = 0
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }), (_, change, fail) => {
    changed = change; failed = fail; watches++
    return () => { closes++ }
  })
  t.after(() => files.dispose())
  const lists: string[] = [], list = ctx.fs.listDir.bind(ctx.fs)
  ctx.fs.listDir = async (...args) => { lists.push(relative(root, ctx.fs.processPath(args[0]))); return list(...args) }
  const active = new AbortController()
  const stream = files.projectChanges('one', active.signal)
  assert.deepEqual((await stream.next()).value, { kind: 'ready', watching: true })
  const snapshot = async (session: string, revision?: string, force = false) =>
    snapshotOf(await Array.fromAsync(files.projectSnapshot(session, revision, force, active.signal)))

  const initial = await snapshot('one')
  assert.equal(initial.reset, true)
  assert.deepEqual(initial.changes.map(file => file.path).sort(), ['main/nested/code.ts', 'main/top.ts', 'other/keep.ts'])
  assert.deepEqual(lists.splice(0).sort(), ['', 'main', 'main/nested', 'other'])
  assert.equal(watches, 1)

  assert.deepEqual((await snapshot('two')).changes, initial.changes)
  assert.deepEqual(await snapshot('one', initial.revision), { revision: initial.revision, reset: false, changes: [], removed: [] })
  await files.list('two', '', active.signal)
  assert.deepEqual(lists, [])

  await writeFile(join(root, 'main/nested/code.ts'), 'export const code = 200')
  changed(join('main', 'nested', 'code.ts'))
  const notification = stream.next()
  assert.deepEqual((await notification).value, { kind: 'invalidate', watching: true, names: [] })
  const modified = await snapshot('one', initial.revision)
  assert.deepEqual(modified.changes.map(file => file.path), ['main/nested/code.ts'])
  assert.deepEqual(lists.splice(0), [join('main', 'nested')])

  await rename(join(root, 'main', 'nested'), join(root, 'main', 'renamed'))
  changed(join('main', 'nested'), true); changed(join('main', 'renamed'), true)
  const moved = await snapshot('one', modified.revision)
  assert.deepEqual(moved.removed, ['main/nested/code.ts'])
  assert.deepEqual(moved.changes.map(file => file.path), ['main/renamed/code.ts'])
  assert.deepEqual(lists.splice(0).sort(), ['main', join('main', 'renamed')])

  await rm(join(root, 'other', 'keep.ts'))
  changed(undefined)
  const reconciled = await snapshot('one', moved.revision)
  assert.deepEqual(reconciled.removed, ['other/keep.ts'])
  assert.deepEqual(lists.splice(0).sort(), ['', 'main', join('main', 'renamed'), 'other'])

  await writeFile(join(root, 'other', 'fresh.ts'), 'export const fresh = true')
  failed()
  const fallback = await snapshot('one', reconciled.revision)
  assert.deepEqual(fallback.changes.map(file => file.path), ['other/fresh.ts'])
  assert.deepEqual(lists.splice(0).sort(), ['', 'main', join('main', 'renamed'), 'other'])
  assert.equal(closes, 1)
  assert.equal(watches, 1)
  active.abort()
  assert.equal((await stream.next()).done, true)
})

test('真实系统监听能捕获在工作台之外写入的文件', { timeout: 8000 }, async t => {
  const { root, ctx } = await readingFixture(t)
  const file = join(root, 'code.ts'), active = new AbortController()
  await writeFile(file, 'export const value = 1')
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }), watchProject)
  t.after(() => { active.abort(); files.dispose() })
  const stream = files.projectChanges('watch', active.signal)
  const ready = (await stream.next()).value
  if (ready?.kind !== 'ready' || !ready.watching) { t.skip('当前文件系统不支持监听'); return }
  const before = snapshotOf(await Array.fromAsync(files.projectSnapshot('watch', undefined, false, active.signal)))
  const invalidated = stream.next()
  await writeFile(file, 'export const value = 234')
  const change = (await invalidated).value
  assert.ok(change?.kind === 'invalidate' && change.watching)
  // Some native watchers report writeFile as a rename, even when the path stays put.
  assert.ok(change.names?.every(path => path === 'code.ts'))
  const after = snapshotOf(await Array.fromAsync(files.projectSnapshot('watch', before.revision, false, active.signal)))
  assert.deepEqual(after.changes.map(file => file.path), ['code.ts'])
  assert.notEqual(after.changes[0]?.version, before.changes[0]?.version)
  await stream.return(undefined)
})

test('项目内容搜索复用索引用过的目录，外部变更后只重读受影响的目录', async t => {
  const { root, ctx } = await readingFixture(t)
  await mkdir(join(root, 'code')); await mkdir(join(root, 'notes'))
  await writeFile(join(root, 'code/main.ts'), 'export const value = 1')
  await writeFile(join(root, 'notes/readme.txt'), 'fresh-result')
  let changed!: Parameters<WatchProject>[1], failed!: Parameters<WatchProject>[2]
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }), (_, change, fail) => {
    changed = change; failed = fail; return () => {}
  })
  t.after(() => files.dispose())
  const directories: string[] = [], listDir = ctx.fs.listDir.bind(ctx.fs)
  ctx.fs.listDir = async (...args) => { directories.push(relative(root, ctx.fs.processPath(args[0]))); return listDir(...args) }
  const signal = new AbortController().signal
  const search = async (query: string) => {
    const result = await Array.fromAsync(searchProject(ctx.fs, files, { cwd: root }, 'demo', { search: query, replace: '', caseSensitive: true }, signal))
    return result.flatMap(event => event.kind === 'file' ? [event.path] : [])
  }

  await files.project('demo', signal)
  assert.deepEqual(directories.splice(0).sort(), ['', 'code', 'notes'])
  assert.deepEqual(await search('fresh-result'), ['notes/readme.txt'])
  assert.deepEqual(directories.splice(0), [])

  await writeFile(join(root, 'code/main.ts'), 'export const marker = "fresh-result"')
  changed(join('code', 'main.ts'))
  assert.deepEqual((await search('fresh-result')).sort(), ['code/main.ts', 'notes/readme.txt'])
  assert.deepEqual(directories.splice(0), ['code'])

  failed()
  await rm(join(root, 'notes/readme.txt'))
  assert.deepEqual(await search('fresh-result'), ['code/main.ts'])
  assert.ok(directories.includes('notes'))
})

test('大项目冷启复用索引，修改一个文件只写变更记录', { timeout: 50_000 }, async t => {
  const { root, ctx } = await readingFixture(t)
  const active = new AbortController().signal, paths: string[] = []
  const folders = 48, filesInFolder = 48
  for (let folder = 0; folder < folders; folder++) {
    const directory = `folder-${folder}`
    await mkdir(join(root, directory))
    const group = Array.from({ length: filesInFolder }, (_, i) => `${directory}/source-${i}.ts`)
    paths.push(...group)
    await Promise.all(group.map(path => writeFile(join(root, path), 'export const source = 1')))
  }
  const writes: { name: string; bytes: number }[] = [], write = ctx.fs.writeText.bind(ctx.fs)
  ctx.fs.writeText = async (...args) => {
    writes.push({ name: basename(ctx.fs.processPath(args[0])), bytes: Buffer.byteLength(args[1]) })
    return write(...args)
  }
  const boot = () => new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const files = boot(), before = snapshotOf(await Array.fromAsync(files.projectSnapshot('large', undefined, false, active)))
  assert.equal(before.changes.length, paths.length)
  const symbols = Array.from({ length: 100 }, (_, offset) => ({
    name: `${'symbol_with_representative_name_'.repeat(2)}${offset}`, offset, line: offset, character: 0, kind: 'variable',
  }))
  const entries = before.changes.map(({ path, version }) => ({
    path, version, filter: Array(64).fill(123456789), key: 'ts:' + '1'.repeat(64), symbols,
  }))
  for (let i = 0; i < entries.length; i += 100) await files.storeIndex('large', entries.slice(i, i + 100), active, 'defer')
  assert.deepEqual(await files.storeIndex('large', [], active), { persisted: true })
  assert.equal(writes.length, INDEX_PARTITIONS)
  assert.ok(writes.reduce((sum, file) => sum + file.bytes, 0) > 16 * 1024 ** 2)
  assert.ok(writes.every(file => file.name.startsWith('workbench-v4-') && file.bytes < PARTITION_BYTES))
  writes.length = 0

  const cold = boot(), listing = await cold.project('large', active)
  assert.equal(Object.keys(listing.cached ?? {}).length, paths.length)
  assert.deepEqual(writes, [])
  const changed = paths[0]!
  await writeFile(join(root, changed), 'export const source = 200')
  const updated = await cold.read('large', changed, active)
  assert.deepEqual(await cold.storeIndex('large', [{ path: changed, version: updated.version, filter: Array(64).fill(0),
    key: 'ts:' + '2'.repeat(64), symbols: [] }], active), { persisted: true })
  assert.equal(writes.length, 1)
  t.diagnostic(`单文件索引更新写入 ${writes[0]!.bytes} 字节`)
  assert.ok(writes[0]!.bytes < 2048)
  const reopened = await boot().project('large', active)
  assert.deepEqual(reopened.cached?.[changed]?.symbols, [])
  assert.equal(Object.keys(reopened.cached ?? {}).length, paths.length)
  assert(!Object.keys(reopened.cached ?? {}).some(path => path.startsWith(INDEX_DIRECTORY)))
})
