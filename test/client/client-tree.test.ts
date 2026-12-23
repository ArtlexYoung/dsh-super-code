import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { taskFeedbackProjection } from '../../src/task-feedback-projection.js'

interface Row { id: string; level: number }
interface Node { id: string; parentId?: string; mode?: string; title?: string; running?: boolean; unavailable?: boolean }
interface View { root: string; nodes: Map<string, Node>; children: Map<string, string[]>; ancestors: Set<string> }
interface Client {
  taskFeedbackRows(view: View): any
  feedbackStatus(row: any): { tone: string; label: string }
  feedbackListItems(model: any, root: string, partial: boolean, expanded?: Map<string, unknown>): any[]
  feedbackListLayout(items: any[], heights?: Map<string, any>): any
  feedbackListIndex(layout: any, top: number): number
  feedbackListWindow(layout: any, top: number, height: number): { top: number; start: number; end: number }
  feedbackListAnchor(previous: any, next: any, top: number, height: number): number
  agentHistoryRange(range: string, from?: string, to?: string, now?: number): { start: number; end: number; valid: boolean }
  agentHistoryRows(view: View, hidden: string[], totals: Map<string, object>, options?: object): { id: string; time: number; tokens: number; partial: boolean }[]
  agentHistoryWindow(count: number, scrollTop: number, height: number): { top: number; start: number; end: number; height: number }
  default?: { inject?: string[]; apply?: unknown } | ((ctx: object) => void)
  inject: string[]
  buildAgentView(state: object): View
  agentTreeDisplay(view: View, catalogs?: object, options?: { expanded?: Set<string>; collapsed?: Set<string>; focused?: string; compact?: boolean }): { view: View; hidden: string[] }
  visibleAgentRows(view: View, expanded: (id: string) => boolean, limit: number): { rows: Row[]; more: boolean }
  agentTreeTotals(view: View, catalogs?: object): Map<string, { agents: number; tokens: number; cache: number; known: number; partial: boolean }>
  agentTreeLayout(view: View, limit: number): { rows: { id: string; x: number; y: number }[]; edges: object[]; more: boolean; width: number }
  agentExecutionStatus(node: Node | undefined, isRoot: boolean): { tone: string; label: string }
  apply(ctx: object): void
  agentDetailAddress(node: Node): string
  agentDetailTarget(address: string): object
  detailRecord(entry: object): { kind: string; label?: string; text?: string; format?: string }
  createAgentInspector(create: (address: object, callbacks: any) => any, address: string, readPage: (request: any, signal: AbortSignal) => Promise<any>, initial?: object): any
}

function client(modules: Record<string, object> = {}): Client {
  let loaded: Client | undefined
  runInNewContext(readFileSync(new URL('../../dist/client.js', import.meta.url), 'utf8'), {
    URL,
    __ModuleLoader__: { load: ({ id, factory }: { id: string; factory: (require: (id: string) => object) => Client }) => {
      assert.equal(id, 'dsh-super-code')
      loaded = factory(id => id === 'react' ? { forwardRef: () => 'button', ...modules.react } : modules[id] ?? {})
    } },
  })
  assert.ok(loaded)
  return loaded
}
const plugin = client()
const child = (id: string, extra = {}) => ({ id, kind: 'child', mode: 'one-shot', activity: 'inactive', ...extra })

test('history uses catalog creation times and filters local inclusive calendar dates', () => {
  const at = (day: number, hour = 0) => new Date(2026, 8, day, hour).getTime()
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', projectionValues: { subagentCatalog: [
    { id: 'a', createdAt: at(20) }, { id: 'b', createdAt: at(19, 23) }, { id: 'c', createdAt: at(21) }, { id: 'invalid', createdAt: NaN },
  ] } } }, subagentsByParent: {
    root: { entries: [child('a'), child('b'), child('c'), child('unknown'), child('invalid')] },
  } })
  const hidden = ['a', 'b', 'c', 'unknown', 'invalid'], totals = new Map(), now = at(20, 12)
  const ids = (options: object) => plugin.agentHistoryRows(view, hidden, totals, { now, ...options }).map(row => row.id).join(',')
  assert.equal(ids({ range: 'today' }), 'a')
  assert.equal(ids({ range: 'custom', from: '2026-09-19', to: '2026-09-20' }), 'a,b')
  assert.equal(ids({ range: 'custom', from: '2026-09-21', to: '2026-09-19' }), '')
  assert.equal(ids({ range: 'custom', from: '2026-02-30' }), '')
  assert.equal(plugin.agentHistoryRows(view, hidden, totals).length, 5)
  assert.equal(plugin.agentHistoryRange('week', '', '', now).start, at(14))
  assert.equal(plugin.agentHistoryRange('month', '', '', now).start, at(-9))
  assert.equal(ids({ range: 'custom', to: '2026-09-19' }), 'b')
})

test('history sorts known values in both directions, keeps missing values last and searches parents', () => {
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', title: '父任务' },
    a: { id: 'a', parentId: 'root', title: 'Task 2', createdAt: 20 },
    b: { id: 'b', parentId: 'root', title: 'Task 10', createdAt: 10 },
    c: { id: 'c', parentId: 'root', title: 'Task 1' } } })
  const hidden = ['c', 'b', 'a'], totals = new Map([['a', { tokens: 0, known: 1, agents: 1 }], ['b', { tokens: 12, known: 1, agents: 2 }]])
  const ids = (sort: string, query = '') => plugin.agentHistoryRows(view, hidden, totals, { sort, query }).map(row => row.id).join(',')
  assert.equal(ids('time-desc'), 'a,b,c')
  assert.equal(ids('time-asc'), 'b,a,c')
  assert.equal(ids('tokens-desc'), 'b,a,c')
  assert.equal(ids('tokens-asc'), 'a,b,c')
  assert.equal(ids('title-asc'), 'c,a,b')
  assert.equal(ids('title-desc'), 'b,a,c')
  assert.equal(ids('time-desc', '父任务'), 'a,b,c')
  assert.equal(ids('time-desc', ' TASK 2 '), 'a')
  assert.equal(ids('time-desc', 'absent'), '')
  assert.equal(plugin.agentHistoryRows(view, hidden, totals, { sort: 'tokens-desc' })[0].partial, true)
  assert.equal(hidden.join(','), 'c,b,a')
})

test('history virtualization bounds DOM work for 10000 rows and clamps shrinking results', () => {
  for (const top of [0, 5600, 280000, 560000, 9999999]) {
    const result = plugin.agentHistoryWindow(10000, top, 280)
    assert.ok(result.end - result.start <= 11)
    assert.ok(result.start <= Math.floor(result.top / 56))
    assert.ok(result.end >= Math.ceil((result.top + 280) / 56))
    assert.equal(result.height, 560000)
  }
  const shrunk = plugin.agentHistoryWindow(2, 560000, 280)
  assert.equal(shrunk.top, 0)
  assert.equal(shrunk.start, 0)
  assert.equal(shrunk.end, 2)
  assert.equal(plugin.agentHistoryWindow(0, 560000, 280).end, 0)
})

test('tree and detail share activity states without treating missing records as stopped', () => {
  const status = (node: Node | undefined, root = false) => plugin.agentExecutionStatus(node, root).label
  assert.equal(status({ id: 'root', running: false }, true), '待命')
  assert.equal(status({ id: 'child', mode: 'continuable', running: false }), '待命')
  assert.equal(status({ id: 'child', mode: 'one-shot', running: false }), '已停止')
  assert.equal(status({ id: 'child', running: true }), '运行中')
  assert.equal(status({ id: 'child', unavailable: true, running: false }), '记录不可用')
  assert.equal(status({ id: 'child' }), '记录不可用')
  assert.equal(status(undefined), '记录不可用')
})

test('hidden events advance pagination without notifying visible subscribers', async () => {
  let callbacks: any
  let notifications = 0
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async request => {
    assert.equal(request.throughSeq, 10000)
    assert.equal(request.beforeSeq, 0)
    return { ok: true, value: { records: [], hasMore: false } }
  })
  callbacks.publish({ type: 'replace', entries: [], hasMore: true, page: {} })
  const initial = inspector.getSnapshot()
  inspector.subscribe(() => notifications++)
  for (let seq = 1; seq <= 10000; seq++) callbacks.publish({ type: 'append', entry: { event: { seq, type: 'assistant/chunk', data: {} } } })
  assert.equal(notifications, 0)
  assert.equal(inspector.getSnapshot(), initial)
  await inspector.older()
  assert.equal(inspector.getSnapshot().cursor, 10000)
  assert.equal(inspector.getSnapshot().earlier, true)
  inspector.dispose()
})

test('history keeps its requested boundary when live events arrive during pagination', async () => {
  let callbacks: any
  let finish: (value: object) => void = () => assert.fail('not paging')
  const boundaries: number[] = []
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), request => {
    boundaries.push(request.throughSeq)
    return new Promise(resolve => { finish = resolve })
  })
  const hidden = (seq: number) => ({ event: { seq, type: 'tool/call', data: {} } })
  callbacks.publish({ type: 'replace', entries: [hidden(10)], hasMore: true, page: {} })
  const pending = inspector.older()
  callbacks.publish({ type: 'append', entry: hidden(11) })
  finish({ ok: true, value: { records: [], hasMore: true } })
  await pending
  assert.equal(inspector.getSnapshot().cursor, 10)
  callbacks.publish({ type: 'append', entry: hidden(12) })
  const next = inspector.older()
  finish({ ok: true, value: { records: [], hasMore: false } })
  await next
  assert.deepEqual(boundaries, [10, 10])
  inspector.dispose()
})

test('browser loader keeps sidebar dependencies out of the shared client entry', () => {
  const resolved = plugin.default ?? plugin
  assert.ok('inject' in resolved)
  assert.ok(resolved.inject?.includes('slots'))
  for (const name of ['remote.session', 'sessions', 'sidebarRightTabs', 'sidebarRight']) assert.equal(resolved.inject?.includes(name), false)
})

