import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

type Cleanup = () => void
type Subscribe = (notify: Cleanup) => Cleanup
type Workbench = { documents?: unknown; changes: { snapshot(): { state: { changes: unknown[] } } } }
type Panel = { props: { workbench: Workbench }; type: (props: object) => unknown }
type Contribution = { id: string; inject(id: string): { workbench: Workbench } }
const bundle = build({ entryPoints: [new URL('../../../../builtin/workbench/index.jsx', import.meta.url).pathname],
  bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', loader: { '.css': 'text', '.woff2': 'dataurl' } })

async function fixture() {
  const result = await bundle
  const require = createRequire(import.meta.url), cleanups: Cleanup[] = [], effects: (() => Cleanup | void)[] = []
  const react = {
    ...require('react'), useId: () => 'changes', useMemo: (read: Cleanup) => read(), useCallback: (callback: Cleanup) => callback,
    useRef: (current: unknown) => ({ current }), useState: (value: unknown) => [value, () => {}], useDeferredValue: (value: unknown) => value,
    useSyncExternalStore(subscribe: Subscribe, snapshot: () => unknown) { cleanups.push(subscribe(() => {})); return snapshot() },
    useEffect: (run: () => Cleanup | void) => effects.push(run),
  }
  const focus = new Set<Cleanup>(), recovery = new Set<Cleanup>()
  const module = { exports: {} as { apply(ctx: object, options: object): { Changes(props: object): Panel } } }
  runInNewContext(result.outputFiles[0].text, {
    module, exports: module.exports, require: (id: string) => id === 'react' ? react : require(id),
    localStorage: { getItem: () => null }, setTimeout, clearTimeout, queueMicrotask, AbortController, DOMException, TextEncoder, TextDecoder,
    window: { addEventListener(name: string, run: Cleanup) { if (name === 'focus') focus.add(run) },
      removeEventListener(name: string, run: Cleanup) { if (name === 'focus') focus.delete(run) } },
    document: { addEventListener(name: string, run: Cleanup) { if (name === 'visibilitychange') recovery.add(run) },
      removeEventListener(name: string, run: Cleanup) { if (name === 'visibilitychange') recovery.delete(run) },
      createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} } },
  })
  let view: Contribution
  const { Changes } = module.exports.apply({
    effect(run: () => Cleanup) { cleanups.push(run()) },
    inject(names: string[], run: (ctx: object) => void) { if (names.includes('remote.superCodeWorkbench')) run(this) },
    locale: { register: () => () => {}, bind: () => (key: string) => key }, remote: { superCodeWorkbench: {} },
    sidebarRightTabs: { register: () => () => {} }, slots: {
      inject(name: string, run: () => Cleanup) { if (name === 'conversation.view') cleanups.push(run()) },
      register(entry: Contribution) { view = entry; return () => {} },
    },
  }, { Button: 'button', Select: 'select' })
  return { Changes, focus, recovery, open: (id: string) => view.inject(id).workbench,
    mount() { for (const run of effects.splice(0)) { const cleanup = run(); if (cleanup) cleanups.push(cleanup) } },
    dispose() { for (const release of cleanups.reverse()) release() } }
}

test('折叠的任务栏按会话读取 Git 数量，展开后才建立并复用编辑器', async t => {
  const host = await fixture()
  t.after(host.dispose)
  const reads: string[] = []
  const remote = { async *git(id: string, input: string) {
    reads.push(id + '/' + JSON.parse(input).action)
    yield { kind: 'state', state: { version: 'a', exists: true, changes: [{ path: 'manual.ts' }] } }
  } }
  const panel = (expanded: boolean, sessionId = 'a') => host.Changes({ remote, sessionId, expanded })
  const collapsed = panel(false)
  assert.equal(host.recovery.size, 0, '折叠计数没有启动工作台的草稿和会话恢复')
  collapsed.type(collapsed.props)
  host.mount()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads, ['a/status'])
  assert.equal(collapsed.props.workbench.changes.snapshot().state.changes.length, 1)
  const opened = panel(true).props.workbench
  assert.ok(host.recovery.size > 0)
  assert.equal(host.open('a'), opened)
  assert.equal(panel(false).props.workbench, opened)
  const other = panel(false, 'b').props.workbench
  assert.equal(other.documents, undefined)
  const editor = host.open('b')
  assert.equal(panel(false, 'b').props.workbench, editor)
  assert.notEqual(editor.changes, opened.changes)
})

test('关闭工作台内的修改文件面板后，不订阅编辑器和 Git，也不再监听聚焦', async t => {
  const host = await fixture()
  t.after(host.dispose)
  const { type } = host.Changes({ remote: {}, sessionId: 'a', expanded: false })
  let subscriptions = 0, reads = 0
  const subscribe = () => { subscriptions++; return () => { subscriptions-- } }
  const workbench = { subscribe, snapshot: () => ({ preferences: {} }), changes: {
    subscribe, snapshot: () => ({ sources: [], state: null }), refresh: () => { reads++ }, forget() {},
  } }
  type({ workbench, expanded: false, Button: 'button', t: (key: string) => key })
  host.mount()
  assert.deepEqual({ subscriptions, reads, focus: host.focus.size }, { subscriptions: 0, reads: 0, focus: 0 })
})

test('折叠时不遍历修改行和文件来源，差异窗口继续接收工作台状态', async t => {
  const host = await fixture()
  t.after(host.dispose)
  const { type } = host.Changes({ remote: {}, sessionId: 'a', expanded: false })
  let scanned = 0, subscribed = 0
  const files = Array.from({ length: 10000 }, () => ({ get path() { scanned++; return 'file.ts' } }))
  const sources = [{ get files() { scanned++; return ['file.ts'] } }]
  const panel = { id: 'comparison', kind: 'diff', origin: 'sidebar', path: 'file.ts' }
  const workbench = {
    subscribe() { subscribed++; return () => { subscribed-- } },
    snapshot: () => ({ preferences: {}, panel }),
    changes: { subscribe: () => () => {}, snapshot: () => ({ sources, state: { changes: files } }), refresh() {}, forget() {} },
  }
  const props = { workbench, expanded: false, standalone: true, Button: 'button', Select: 'select', t: (key: string) => key }
  const view = type(props) as { props: { children: { props: { title: string } }[] } }
  host.mount()
  assert.equal(scanned, 0)
  assert.equal(subscribed, 1)
  assert.equal(view.props.children.at(-1)?.props.title, panel.path)
})
