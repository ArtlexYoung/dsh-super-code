import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjectSnapshots } from '../../../../builtin/workbench/analysis/project-snapshot.js'

const signal = new AbortController().signal

function fixture() {
  const requests: (string | undefined)[] = []
  const api = {
    async *projectSnapshot({ revision }: { revision?: string }) {
      requests.push(revision)
      if (!revision) yield { kind: 'files', files: [{ path: 'main.ts', version: 'v1' }] }
      yield { kind: 'done', reset: !revision, revision: 'r1' }
    },
  }
  const files = new Map<string, { key: string }>()
  const snapshots = createProjectSnapshots(api, { files, clear: () => files.clear() })
  return { snapshots, files, requests }
}

test('目录版本相同也只在上一次索引完成后采用增量，切换项目后丢弃旧版本', async () => {
  const { snapshots, requests } = fixture()
  const first = await snapshots.read(false, signal)
  first.complete()
  const interrupted = await snapshots.read(false, signal)
  assert.deepEqual([...interrupted.delta.changed], [])
  const retry = await snapshots.read(false, signal)
  interrupted.complete()
  assert.equal(retry.delta, undefined)
  assert.deepEqual([...retry.versions.keys()], ['main.ts'])
  assert.equal((await snapshots.read(false, signal)).delta, undefined)
  snapshots.clear()
  await snapshots.read(false, signal)
  assert.deepEqual(requests, [undefined, 'r1', 'r1', 'r1', undefined])
})

test('只有文件版本、编码和符号都匹配时才跳过读取，未保存的正文优先', async () => {
  const { snapshots, files } = fixture()
  const listing = await snapshots.read(false, signal)
  const path = 'main.ts', opened = { version: 'v1', encoding: 'utf8' }
  files.set(path, { key: 'old' })
  listing.remember(path, 'v1', 'old')
  assert.equal(listing.source(path), 'indexed')
  assert.equal(listing.source(path, opened), 'indexed')
  assert.equal(listing.source(path, { ...opened, dirty: true }), 'buffer')
  assert.equal(listing.source(path, { ...opened, encoding: 'gbk' }), 'buffer')
  assert.equal(listing.source(path, { ...opened, version: 'v2' }), 'disk')
  files.set(path, { key: 'other' })
  assert.equal(listing.source(path), 'disk')
  files.set(path, { key: 'old' })
  listing.forget(path)
  assert.equal(listing.source(path), 'disk')
})

test('最多保留两个暂时关闭的项目，重新打开的项目不参与淘汰', async t => {
  const views = Array.from({ length: 4 }, () => fixture())
  t.after(() => views.forEach(view => view.snapshots.clear()))
  for (const { snapshots, files } of views) {
    const listing = await snapshots.read(false, signal)
    listing.complete()
    files.set('main.ts', { key: 'retained' })
  }
  views[0].snapshots.detach()
  views[1].snapshots.detach()
  views[0].snapshots.attach()
  views[2].snapshots.detach()
  views[3].snapshots.detach()
  assert.deepEqual(views.map(view => view.files.size), [1, 0, 1, 1])
  await views[1].snapshots.read(false, signal)
  assert.deepEqual(views[1].requests, [undefined, undefined])
})

test('旧宿主没有缓存的同名文件仍从磁盘读取', async () => {
  const snapshots = createProjectSnapshots({ project: async () => ({ files: ['constructor'], cached: {} }) }, {})
  const listing = await snapshots.read(false, signal)
  assert.equal(listing.source('constructor'), 'disk')
})