test('plugin settings open on home, separate protection and retain version and reinstallation details', async () => {
  type Element = { type: unknown; props: Record<string, any>; children: unknown[] }
  const state: unknown[] = [], refs: { current: unknown }[] = [], effects: (() => any)[] = []
  let cursor = 0, refCursor = 0
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type: unknown, props: Record<string, any> | null, ...children: unknown[]): Element => ({ type, props: props ?? {}, children }),
    useState: (initial: unknown) => {
      const index = cursor++
      if (!(index in state)) state[index] = initial
      return [state[index], (value: unknown) => { state[index] = typeof value === 'function' ? (value as (old: unknown) => unknown)(state[index]) : value }]
    },
    useRef: (initial: unknown) => {
      const index = refCursor++
      return refs[index] ?? (refs[index] = { current: initial })
    },
    useEffect: (effect: () => any) => effects.push(effect), useLayoutEffect: () => {}, useMemo: (factory: () => unknown) => factory(), useSyncExternalStore: () => ({}),
  }
  const localPlugin = client({ react: React, '@deepseek-ai/dsh-client-ui-primitives': {
    IconChevronDownOutline14: 'chevron', IconRefreshOutline16: 'refresh',
  } })
  const pending: Promise<unknown>[] = []
  const dictionaries: Record<string, Record<string, string>> = {}
  let Settings: ((props: object) => Element) | undefined
  const ctx: any = {
    effect(callback: () => unknown, label: string) {
      if (label === 'dsh-super-code: dictionaries') callback()
      if (callback.constructor.name === 'AsyncFunction') pending.push(Promise.resolve(callback()))
    },
    locale: { register: (_namespace: string, values: Record<string, Record<string, string>>) => { Object.assign(dictionaries, values); return () => {} }, bind: () => (key: string) => key },
    settingsScope: { bind: () => ({ getSnapshot: () => ({ status: 'ready', value: { preference: 'zh' } }), subscribe: () => () => {} }) },
    remote: { $mount: async () => {} },
    inject: (_dependencies: string[], callback: (ready: any) => void) => { if (_dependencies.join(',') !== 'sessions,sidebarRightTabs' && !_dependencies.includes('remote.skills')) callback(ctx) },
    slots: {
      inject: (_name: string, callback: () => void) => callback(),
      register: (config: { name: string }, component: (props: object) => Element) => {
        if (config.name === 'settings.section') Settings = component
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    sessions: { refreshSubagents: () => {}, setSubagentCatalogOpen: () => {}, list: { getSnapshot: () => ({}) } },
    sidebarRight: { openResource: () => {} },
  }
  localPlugin.apply(ctx)
  await Promise.all(pending)
  assert.ok(Settings)
  let language = 'zh'
  const t = (key: string) => key === 'preset.title' ? (language === 'zh' ? 'Super Code 模式' : 'Super Code') : key
  const submissions: string[][] = []
  const reinstalls: string[][] = []
  const api = { reinstallPreset: async (...args: string[]) => { reinstalls.push(args); return { ok: false } }, installPreset: async (...args: string[]) => {
    submissions.push(args)
    return { ok: true, value: { ok: false, error: 'name-taken', status: state[2] } }
  } }
  const render = (translate = t) => { cursor = 0; refCursor = 0; effects.length = 0; return Settings!({ api, t: translate, workbenchState: { subscribe: () => () => {}, snapshot: () => null } }) }
  const find = (node: unknown, predicate: (element: Element) => boolean): Element[] => {
    if (!node || typeof node !== 'object' || !('type' in node)) return []
    const element = node as Element
    return [...predicate(element) ? [element] : [], ...element.children.flatMap(child => find(child, predicate))]
  }
  let card = render()
  assert.equal(card.type, 'section')
  const tabs = find(card, element => element.type === 'button' && String(element.props.id).startsWith('super-code-tab-'))
  assert.equal(tabs.length, 7)
  assert.deepEqual(tabs.map(tab => tab.props.id), ['super-code-tab-home', 'super-code-tab-preset', 'super-code-tab-tools', 'super-code-tab-skills', 'super-code-tab-context', 'super-code-tab-protection', 'super-code-tab-connection'])
  assert.equal(tabs[0]!.props['aria-current'], 'location')
  const tablist = find(card, element => String(element.props.className).split(' ').includes('dsh-super-code-settings-tabs'))[0]!
  let focused = ''
  tablist.props.onKeyDown({ key: 'End', preventDefault() {}, currentTarget: { querySelector: (selector: string) => ({ focus: () => { focused = selector } }) } })
  card = render()
  assert.equal(focused, '#super-code-tab-connection')
  assert.equal(find(card, element => element.props.id === 'super-code-tab-connection')[0]?.props['aria-current'], 'location')
  assert.equal(find(card, element => element.props.role === 'region' && element.props.hidden).length, 0)
  find(card, element => element.props.id === 'super-code-tab-preset')[0]!.props.onClick()
  card = render()

  assert.equal(find(card, element => element.type === 'button' && 'aria-expanded' in element.props).length, 0)
  assert.equal(find(card, element => element.type === 'form').length, 0)
  assert.equal(find(card, element => element.props.className === 'dsh-super-code-settings-body').length, 1)
  assert.equal(find(card, element => element.props.className === 'dsh-super-code-settings-header').length, 1)
  assert.equal(find(card, element => element.props.className === 'dsh-super-code-settings-page-heading').length, 6)
  assert.equal(find(card, element => element.type === 'details' || element.type === 'summary').length, 0, 'Preset settings remain directly visible')
  assert.equal(find(card, element => element.type === 'h3' && element.children.includes('preset.configuration')).length, 0, 'Preset configuration title is not repeated')
  state[5] = false
  const strings = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (!node || typeof node !== 'object' || !('children' in node)) return ''
    return (node as Element).children.map(strings).join('')
  }
  for (const currentLanguage of ['zh', 'en']) {
    const translate = (key: string) => dictionaries[currentLanguage][key]!
    for (const [presetVersion, expected] of [['0.3.1', 'match'], ['0.3.0', 'mismatch'], [undefined, 'unknown']]) {
      state[2] = { authorable: false, delivery: 'declaration', state: 'available', id: 'super-code', pluginVersion: '0.3.1', presetVersion }
      card = render(translate)
      const versions = find(card, element => element.type === 'dd')
      assert.equal(versions[0]?.children[0], '0.3.1')
      assert.equal(versions[1]?.children[0], presetVersion ?? translate('preset.versionUnknown'))
      assert.equal(find(card, element => element.props['data-version-state'] === expected).length, 1)
      assert.ok(strings(card).includes(translate('preset.declaredReadonly')))
      assert.ok(!strings(card).includes(translate('preset.readonly')))
      assert.equal(find(card, element => element.type === 'form').length, 0)
      if (expected === 'mismatch') assert.ok(strings(card).includes(translate('preset.versionReloadHint')))
    }
    for (const unavailable of ['missing', 'broken']) {
      state[2] = { authorable: false, delivery: 'declaration', state: unavailable, id: 'super-code', pluginVersion: '0.3.1' }
      card = render(translate)
      assert.ok(strings(card).includes(translate('preset.unavailableHint')))
      assert.ok(!strings(card).includes(translate('preset.installHint')))
      assert.ok(!strings(card).includes(translate('preset.availableHint')))
      if (unavailable === 'missing') assert.equal(find(card, element => element.type === 'dd')[1]?.children[0], translate('preset.versionMissing'))
    }
    state[2] = { authorable: true, delivery: 'directory', state: 'installed', id: 'super-code', pluginVersion: '0.3.1', presetVersion: '0.3.0' }
    card = render(translate)
    assert.ok(strings(card).includes(translate('preset.versionReinstallHint')))
    for (const installed of ['missing', 'installed', 'broken']) {
      state[2] = { authorable: true, delivery: 'declaration', state: installed, reinstallable: installed !== 'missing',
        id: 'super-code', name: translate('preset.title'), pluginVersion: '0.3.1', presetVersion: '0.3.0' }
      card = render(translate)
      assert.equal(find(card, element => element.type === 'form').length, 1)
      assert.equal(find(card, element => element.props.type === 'submit')[0]?.children[0], translate(installed === 'missing' ? 'preset.installDeclared' : 'preset.reinstall'))
      if (installed !== 'missing') assert.ok(strings(card).includes(translate('preset.versionReinstallHint')))
      assert.ok(!strings(card).includes(translate('preset.declaredHint')))
      assert.ok(!strings(card).includes(translate('preset.readonly')))
      assert.ok(strings(card).includes(translate('preset.declaredNameHint')))
    }
  }
  state[2] = { authorable: true, state: 'missing' }
  card = render()
  const display = () => find(card, element => element.props.id === 'super-code-display-name')[0]!
  assert.equal(display().props.value, 'Super Code 模式')
  assert.equal(find(card, element => element.props.id === 'super-code-preset-name')[0]?.props.value, 'super-code')
  language = 'en'; card = render()
  assert.equal(display().props.value, 'Super Code')
  display().props.onChange({ target: { value: 'My team' } })
  language = 'zh'; card = render()
  assert.equal(display().props.value, 'My team')
  display().props.onChange({ target: { value: 'Super Code 模式' } })
  state[5] = false // Status loading has completed.
  card = render()
  assert.equal(display().props.pattern, undefined)
  assert.equal(find(card, element => element.props.type === 'submit')[0]?.props.disabled, false)
  find(card, element => element.type === 'form')[0]!.props.onSubmit({ preventDefault() {} })
  await Promise.resolve()
  assert.deepEqual(submissions, [['super-code', 'Super Code 模式']])
  await new Promise(resolve => setImmediate(resolve))
  display().props.onChange({ target: { value: '   ' } })
  state[5] = false
  card = render()
  assert.equal(find(card, element => element.props.type === 'submit')[0]?.props.disabled, true)
  state[2] = { authorable: true, state: 'installed', id: 'old-code', name: '旧名称' }
  state[3] = null; state[4] = null
  state[5] = false
  card = render()
  assert.equal(display().props.value, '旧名称')
  assert.equal(find(card, element => element.props.id === 'super-code-preset-name')[0]?.props.value, 'old-code')
  display().props.onChange({ target: { value: '新模式' } })
  find(card, element => element.props.id === 'super-code-preset-name')[0]!.props.onChange({ target: { value: 'new-code' } })
  card = render()
  const statusRow = find(card, element => element.props.className === 'dsh-super-code-settings-status-row')[0]!
  assert.equal((statusRow.children[0] as Element).props.role, 'status')
  assert.equal((statusRow.children[1] as Element).props.className, 'dsh-super-code-preset-meta')
  // Refresh is an icon-only header action; its accessible name stays on the button.
  const header = find(card, element => element.props.className === 'dsh-super-code-settings-header')[0]!
  const headerActions = header.children[header.children.length - 1] as Element
  assert.equal(headerActions.props.className, 'dsh-super-code-settings-actions')
  assert.equal((headerActions.children[0] as Element).props['aria-label'], 'preset.refresh')
  assert.equal(find(card, element => element.props.type === 'submit')[0]!.children[0], 'preset.reinstall')
  find(card, element => element.type === 'form')[0]!.props.onSubmit({ preventDefault() {} })
  await Promise.resolve()
  assert.deepEqual(reinstalls, [], 'opening confirmation does not reinstall')
  card = render()
  const modal = () => find(card, element => element.type === 'dialog')[0]!
  const action = (key: string) => find(modal(), element => element.type === 'button' && element.children[0] === key)[0]!
  assert.ok(modal())
  assert.equal(find(modal(), element => element.type === 'input').length, 0, 'list has no add or edit input')
  const confirmationText = strings(modal())
  assert.ok(confirmationText.includes('old-code'))
  assert.ok(confirmationText.includes('新模式'))
  assert.ok(confirmationText.includes('new-code'))
  action('preset.remove').props.onClick()
  card = render()
  assert.equal(action('preset.confirm').props.disabled, true)
  action('preset.confirm').props.onClick()
  assert.deepEqual(reinstalls, [], 'empty selection never reinstalls')
  action('preset.cancel').props.onClick()
  card = render()
  assert.equal(modal(), undefined)
  find(card, element => element.type === 'form')[0]!.props.onSubmit({ preventDefault() {} })
  card = render()
  const listeners = new Map<string, (event: any) => void>()
  const nativeDialog = { open: false, ownerDocument: { defaultView: {
    addEventListener(type: string, callback: (event: any) => void, capture: boolean) { assert.equal(capture, true); listeners.set(type, callback) },
    removeEventListener(type: string, callback: (event: any) => void, capture: boolean) { assert.equal(capture, true); assert.equal(listeners.get(type), callback); listeners.delete(type) },
  } }, showModal() { this.open = true }, close() { this.open = false }, querySelector: () => ({ focus() {} }) }
  modal().props.ref.current = nativeDialog
  const dispose = effects[0]!()
  let prevented = false, captured = false
  const escape = { key: 'Escape', target: nativeDialog.ownerDocument,
    preventDefault() { prevented = true }, stopPropagation() { captured = true } }
  listeners.get('keydown')!({ ...escape, key: 'Enter' })
  assert.equal(prevented, false)
  listeners.get('keydown')!({ ...escape, isComposing: true })
  assert.equal(prevented, false)
  listeners.get('keydown')!(escape)
  assert.ok(prevented && captured, 'Escape is captured even after removing the focused row')
  card = render()
  assert.equal(modal(), undefined)
  assert.deepEqual(reinstalls, [])
  dispose()
  assert.equal(nativeDialog.open, false)
  assert.equal(listeners.size, 0, 'capture listener is removed when the confirmation closes')
  find(card, element => element.type === 'form')[0]!.props.onSubmit({ preventDefault() {} })
  card = render()
  let stopped = false
  modal().props.onKeyDown({ key: 'Escape', stopPropagation() { stopped = true } })
  assert.equal(stopped, true, 'Escape keydown stays inside the confirmation')
  stopped = false
  modal().props.onCancel({ preventDefault() {}, stopPropagation() { stopped = true } })
  assert.equal(stopped, true, 'Escape must not close the parent settings dialog')
  card = render()
  assert.equal(modal(), undefined)
  assert.deepEqual(reinstalls, [], 'Escape cancels without side effects')
  find(card, element => element.type === 'form')[0]!.props.onSubmit({ preventDefault() {} })
  card = render()
  // Confirmation uses the reviewed snapshot even if the underlying form changes.
  display().props.onChange({ target: { value: 'Later edit' } })
  card = render()
  const confirm = action('preset.confirm')
  confirm.props.onClick()
  confirm.props.onClick()
  await Promise.resolve()
  assert.deepEqual(reinstalls, [['old-code', 'new-code', '新模式']])
})

