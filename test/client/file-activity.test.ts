import test from 'node:test'
import assert from 'node:assert/strict'
import { createFileActivitySelector } from '../../builtin/sidebar/file-activity.js'

type Change = { path: string; seq: number }
function catalog(cwd: string | undefined, files: Change[], legacy = false) {
  const main = { id: 'main', cwd, projectionValues: { workingDirectory: '/temporary/shell/subdirectory' } }
  const other = { id: 'other', cwd: '/elsewhere', projectionValues: { superCodeFeedback: { files } } }
  const byId = { main, other }
  if (legacy) return { current:'other', byId, projectionsBySession: { main:{ values:main.projectionValues }, other:{ values:other.projectionValues } } }
  return { current:'other', byId, subagentsByParent:{} }
}

for (const legacy of [false, true]) test('其他会话只按最近一次相关文件更新 Git，兼容' + (legacy ? '独立投影' : '会话内投影'), () => {
  const select = createFileActivitySelector('main')
  const revision = (...files: Change[]) => select(catalog('/repo/', files, legacy))
  const outside = { path:'/repo-other/README.md', seq:1 }
  const inside = { path:'/repo/docs/使用.md', seq:2 }
  assert.equal(revision(), revision(outside))
  assert.notEqual(revision(outside), revision(inside, outside))
  assert.equal(revision(inside), revision(inside, { ...outside, seq:3 }))
  assert.notEqual(revision(inside), revision({ ...inside, seq:4 }))
  assert.notEqual(revision(), revision({ path:'unknown.txt', seq:5 }))
})

test('Windows 盘符和共享目录忽略大小写并区分目录边界', () => {
  const select = createFileActivitySelector('main')
  for (const [root, inside, outside] of [
    ['C:\\Code\\Repo', 'c:/code/REPO/File.md', 'C:\\Code\\Repo2\\File.md'],
    ['C:\\', 'c:\\a', 'D:\\a'],
    ['\\\\Server\\Share\\Repo\\', '//server/share/repo/src/index.ts', '\\\\Server\\Share2\\Repo\\a.ts'],
  ]) {
    const initial = select(catalog(root, []))
    assert.equal(select(catalog(root, [{ path:outside, seq:1 }])), initial)
    assert.notEqual(select(catalog(root, [{ path:inside, seq:2 }])), initial)
  }
})

test('工作区切换后重新判断已有文件，根目录不明时不能拿命令行当前目录排除文件', () => {
  const select = createFileActivitySelector('main')
  const files = [{ path:'/repo/src/a.ts', seq:1 }]
  for (const cwd of ['/elsewhere', '/repo', '/', undefined, 'relative', '/projects/link/../repo']) {
    const unchanged = select(catalog(cwd, [])) === select(catalog(cwd, files))
    assert.equal(unchanged, cwd === '/elsewhere', String(cwd))
  }
  assert.notEqual(select(catalog('/repo', [])), select(catalog('/another', [])))
})

test('主会话或子 Agent 的终端结束时仍会刷新，循环目录不会重复遍历', () => {
  const select = createFileActivitySelector('main')
  const revision = (status: string, tool = 'bash') => select({
    byId: { main:{ cwd:'/repo' }, child:{ projectionValues:{ superCodeFeedback:{ activities:[{ seq:2, tool, status }] } } } },
    subagentsByParent: { main:{ entries:[{ id:'child' }] }, child:{ entries:[{ id:'main' }] } },
  })
  assert.notEqual(revision('running'), revision('succeeded'))
  assert.notEqual(revision('succeeded'), revision('failed'))
  assert.notEqual(revision('running', 'pwsh'), revision('succeeded', 'pwsh'))
  assert.equal(revision('running', 'remote_bash'), revision('succeeded', 'remote_bash'))
})

test('重复读取相同会话和投影时只扫描一次，替换投影或切换当前会话后重新判断', () => {
  for (const legacy of [false, true]) {
    const select = createFileActivitySelector()
    const initial = catalog('/repo', [], legacy)
    let scans = 0
    const observe = <T extends object>(values: T) => new Proxy(values, {
      ownKeys(target) { scans++; return Reflect.ownKeys(target) },
    })
    const snapshot = { ...initial, current: 'main', ...('projectionsBySession' in initial && initial.projectionsBySession
      ? { projectionsBySession: observe(initial.projectionsBySession) }
      : { byId: observe(initial.byId) }) }
    const first = select(snapshot)
    assert.equal(select({ ...snapshot, phase: 'ready' }), first)
    assert.equal(scans, 1)
    assert.notEqual(select({ ...snapshot, current: 'other' }), first)
    assert.notEqual(select({ ...catalog('/repo', [{ path:'/repo/src/app.ts', seq:4 }], legacy), current:'main' }), first)
  }
})
