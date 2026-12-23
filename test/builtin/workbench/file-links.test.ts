import test from 'node:test'
import assert from 'node:assert/strict'
import { fileResource, fileTarget, fileFocusTarget, createFileNavigation, closingFileMentions, changeTarget, changeLine } from '../../../builtin/workbench/file-links.js'
import { conversationNavigation } from '../../../builtin/ui/navigation.js'
import { createWorkbenchPreference } from '../../../builtin/workbench/preference.js'

test('宿主文件地址解码保持中文、空格和特殊文件名，不处理其他资源或非法编码', () => {
  assert.deepEqual(fileResource('dsh-resource://file/session/a%20b/src/%E4%B8%AD%E6%96%87%20a%23%25.ts'), { sessionId: 'a b', file: 'src/中文 a#%.ts' })
  assert.deepEqual(fileResource('dsh-resource://file/session/a//tmp/demo.ts?ignored=1'), { sessionId: 'a', file: '/tmp/demo.ts' })
  for (const address of ['https://example.com/a.ts', 'dsh-resource://file/absolute/tmp/demo.ts', 'dsh-resource://file/session//a.ts', 'dsh-resource://file/session/a', 'dsh-resource://file/session/a/%GG']) assert.equal(fileResource(address), undefined)
})

test('链接按照点击时的会话当前目录解析并统一工作台标签，行号转换只进行一次', () => {
  assert.deepEqual(fileTarget('src/中文 a.ts', { line: 7 }, { cwd: '/workspace/demo' }), { file: 'src/中文 a.ts', line: 6 })
  assert.deepEqual(fileTarget('../src/demo.ts', undefined, { cwd: '/workspace/demo', current: '/workspace/demo/nested' }), { file: 'src/demo.ts' })
  assert.deepEqual(fileTarget('/workspace/demo/src/a.ts', { line: 1 }, { cwd: '/workspace/demo' }), { file: 'src/a.ts', line: 0 })
  assert.deepEqual(fileTarget('C:\\Demo\\src\\a.ts', undefined, { cwd: 'c:\\demo' }), { file: 'src/a.ts' })
  assert.deepEqual(fileTarget('\\\\server\\share\\src\\a.ts', undefined, { cwd: '//server/share' }), { file: 'src/a.ts' })
  assert.deepEqual(fileTarget('/workspace/else/a.ts', undefined, { cwd: '/workspace/demo' }), { file: '/workspace/else/a.ts' })
  assert.deepEqual(fileTarget('./a.ts'), { file: 'a.ts' })
  assert.deepEqual(fileTarget('/src/a.ts', undefined, { cwd: '/' }), { file: 'src/a.ts' })
  assert.deepEqual(fileTarget('src/a.ts', undefined, { cwd: '/' }), { file: 'src/a.ts' })
  assert.deepEqual(fileTarget('C:\\src\\a.ts', undefined, { cwd: 'c:\\' }), { file: 'src/a.ts' })
  assert.deepEqual(fileTarget('outside.ts', undefined, { cwd: '/workspace/demo', current: '/' }), { file: '/outside.ts' })
})

test('导航以原会话为单位，交给官方 openView 等待工作台挂载，不写全局选择', () => {
  const navigation = createFileNavigation(), calls: unknown[] = []
  assert.equal(navigation.open('a', { file: 'a.ts' }), false)
  const release = navigation.bind('a', (...args: unknown[]) => calls.push(args))
  navigation.bind('b', () => assert.fail('不应切换其他会话'))
  assert.equal(navigation.open('a', { file: 'a.ts', line: 2 }), true)
  assert.deepEqual(calls, [['super-code-workbench', { kind: 'super-code-file', file: 'a.ts', line: 2 }]])
  release(); assert.equal(navigation.has('a'), false)
})

test('工作台读取带类型的文件定位并保留旧会话请求，拒绝无效请求', () => {
  for (const focus of [{ kind: 'super-code-file', file: '中文.ts', line: 0 }, '{"file":"中文.ts","line":0}']) {
    assert.deepEqual(fileFocusTarget(focus), { file: '中文.ts', line: 0 })
  }
  assert.deepEqual(fileFocusTarget({ kind: 'super-code-file', file: 'a.ts' }), { file: 'a.ts' })
  for (const focus of [null, '', '{', 'null', '[]', { file: 'a.ts' }, { kind: 'request', file: 'a.ts' },
    { kind: 'super-code-file', file: '' }, { kind: 'super-code-file', file: 'a.ts', line: -1 },
    { kind: 'super-code-file', file: 'a.ts', line: 1.5 }]) assert.equal(fileFocusTarget(focus), undefined)
})

test('工具结果按路径和事件定位，中文 Windows 路径、换行与重复片段均保守处理', async () => {
  const focus = { kind: 'super-code-file', file: 'src/示例.ts', changeSeq: 12 }
  const target = fileFocusTarget(focus)
  const hunk = { path: 'C:\\demo\\src\\示例.ts', oldText: 'one\ntwo', newText: 'one\r\nThree' }
  const read = (seq: number, path: string) => changeTarget(target, { page: async () => ({ ok: true, value: { records: [
    { event: { type: 'tool/ptc-dispatch', seq, data: { meta: { diffs: [{ ...hunk, path }] } } } },
  ] } }) }, 'demo', { cwd: 'c:\\demo' }, new AbortController().signal)
  const resolved = await read(12, hunk.path)
  assert.equal(changeLine('start\none\nThree\nend', resolved.change), 2)
  assert.equal(changeLine('one\nThree\none\nThree', resolved.change), undefined)
  assert.equal(changeLine('one\nThreeMore', resolved.change), undefined)
  assert.deepEqual(await read(11, hunk.path), target)
  assert.deepEqual(await read(12, 'C:\\other\\src\\示例.ts'), target)
  assert.deepEqual(await changeTarget(target, { page: async () => { throw Error('offline') } }, 'demo', { cwd: '/project' }, new AbortController().signal), target)
})