test('agent view isolates the current tree and merges navigation metadata into existing summaries', () => {
  const view = plugin.buildAgentView({ current: 'a', byId: {
    a: { id: 'a', title: 'Root' }, b: { id: 'b', title: 'Summary', running: true },
    unrelated: { id: 'unrelated' }, otherChild: { id: 'otherChild', parentId: 'unrelated', origin: 'subagent' },
  }, subagentsByParent: { a: { entries: [child('b', { label: 'Worker', mode: 'continuable' })] } } })
  assert.deepEqual([...view.nodes.keys()].sort(), ['a', 'b'])
  assert.equal(view.nodes.get('b')?.mode, 'continuable')
  assert.equal(view.nodes.get('b')?.parentId, 'a')
  assert.equal(view.nodes.get('b')?.running, true)
  assert.equal(view.nodes.get('b')?.title, 'Worker')
})

test('child navigation retains ancestors even when the host only has an addressed child', () => {
  const view = plugin.buildAgentView({ current: 'c', byId: { c: { id: 'c' } },
    currentAddress: { parentSessionId: 'b', childSessionId: 'c', mode: 'continuable' },
    subagentsByParent: { a: { entries: [child('b')] } } })
  assert.equal(view.root, 'a')
  assert.deepEqual([...view.ancestors], ['c', 'b', 'a'])
  assert.equal(plugin.visibleAgentRows(view, () => true, 200).rows.map(row => row.id).join(','), 'a,b,c')
  assert.equal(plugin.visibleAgentRows(view, () => false, 200).rows.map(row => row.id).join(','), 'a')
})

test('diagnostics stay visible and inactive is not promoted to a successful outcome', () => {
  const view = plugin.buildAgentView({ current: 'a', byId: {}, subagentsByParent: {
    a: { entries: [child('b'), { id: 'bad', kind: 'diagnostic', reason: 'corrupt' }] },
  } })
  assert.equal(view.nodes.get('b')?.running, false)
  assert.equal(view.nodes.get('bad')?.unavailable, true)
  assert.equal(view.nodes.size, 3)
  assert.equal(plugin.buildAgentView({ byId: { a: { id: 'a' } } }).nodes.size, 0)
})

test('tree usage sums each agent once across descendants and distinguishes incomplete data', () => {
  const usage = (tokens: number) => ({ superAgentUsage: { totals: { uncachedInputTokens: tokens, cacheReadTokens: 5, outputTokens: 2 } } })
  const view = plugin.buildAgentView({ current: 'a', byId: {
    a: { id: 'a', projectionValues: usage(10) },
    b: { id: 'b', parentId: 'a', hasChildren: true, projectionValues: usage(20) },
    c: { id: 'c', parentId: 'b', projectionValues: usage(30) },
    other: { id: 'other', projectionValues: usage(999) },
  } })
  const totals = plugin.agentTreeTotals(view, { a: { state: 'ready' }, b: { state: 'ready' } })
  assert.equal(totals.get('a')?.tokens, 81)
  assert.equal(totals.get('a')?.cache, 15)
  assert.equal(totals.get('a')?.agents, 3)
  assert.equal(totals.get('b')?.tokens, 64)
  assert.equal(totals.get('b')?.agents, 2)
  assert.equal(totals.get('c')?.tokens, 37)
  assert.equal(totals.get('a')?.partial, false)
  assert.equal(plugin.agentTreeTotals(view).get('a')?.partial, true)
  const cycle = plugin.buildAgentView({ current: 'a', byId: { a: { id: 'a', parentId: 'b' }, b: { id: 'b', parentId: 'a' } } })
  assert.equal(plugin.agentTreeTotals(cycle).get(cycle.root)?.agents, 2)
  assert.equal(plugin.agentTreeTotals(cycle).get(cycle.root)?.known, 0)
})

test('deep histories and accidental cycles do not recurse or render unbounded rows', () => {
  const byId = Object.fromEntries(Array.from({ length: 10000 }, (_, i) => [String(i), { id: String(i), ...(i ? { parentId: String(i - 1) } : {}) }]))
  const view = plugin.buildAgentView({ current: '0', byId })
  const result = plugin.visibleAgentRows(view, () => true, 200)
  assert.equal(result.rows.length, 200)
  assert.equal(result.more, true)
  const cycle = plugin.buildAgentView({ current: 'a', byId: { a: { id: 'a', parentId: 'b' }, b: { id: 'b', parentId: 'a' } } })
  assert.equal(plugin.visibleAgentRows(cycle, () => true, 200).rows.length, 2)
})

test('node graph places parents above distinct children and bounds automatic expansion', () => {
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root' }, a: { id: 'a', parentId: 'root' }, b: { id: 'b', parentId: 'root' }, c: { id: 'c', parentId: 'a' } } })
  const layout = plugin.agentTreeLayout(view, 200)
  const byId = new Map(layout.rows.map(row => [row.id, row]))
  assert.equal(layout.edges.length, 3)
  assert.ok(byId.get('root')!.y < byId.get('a')!.y)
  assert.ok(byId.get('a')!.y < byId.get('c')!.y)
  assert.ok(byId.get('a')!.x < byId.get('b')!.x)
  assert.equal(plugin.agentTreeLayout(view, 2).rows.length, 2)
  assert.equal(plugin.agentTreeLayout(view, 2).more, true)
})

test('long trees collect older idle nodes without changing records, statuses or total usage', () => {
  const byId = Object.fromEntries(['root', ...Array.from({ length: 40 }, (_, i) => `c${i}`)].map((id, i) => [id, {
    id, ...(i ? { parentId: 'root' } : {}), running: false, mode: 'continuable', projectionValues: { tokenUsage: { outputTokens: 10 } },
  }]))
  const view = plugin.buildAgentView({ current: 'root', byId })
  const before = plugin.agentTreeTotals(view).get('root')!.tokens
  const display = plugin.agentTreeDisplay(view)
  assert.equal(display.hidden.length, 36)
  assert.equal(plugin.agentTreeDisplay(view, {}, { compact: true }).hidden.length, 38)
  assert.equal(plugin.visibleAgentRows(display.view, () => true, 200).rows.map(row => row.id).join(','), 'root,c36,c37,c38,c39')
  assert.equal(view.nodes.size, 41)
  assert.equal(plugin.agentTreeTotals(view).get('root')!.tokens, before)
  assert.equal(plugin.agentExecutionStatus(view.nodes.get('c0'), false).tone, 'idle')
  assert.equal(plugin.agentTreeDisplay(view, {}, { expanded: new Set(['root']) }).hidden.length, 0)
  assert.equal(plugin.agentTreeDisplay(view, {}, { collapsed: new Set(['root']) }).hidden.length, 40)
})

test('folding retains active, unknown, diagnostic, focused and current paths, including resumed descendants', () => {
  const byId: Record<string, any> = { root: { id: 'root', running: false }, old: { id: 'old', parentId: 'root', running: false, hasChildren: true },
    leaf: { id: 'leaf', parentId: 'old', running: false }, bad: { id: 'bad', parentId: 'root', unavailable: true, running: false },
    unknown: { id: 'unknown', parentId: 'root' } }
  for (let i = 0; i < 8; i++) byId[`new${i}`] = { id: `new${i}`, parentId: 'root', running: false }
  const catalogs = { old: { state: 'ready' } }
  let view = plugin.buildAgentView({ current: 'root', byId })
  assert.ok(plugin.agentTreeDisplay(view, catalogs).hidden.includes('leaf'))
  assert.ok(!plugin.agentTreeDisplay(view, {}).hidden.includes('old')) // Unknown descendants must be discoverable.
  byId.leaf.running = true
  view = plugin.buildAgentView({ current: 'root', byId })
  const folded = plugin.agentTreeDisplay(view, catalogs, { collapsed: new Set(['root', 'old']) })
  for (const id of ['old', 'leaf', 'bad', 'unknown']) assert.ok(!folded.hidden.includes(id), id)
  byId.leaf.running = false
  view = plugin.buildAgentView({ current: 'leaf', byId })
  assert.ok(!plugin.agentTreeDisplay(view, catalogs, { collapsed: new Set(['root', 'old']) }).hidden.includes('leaf'))
  view = plugin.buildAgentView({ current: 'root', byId })
  assert.ok(!plugin.agentTreeDisplay(view, catalogs, { focused: 'leaf' }).hidden.includes('leaf'))
})

test('automatic depth folding, catalog chronology, cycles and ten thousand nodes stay bounded', () => {
  const byId = Object.fromEntries(Array.from({ length: 10000 }, (_, i) => [String(i), { id: String(i), running: false, ...(i ? { parentId: String(i - 1) } : {}) }]))
  const view = plugin.buildAgentView({ current: '0', byId })
  const display = plugin.agentTreeDisplay(view)
  assert.equal(plugin.visibleAgentRows(display.view, () => true, 200).rows.length, 2)
  assert.equal(display.hidden.length, 9998)
  assert.equal(plugin.visibleAgentRows(plugin.agentTreeDisplay(view, {}, { expanded: new Set(['1']) }).view, () => true, 200).rows.length, 3)
  const reverse = Object.fromEntries(['root', 'e', 'd', 'c', 'b', 'a'].map(id => [id, { id, parentId: id === 'root' ? undefined : 'root', running: false }]))
  const ordered = plugin.buildAgentView({ current: 'root', byId: reverse, subagentsByParent: { root: { entries: ['a', 'b', 'c', 'd', 'e'].map(id => child(id)) } } })
  assert.equal(plugin.agentTreeDisplay(ordered).hidden.join(','), 'a')
  const cycle = plugin.buildAgentView({ current: 'a', byId: { a: { id: 'a', parentId: 'b', running: false }, b: { id: 'b', parentId: 'a', running: false } } })
  assert.equal(plugin.visibleAgentRows(plugin.agentTreeDisplay(cycle).view, () => true, 200).rows.length, 2)
})

test('plugin opens read-only resource tabs and reports host catalog refresh failures', async () => {
  const slots: { config: Record<string, unknown>; component: unknown }[] = []
  const opened: object[] = [], pages: object[] = [], definitions: any[] = []
  const catalog = { state: 'ready' }
  const context = {
    effect: () => {},
    remote: { $mount: async () => () => {}, superCodeMemory: {} },
    settingsScope: { bind: () => ({}) },
    inject: (_deps: string[], ready: (ctx: object) => void) => { if (_deps.join(',') !== 'sessions,sidebarRightTabs' && !_deps.includes('remote.skills')) ready(context) },
    slots: { inject: (_name: string, register: () => any) => { const result = register(); if (result?.[Symbol.iterator]) for (const _ of result) { /* Consume keyed registrations. */ } }, register: (config: Record<string, unknown>, component: unknown) => slots.push({ config, component }) },
    sidebarRightTabs: { register: (definition: any) => { definitions.push(definition); return () => {} } },
    sessions: {
      openSubagent: () => assert.fail('must not switch conversations'), open: () => assert.fail('must not switch conversations'),
      refreshSubagents: async () => {},
      list: { getSnapshot: () => ({ subagentsByParent: { parent: catalog } }) },
    },
    sidebarRight: { openTab: (kind: string, options: object) => pages.push({ kind, options }), openResource: (address: string, options: object) => opened.push({ address, options }) },
  }
  plugin.apply(context)
  assert.equal(slots.some(slot => slot.config.name === 'conversation.input.left'), false)
  assert.equal(slots.some(slot => slot.config.id === 'super-agent-token-stats'), false)
  assert.equal(slots.some(slot => slot.config.name === 'conversation.composer.dock'), false)
  assert.equal(plugin.inject.includes('remote.agentPresets'), false)
  assert.equal(slots.some(slot => slot.config.name === 'settings.plugin.item'), false)
  assert.equal(plugin.inject.includes('settingsScope'), false)
  const tree = slots.find(slot => slot.config.key === 'dsh-super-code' && slot.config.name === 'sidebar.right.pane.tab')!
  const props = (tree.config.inject as () => { openDetail: (node: Node) => void; refresh: (id: string) => Promise<void> })()
  await props.refresh('parent')
  catalog.state = 'error'
  await assert.rejects(props.refresh('parent'), /catalog could not be refreshed/)
  props.openDetail({ id: 'child', parentId: 'parent', mode: 'continuable' })
  props.openDetail({ id: 'parent' })
  assert.equal(JSON.stringify(opened), JSON.stringify([
    { address: 'dsh-resource://super-agent/child?parent=parent&mode=continuable', options: { kind: 'super-agent-detail' } },
    { address: 'dsh-resource://super-agent/parent', options: { kind: 'super-agent-detail' } },
  ]))
  const guide = definitions.filter(definition => definition.guide?.length)
  assert.equal(guide.length, 1)
  assert.equal(guide[0].kind, 'super-agent-agents')
  const legacy = slots.find(slot => slot.config.key === 'dsh-super-code-memory' && slot.config.name === 'sidebar.right.pane.tab')!
  assert.equal(legacy.component, tree.component, 'restored memory tabs use the unified page')
  const details = slots.find(slot => slot.config.key === 'dsh-super-code-detail' && slot.config.name === 'sidebar.right.pane.tab')!
  const actions = (details.config.inject as () => { openMemory: (id: string, row: object) => void })()
  for (let i = 0; i < 2; i++) actions.openMemory('child', { scope: 'global', topic: 'preferences', id: 'preserve edits' })
  assert.equal(JSON.stringify(pages), JSON.stringify(Array(2).fill({ kind: 'super-agent-agents', options: {
    params: { memory: 'dsh-resource://super-code-memory/child?scope=global&topic=preferences&id=preserve+edits' },
  } })))
  assert.equal(opened.length, 2, 'memory links use the existing page, not another resource tab')
})

test('detail addresses preserve child authority and escape identifiers', () => {
  const address = plugin.agentDetailAddress({ id: 'child /?#', parentId: 'parent ?', mode: 'one-shot' })
  assert.equal(JSON.stringify(plugin.agentDetailTarget(address)), JSON.stringify({ kind: 'subagent', parentSessionId: 'parent ?', childSessionId: 'child /?#', mode: 'one-shot' }))
  assert.throws(() => plugin.agentDetailTarget('https://example.com/child'), /Invalid/)
})

test('detail reader keeps bounded records, uses host pagination, and ignores publications after disposal', async () => {
  let callbacks: any
  let disposed = 0, opens = 0, pages = 0
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => { opens++ }, signal: new AbortController().signal, dispose: async () => { disposed++ } }
  }, plugin.agentDetailAddress({ id: 'root' }), async request => {
    pages++
    assert.equal(request.beforeSeq, 301)
    assert.equal(request.throughSeq, 500)
    return { ok: true, value: { records: [entry(300)], hasMore: true } }
  })
  const entry = (seq: number) => ({ type: 'event', event: { seq, time: seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Message ' + seq }] } } } })
  inspector.start()
  callbacks.publish({ type: 'replace', entries: Array.from({ length: 500 }, (_, i) => entry(i)), hasMore: true, page: { projections: { values: { tokenUsage: { outputTokens: 500 } } } } })
  assert.equal(inspector.getSnapshot().items.length, 200)
  assert.equal(inspector.getSnapshot().items[0].seq, 300)
  callbacks.publish({ type: 'append', entry: entry(500) })
  assert.equal(inspector.getSnapshot().items.at(-1).seq, 500)
  await inspector.older()
  assert.equal(inspector.getSnapshot().items[0].seq, 300)
  assert.equal(opens, 1)
  assert.equal(pages, 1)
  const snapshot = inspector.getSnapshot()
  inspector.dispose()
  callbacks.publish({ type: 'append', entry: entry(501) })
  assert.equal(disposed, 1)
  assert.equal(inspector.getSnapshot(), snapshot)
})

test('detail history failures can retry and late pages cannot revive a closed inspector', async () => {
  let callbacks: any
  let finishPage: (value: object) => void = () => assert.fail('page has not started')
  let reads = 0
  const controller = new AbortController()
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: controller.signal, dispose: async () => controller.abort() }
  }, plugin.agentDetailAddress({ id: 'root' }), async (_request, signal) => {
    assert.equal(signal, controller.signal)
    if (++reads === 1) return { ok: false }
    return new Promise(resolve => { finishPage = resolve })
  })
  callbacks.publish({ type: 'replace', entries: [], hasMore: true, page: {} })
  await inspector.older()
  assert.equal(inspector.getSnapshot().status, 'error')
  assert.ok(inspector.getSnapshot().historyRetry)
  const pending = inspector.older()
  await inspector.older()
  assert.equal(reads, 2, 'concurrent pagination is deduplicated')
  const snapshot = inspector.getSnapshot()
  inspector.dispose()
  finishPage({ ok: true, value: { records: [], hasMore: false } })
  await pending
  assert.equal(controller.signal.aborted, true)
  assert.equal(inspector.getSnapshot(), snapshot)
})

test('reading older history and live conversation failures stay independent', async () => {
  type StreamCallbacks = { publish: (change: object) => void; carrierFailed: () => void; failed: () => void }
  let callbacks!: StreamCallbacks, finishPage!: (value: object) => void
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async () => new Promise(resolve => { finishPage = resolve }))
  const livePage = { type: 'replace', entries: [], hasMore: true, page: {} }
  callbacks.publish(livePage)
  const pending = inspector.older()
  callbacks.failed()
  finishPage({ ok: false })
  await pending
  assert.equal(inspector.getSnapshot().conversationError, 'detail.loadError')
  assert.ok(inspector.getSnapshot().historyRetry)
  callbacks.carrierFailed()
  assert.equal(inspector.getSnapshot().conversationError, 'detail.connection')
  assert.ok(inspector.getSnapshot().historyRetry)
  callbacks.publish(livePage)
  assert.equal(inspector.getSnapshot().conversationError, '')
  assert.ok(inspector.getSnapshot().historyRetry)
  const retry = inspector.older()
  callbacks.carrierFailed()
  finishPage({ ok: true, value: { records: [], hasMore: false } })
  await retry
  assert.equal(inspector.getSnapshot().conversationError, 'detail.connection')
  assert.equal(inspector.getSnapshot().historyRetry, undefined)
  inspector.dispose()
})

test('a reconnect during history paging keeps one request and the original history boundary', async () => {
  let callbacks: any, finish!: (value: object) => void
  const requests: any[] = []
  const entry = (seq: number) => ({ event: { seq, time: seq, type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: `Message ${seq}` }] } } } })
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async request => {
    requests.push(request)
    return new Promise(resolve => { finish = resolve })
  })
  callbacks.publish({ type: 'replace', entries: [entry(10), entry(11)], hasMore: true, page: {} })
  const pending = inspector.older()
  callbacks.carrierFailed()
  callbacks.publish({ type: 'replace', entries: [entry(11), entry(12)], hasMore: true, page: {} })
  assert.equal(inspector.getSnapshot().status, 'paging', 'a replacement stream does not finish the in-flight page request')
  await inspector.older()
  assert.equal(requests.length, 1, 'reconnect must not permit a second pagination request')
  assert.equal(requests[0].beforeSeq, 10)
  assert.equal(requests[0].throughSeq, 11)
  finish({ ok: true, value: { records: [entry(8), entry(9)], hasMore: false } })
  await pending
  assert.equal(inspector.getSnapshot().cursor, 11)
  assert.equal(inspector.getSnapshot().items.map((row: any) => row.seq).join(','), '8,9')
  assert.equal(inspector.getSnapshot().status, 'ready')
  inspector.dispose()
})

test('execution records include nested PTC calls and outcomes using their own identities', async () => {
  const data = { rootCallId: 'outer', parentCallId: 'outer', subCallId: 'outer:ptc:1', name: 'read_file', arguments: { path: '中文 文件.ts' } }
  const entry = (seq: number, type: string, payload: object) => ({ event: { seq, time: seq, type, data: payload } })
  const start = entry(1, 'tool/ptc-dispatch-start', data)
  const end = entry(2, 'tool/ptc-dispatch', { ...data, isError: true,
    content: [{ type: 'text', text: 'literal **failure**' }, { type: 'reasoning', text: 'private' }] })
  const started = plugin.detailRecord(start) as any, settled = plugin.detailRecord(end) as any
  assert.equal(started.kind, 'tool')
  assert.equal(started.format, 'json')
  assert.equal(started.toolName, 'read_file')
  assert.equal(started.callId, data.subCallId)
  assert.equal(started.parentCallId, data.parentCallId)
  assert.equal(started.text, JSON.stringify(data.arguments, null, 2))
  for (const args of ['{"literal":true}', null, ['entry'], 7, false]) {
    assert.equal(plugin.detailRecord(entry(3, 'tool/ptc-dispatch-start', { ...data, arguments: args })).text,
      JSON.stringify(args, null, 2), 'PTC arguments are already decoded JSON values, including strings and null')
  }
  assert.equal(settled.kind, 'error')
  assert.equal(settled.format, 'code')
  assert.equal(settled.toolName, 'read_file', 'a completion-only page must retain the tool name')
  assert.equal(settled.callId, data.subCallId)
  assert.equal(settled.parentCallId, data.parentCallId)
  assert.equal(settled.text, 'literal **failure**')
  assert.match(settled.label, /read_file/)
  for (const code of ['ABORTED', 'ABORTED_BEFORE_DISPATCH']) {
    const cancelled = plugin.detailRecord(entry(3, 'tool/ptc-dispatch', { ...data, name: 'subagent', isError: true,
      error: { code }, content: [{ type: 'text', text: 'Cancelled' }] }))
    assert.equal(cancelled.kind, 'tool')
    assert.match(cancelled.label, /已中断.*subagent|Interrupted.*subagent/i)
    assert.equal(cancelled.text, 'Cancelled')
  }
  assert.equal(plugin.detailRecord(entry(3, 'tool/ptc-dispatch', { ...data, isError: false, content: [{ type: 'text', text: 'File contents' }] })).kind, 'tool')
  let callbacks: any
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async () => ({ ok: true, value: { records: [start], hasMore: false } }))
  callbacks.publish({ type: 'replace', entries: [end], hasMore: true, page: {} })
  assert.equal(inspector.getSnapshot().items.length, 1)
  assert.equal(inspector.getSnapshot().items[0].callId, data.subCallId)
  await inspector.older()
  assert.equal(inspector.getSnapshot().items.length, 1)
  assert.equal(inspector.getSnapshot().items[0].format, 'json')
  inspector.dispose()
})

test('paging an already historical view stays locked through reconnect and releases after a failed request', async () => {
  let callbacks: any, finish!: (value: object) => void, reads = 0
  const initial = { status: 'ready', earlier: true, items: [], firstSeq: 10, cursor: 90, hasMore: true, projections: {}, error: '' }
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async request => {
    reads++
    assert.equal(request.beforeSeq, 10)
    assert.equal(request.throughSeq, 90)
    return new Promise(resolve => { finish = resolve })
  }, initial)
  const pending = inspector.older()
  callbacks.failed()
  await inspector.older()
  callbacks.publish({ type: 'replace', entries: [], hasMore: true, page: {} })
  assert.equal(inspector.getSnapshot().status, 'paging')
  await inspector.older()
  assert.equal(reads, 1)
  finish({ ok: false })
  await pending
  assert.equal(inspector.getSnapshot().status, 'error')
  const retry = inspector.older()
  assert.equal(reads, 2)
  finish({ ok: true, value: { records: [], hasMore: true } })
  await retry
  assert.equal(inspector.getSnapshot().status, 'ready')
  inspector.dispose()
  await inspector.older()
  assert.equal(reads, 2, 'disposed readers never start new page requests')
})