test('普通切页使用官方 selectView，文件定位使用官方 openView，均绑定当前会话', () => {
  const calls: unknown[] = [], store = {}
  const entries = {
    'conversation.session': [{ store, inject: (id: string, actions: unknown) => ({ openView: (...args: unknown[]) => calls.push(['focus', id, actions, ...args]) }) }],
    'conversation.session.header': [{ store, inject: (id: string, actions: unknown) => ({ selectView: (view: string) => calls.push(['select', id, actions, view]) }) }],
  }
  const navigation = conversationNavigation({ entries: (name: keyof typeof entries) => entries[name] })
  const actions = {}, props = navigation.inject('a', actions)
  assert.equal(navigation.store, store)
  props.navigateView('chat', ''); props.navigateView('super-code-skills', '')
  const focus = { kind: 'super-code-file', file: 'a.ts', line: 4 }
  props.navigateView('super-code-workbench', focus)
  assert.deepEqual(calls, [['select', 'a', actions, 'chat'], ['select', 'a', actions, 'super-code-skills'], ['focus', 'a', actions, 'super-code-workbench', focus]])
  assert.deepEqual(conversationNavigation({ entries: () => [] }).inject('a', actions), {})
})

test('导航重新绑定后旧组件清理不会删除新句柄', () => {
  const navigation = createFileNavigation(), previous = navigation.bind('a', () => {})
  navigation.bind('a', () => {}); previous()
  assert.equal(navigation.has('a'), true)
})

test('文件提及复用官方识别服务，只对应已结束的最终回复，不猜测或跨轮串联', () => {
  const opened: unknown[] = [], turn = (status: string, seq?: number) => ({ status, data: { get: () => seq === undefined ? undefined : { closing: { finalNode: { seq } } } } })
  const finished = turn('closed', 3), running = turn('open', 6), empty = turn('closed')
  const resolver = { resolve: () => undefined }, calls: any[] = []
  const provider = { forClosing(owner: any, id: string) { calls.push({ owner, id }); return resolver } }
  const chat = { timeline: { turns: new Map([[1, finished], [2, running], [3, empty]]) } }
  const result = closingFileMentions(chat, provider, 'a', (path: string) => opened.push(path))
  assert.equal(result.size, 1); assert.equal(result.get(3), resolver)
  assert.equal(calls[0].owner.turn, finished); assert.equal(calls[0].id, 'a')
  calls[0].owner.openFile('src/a.ts'); assert.deepEqual(opened, ['src/a.ts'])
  assert.equal(closingFileMentions(chat, undefined, 'a', () => {}).size, 0)
})

test('对话文件链接默认进入工作台，并实时遵守两个开关', async () => {
  const { transformSync } = await import('esbuild')
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const module = { exports: {} as any }, definitions: any[] = [], registrations: any[] = [], cleanup: any[] = []
  const code = transformSync(readFileSync(new URL('../../../builtin/workbench/file-links.js', import.meta.url), 'utf8'), { format: 'cjs' }).code
  runInNewContext(code, { module, exports: module.exports, require: () => ({ createElement: () => null, useEffect: (run: () => unknown) => { cleanup.push(run()) } }) })
  const data = new Map<string, string>()
  const preference = createWorkbenchPreference({ getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) })
  const store = {}, session = { store, inject: () => ({}) }
  const ctx = {
    effect: (run: () => unknown) => run(),
    slots: {
      entries: () => [session], inject: (_name: string, run: () => unknown) => run(),
      register: (options: any, component: any) => { registrations.push({ options, component }); return () => {} },
    },
    sidebarRightTabs: { register: (definition: any) => { definitions.push(definition); return () => {} } },
  }
  module.exports.registerFileNavigation(ctx, { preference, fileContext: () => ({ cwd: '/project' }), t: (key: string) => key })
  const bridge = registrations.find(item => item.options.id === 'super-code-file-navigation'), resource = registrations.find(item => item.options.key === 'super-code-workbench-file')
  assert.equal(bridge.options.store, store); assert.equal(bridge.options.inject, session.inject)
  const opened: any[] = []
  bridge.component({ sessionId: 's', useStore: () => false, openView: (...args: any[]) => opened.push(args) })
  const address = 'dsh-resource://file/session/s/src/a.ts'
  assert.equal(definitions[0].canOpen(address), true)
  preference.save({ openFiles: false }); assert.equal(definitions[0].canOpen(address), false)
  preference.save({ openFiles: true, enabled: false }); assert.equal(definitions[0].canOpen(address), false)
  preference.save({ enabled: true }); assert.equal(definitions[0].canOpen(address), true)
  let closed = false
  resource.component({ useTabInfo: () => ({ tab: { visible: true, contentId: address, navigation: { revision: 1, params: { line: 5 } }, actions: { close: () => { closed = true } } } }) })
  assert.equal(JSON.stringify(opened), JSON.stringify([['super-code-workbench', { kind: 'super-code-file', file: 'src/a.ts', line: 4 }]])); assert.equal(closed, true)
  preference.save({ openFiles: false })
  bridge.component({ sessionId: 's', useStore: () => true, openView: () => {} })
  assert.equal(definitions[0].canOpen(address), true)
  assert.equal(registrations.some(item => item.options.id === 'chat'), false)
  for (const dispose of cleanup) dispose?.()
  assert.equal(definitions[0].canOpen(address), false)
})