test('terminal turn failures use the published end reason and never render raw authentication diagnostics', () => {
  const record = (reason: object) => plugin.detailRecord({ event: { seq: 1, time: 1, type: 'turn/end', data: { turn: 1, reason } } })
  const failed = record({ kind: 'error', error: { code: 'NETWORK', message: 'Provider connection failed' } })
  assert.equal(failed.kind, 'error')
  assert.equal(failed.format, 'text')
  assert.equal(failed.text, 'Provider connection failed')
  const auth = record({ kind: 'error', error: { code: 'AUTH', message: 'Do not display fixture-credential' } })
  assert.equal(auth.kind, 'error')
  assert.equal(auth.text, '模型身份验证失败，请检查模型配置。')
  assert.equal(record({ kind: 'error', error: { future: 'unrecognized payload' } }).text, '执行未完成，请稍后重试。')
  for (const kind of ['completed', 'aborted', 'blocked', 'interrupted', 'future']) assert.equal(record({ kind }).kind, 'skip')
})

for (const origin of ['append', 'tail-reconnect', 'history']) test(`execution details explain output-token exhaustion from ${origin}`, async () => {
  let callbacks: any
  const reply = { event: { seq: 1, time: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Partial answer' }] } } } }
  const cutoff = { event: { seq: 2, time: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'max-tokens' } } } }
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async () => ({ ok: true, value: { records: [reply, cutoff], hasMore: false } }))
  try {
    if (origin === 'history') {
      callbacks.publish({ type: 'replace', entries: [{ ...reply, event: { ...reply.event, seq: 3 } }], hasMore: true, page: {} })
      await inspector.older()
    } else if (origin === 'append') {
      callbacks.publish({ type: 'replace', entries: [reply], hasMore: false, page: {} })
      callbacks.publish({ type: 'append', entry: cutoff })
    } else {
      for (let index = 0; index < 2; index++) callbacks.publish({ type: 'replace', entries: [reply, cutoff], hasMore: false, page: {} })
    }
    const items = inspector.getSnapshot().items
    assert.equal(items.filter((item: any) => item.kind === 'error').length, 1)
    assert.equal(items[0].text, 'Partial answer')
    const error = items.find((item: any) => item.kind === 'error')
    assert.equal(error.seq, 2)
    assert.equal(error.format, 'text')
    assert.match(error.text, /输出.*Token.*上限/)
  } finally { inspector.dispose() }
})

test('detail records show user tasks, public replies, tools and execution errors without private reasoning', () => {
  const record = (type: string, data: object) => plugin.detailRecord({ type: 'event', event: { seq: 1, time: 1, type, data } })
  assert.equal(record('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Task' }] }).label, '任务')
  assert.equal(record('user/message', { source: { kind: 'system' }, content: [{ type: 'text', text: 'Context' }] }).kind, 'skip')
  const call = record('tool/call', { name: 'super_code_task', arguments: '{"action":"read"}' })
  assert.equal(call.kind, 'tool')
  assert.equal(call.label, '工具调用 · super_code_task')
  assert.equal(call.text, '{\n  "action": "read"\n}')
  const failure = record('tool/result', { message: { content: [{ type: 'tool-result', isError: true, content: [{ type: 'text', text: 'Unavailable' }] }] } })
  assert.equal(failure.kind, 'error')
  assert.equal(failure.label, '工具失败')
  assert.equal(failure.text, 'Unavailable')
  for (const code of ['ABORTED', 'ABORTED_BEFORE_DISPATCH']) {
    const result = { isError: true, toolCallId: 'cancelled', content: [{ type: 'text', text: 'Cancelled' }] }
    for (const message of [{ role: 'tool', ...result }, { content: [{ type: 'tool-result', ...result }] }]) {
      const cancelled = record('tool/result', { error: { code }, message })
      assert.equal(cancelled.kind, 'tool')
      assert.equal(cancelled.label, '已中断')
      assert.equal(cancelled.text, 'Cancelled')
    }
  }
  const reply = record('assistant/message', { message: { content: [
    { type: 'reasoning', text: 'Private reasoning' },
    { type: 'tool-call', name: 'super_code_task', text: 'Internal' },
    { type: 'text', text: 'Finished' },
  ] } })
  assert.equal(reply.text, 'Finished')
  assert.equal(record('turn/error', { message: 'Connection failed' }).text, 'Connection failed')
  assert.equal(record('turn/error', { internal: 'details' }).text, '执行未完成，请稍后重试。')
  assert.equal(record('other/event', {}).kind, 'skip')
})

test('tool details accept old and new journals, preserve incomplete arguments and follow stream pagination', async () => {
  const entry = (seq: number, type: string, data: object) => ({ event: { seq, time: seq, type, data } })
  const call = entry(10, 'tool/call', { callId: 'read-1', name: 'read_file', arguments: '{"path":' })
  const legacy = entry(11, 'tool/result', { message: { role: 'tool', toolCallId: 'read-1', isError: false,
    content: [{ type: 'text', text: 'File contents' }, { type: 'reasoning', text: 'Private' }] } })
  const modern = entry(12, 'tool/result', { message: { content: [{ type: 'tool-result', toolCallId: 'read-1', isError: false,
    content: [{ type: 'text', text: 'Next result' }, { type: 'image' }] }] } })
  assert.equal(plugin.detailRecord(call).text, '{"path":')
  assert.equal(plugin.detailRecord(legacy).text, 'File contents')
  assert.equal(plugin.detailRecord(modern).text, 'Next result\n\n[图片]')
  assert.equal(plugin.detailRecord(entry(13, 'tool/call', {})).kind, 'skip')
  assert.equal(plugin.detailRecord(entry(14, 'tool/result', {})).kind, 'skip')
  let callbacks: any
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async () => ({ ok: true, value: { records: [call, legacy], hasMore: false } }))
  callbacks.publish({ type: 'replace', entries: [modern], hasMore: true, page: {} })
  await inspector.older()
  assert.equal(inspector.getSnapshot().items.map((item: { seq: number }) => item.seq).join(','), '10,11')
  assert.equal(inspector.getSnapshot().earlier, true)
  assert.equal(inspector.getSnapshot().cursor, 12)
  assert.equal(inspector.getSnapshot().items[0].kind, 'tool')
  assert.equal(inspector.getSnapshot().items[1].text, 'File contents')
  inspector.dispose()
})

test('execution records distinguish assistant Markdown from literal user input, tool payloads and errors', () => {
  const record = (type: string, data: object) => plugin.detailRecord({ event: { seq: 1, time: 1, type, data } })
  const markdown = '## Result\n\n- **Verified**\n\n```ts\nconst count = 1\n```'
  const assistant = record('assistant/message', { message: { content: [{ type: 'text', text: markdown }] } })
  assert.equal(assistant.format, 'markdown')
  assert.equal(assistant.text, markdown)
  assert.equal(record('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: markdown }] }).format, 'text')
  assert.equal(record('tool/call', { name: 'custom', arguments: '{"command":"<script>literal</script>"}' }).format, 'json')
  assert.equal(record('tool/call', { name: 'custom', arguments: '{"partial":' }).format, 'json')
  for (const failed of [false, true]) {
    const content = [{ type: 'text', text: '# literal output\n<script>literal</script>' }]
    for (const message of [{ role: 'tool', toolCallId: 'c', isError: failed, content },
      { content: [{ type: 'tool-result', toolCallId: 'c', isError: failed, content }] }]) {
      const result = record('tool/result', { message })
      assert.equal(result.format, 'code')
      assert.equal(result.text, content[0].text)
    }
  }
  assert.equal(record('turn/error', { message: markdown }).format, 'text')
})

test('reopening a historical page preserves its records and cursor across stream reconnects', async () => {
  let callbacks: any
  const initial = { status: 'ready', earlier: true, items: [{ seq: 10, text: 'Historical task' }], firstSeq: 10, cursor: 90, hasMore: true, projections: {}, error: '' }
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, signal: new AbortController().signal, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async request => {
    assert.equal(request.beforeSeq, 10)
    assert.equal(request.throughSeq, 90)
    return { ok: true, value: { records: [], hasMore: false } }
  }, initial)
  inspector.start()
  callbacks.publish({ type: 'replace', entries: [], hasMore: true, page: { projections: { values: { tokenUsage: { outputTokens: 20 } } } } })
  assert.equal(inspector.getSnapshot().items, initial.items)
  assert.equal(inspector.getSnapshot().earlier, true)
  assert.equal(inspector.getSnapshot().projections.tokenUsage.outputTokens, 20)
  await inspector.older()
  assert.equal(inspector.getSnapshot().hasMore, false)
  inspector.dispose()
})

test('a resumed recent page retains overlapping displayed records instead of shifting the reading window', () => {
  let callbacks: any
  const entry = (seq: number) => ({ event: { seq, time: seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Message ' + seq }] } } } })
  const inspector = plugin.createAgentInspector((_address, next) => {
    callbacks = next
    return { open: async () => {}, dispose: async () => {} }
  }, plugin.agentDetailAddress({ id: 'root' }), async () => assert.fail('no page expected'))
  callbacks.publish({ type: 'replace', entries: [entry(10), entry(11)], hasMore: true, page: {} })
  callbacks.publish({ type: 'replace', entries: [entry(11), entry(12)], hasMore: true, page: {} })
  assert.equal(inspector.getSnapshot().items.map((item: { seq: number }) => item.seq).join(','), '10,11,12')
  assert.equal(inspector.getSnapshot().firstSeq, 10)
  assert.equal(inspector.getSnapshot().cursor, 12)
  inspector.dispose()
})

function workspaceFixture() {
  const react = {
    createElement: (type: unknown, props: any, ...children: any[]) => ({ type, props, children: children.flat() }),
    useMemo: (read: () => any) => read(), useState: (value: any) => [typeof value === 'function' ? value() : value, () => {}],
    useRef: (value: any) => ({ current: value }), useEffect: () => {}, useLayoutEffect: () => {},
    useSyncExternalStore: (_subscribe: Function, read: Function) => read(),
  }
  const subject = client({ react }), slots: any[] = []
  const context = {
    effect: () => {}, remote: { $mount: async () => () => {}, superCodeMemory: {
      saveEntry: async () => ({ ok: true, value: { kind: 'saved' } }),
    } }, settingsScope: { bind: () => ({}) },
    inject: (_deps: string[], run: Function) => { if (_deps.join(',') !== 'sessions,sidebarRightTabs' && !_deps.includes('remote.skills')) run(context) },
    slots: { inject: (_name: string, register: Function) => {
      const result = register(); if (result?.[Symbol.iterator]) for (const _ of result) { /* Register tab types. */ }
    }, register: (config: any, component: any) => { slots.push({ config, component }); return () => {} } },
    sidebarRightTabs: { register: () => () => {} }, sessions: {}, sidebarRight: {},
  }
  subject.apply(context)
  const slot = slots.find(row => row.config.key === 'dsh-super-code' && row.config.name === 'sidebar.right.pane.tab')
  const tab = { signal: new AbortController().signal, visible: true, contentId: 'sidebar://super-agent-agents',
    navigation: { revision: 1, params: {} as any } }
  const props = { ...slot.config.inject(), t: (key: string) => key, sessionId: 'root',
    useTabInfo: () => ({ tab }), useSessions: (select: Function) => select({ current: 'root' }) }
  return { props, tab, renderLayout: () => slot.component(props).children.find((node: { props?: Record<string, unknown> }) => node?.props?.['data-active-section']) }
}

test('workspace defaults to tasks and navigation keeps exactly one inline pane selected', () => {
  const { props, tab, renderLayout } = workspaceFixture()
  let layout = renderLayout()
  assert.equal(layout.props['data-active-section'], 'tasks')
  assert.equal(layout.children[0].type, 'nav')
  assert.deepEqual(layout.children[0].children.map((node: any) => node.props['data-workspace-section']), ['tasks', 'tree', 'memory'])
  assert.equal(layout.children[0].children.filter((node: any) => node.props['aria-pressed']).length, 1)
  assert.equal(layout.children[1].children.length, 1)
  assert.equal(layout.children[1].children[0].props.key, 'tasks')
  const click = (index: number) => {
    renderLayout().children[0].children[index].props.onClick()
  }
  click(1)
  assert.equal(renderLayout().props['data-active-section'], 'tree')
  click(2)
  layout = renderLayout()
  assert.equal(layout.props['data-active-section'], 'memory')
  assert.equal(props.workspaceStates.get(tab.signal).active, 'memory')
  click(2)
  layout = renderLayout()
  assert.equal(layout.props['data-active-section'], 'memory', 'clicking the open section retains it')
  assert.equal(layout.children[0].children.filter((node: any) => node.props['aria-pressed']).length, 1)
  assert.equal(layout.children[0].children[2].props['aria-pressed'], true)
  assert.equal(layout.children[1].children.length, 1)
  assert.equal(layout.children[1].children[0].props.key, 'memory')
  click(0)
  assert.equal(renderLayout().props['data-active-section'], 'tasks')
  click(0)
  assert.equal(renderLayout().props['data-active-section'], 'tasks')
})

test('workspace restores legacy collapsed and invalid states with the tasks pane selected', () => {
  for (const active of ['', 'removed-section', undefined]) {
    const { props, tab, renderLayout } = workspaceFixture()
    props.workspaceStates.set(tab.signal, { active })
    const layout = renderLayout()
    assert.equal(layout.props['data-active-section'], 'tasks')
    assert.equal(props.workspaceStates.get(tab.signal).active, 'tasks')
    assert.equal(layout.children[0].children.filter((node: any) => node.props['aria-pressed']).length, 1)
    assert.equal(layout.children[1].children[0].props.key, 'tasks')
  }
})

test('memory links expand their section once and repeated explicit navigation reopens it', () => {
  const { props, tab, renderLayout } = workspaceFixture()
  renderLayout()
  tab.navigation = { revision: 2, params: { memory: 'dsh-resource://super-code-memory/root?topic=notes&id=entry' } }
  let layout = renderLayout()
  assert.equal(layout.props['data-active-section'], 'memory')
  layout.children[0].children[0].props.onClick()
  assert.equal(renderLayout().props['data-active-section'], 'tasks', 'unchanged link does not undo a user switch')
  tab.navigation.revision++
  assert.equal(renderLayout().props['data-active-section'], 'memory')
  tab.signal = new AbortController().signal
  tab.contentId = 'dsh-resource://super-code-memory/root?topic=notes&id=entry'
  tab.navigation = { revision: 1, params: {} }
  assert.equal(renderLayout().props['data-active-section'], 'memory', 'legacy memory resources expand memory')
  tab.signal = new AbortController().signal
  tab.contentId = 'sidebar://super-agent-agents'
  tab.navigation = { revision: 1, params: { memory: 'invalid' } }
  assert.equal(renderLayout().props['data-active-section'], 'tasks', 'invalid links preserve the default')
  assert.notEqual(props.workspaceStates.get(tab.signal).active, 'memory')
})

test('hidden workspace remount after memory navigation keeps the editor attached to its current tab state', async () => {
  const { props, tab, renderLayout } = workspaceFixture()
  renderLayout().children[0].children[2].props.onClick()
  const memory = renderLayout().children[1].children[0].children[0]
  tab.navigation = { revision: 1, params: { memory: 'dsh-resource://super-code-memory/root?topic=notes&id=first' } }
  memory.type(memory.props)
  const original = props.memoryStates.get(tab.signal)
  tab.navigation = { revision: 2, params: { memory: 'dsh-resource://super-code-memory/root?topic=notes&id=existing' } }
  memory.type(memory.props)
  assert.equal(props.memoryStates.get(tab.signal), original, 'navigation must not replace the state captured by pending operations')
  original.editorStore.update({ draft: { sessionId: 'root', scope: 'project', topic: 'notes', id: 'new', expected: '',
    kind: 'constraint', summary: 'Title', detail: 'Content' } })
  renderLayout().children[0].children[0].props.onClick()
  assert.equal(renderLayout().props['data-active-section'], 'tasks')
  renderLayout().children[0].children[2].props.onClick()
  assert.equal(renderLayout().props['data-active-section'], 'memory')
  assert.equal(props.memoryStates.get(tab.signal).editorStore.getSnapshot().draft.summary, 'Title', 'switching sections retains the draft')
  await original.editorStore.save()
  assert.equal(props.memoryStates.get(tab.signal).selected.id, 'new', 'saving after tab navigation opens the saved entry')
})

test('memory always opens the existing library without experimental type selectors', () => {
  const { props, tab, renderLayout } = workspaceFixture()
  renderLayout().children[0].children[2].props.onClick()
  props.memoryStates.set(tab.signal, { library: 'skills' })
  for (const library of ['users', 'skills', 'legacy']) {
    tab.navigation = { revision: tab.navigation.revision + 1, params: { memory: `dsh-resource://super-code-memory/root?library=${library}` } }
    const component = renderLayout().children[1].children[0].children[0]
    const page = component.type(component.props)
    const nodes: any[] = []
    const visit = (node: any) => { if (!node || typeof node !== 'object') return; nodes.push(node); node.children?.forEach(visit) }
    visit(page)
    assert.equal(page.props.className, 'dsh-super-code-memory')
    assert.ok(nodes.some(node => node.props?.className === 'dsh-super-code-memory-workspace'))
    assert.equal(nodes.some(node => node.props?.['aria-label'] === 'vm.library'), false)
    assert.equal(nodes.some(node => node.children?.some((child: any) => ['vm.users', 'vm.skills', 'vm.legacy', 'vm.legacyHint', 'vm.import'].includes(child))), false)
  }
})


test('task feedback keeps goals, literal progress and ownership under each Agent root', () => {
  const facts = (request: string, path: string) => ({ request, latestRequest: request, goal: { kind: 'none' }, phase: 'idle',
    todos: [{ content: 'Check', status: 'completed' }, { content: 'Verify', status: 'pending' }], files: [{ path, operation: 'edit', seq: 2, tool: 'edit' }],
    activities: [], omittedTodos: 0, omittedFiles: 0 })
  const view = plugin.buildAgentView({ current: 'root', byId: {
    root: { id: 'root', title: 'Coordinator', running: false, projectionValues: { superCodeFeedback: facts('Build UI', '/p/app.ts') } },
    child: { id: 'child', title: 'UI Engineer', parentId: 'root', running: false, projectionValues: { superCodeFeedback: facts('Verify UI', '/p/app.ts') } },
    foreign: { id: 'foreign', title: 'Other', projectionValues: { superCodeFeedback: facts('Other work', '/p/foreign.ts') } },
  } })
  const model = plugin.taskFeedbackRows(view)
  assert.equal(model.tasks.length, 2)
  assert.equal(model.tasks[0].owner, 'Coordinator')
  assert.equal(model.tasks[1].owner, 'UI Engineer')
  assert.equal(model.tasks[1].done, 1)
  assert.equal(model.tasks[1].total, 2)
  assert.equal(model.tasks[1].source, 'request')
  assert.equal(model.files.length, 1)
  assert.equal(model.files[0].sources.length, 2)
  assert.equal(plugin.feedbackStatus({ ...model.tasks[0], root: view.root }).label, '待命', 'idle must not be labeled completed')
})

test('task feedback degrades for unknown tools, missing records and new host projections', () => {
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', running: true,
    projectionValues: { futureOptimization: { value: 1 } } } } })
  const model = plugin.taskFeedbackRows(view)
  assert.equal(model.tasks[0].source, 'none')
  assert.equal(model.tasks[0].total, 0)
  assert.equal(model.partial, true)
  assert.equal(plugin.feedbackStatus(model.tasks[0]).label, '运行中')
  assert.equal(plugin.feedbackStatus({ node: { running: true }, facts: { phase: 'waiting' } }).label, '等待确认')
  assert.equal(plugin.feedbackStatus({ node: {}, facts: { phase: 'waiting' } }).label, '等待确认')
  assert.equal(plugin.feedbackStatus({ node: {}, facts: { phase: 'running' } }).label, '运行中')
})

test('task sidebar shows recorded progress and individual actions without a todo checklist', () => {
  let state = taskFeedbackProjection.init({ cwd: '/project' } as Parameters<typeof taskFeedbackProjection.init>[0], 0 as Parameters<typeof taskFeedbackProjection.init>[1])
  const append = (type: string, data: object) => {
    const seq = state.cursor + 1
    state = taskFeedbackProjection.apply(state, { seq, time: seq * 1000, type, data } as Parameters<typeof taskFeedbackProjection.apply>[1])
  }
  const items = () => {
    const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root',
      projectionValues: { superCodeFeedback: taskFeedbackProjection.wire.view(state) } } } })
    return plugin.feedbackListItems(plugin.taskFeedbackRows(view), view.root, false)
  }
  const summarize = (rows: ReturnType<typeof items>) => rows.filter(row => row.kind === 'activity')
    .map(row => `${row.activity.tool}:${row.activity.status}`).join(',')
  append('turn/start', { turn: 1 })
  append('tool/call', { callId: 'previous', name: 'read', arguments: { path: 'previous.ts' } })
  append('turn/end', { reason: { kind: 'completed' } })
  append('turn/start', { turn: 2 })
  append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Update the export' }] })
  append('assistant/message', { turn: 2, message: { content: [{ type: 'text', text: 'I’m checking the export rules.' }, { type: 'tool-call' }] } })
  append('tool/call', { callId: 'wrapper', name: 'run_code', arguments: { description: 'Check the export' } })
  append('tool/ptc-dispatch', { subCallId: 'read', parentCallId: 'wrapper', name: 'read', arguments: { path: 'export.ts' }, isError: false })
  append('tool/ptc-dispatch-start', { subCallId: 'edit', parentCallId: 'wrapper', name: 'edit', arguments: { path: 'export.ts' } })
  const active = items()
  assert.equal(active.find(row => row.kind === 'progress')?.content, 'I’m checking the export rules.')
  assert.equal(summarize(active), 'edit:running,read:succeeded')
  assert.equal(active.find(row => row.kind === 'task')?.row.total, 0)
  assert.equal(active.some(row => row.kind === 'step'), false)
  assert.equal(active.some(row => row.kind === 'result'), false)
  assert.equal(active.some(row => row.label === 'feedback.noSteps'), false)
  append('tool/ptc-dispatch', { subCallId: 'edit', parentCallId: 'wrapper', name: 'edit', isError: true })
  append('tool/call', { callId: 'check', name: 'bash', arguments: { command: 'npm test' } })
  append('turn/end', { reason: { kind: 'interrupted' } })
  const interrupted = items()
  assert.equal(summarize(interrupted), 'bash:interrupted,edit:failed,run_code:interrupted,read:succeeded')
  assert.equal(interrupted.find(row => row.activity?.tool === 'bash').activity.description, '')
  const activeEdit = active.find(row => row.activity?.tool === 'edit')
  const interruptedEdit = interrupted.find(row => row.activity?.tool === 'edit')
  assert.equal(interruptedEdit.key, activeEdit.key)
  assert.notEqual(interruptedEdit.signature, activeEdit.signature)
  append('turn/start', { turn: 3 })
  assert.equal(items().some(row => row.kind === 'progress' || row.kind === 'activity'), false)
  for (let index = 0; index < 8; index++) append('tool/call', { callId: `verify-${index}`, name: 'read', arguments: { path: `export-${index}.ts` } })
  const recent = items().filter(row => row.kind === 'activity')
  assert.equal(recent.length, 6)
  assert.equal(recent[0].activity.callId, 'verify-7')
  assert.equal(recent.at(-1).activity.callId, 'verify-2')
  append('todo/write', { todos: [{ content: 'Verify export', status: 'in_progress' }] })
  const withChecklist = items()
  assert.equal(withChecklist.find(row => row.kind === 'step')?.todo.content, 'Verify export')
  assert.equal(summarize(withChecklist), summarize(recent))
  append('assistant/message', { turn: 3, message: { content: [{ type: 'text', text: '已修改导出逻辑。测试仍失败。' }] } })
  assert.equal(items().find(row => row.kind === 'progress')?.content, '已修改导出逻辑。测试仍失败。')
  append('turn/end', { reason: { kind: 'completed' } })
  assert.equal(items().find(row => row.kind === 'result')?.content, '已修改导出逻辑。测试仍失败。')
  assert.equal(items().some(row => row.kind === 'progress'), false)
})

test('a journal output-token cutoff is visible as an error in the task sidebar and a completed continuation clears it', () => {
  let state = taskFeedbackProjection.init({ cwd: '/project' } as any, 0 as any)
  const update = (seq: number, type: string, data: any) => { state = taskFeedbackProjection.apply(state, { seq, time: seq * 1000, type, data } as any) }
  const status = () => {
    const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', running: false,
      projectionValues: { superCodeFeedback: taskFeedbackProjection.wire.view(state) } } } })
    return plugin.feedbackStatus({ ...plugin.taskFeedbackRows(view).tasks[0], root: view.root })
  }
  update(0, 'turn/start', { turn: 1 })
  update(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Finish implementation' }] })
  update(2, 'turn/end', { turn: 1, reason: { kind: 'max-tokens' } })
  assert.equal(status().tone, 'error')
  assert.equal(status().label, '执行出错')
  update(3, 'turn/start', { turn: 2 })
  update(4, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  assert.equal(status().label, '待命')
})

test('共享任务只取当前主会话，切换项目时清除旧分工，长清单按需展开且不计入待办', () => {
  const tasks = Array.from({ length: 600 }, (_, index) => ({
    id: 'task-' + index, subject: 'Shared ' + index, status: 'pending', ready: true, ownerId: 'child',
  }))
  const anotherTeam = { enabled: true, tasks: [{ id: 'other', subject: 'Unrelated', status: 'in_progress' }] }
  const byId = {
    main: { id: 'main', projectionValues: { agentTeam: { enabled: true, tasks }, superCodeFeedback: {
      todos: [{ content: 'My own task', status: 'completed' }], files: [],
    } } },
    child: { id: 'child', parentId: 'main', title: 'Reader', projectionValues: { agentTeam: anotherTeam } },
    other: { id: 'other', projectionValues: { agentTeam: anotherTeam } },
  }
  const view = plugin.buildAgentView({ current: 'child', byId })
  const model = plugin.taskFeedbackRows(view)
  assert.equal(view.root, 'main')
  assert.equal(model.tasks[0].total, 1)
  assert.equal(model.tasks[0].done, 1)
  const first = plugin.feedbackListItems(model, view.root, false)
  const preview = first.filter(item => item.kind === 'shared')
  assert.equal(preview.length, 3)
  assert.equal(preview[0].shared.ownerName, 'Reader')
  assert.equal(preview.some(item => item.shared.id === 'other'), false)
  const more = first.find(item => item.label === 'feedback.moreShared')
  const expanded = plugin.feedbackListItems(model, view.root, false, new Map([[more.key, more.version]]))
  assert.equal(expanded.filter(item => item.kind === 'shared').length, 600)
  const layout = plugin.feedbackListLayout(expanded)
  assert.ok(Number.isFinite(layout.height))
  const visible = plugin.feedbackListWindow(layout, layout.height / 2, 440)
  assert.ok(visible.end - visible.start < 35)
  const other = plugin.buildAgentView({ current: 'other', byId })
  const switched = plugin.feedbackListItems(plugin.taskFeedbackRows(other), other.root, false)
  assert.equal(switched.filter(item => item.kind === 'shared').map(item => item.shared.subject).join(''), 'Unrelated')
})

test('task feedback shows earlier requirements and their recorded steps separately from the live plan', () => {
  const facts = { request: 'Initial task', latestRequest: 'Latest task', goal: { kind: 'none' }, todos: [{ content: 'Current step', status: 'pending' }],
    history: [{ seq: 1, request: 'Initial task', todos: [{ content: 'Earlier step', status: 'in_progress' }], omittedTodos: 0 },
      { seq: 4, request: 'Middle task', todos: [{ content: 'Verified step', status: 'completed' }], omittedTodos: 2 }],
    omittedRequests: 1, activities: [], files: [] }
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', projectionValues: { superCodeFeedback: facts } } } })
  const model = plugin.taskFeedbackRows(view), collapsed = plugin.feedbackListItems(model, view.root, false)
  assert.equal(model.tasks[0].title, 'Latest task')
  assert.equal(collapsed.some(item => item.kind === 'request' || item.historical), false)
  const expand = new Map(collapsed.filter(item => item.kind === 'disclosure').map(item => [item.key, item.version]))
  const items = plugin.feedbackListItems(model, view.root, false, expand)
  assert.equal(model.tasks[0].total, 1, 'historical steps must not inflate current progress')
  const requests = items.filter(item => item.kind === 'request')
  assert.equal(requests.map(item => item.content).join(','), 'Latest task,Middle task,Initial task')
  assert.equal(requests[0].historical, undefined)
  assert.ok(requests.slice(1).every(item => item.historical))
  const steps = items.filter(item => item.kind === 'step')
  assert.equal(steps.map(item => item.todo.content).join(','), 'Current step,Verified step,Earlier step')
  assert.equal(steps[0].historical, undefined)
  assert.equal(steps[2].historical, true)
  assert.equal(steps[2].todo.status, 'in_progress', 'a historical step is not completed by inference')
  assert.equal(items.filter(item => item.label === 'feedback.historyPartial').length, 1)
  assert.equal(new Set(items.map(item => item.key)).size, items.length)
  const repeated = plugin.feedbackListItems(plugin.taskFeedbackRows(plugin.buildAgentView({ current: 'root', byId: {
    root: { id: 'root', projectionValues: { superCodeFeedback: { ...facts, latestRequest: 'Initial task' } } },
  } })), 'root', false, expand)
  assert.equal(repeated[0].row.title, 'Initial task')
  assert.equal(repeated.filter(item => item.kind === 'request' && !item.historical).length, 0, 'new requirements start collapsed')
  assert.equal(repeated.filter(item => item.kind === 'request' && item.historical).length, 2)
})


test('feedback file labels keep full identity and shorten only a workspace path boundary', () => {
  const paths = ['/project/src/sidebar.ts', '/project/client/sidebar.ts', '/project-other/sidebar.ts']
  const view = plugin.buildAgentView({ current: 'root', byId: {
    root: { id: 'root', running: false, cwd: '/project', projectionValues: { superCodeFeedback: { files: paths.map(path => ({ path, operation: 'edit', seq: 1, tool: 'edit' })) } } },
    win: { id: 'win', parentId: 'root', running: false, projectionValues: { workingDirectory: 'C:\\project\\', superCodeFeedback: {
      files: [{ path: 'C:\\project\\src\\sidebar.ts', operation: 'edit', seq: 2, tool: 'edit' }],
    } } },
  } })
  const files = plugin.taskFeedbackRows(view).files
  assert.equal(files.length, 4, 'same basenames must retain separate file records')
  const file = (path: string) => files.find((value: any) => value.path === path)
  assert.equal(file('/project/src/sidebar.ts').name, 'sidebar.ts')
  assert.equal(file('/project/src/sidebar.ts').directory, 'src')
  assert.equal(file('/project/client/sidebar.ts').directory, 'client')
  assert.equal(file('/project-other/sidebar.ts').directory, '/project-other')
  assert.equal(file('C:\\project\\src\\sidebar.ts').directory, 'src')
})

test('反馈文件按来源顺序选择目录，下一次聚合使用更新后的目录', () => {
  for (const [cwd, separator] of [['/project', '/'], ['C:\\项目 目录', '\\'], ['\\\\server\\share', '\\']]) {
    const path = [cwd, 'nested', 'src', 'file.ts'].join(separator)
    const files = [{ path, operation: 'edit', seq: 1, tool: 'edit' }]
    const nodes = {
      root: { id: 'root', cwd: '/unrelated', projectionValues: { superCodeFeedback: { files } } },
      nested: { id: 'nested', parentId: 'root', cwd: cwd + separator + 'nested', projectionValues: { superCodeFeedback: { files } } },
      broad: { id: 'broad', parentId: 'root', projectionValues: { workingDirectory: cwd, superCodeFeedback: { files } } },
    }
    const view = { root: 'root', nodes: new Map(Object.values(nodes).map(node => [node.id, node])),
      children: new Map([['root', ['nested', 'broad']]]), ancestors: new Set(['root']) }
    const first = plugin.taskFeedbackRows(view).files
    assert.equal(first.length, 1)
    assert.equal(first[0].path, path)
    assert.equal(first[0].directory, 'src')
    assert.deepEqual(Array.from(first[0].sources, (source: any) => source.node.id), ['root', 'nested', 'broad'])
    Object.assign(view.nodes.get('nested')!, { cwd: '/moved' })
    const changed = plugin.taskFeedbackRows(view).files
    assert.equal(changed[0].directory, 'nested/src')
    assert.equal(first[0].directory, 'src')
  }
})

test('expanded feedback includes every loaded descendant, step, activity and file without artificial paging', () => {
  const nodes = Array.from({ length: 260 }, (_, index) => ({ id: 'agent' + index, parentId: index ? 'agent0' : undefined,
    title: 'Agent ' + index, running: false, projectionValues: { superCodeFeedback: { request: 'Task ' + index,
      todos: Array.from({ length: 12 }, (_, step) => ({ content: 'Step ' + step, status: step < 6 ? 'completed' : 'pending' })),
      activities: Array.from({ length: 80 }, (_, seq) => ({ seq, callId: 'call' + seq, description: 'Action ' + seq, tool: 'bash', status: 'succeeded' })),
      files: [{ path: '/project/agent' + index + '.ts', operation: 'edit', seq: 1, tool: 'edit' }],
    } } }))
  const view = plugin.buildAgentView({ current: 'agent0', byId: Object.fromEntries(nodes.map(node => [node.id, node])) })
  const model = plugin.taskFeedbackRows(view), items = plugin.feedbackListItems(model, view.root, false)
  assert.equal(model.tasks.length, 260)
  assert.equal(items.filter(item => item.kind === 'task').length, 260)
  assert.equal(items.filter(item => item.kind === 'step').length, 260 * 3)
  const allSteps = new Map(items.filter(item => item.label === 'feedback.moreSteps').map(item => [item.key, item.version]))
  assert.equal(plugin.feedbackListItems(model, view.root, false, allSteps).filter(item => item.kind === 'step').length, 260 * 12)
  assert.equal(items.filter(item => item.kind === 'activity').length, 260, 'with a plan, show only the latest successful operation per agent')
  const allActions = new Map(items.filter(item => item.label === 'feedback.moreActions').map(item => [item.key, item.version]))
  assert.equal(plugin.feedbackListItems(model, view.root, false, allActions).filter(item => item.kind === 'activity').length, 260 * 80)
  assert.equal(items.some(item => item.kind === 'tools' || item.kind === 'file'), false)
  const details = new Map(items.filter(item => item.label === 'feedback.tools' || item.kind === 'files').map(item => [item.key, item.version]))
  const opened = plugin.feedbackListItems(model, view.root, false, details)
  assert.equal(opened.filter(item => item.kind === 'tools').length, 260)
  assert.equal(opened.filter(item => item.kind === 'file').length, 260)
  assert.equal(new Set(items.map(item => item.key)).size, items.length)
  const first = opened.filter(item => item.row?.id === 'agent0')
  assert.equal(first.map(item => item.kind).join(','), ['task', 'disclosure', ...Array(3).fill('step'), 'activity-heading', 'activity', 'disclosure', 'disclosure', 'tools', 'disclosure', 'open'].join(','))
  assert.deepEqual(JSON.parse(JSON.stringify(first.find(item => item.kind === 'tools').tools)), [{ tool: 'bash', succeeded: 80, failed: 0, running: false }])
  assert.ok(items.every(item => item.signature.length < 1500), 'measurement identity must not serialize whole session projections')
})

test('variable-height feedback windows cover viewport, bound DOM, clamp shrinking/empty lists and reject stale measurements', () => {
  const items = Array.from({ length: 100000 }, (_, index) => ({ kind: 'step', key: String(index), signature: 'step' }))
  const heights = new Map([['10', { height: 900, signature: 'step' }], ['12', { height: 500, signature: 'old' }]])
  const layout = plugin.feedbackListLayout(items, heights)
  assert.equal(layout.height, 100000 * 28 + 900 - 28)
  assert.equal(layout.offsets[11] - layout.offsets[10], 900)
  assert.equal(layout.offsets[13] - layout.offsets[12], 28)
  for (const top of [0, 260, 300, 950, 9999, 300000, 2800000, 999999999]) {
    const range = plugin.feedbackListWindow(layout, top, 600)
    assert.ok(range.end - range.start <= 42, JSON.stringify(range))
    assert.ok(layout.offsets[range.start] <= range.top)
    assert.ok(layout.offsets[range.end] >= Math.min(layout.height, range.top + 600))
    assert.ok(range.top <= Math.max(0, layout.height - 600))
  }
  const empty = plugin.feedbackListWindow(plugin.feedbackListLayout([]), 100, 600)
  assert.equal([empty.start, empty.end, empty.top].join(','), '0,0,0')
  const tiny = plugin.feedbackListWindow(plugin.feedbackListLayout(items.slice(0, 2)), 999999, 600)
  assert.equal([tiny.start, tiny.end, tiny.top].join(','), '0,2,0')
})

test('feedback anchors preserve the visible fact through measurement, insertions and content changes', () => {
  const items = Array.from({ length: 100 }, (_, index) => ({ kind: 'step', key: String(index), signature: 'text' }))
  const previous = { items, layout: plugin.feedbackListLayout(items) }, top = 50 * 28 + 7
  const resized = { items, layout: plugin.feedbackListLayout(items, new Map([['0', { signature: 'text', height: 128 }]])) }
  assert.equal(plugin.feedbackListAnchor(previous, resized, top, 400), top + 100)
  const insertedItems = [{ kind: 'step', key: 'inserted', signature: 'new' }, ...items]
  const inserted = { items: insertedItems, layout: plugin.feedbackListLayout(insertedItems) }
  assert.equal(plugin.feedbackListAnchor(previous, inserted, top, 400), top + 28)
  const removed = { items: items.slice(0, 5), layout: plugin.feedbackListLayout(items.slice(0, 5)) }
  assert.equal(plugin.feedbackListAnchor(previous, removed, top, 400), 0)
  assert.equal(plugin.feedbackListAnchor(previous, { items: [], layout: plugin.feedbackListLayout([]) }, top, 400), 0)
})

function feedbackWithActions(activities: readonly object[], todos: readonly object[] = []) {
  const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', running: true, projectionValues: {
    superCodeFeedback: { todos, activities, phase: 'running', progress: { seq: 0 } },
  } } } })
  const model = plugin.taskFeedbackRows(view)
  return (expanded?: Map<string, unknown>) => plugin.feedbackListItems(model, 'root', false, expanded)
}

test('长清单保留当前动作和被连续读取遮住的失败，展开后按原始顺序显示每个步骤', () => {
  const todos = Array.from({ length: 20 }, (_, i) => ({ content: 'Step ' + i, status: i === 19 ? 'in_progress' : 'completed' }))
  const activities = Array.from({ length: 8 }, (_, seq) => ({ seq, tool: 'read', callId: String(seq), status: seq === 0 ? 'running' : seq === 1 ? 'failed' : 'succeeded' }))
  const rows = feedbackWithActions(activities, todos)
  const items = rows()
  assert.equal(items.find(row => row.kind === 'activity')?.activity.status, 'running')
  assert.ok(items.findIndex(row => row.kind === 'activity') < items.findIndex(row => row.kind === 'step'))
  assert.equal(items.find(row => row.kind === 'step')?.todo.content, 'Step 19')
  assert.equal(items.find(row => row.activity?.status === 'failed')?.activity.seq, 1)
  assert.equal(items.some(row => row.activity?.status === 'succeeded'), false)
  const more = items.find(row => row.label === 'feedback.moreSteps')
  const reads = items.find(row => row.label === 'feedback.groupedActions')
  assert.equal(more.count, 19)
  assert.equal(reads.count, 6)
  assert.ok(more.focusable && reads.focusable)
  assert.ok(items.findIndex(row => row.kind === 'step') < items.indexOf(reads))
  const expanded = rows(new Map([[more.key, more.version], [reads.key, reads.version]]))
  assert.equal(expanded.find(row => row.key === more.key)?.label, 'feedback.lessSteps')
  assert.equal(expanded.find(row => row.key === reads.key)?.expanded, true)
  assert.equal(expanded.filter(row => row.kind === 'step').map(row => row.todo.content).join(','), todos.map(todo => todo.content).join(','))
  assert.equal(expanded.filter(row => row.activity && row.focusable).map(row => row.activity.seq).sort().join(','), '0,1,2,3,4,5,6,7')
  assert.equal(new Set(expanded.map(row => row.key)).size, expanded.length)
})

test('非零退出和未知结果分别计数，最近一次失败和非零退出在新操作到达后仍可跳转', () => {
  const commands = ['running', 'failed', 'nonzero', 'returned', 'failed', 'nonzero', 'succeeded'].map((status, seq) => ({
    seq, tool: 'bash', status, description: 'raw command', exitCode: status === 'nonzero' ? seq : undefined,
  }))
  const edits = Array.from({ length: 9 }, (_, index) => ({ seq: index + commands.length, tool: 'edit', status: 'succeeded' }))
  const rows = feedbackWithActions([...commands, ...edits])
  const items = rows()
  assert.equal(items.some(row => row.kind === 'step'), false)
  assert.equal(items.filter(row => row.activity && row.focusable).map(row => row.activity.seq).join(','), '0,5,4,15,14,13')
  assert.equal(items.find(row => row.activity?.status === 'nonzero')?.activity.exitCode, 5)
  const counts = items.find(row => row.label === 'feedback.tools')
  const tools = rows(new Map([[counts.key, counts.version]])).find(row => row.kind === 'tools').tools
  assert.deepEqual({ ...tools[0] }, { tool: 'bash', succeeded: 1, failed: 2, running: true, nonzero: 2, returned: 1 })
  const more = items.find(row => row.label === 'feedback.earlierFailed')
  assert.equal(more.count, 10)
  const expanded = rows(new Map([[more.key, more.version]]))
  assert.equal(expanded.filter(row => row.activity && row.focusable).length, commands.length + edits.length)
  assert.equal(expanded.find(row => row.activity?.status === 'returned')?.activity.description, '')
  assert.equal(new Set(expanded.map(row => row.key)).size, expanded.length)
})

test('仅合并连续成功的只读操作，失败和写入都能独立定位，折叠计数按原始操作计算', () => {
  const tools = ['read', 'read', 'read', 'edit', 'edit', 'edit', 'grep', 'grep', 'grep', 'grep', 'grep', 'grep', 'grep']
  const activities = tools.map((tool, seq) => ({ seq, callId: 'reused', tool, description: `file-${seq}`, status: seq === 9 ? 'failed' : 'succeeded' }))
  const rows = feedbackWithActions(activities)
  const items = rows()
  const groups = items.filter(row => row.label === 'feedback.groupedActions')
  assert.equal(groups.map(group => group.count).join(','), '3,3')
  assert.equal(items.filter(row => row.activity?.tool === 'edit').length, 3)
  assert.equal(items.find(row => row.activity?.status === 'failed')?.activity.seq, 9)
  const more = items.find(row => row.label === 'feedback.moreActions')
  assert.equal(more.count, 3)
  const expanded = rows(new Map([...groups, more].map(row => [row.key, row.version])))
  const actions = expanded.filter(row => row.activity)
  assert.equal(actions.length, activities.length)
  assert.equal(new Set(actions.map(row => row.key)).size, activities.length)
  assert.ok(actions.every(row => row.focusable && row.activity.description === `file-${row.activity.seq}`))
})

test('多条并发调用保留最近的异常，展开后仍能定位较早的操作', () => {
  const commands = ['nonzero', 'failed', 'interrupted', 'nonzero'].map((status, seq) => ({
    seq, tool: 'bash', status, exitCode: status === 'nonzero' ? 1 : undefined,
  }))
  const running = Array.from({ length: 7 }, (_, i) => ({ seq: i + 4, tool: 'read', status: 'running' }))
  const rows = feedbackWithActions([...commands, ...running])
  const preview = rows()
  assert.equal(preview.filter(row => row.activity).map(row => row.activity.seq).join(','), '10,9,8,3,2,1')
  const more = preview.find(row => row.label === 'feedback.moreRunning')
  assert.equal(more.count, 5)
  assert.equal(rows(new Map([[more.key, more.version]])).filter(row => row.activity && row.focusable).length, 11)
  const settled = feedbackWithActions([...commands, ...running.map(item => ({ ...item, tool: 'edit', status: 'succeeded' }))])()
  assert.equal(settled.find(row => row.label === 'feedback.earlierNonzero')?.count, 5)
})

test('连续读取从两次增加到三次才折叠，展开后新到的记录沿用当前组', () => {
  const reads = Array.from({ length: 4 }, (_, seq) => ({ seq, tool: 'glob', status: 'succeeded', description: 'src/' + seq }))
  assert.equal(feedbackWithActions(reads.slice(0, 2))().filter(row => row.activity).length, 2)
  const group = feedbackWithActions(reads.slice(0, 3))().find(row => row.label === 'feedback.groupedActions')
  assert.equal(group.content, 'src/2')
  const next = feedbackWithActions(reads)(new Map([[group.key, group.version]]))
  assert.equal(next.find(row => row.key === group.key)?.content, 'src/3')
  assert.equal(next.filter(row => row.activity && row.focusable).map(row => row.activity.seq).join(','), '3,2,1,0')
})

test('only a valid current root timeline replaces its duplicate todo list', () => {
  const parent = { id: 'first', title: 'Export', status: 'active', updatedAt: 10 }
  const child = { id: 'verify', parent: 'first', title: 'Verify', status: 'blocked', note: 'Inputs', updatedAt: 11 }
  function rows(tasks: object[], activeTreeId = 'a') {
    const view = plugin.buildAgentView({ current: 'root', byId: { root: { id: 'root', projectionValues: {
      superCodeFeedback: { progress: { startedAt: 10 }, todos: [{ content: 'Export', status: 'in_progress' }] },
      timeline: { activeTreeId, trees: [{ id: 'a', title: 'Release', tasks }] },
    } } } })
    return plugin.feedbackListItems(plugin.taskFeedbackRows(view), view.root, false)
  }
  const active = rows([parent, child, { ...child, id: 'old', status: 'retired' }])
  assert.ok(Number.isFinite(plugin.feedbackListLayout(active).height))
  assert.deepEqual(Array.from(active.filter(item => item.kind === 'timeline'), item => item.timeline.title), ['Export', 'Verify'])
  assert.equal(active.find(item => item.timeline?.id === 'verify').timeline.parent, 'Export')
  assert.equal(active.some(item => item.kind === 'step'), false)
  for (const fallback of [rows([parent], 'removed'), rows([]), rows([parent, parent]), rows([{ ...parent, updatedAt: 9 }])]) {
    assert.equal(fallback.some(item => item.kind === 'timeline'), false)
    assert.equal(fallback.find(item => item.kind === 'step').todo.content, 'Export')
  }
})
