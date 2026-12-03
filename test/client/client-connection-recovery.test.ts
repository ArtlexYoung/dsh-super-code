import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ConnectionService } from '../../src/connection/service.js'
import { ConnectionStore } from '../../src/connection/store.js'
import { SuperCodeConnection } from '../../src/dsh/connection.js'
import type { DelegationHost } from '../../src/connection/types.js'

// Reuse compiled code while keeping each fixture's globals and module state isolated.
const clientScript = new Script(readFileSync(new URL('../../dist/client.js', import.meta.url), 'utf8'))

function nodes(tree: any): any[] {
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...(tree.children || []).flatMap(nodes)]
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const initial = () => ({ revision: 2, writable: true, state: 'error', error: 'cleanup-failed',
  url: 'http://127.0.0.1:23457/mcp', configuration: { enabled: true, allowNewConversations: true,
    allowCallerApproval: false, port: 23457, maxConnections: 3, maxConcurrent: 3,
    allowedDirectories: ['/project'], knownDirectories: [], directoriesConfigured: true } })

function fixture(api: any, options: { home?: boolean; budgetApi?: any; budgetSection?: string; timers?: Function[];
  preset?: boolean; presetApi?: any; reload?: () => void; consent?: boolean; remote?: any; retryTimers?: Map<number, () => void> } = {}) {
  let plugin: any, Settings: any, settingsProps: any, Consent: any, consentProps: any, current: any
  const instances = new Map<Function, any>()
  const react = {
    Fragment: 'fragment', forwardRef: () => 'button',
    createElement: (type: unknown, props: any, ...children: any[]) => ({ type, props: props || {}, children: children.flat(Infinity).filter(item => item !== false && item != null) }),
    useState: (initial: any) => {
      const state = current, i = state.cursor++
      if (!(i in state.hooks)) state.hooks[i] = typeof initial === 'function' ? initial() : initial
      return [state.hooks[i], (value: any) => { state.hooks[i] = typeof value === 'function' ? value(state.hooks[i]) : value }]
    },
    useRef: (initial: any) => { const i = current.cursor++; return current.hooks[i] ||= { current: initial } },
    useMemo: (factory: Function, deps: any[]) => {
      const i = current.cursor++, old = current.hooks[i]
      if (!old || deps.some((dep, n) => !Object.is(dep, old.deps[n]))) current.hooks[i] = { deps, value: factory() }
      return current.hooks[i].value
    },
    useEffect: (effect: Function, deps: any[] = []) => {
      const state = current, i = state.cursor++, old = state.hooks[i]
      if (!old || deps.some((dep, n) => !Object.is(dep, old.deps[n]))) {
        state.effects.push(() => { old?.cleanup?.(); state.hooks[i] = { deps, cleanup: effect() } })
      }
    },
    useSyncExternalStore: (_subscribe: Function, read: Function) => read(),
  }
  Object.assign(react, { useLayoutEffect: react.useEffect })
  let retryId = 0
  clientScript.runInNewContext({
    URL, Event, AbortController,
    setTimeout: options.retryTimers ? (callback: () => void) => { options.retryTimers?.set(++retryId, callback); return retryId } : setTimeout,
    clearTimeout: options.retryTimers ? (id: number) => { options.retryTimers?.delete(id) } : clearTimeout, setInterval: (callback: Function) => { options.timers?.push(callback); return 1 }, clearInterval() {},
    window: { addEventListener() {}, removeEventListener() {}, location: { reload: () => options.reload?.() },
      dispatchEvent() {},
      __ModuleLoader__: { load: ({ factory }: any) => { plugin = factory((id: string) => id === 'react' ? react : {}) } } },
  })
  const ctx: any = {
    effect() {}, locale: { bind: () => (key: string) => key }, remote: { $mount: async () => {}, ...options.remote, superCodeConnection: api, superCodeBudgets: options.budgetApi, superCodePresets: options.presetApi },
    settingsScope: { bind: () => ({}) },
    inject: (dependencies: string[], callback: Function) => { if (dependencies.every(name => name === 'settingsScope' || name.startsWith('remote.superCode'))) callback(ctx) },
    slots: { inject: (_: string, callback: Function) => callback(), register: (config: any, component: any) => {
      if (config.name === 'settings.section') { Settings = component; settingsProps = config.inject }
      if (config.name === 'shell.overlay') { Consent = component; consentProps = config.inject }
    } },
    sidebarRightTabs: { register: () => () => {} }, sessions: {}, sidebarRight: {},
  }
  plugin.apply(ctx)
  const render = (component: Function, props: any, effects = true) => {
    current = instances.get(component) || { hooks: [] }; instances.set(component, current)
    current.cursor = 0; current.effects = []
    const tree = component(props)
    if (effects) for (const effect of current.effects) effect()
    return tree
  }
  const mount = () => {
    if (options.consent) return { type: Consent, props: { ...consentProps(), t: (key: string) => key } }
    if (options.preset) return { type: Settings, props: { ...settingsProps(), t: (key: string) => key } }
    const parent = render(Settings, { ...settingsProps(), t: (key: string) => key }, false)
    return nodes(parent).find(row => typeof row.type === 'function'
      && (options.home ? row.props.connectionApi === settingsProps().connectionApi : options.budgetSection
        ? row.props.api?.editors && (row.props.section ?? 'context') === options.budgetSection : row.props.api === settingsProps().connectionApi))!
  }
  let element = mount()
  const show = (active = true) => render(element.type, { ...element.props, active })
  return Object.assign(Object.defineProperty(show, 'props', { get: () => element.props }) as typeof show & { props: any }, {
    child: (element: any) => render(element.type, element.props),
    unmount() {
      for (const state of instances.values()) for (const hook of state.hooks) hook?.cleanup?.()
      instances.clear()
    },
    reopen() {
      for (const state of instances.values()) for (const hook of state.hooks) hook?.cleanup?.()
      instances.clear(); element = mount()
    },
  })
}
const button = (tree: any) => nodes(tree).find(row => row.type === 'button' && row.children.includes('save.retry'))

test('empty directory consent has no polling timer or repeated reads', async () => {
  const timers: Function[] = []
  let reads = 0
  const api = { pendingDirectories: async () => { reads++; return { ok: true, value: [] } } }
  const lifetime = new AbortController(), closed = Promise.withResolvers<void>()
  const render = fixture(api, { consent: true, timers, remote: { $stream: () => ({
    signal: lifetime.signal, dispose: async () => { lifetime.abort(); closed.resolve() },
    async *[Symbol.asyncIterator]() { yield { value: [], accept() {} }; await closed.promise },
  }) } })
  try {
    assert.equal(render(), null); await tick()
    assert.equal(render(), null)
    assert.equal(timers.length, 0, 'disabled consent must not own an interval')
    assert.equal(reads, 0, 'consent receives snapshots instead of polling')
  } finally { render.unmount() }
  assert.equal(lifetime.signal.aborted, true)
})

function consent() {
  const lifetime = new AbortController(), writes: string[] = []
  let update = Promise.withResolvers<any[]>(), options: any, accepts = 0, disposals = 0, fail = false
  const api = { resolveDirectory: async (id: string, decision: string) => { writes.push(id + ':' + decision); return { ok: !fail } } }
  const render = fixture(api, { consent: true, remote: { $stream: (value: any) => {
    options = value
    return { signal: lifetime.signal,
      async dispose() { disposals++; lifetime.abort(); update.resolve([]) },
      async *[Symbol.asyncIterator]() {
        while (!lifetime.signal.aborted) {
          const value = await update.promise; update = Promise.withResolvers()
          if (lifetime.signal.aborted) return
          yield { value, accept() { accepts++ } }
        }
      },
    }
  } } })
  render()
  return { render, writes, emit: (rows: any[]) => update.resolve(rows), lost: () => options.carrierFailed(),
    counts: () => ({ accepts, disposals }), fail: (value: boolean) => { fail = value } }
}

test('directory snapshots withdraw stale consent on transport loss and never send a decision themselves', async () => {
  const f = consent()
  try {
    f.emit([{ id: 'first', path: '/requested', client: 'Caller', reason: 'Test' }]); await tick()
    assert.ok(nodes(f.render()).some(row => row.children.includes('connection.approveDirectory')))
    assert.deepEqual(f.writes, [])
    f.lost(); assert.equal(f.render(), null)
    f.emit([]); await tick(); assert.equal(f.render(), null)
    assert.deepEqual(f.writes, [])
    assert.equal(f.counts().accepts, 2)
  } finally { f.render.unmount() }
  assert.equal(f.counts().disposals, 1)
})

test('consent requires an explicit retry after an uncertain decision and ignores a stale snapshot after success', async () => {
  const f = consent(), row = { id: 'first', path: '/requested', client: 'Caller', reason: 'Test' }
  const approve = () => nodes(f.render()).find(node => node.children.includes('connection.approveDirectory') && node.props.onClick)
  try {
    f.emit([row]); await tick(); f.fail(true)
    await approve().props.onClick(); await tick()
    assert.deepEqual(f.writes, ['first:approved'])
    assert.ok(nodes(f.render()).some(node => node.props.role === 'alert'))
    f.emit([row]); await tick(); assert.deepEqual(f.writes, ['first:approved'])
    f.fail(false); await approve().props.onClick(); await tick()
    assert.equal(f.render(), null)
    f.emit([row]); await tick(); assert.equal(f.render(), null)
    assert.deepEqual(f.writes, ['first:approved', 'first:approved'])
  } finally { f.render.unmount() }
})

test('a terminal directory stream failure never shows a global warning and reconnects without a reload', async () => {
  const timers = new Map<number, () => void>(), live = new AbortController(), closed = Promise.withResolvers<void>()
  const request = { id: 'new', path: '/requested', client: 'Caller', reason: 'Test' }
  let opened = 0, reads = 0, accepted = 0
  const api = { pendingDirectories: async () => { reads++; return { ok: true, value: [] } } }
  const render = fixture(api, { consent: true, retryTimers: timers, remote: { $stream: () => {
    if (++opened === 1) throw new Error('Fixture: temporarily unavailable')
    return { signal: live.signal, dispose: async () => { live.abort(); closed.resolve() },
      async *[Symbol.asyncIterator]() { yield { value: [request], accept: () => { accepted++ } }; await closed.promise } }
  } } })
  try {
    assert.equal(render(), null); await tick()
    assert.equal(render(), null, 'the failed subscription must not show a global directory warning')
    assert.equal(reads, 1)
    assert.equal(timers.size, 1)
    for (const [id, fire] of timers) { timers.delete(id); fire(); break }
    await tick()
    assert.ok(nodes(render()).some(row => row.children.includes('connection.approveDirectory')))
    assert.equal(opened, 2); assert.equal(accepted, 1); assert.equal(reads, 1); assert.equal(timers.size, 0)
  } finally { render.unmount() }
  assert.equal(live.signal.aborted, true)
})

test('directory requests still arrive when stream delivery is unsupported, and unmount stops retries', async () => {
  const timers = new Map<number, () => void>(), decisions: string[] = []
  const request = { id: 'new', path: '/requested', client: 'Caller', reason: 'Test' }
  let online = true, rows: typeof request[] = []
  const api = { pendingDirectories: async () => online ? { ok: true, value: rows } : { ok: false },
    resolveDirectory: async (id: string, decision: string) => { decisions.push(`${id}:${decision}`); return { ok: true } } }
  const render = fixture(api, { consent: true, retryTimers: timers })
  const update = async () => {
    assert.equal(timers.size, 1)
    for (const [id, fire] of timers) { timers.delete(id); fire(); break }
    await tick()
  }
  try {
    render(); await tick()
    assert.equal(render(), null)
    rows = [request]; await update()
    assert.ok(nodes(render()).some(row => row.children.includes('connection.approveDirectory')))
    online = false; await update(); assert.equal(render(), null)
    online = true; await update()
    const approve = nodes(render()).find(row => row.children.includes('connection.approveDirectory') && row.props.onClick)
    assert.deepEqual(decisions, [])
    await approve.props.onClick(); await update()
    assert.equal(render(), null)
    assert.deepEqual(decisions, ['new:approved'])
  } finally { render.unmount() }
  assert.equal(timers.size, 0)
})

test('a throwing host stream disposer does not escape consent cleanup', async () => {
  let disposals = 0
  const render = fixture({}, { consent: true, remote: { $stream: () => ({ signal: new AbortController().signal,
    async *[Symbol.asyncIterator]() { yield { value: [], accept() {} } },
    dispose() { disposals++; throw new Error('Host stream cleanup failed') },
  }) } })
  render(); await tick()
  assert.doesNotThrow(() => render.unmount())
  await tick(); assert.equal(disposals, 1)
})

for (const outcome of ['success', 'response-error', 'transport-error']) test(`disconnect waits for a pending activity poll and recovers after ${outcome}`, async () => {
  const timers: Function[] = [], writes: string[] = []
  let finish!: () => void, reads = 0, fail = outcome !== 'success'
  let connections = [{ id: 'client', name: 'Caller', version: '1', lastSeen: 1 }]
  const api = {
    readConfig: async () => ({ ok: true, value: initial() }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => ({ ok: true, value: { token: 'credential' } }),
    overview: async () => {
      const value = { connections: [...connections], sessions: [] }
      if (++reads === 2) await new Promise<void>(resolve => { finish = resolve })
      return { ok: true, value }
    },
    disconnectClient: async (id: string) => {
      writes.push(id)
      if (fail) {
        if (outcome === 'transport-error') throw new Error('Disconnected transport')
        return { ok: false }
      }
      connections = []; return { ok: true, value: { disconnected: true } }
    },
  }
  const render = fixture(api, { timers })
  const activity = () => render.child(nodes(render()).find(row => typeof row.type === 'function' && row.props.api === render.props.api && row.props.openSession))
  const disconnect = () => nodes(activity()).find(row => row.children.includes('home.disconnect') && row.props.onClick)
  try {
    activity(); await tick()
    assert.equal(disconnect().props.disabled, false)
    timers[0](); await tick()
    const action = disconnect(), pending = action.props.onClick()
    const busy = disconnect().props.disabled
    if (!busy) await disconnect().props.onClick()
    finish(); await pending; await tick()
    assert.deepEqual(writes, ['client'], 'an enabled click during a poll must run exactly once')
    assert.equal(busy, true, 'claim the action before waiting for the poll')
    if (outcome === 'success') {
      assert.equal(disconnect(), undefined)
      assert.ok(nodes(activity()).some(row => row.children.includes('home.noConnections')))
    } else {
      assert.equal(disconnect().props.disabled, false)
      assert.ok(nodes(activity()).some(row => row.props.role === 'alert' && row.children.includes('home.error')))
      fail = false
      await disconnect().props.onClick(); await tick()
      assert.deepEqual(writes, ['client', 'client'])
      assert.equal(disconnect(), undefined)
      assert.equal(nodes(activity()).some(row => row.props.role === 'alert'), false)
    }
  } finally { finish?.(); render.unmount() }
})

for (const scenario of ['poll-error', 'unmount', 'delayed-disconnect', 'no-poll']) test(`connection activity preserves an exact disconnect during ${scenario}`, async () => {
  const timers: Function[] = [], writes: string[] = []
  let finishPoll!: () => void, finishDisconnect!: () => void, reads = 0, connected = true
  const api = {
    readConfig: async () => ({ ok: true, value: initial() }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => ({ ok: true, value: { token: 'credential' } }),
    overview: async () => {
      const connections = connected ? [{ id: 'client', name: 'Caller', version: '1', lastSeen: 1 }] : []
      if (++reads === 2 && scenario !== 'no-poll') {
        await new Promise<void>(resolve => { finishPoll = resolve })
        if (scenario === 'poll-error') throw new Error('Poll unavailable')
      }
      return { ok: true, value: { connections, sessions: [] } }
    },
    disconnectClient: async (id: string) => {
      writes.push(id)
      if (scenario === 'delayed-disconnect') await new Promise<void>(resolve => { finishDisconnect = resolve })
      connected = false
      return { ok: true, value: { disconnected: true } }
    },
  }
  const render = fixture(api, { timers })
  const activity = () => render.child(nodes(render()).find(row => typeof row.type === 'function' && row.props.api === render.props.api && row.props.openSession))
  const action = () => nodes(activity()).find(row => row.children.includes('home.disconnect') && row.props.onClick)
  try {
    activity(); await tick()
    if (scenario !== 'no-poll') { timers[0](); await tick() }
    const click = action().props.onClick, pending = click()
    if (scenario === 'unmount') render.unmount()
    finishPoll?.(); await tick()
    if (scenario === 'delayed-disconnect') {
      assert.equal(action().props.disabled, true)
      await click(); timers[0](); await tick()
      assert.deepEqual(writes, ['client'])
      assert.equal(reads, 2, 'polls do not compete with a pending disconnect')
      finishDisconnect()
    }
    await pending; await tick()
    assert.deepEqual(writes, scenario === 'unmount' ? [] : ['client'])
    if (scenario === 'unmount') assert.equal(reads, 2, 'closing settings abandons a not-yet-submitted action')
    else {
      assert.equal(action(), undefined)
      assert.equal(nodes(activity()).some(row => row.props.role === 'alert'), false)
    }
  } finally { finishPoll?.(); finishDisconnect?.(); render.unmount() }
})

for (const closed of [false, true]) for (const changed of [false, true])
  test(`preset display synchronization ${changed ? 'changes metadata' : 'leaves metadata unchanged'} after settings ${closed ? 'close' : 'remain open'}`, async () => {
    let release!: () => void, reloads = 0, synchronizations = 0
    const render = fixture({}, { preset: true, reload: () => { reloads++ }, presetApi: {
      status: async () => ({ ok: true, value: { state: 'installed', id: 'super-code', authorable: true } }),
      synchronize: async () => {
        synchronizations++
        await new Promise<void>(resolve => { release = resolve })
        return { ok: true, value: { changed } }
      },
    } })
    render(); await tick()
    assert.equal(synchronizations, 1)
    if (closed) render.unmount()
    release(); await tick()
    assert.equal(reloads, changed && !closed ? 1 : 0, 'a closed settings page cannot reload the host when its earlier read completes')
  })

test('a preset status response arriving after settings close does not start display synchronization', async () => {
  let release!: () => void, synchronizations = 0, reloads = 0
  const render = fixture({}, { preset: true, reload: () => { reloads++ }, presetApi: {
    status: async () => {
      await new Promise<void>(resolve => { release = resolve })
      return { ok: true, value: { state: 'installed', id: 'super-code', authorable: true } }
    },
    synchronize: async () => { synchronizations++; return { ok: true, value: { changed: true } } },
  } })
  render(); render.unmount(); release(); await tick()
  assert.equal(synchronizations, 0)
  assert.equal(reloads, 0)
})

for (const failure of ['response', 'transport']) test(`a ${failure} credential failure after rotation removes the invalid token and recovers on reveal`, async () => {
  let stored = initial(), rotated = false, fail = true, saves = 0
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    rotateToken: async (expected: string) => {
      assert.equal(expected, String(stored.revision))
      rotated = true
      stored = { ...stored, revision: stored.revision + 1 }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
    revealToken: async () => {
      if (rotated && fail) {
        if (failure === 'transport') throw new Error('credential service unavailable')
        return { ok: false }
      }
      return { ok: true, value: { token: rotated ? 'new-fixture-token' : 'old-fixture-token' } }
    },
  })
  render.props.onSaved = () => { saves++ }
  const token = () => nodes(render()).find(row => row.props['aria-label'] === 'connection.token')
  const action = (key: string) => nodes(render()).find(row => row.children.includes(key) && row.props.onClick)!
  render(); await tick()
  assert.equal(token().props.value, 'old-fixture-token')
  await action('connection.rotate').props.onClick(); await tick()
  assert.equal(token(), undefined, 'a successfully rotated token is no longer valid and must not remain visible')
  assert.equal(action('connection.copyToken'), undefined)
  assert.equal(nodes(render()).some(row => row.children.includes('connection.error.unavailable')), true)
  assert.equal(nodes(render()).some(row => row.children.includes('connection.rotated')), false)
  assert.equal(saves, 1, 'the successful rotation changes state even if fetching its credential fails')
  fail = false
  await action('connection.showToken').props.onClick(); await tick()
  assert.equal(token().props.value, 'new-fixture-token')
  assert.equal(nodes(render()).some(row => row.children.includes('connection.error.unavailable')), false)
})

test('pending rotation clears the old credential, rejects duplicate actions and keeps a late credential hidden', async () => {
  let stored = initial(), rotated = false, rotations = 0, release!: () => void
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    rotateToken: async () => {
      rotations++
      await new Promise<void>(resolve => { release = resolve })
      rotated = true
      stored = { ...stored, revision: stored.revision + 1 }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
    revealToken: async () => ({ ok: true, value: { token: rotated ? 'new-fixture-token' : 'old-fixture-token' } }),
  })
  render(); await tick()
  const rotate = nodes(render()).find(row => row.children.includes('connection.rotate') && row.props.onClick)!
  const pending = rotate.props.onClick()
  await rotate.props.onClick()
  const hiddenWhilePending = !nodes(render()).some(row => row.props['aria-label'] === 'connection.token')
  render(false); release(); await pending; await tick()
  assert.equal(hiddenWhilePending, true)
  assert.equal(rotations, 1)
  assert.equal(nodes(render(false)).some(row => row.props['aria-label'] === 'connection.token'), false)
  render(true); await tick()
  assert.equal(nodes(render()).find(row => row.props['aria-label'] === 'connection.token').props.value, 'new-fixture-token')
})

for (const failure of ['response', 'transport']) test(`a ${failure} rotation failure allows revealing the unchanged credential again`, async () => {
  const stored = initial()
  let saves = 0
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    rotateToken: async () => {
      if (failure === 'transport') throw new Error('rotation unavailable')
      return { ok: true, value: { ok: false, error: 'save-failed' } }
    },
    revealToken: async () => ({ ok: true, value: { token: 'unchanged-fixture-token' } }),
  })
  render.props.onSaved = () => { saves++ }
  const action = (key: string) => nodes(render()).find(row => row.children.includes(key) && row.props.onClick)!
  render(); await tick()
  await action('connection.rotate').props.onClick(); await tick()
  assert.equal(saves, 0)
  assert.equal(render.props.settings.editors.connection.getSnapshot().snapshot.revision, stored.revision)
  assert.equal(nodes(render()).some(row => row.children.includes(`connection.error.${failure === 'transport' ? 'unavailable' : 'save-failed'}`)), true)
  assert.equal(nodes(render()).some(row => row.children.includes('connection.rotated')), false)
  await action('connection.showToken').props.onClick(); await tick()
  assert.equal(nodes(render()).find(row => row.props['aria-label'] === 'connection.token').props.value, 'unchanged-fixture-token')
})

test('connection settings show the actual unavailable service state when credentials cannot be revealed', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  let available = false
  const remote = new SuperCodeConnection(ctx, () => available ? {
    read: () => initial(), reveal: () => ({ token: 'fixture-token' }),
  } as ConnectionService : false)
  const api = {
    readConfig: async () => ({ ok: true, value: remote.readConfig() }),
    directories: async () => ({ ok: true, value: await remote.directories() }),
    revealToken: async () => { try { return { ok: true, value: remote.revealToken() } } catch { return { ok: false } } },
  }
  const render = fixture(api)
  render(); await tick()
  assert.equal(nodes(render()).some(row => row.props.role === 'status' && nodes(row).some(child => child.children.includes('connection.state.error'))), true,
    'a failed credential read must not hide a successfully read unavailable-service snapshot behind loading')
  assert.equal(nodes(render()).find(row => row.props.id === 'super-code-connection-port').props.disabled, true)
  assert.equal(nodes(render()).some(row => row.children.includes('connection.error.unavailable')), true)
  available = true
  const reload = nodes(render()).find(row => row.children.includes('connection.reload') && row.props.onClick)!
  await reload.props.onClick(); await tick()
  assert.equal(nodes(render()).find(row => row.props.id === 'super-code-connection-port').props.disabled, false)
  assert.equal(nodes(render()).some(row => row.props['aria-label'] === 'connection.token' && row.props.value === 'fixture-token'), true)
})

for (const failure of ['response', 'transport']) test(`a ${failure} credential failure clears an old token without hiding current settings permissions`, async () => {
  let stored = initial(), unavailable = false
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => {
      if (unavailable) {
        if (failure === 'transport') throw new Error('credential service unavailable')
        return { ok: false }
      }
      return { ok: true, value: { token: 'current-fixture-token' } }
    },
  })
  render(); await tick()
  const token = () => nodes(render()).find(row => row.props['aria-label'] === 'connection.token')
  assert.equal(token().props.value, 'current-fixture-token')
  render(false)
  stored = { ...stored, writable: false, revision: stored.revision + 1 }
  unavailable = true
  render(true); await tick()
  assert.equal(token(), undefined)
  assert.equal(nodes(render()).find(row => row.props.id === 'super-code-connection-port').props.disabled, true)
  assert.equal(nodes(render()).some(row => row.children.includes('connection.error.unavailable')), true)
  stored = { ...stored, writable: true }
  unavailable = false
  const reload = nodes(render()).find(row => row.children.includes('connection.reload') && row.props.onClick)!
  await reload.props.onClick(); await tick()
  assert.equal(nodes(render()).find(row => row.props.id === 'super-code-connection-port').props.disabled, false)
  assert.equal(token().props.value, 'current-fixture-token')
})

for (const failure of ['response', 'transport']) for (const retained of [false, true]) test(`a ${failure} directory failure updates permissions while ${retained ? 'retaining the draft' : 'receiving current settings'}`, async () => {
  let stored = initial(), unavailable = false, writes = 0
  const api = {
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => {
      if (unavailable) {
        if (failure === 'transport') throw new Error('Directory service unavailable')
        return { ok: false }
      }
      return { ok: true, value: { items: [{ path: '/project', title: 'Workspace', workspace: true, available: true }], picker: 'browse' } }
    },
    revealToken: async () => ({ ok: true, value: { token: 'credential' } }),
    saveConfig: async () => { writes++; return { ok: false } },
  }
  const render = fixture(api), editor = render.props.settings.editors.connection
  const input = () => nodes(render()).find(row => row.props.id === 'super-code-connection-port')
  try {
    render(); await tick()
    const revision = stored.revision
    if (retained) { input().props.onChange({ target: { value: '' } }); input().props.onBlur(); await tick() }
    render(false)
    stored = { ...stored, writable: false, revision: revision + 1, configuration: { ...stored.configuration, port: 24680 } }
    unavailable = true
    render(true); await tick()
    assert.equal(input().props.disabled, true, 'a failed directory read must not hide current read-only permissions')
    assert.equal(input().props.value, retained ? '' : '24680')
    assert.equal(editor.getSnapshot().snapshot.revision, retained ? revision : revision + 1)
    assert.equal(editor.getSnapshot().error, retained ? 'invalid' : '')
    assert.equal(nodes(render()).some(row => row.children.includes('connection.error.unavailable')), true)
    assert.equal(nodes(render()).some(row => row.props.type === 'checkbox' && row.props.checked), true, 'retain the previous directory list on failure')
    render(false); stored = { ...stored, writable: true }; unavailable = false; render(true); await tick()
    assert.equal(input().props.disabled, false)
    assert.equal(input().props.value, retained ? '' : '24680')
    assert.equal(writes, 0)
  } finally { render.unmount() }
})

for (const first of ['protection', 'connection']) test(`home disables both quick controls while its ${first} save is pending`, async () => {
  let budget = { revision: 1, writable: true, configuration: { deletionProtection: 'relaxed' } }
  let connection = { ...initial(), configuration: { ...initial().configuration, enabled: false } }
  let release!: () => void
  const held = () => new Promise<void>(resolve => { release = resolve })
  const budgetApi = {
    readConfig: async () => ({ ok: true, value: structuredClone(budget) }),
    saveConfig: async (content: string) => {
      if (first === 'protection') await held()
      budget = { ...budget, revision: budget.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(budget) } }
    },
  }
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(connection) }),
    overview: async () => ({ ok: true, value: { connections: [], sessions: [] } }),
    saveConfig: async (content: string) => {
      if (first === 'connection') await held()
      connection = { ...connection, revision: connection.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(connection) } }
    },
  }, { home: true, budgetApi })
  const controls = () => ({
    protection: nodes(render()).find(row => row.props.label === 'delete.mode')!,
    connection: nodes(render()).find(row => row.props['aria-label'] === 'home.mcp' && typeof row.props.onChange === 'function')!,
  })
  render(); await tick()
  const saving = controls()[first as 'protection' | 'connection'].props.onChange(first === 'protection' ? 'strict' : true)
  await tick()
  const other = controls()[first === 'protection' ? 'connection' : 'protection']
  const disabled = other.props.disabled || Boolean(other.props.busy)
  release(); await saving; await tick()
  assert.equal(disabled, true, 'an action rejected by the shared pending-write guard must not look available')
  assert.equal(controls().protection.props.disabled, false)
  assert.equal(controls().connection.props.disabled, false)
  controls()[first === 'protection' ? 'connection' : 'protection'].props.onChange(first === 'protection' ? true : 'strict')
  await tick()
  assert.equal(budget.configuration.deletionProtection, 'strict')
  assert.equal(connection.configuration.enabled, true)
})

for (const section of ['context', 'connection']) for (const failure of ['invalid', 'save-failed']) {
  test(`${section} refreshes read-only permissions without discarding a retained ${failure} draft or rebasing it`, async () => {
    let stored: any = section === 'context'
      ? { revision: 1, writable: true, defaults: {}, configuration: { maxTasks: 32 } }
      : initial()
    let fail = failure === 'save-failed', writes = 0
    const api = {
      readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
      directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
      revealToken: async () => ({ ok: true, value: { token: '' } }),
      saveConfig: async (content: string, expected: string) => {
        writes++
        if (fail) { fail = false; return { ok: true, value: { ok: false, error: 'save-failed' } } }
        assert.equal(stored.writable, true, 'known read-only settings must not submit another write')
        if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
        stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
        return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
      },
    }
    const render = fixture(api, { budgetApi: api, budgetSection: section === 'context' ? section : undefined })
    const input = () => section === 'context'
      ? nodes(render()).find(row => row.props.id === 'super-code-budget-maxTasks').children[0]()
      : nodes(render()).find(row => row.props.id === 'super-code-connection-port')
    const actions = () => nodes(render()).flatMap(row => row.props.action ? [row, row.props.action] : [row])
    const edit = (value: string) => { input().props.onChange({ target: { value } }); input().props.onBlur() }
    const editor = section === 'context' ? render.props.api.editors.context : render.props.settings.editors.connection
    render(); await tick()
    const originalRevision = stored.revision
    const draft = failure === 'invalid' ? '0' : section === 'context' ? '49' : '24567'
    edit(draft); await tick()
    assert.equal(editor.getSnapshot().error, failure)
    const previousWrites = writes
    render(false)
    stored = { ...stored, writable: false, revision: stored.revision + 1,
      configuration: { ...stored.configuration, [section === 'context' ? 'maxTasks' : 'port']: section === 'context' ? 64 : 24680 } }
    render(true); await tick()
    assert.equal(input().props.disabled, true, 'a retained draft must not hide a change to read-only permissions')
    for (const retry of actions().filter(row => row.children.includes('save.retry') && row.props.onClick)) {
      assert.equal(retry.props.disabled, true, 'retry controls also respect the current read-only permission')
    }
    assert.equal(input().props.value, draft)
    assert.equal(editor.getSnapshot().snapshot.revision, originalRevision, 'permission refresh must not rebase external configuration')
    assert.equal(writes, previousWrites)
    render(false); stored = { ...stored, writable: true }; render(true); await tick()
    assert.equal(input().props.disabled, false)
    assert.equal(input().props.value, draft)
    edit(section === 'context' ? '50' : '24568'); await tick()
    assert.equal(editor.getSnapshot().error, 'conflict', 'external changes still require an explicit reload')
    const reload = actions().find(row => row.children.includes(section === 'context' ? 'budget.reload' : 'connection.reload') && row.props.onClick)
    await reload.props.onClick(); await tick()
    assert.equal(input().props.value, section === 'context' ? '64' : '24680')
    assert.equal(editor.getSnapshot().error, '')
    edit(section === 'context' ? '50' : '24568'); await tick()
    assert.equal(editor.getSnapshot().error, '')
  })
}

for (const failure of ['invalid', 'save-failed']) test(`a retained ${failure} budget draft waits for another tab's pending save on return`, async () => {
  let stored = { revision: 1, writable: true, defaults: {}, configuration: { maxTasks: 32 } as Record<string, unknown> }
  let fail = failure === 'save-failed', hold = false, release!: () => void
  const writes: string[] = []
  const api = {
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, expected: string) => {
      writes.push(expected)
      if (fail) { fail = false; return { ok: true, value: { ok: false, error: 'save-failed' } } }
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: 'context' })
  const input = () => nodes(render()).find(row => row.props.id === 'super-code-budget-maxTasks').children[0]()
  const edit = (value: string) => { input().props.onChange({ target: { value } }); input().props.onBlur() }
  render(); await tick()
  edit(failure === 'invalid' ? '0' : '49'); await tick()
  assert.equal(render.props.api.editors.context.getSnapshot().error, failure)
  render(false)
  const { skills } = render.props.api.editors
  skills.receive((await render.props.api.readConfig()).value)
  hold = true; skills.change({ openspecSkills: true })
  render(true)
  const waiting = input().props.disabled
  if (!waiting) { edit('50'); await tick() }
  release(); await skills.flush(); await tick()
  if (waiting) { edit('50'); await tick() }
  assert.equal(stored.configuration.openspecSkills, true, 'correcting a retained draft must not cause the pending Skill choice to fail')
  assert.equal(waiting, true, 'returning to a retained draft must wait for the other local writer')
  assert.equal(stored.configuration.maxTasks, 50)
  assert.equal(render.props.api.editors.context.getSnapshot().error, '')
  assert.equal(skills.getSnapshot().error, '')
})

for (const section of ['skills', 'connection']) test(`${section} saves remain coordinated after closing and reopening settings`, async () => {
  let stored = section === 'skills' ? { revision: 1, writable: true, configuration: {} } : initial()
  let release!: () => void, writes = 0
  const api = {
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => ({ ok: true, value: { token: '' } }),
    saveConfig: async (content: string, expected: string) => {
      if (++writes === 1) await new Promise<void>(resolve => { release = resolve })
      if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: section === 'skills' ? section : undefined })
  render(); await tick()
  const edit = (key: string, value: boolean) => {
    if (section === 'skills') nodes(render()).find(row => row.props.id === `super-code-skill-${key}`).children[0]().props.onChange(value)
    else nodes(render()).find(row => row.children.includes(`connection.${key}`) && row.props.onChange).props.onChange(value)
  }
  edit(section === 'skills' ? 'openspecSkills' : 'allowNewConversations', section === 'skills')
  render.reopen(); render(); await tick()
  if (section === 'skills') edit('mattpocockSkills', true)
  assert.equal(writes, 1, 'reopening must not create a second writer for the same settings document')
  release(); await tick()
  if (section === 'connection') edit('allowCallerApproval', true)
  await tick()
  assert.equal(writes, 2)
  const configuration = stored.configuration as Record<string, unknown>
  assert.equal(configuration[section === 'skills' ? 'openspecSkills' : 'allowNewConversations'], section === 'skills')
  assert.equal(configuration[section === 'skills' ? 'mattpocockSkills' : 'allowCallerApproval'], true)
  assert.equal(nodes(render()).some(row => row.children.includes(`${section === 'skills' ? 'budget' : 'connection'}.error.conflict`)), false)
})

test('returning home waits for a pending Skill save before allowing another budget write', async () => {
  let budget = { revision: 1, writable: true, configuration: { deletionProtection: 'relaxed' } as Record<string, unknown> }
  let release!: () => void, hold = true
  const writes: string[] = []
  const render = fixture({
    readConfig: async () => ({ ok: true, value: initial() }),
    overview: async () => ({ ok: true, value: { connections: [], sessions: [] } }),
  }, { home: true, budgetApi: {
    readConfig: async () => ({ ok: true, value: structuredClone(budget) }),
    saveConfig: async (content: string, expected: string) => {
      writes.push(expected)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      if (expected !== String(budget.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      budget = { ...budget, revision: budget.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(budget) } }
    },
  } })
  const control = () => nodes(render()).find(row => row.props.label === 'delete.mode')!
  render(); await tick(); render(false)
  const { skills } = render.props.budgetApi.editors
  skills.receive((await render.props.budgetApi.readConfig()).value)
  skills.change({ openspecSkills: true })
  render(true)
  assert.equal(control().props.disabled || control().props.busy, true)
  control().props.onChange('strict'); await tick()
  assert.equal(writes.length, 1, 'even a stale event cannot start another write while the read is waiting')
  release(); await skills.flush(); await tick()
  assert.equal(control().props.disabled || Boolean(control().props.busy), false)
  control().props.onChange('strict'); await tick()
  assert.deepEqual(writes, ['1', '2'])
  assert.equal(budget.configuration.openspecSkills, true)
  assert.equal(budget.configuration.deletionProtection, 'strict')
})

test('returning home starts a fresh connection read and ignores the previous visit response', async () => {
  let stored = { ...initial(), configuration: { ...initial().configuration, enabled: false } }
  let hold = false, release!: () => void
  const writes: string[] = []
  const render = fixture({
    readConfig: async () => {
      const captured = structuredClone(stored)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      return { ok: true, value: captured }
    },
    overview: async () => ({ ok: true, value: { connections: [], sessions: [] } }),
    saveConfig: async (content: string, expected: string) => {
      writes.push(expected)
      assert.equal(expected, String(stored.revision))
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  }, { home: true, budgetApi: { readConfig: async () => ({ ok: true, value: { configuration: {}, revision: 1, writable: true } }) } })
  const control = () => nodes(render()).find(row => row.props['aria-label'] === 'home.mcp' && typeof row.props.onChange === 'function')!
  render(); await tick(); render(false)
  hold = true; render(true); await tick(); render(false)
  stored = { ...stored, revision: 3, configuration: { ...stored.configuration, enabled: true } }
  render(true); await tick()
  assert.equal(control().props.checked, true)
  release(); await tick()
  assert.equal(control().props.checked, true, 'the previous visit response must not undo the current one')
  control().props.onChange(false); await tick()
  assert.deepEqual(writes, ['3'])
  assert.equal(stored.configuration.enabled, false)
})

test('home background polling keeps controls usable and cannot undo a user save', async () => {
  let stored = { revision: 1, writable: true, configuration: { deletionProtection: 'relaxed' } }
  let hold = false, release!: () => void
  const timers: Function[] = []
  const render = fixture({
    readConfig: async () => ({ ok: true, value: initial() }),
    overview: async () => ({ ok: true, value: { connections: [], sessions: [] } }),
  }, { home: true, timers, budgetApi: {
    readConfig: async () => {
      const captured = structuredClone(stored)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      return { ok: true, value: captured }
    },
    saveConfig: async (content: string, expected: string) => {
      assert.equal(expected, String(stored.revision))
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  } })
  const control = () => nodes(render()).find(row => row.props.label === 'delete.mode')!
  render(); await tick()
  hold = true; const poll = timers[0](); await tick()
  assert.equal(control().props.disabled, false)
  control().props.onChange('strict'); await tick()
  assert.equal(stored.configuration.deletionProtection, 'strict')
  release(); await poll; await tick()
  assert.equal(control().props.value, 'strict')
  assert.equal(control().props.disabled, false)
})

test('connection runtime failure offers an explicit retry using the saved configuration and revision', async () => {
  const stored = initial(), calls: any[] = []
  const api = {
    readConfig: async () => ({ ok: true, value: stored }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => ({ ok: true, value: { token: '' } }),
    saveConfig: async (content: string, revision: string) => {
      calls.push({ configuration: JSON.parse(content), revision })
      return { ok: true, value: { ok: true, snapshot: { ...stored, revision: 3, state: 'listening', error: '', configuration: JSON.parse(content) } } }
    },
  }
  const render = fixture(api); render(); await tick()
  const retry = button(render())
  assert.ok(retry, 'runtime errors must provide a recovery action without a permanent Save button')
  assert.equal(retry.props.disabled, false)
  retry.props.onClick(); await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].revision, '2')
  assert.deepEqual(calls[0].configuration.allowedDirectories, ['/project'])
  assert.equal(calls[0].configuration.enabled, true)
  assert.equal(button(render()), undefined, 'successful recovery removes the action')
})

test('runtime retry cannot write while settings are read-only or contain an unsaved invalid draft', async () => {
  for (const writable of [false, true]) {
    const stored = { ...initial(), writable }
    let writes = 0
    const render = fixture({
      readConfig: async () => ({ ok: true, value: stored }),
      directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
      revealToken: async () => ({ ok: true, value: { token: '' } }),
      saveConfig: async () => { writes++; throw new Error('must not write') },
    })
    render(); await tick()
    if (writable) {
      const port = nodes(render()).find(row => row.props.id === 'super-code-connection-port')
      port.props.onChange({ target: { value: '' } }); port.props.onBlur(); await tick()
    }
    const retry = button(render())
    assert.ok(retry); assert.equal(retry.props.disabled, true)
    retry.props.onClick(); await tick()
    assert.equal(writes, 0)
  }
})

test('failed automatic saves retain the draft and expose a user-driven retry without blind writes', async () => {
  const stored = { ...initial(), state: 'listening', error: '' }, calls: any[] = []
  const render = fixture({
    readConfig: async () => ({ ok: true, value: stored }),
    directories: async () => ({ ok: true, value: { items: [], picker: 'unavailable' } }),
    revealToken: async () => ({ ok: true, value: { token: '' } }),
    saveConfig: async (content: string, revision: string) => {
      calls.push({ configuration: JSON.parse(content), revision })
      return calls.length === 1 ? { ok: true, value: { ok: false, error: 'save-failed' } }
        : { ok: true, value: { ok: true, snapshot: { ...stored, revision: 3, configuration: JSON.parse(content) } } }
    },
  })
  render(); await tick()
  const port = nodes(render()).find(row => row.props.id === 'super-code-connection-port')
  port.props.onChange({ target: { value: '24568' } }); port.props.onBlur(); await tick()
  assert.equal(calls.length, 1)
  const retry = button(render())
  assert.ok(retry); assert.equal(retry.props.disabled, false)
  assert.equal(nodes(render()).find(row => row.props.id === 'super-code-connection-port').props.value, '24568')
  retry.props.onClick(); await tick()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].revision, '2')
  assert.equal(calls[1].configuration.port, 24568)
  assert.equal(button(render()), undefined)
})

test('home keeps confirmed saves and their revisions when the follow-up read fails', async () => {
  for (const kind of ['protection', 'connection']) {
    let failReads = false
    const writes: any[] = []
    const connection = { ...initial(), state: 'disabled', configuration: { ...initial().configuration, enabled: false } }
    const budget = { revision: 4, writable: true, configuration: { deletionProtection: 'relaxed' } }
    const api = (snapshot: any, target: string) => ({
      readConfig: async () => failReads ? { ok: false } : { ok: true, value: snapshot },
      overview: async () => ({ ok: true, value: { connections: [], sessions: [] } }),
      saveConfig: async (content: string, revision: string) => {
        writes.push({ target, revision, configuration: JSON.parse(content) })
        failReads = true
        return { ok: true, value: { ok: true, snapshot: { ...snapshot, revision: Number(revision) + 1, configuration: JSON.parse(content) } } }
      },
    })
    const render = fixture(api(connection, 'connection'), { home: true, budgetApi: api(budget, 'protection') })
    render(); await tick()
    const control = () => nodes(render()).find(row => typeof row.props.onChange === 'function' && (kind === 'protection'
      ? row.props.label === 'delete.mode' : row.props['aria-label'] === 'home.mcp'))
    control().props.onChange(kind === 'protection' ? 'strict' : true)
    await tick()
    assert.equal(writes.length, 1)
    assert.equal(kind === 'protection' ? control().props.value : control().props.checked, kind === 'protection' ? 'strict' : true,
      'an acknowledged save must not appear to roll back after an unrelated read failure')
    assert.ok(nodes(render()).some(row => row.props.role === 'alert'))
    control().props.onChange(kind === 'protection' ? 'off' : false)
    await tick()
    assert.equal(writes[1].revision, kind === 'protection' ? '5' : '3', 'next save uses the acknowledged revision')
  }
})

for (const count of [498, 500, 520]) test(`configured directory availability survives a catalog of ${count} workspaces`, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'super-code-directory-catalog-')))
  const existing = join(root, '中文 目录'), missing = join(root, '已移除目录')
  await mkdir(existing)
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const base = initial()
  const stored = { ...base, configuration: { ...base.configuration, allowedDirectories: [existing], knownDirectories: [existing, missing] } }
  const workspaces = Array.from({ length: count }, (_, index) => ({ path: join(root, `workspace-${index}`), title: `工作区 ${index}` }))
  const remote = new SuperCodeConnection(ctx, () => ({ read: () => stored }) as ConnectionService,
    { workspaces: { list: () => workspaces }, picker: false })
  const catalog = await remote.directories()
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: catalog }),
    revealToken: async () => ({ ok: true, value: { token: 'fixture-token' } }),
  })
  render(); await tick()
  const rows = nodes(render()).filter(row => row.props.className === 'dsh-super-code-directory-row')
  const missingRow = rows.find(row => nodes(row).some(child => child.type === 'code' && child.children.includes(missing)))!
  assert.equal(nodes(missingRow).find(row => row.type === 'small').props['data-unavailable'], true)
  assert.equal(nodes(missingRow).find(row => row.type === 'input').props.disabled, true)
  assert.equal(catalog.items.find(row => row.path === existing)?.available, true,
    'configured grants must still be checked when workspace discovery reaches its limit')
  assert.equal(catalog.items.find(row => row.path === missing)?.available, false,
    'missing configured entries must not fall back to an assumed available UI row')
  assert.equal(catalog.items.filter(row => row.path === existing).length, 1)
  assert.equal(catalog.items.filter(row => row.workspace).length, Math.min(count, 500), 'workspace discovery remains bounded')
})

for (const count of [500, 501, 520]) test(`configured registered directories keep workspace metadata in a catalog of ${count}`, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'super-code-registered-catalog-')))
  const existing = join(root, '已登记 中文目录'), missing = join(root, '已登记失效目录'), custom = join(root, '自定义目录')
  await mkdir(existing); await mkdir(custom)
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const base = initial()
  const stored = { ...base, configuration: { ...base.configuration, allowedDirectories: [existing], knownDirectories: [existing, missing, custom] } }
  const workspaces = Array.from({ length: count }, (_, index) => ({ path: join(root, `workspace-${index}`), title: `工作区 ${index}` }))
  // Native workspace entities also expose these properties as prototype getters.
  const registered = (path: string, title: string) => Object.create({ get path() { return path }, get title() { return title } })
  workspaces[count - 1] = registered(existing, '已登记项目')
  workspaces[count - 2] = registered(missing, '已移除项目')
  const remote = new SuperCodeConnection(ctx, () => ({ read: () => structuredClone(stored) }) as ConnectionService,
    { workspaces: { list: () => workspaces }, picker: false })
  const catalog = await remote.directories()
  assert.deepEqual(catalog.items.find(row => row.path === existing), { path: existing, title: '已登记项目', workspace: true, available: true })
  assert.deepEqual(catalog.items.find(row => row.path === missing), { path: missing, title: '已移除项目', workspace: true, available: false })
  assert.deepEqual(catalog.items.find(row => row.path === custom), { path: custom, title: '', workspace: false, available: true })
  assert.equal(catalog.items.filter(row => row.path === existing).length, 1)
  assert.equal(catalog.items.length, 501 + Math.min(Math.max(count - 500, 0), 2), 'only saved entries may extend automatic discovery')
  assert.deepEqual(remote.readConfig(), stored, 'listing does not change configuration')
  const render = fixture({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    directories: async () => ({ ok: true, value: catalog }),
    revealToken: async () => ({ ok: true, value: { token: '' } }),
  })
  render(); await tick()
  const rows = nodes(render()).filter(row => row.props.className === 'dsh-super-code-directory-row')
  for (const path of [existing, missing]) {
    const row = rows.find(row => nodes(row).some(child => child.type === 'code' && child.children.includes(path)))!
    assert.ok(nodes(row).some(child => child.type === 'strong'))
    assert.equal(nodes(row).some(child => child.props['aria-label']?.startsWith('connection.removeDirectory:')), false,
      'registered directories must not acquire the custom-directory remove action')
  }
  const customRow = rows.find(row => nodes(row).some(child => child.type === 'code' && child.children.includes(custom)))!
  assert.ok(nodes(customRow).some(child => child.props['aria-label']?.startsWith('connection.removeDirectory:')))
})

test('picked directory aliases become one checked row and stay removed after reloading settings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-directory-ui-'))
  const target = join(root, '中文 目录'), alias = join(root, '目录 别名')
  await mkdir(target); await symlink(target, alias, 'junction')
  const ctx = new Context(), service = new ConnectionService(new ConnectionStore(join(root, 'profile')), {} as DelegationHost)
  t.after(async () => { await ctx.fiber.dispose(); await service.close(); await rm(root, { recursive: true, force: true }) })
  await service.initialize()
  const remote = new SuperCodeConnection(ctx, () => service, { workspaces: false,
    picker: { capability: () => ({ kind: 'native', pick: async () => alias }) } })
  const api = {
    readConfig: async () => ({ ok: true, value: remote.readConfig() }),
    directories: async () => ({ ok: true, value: await remote.directories() }),
    revealToken: async () => ({ ok: true, value: remote.revealToken() }),
    pickDirectory: async () => ({ ok: true, value: await remote.pickDirectory(new AbortController().signal) }),
    saveConfig: async (content: string, revision: string) => ({ ok: true, value: await remote.saveConfig(content, revision) }),
  }
  const rows = (tree: any) => nodes(tree).filter(row => row.props.className === 'dsh-super-code-directory-row')
  const wait = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 200 && !condition(); attempt++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(condition(), 'directory operation did not finish')
  }
  let render = fixture(api); render()
  await wait(() => nodes(render()).some(row => row.children.includes('connection.addDirectory') && !row.props.disabled))
  nodes(render()).find(row => row.children.includes('connection.addDirectory')).props.onClick()
  await wait(() => service.read().revision === 1 && !nodes(render()).some(row => row.props['aria-busy'] === true))
  const canonical = await realpath(target)
  assert.equal(rows(render()).length, 1, 'canonical and picker paths must not produce duplicate rows')
  assert.deepEqual(service.read().configuration.knownDirectories, [canonical])
  assert.equal(nodes(rows(render())[0]).find(row => row.type === 'input').props.checked, true)

  // Loading the catalog again must not resurrect the selected spelling of the same path.
  nodes(render()).find(row => row.children.includes('connection.reload')).props.onClick()
  await wait(() => !nodes(render()).some(row => row.props.disabled && row.children.includes('connection.reload')))
  assert.equal(rows(render()).length, 1)
  const remove = nodes(rows(render())[0]).find(row => row.props['aria-label']?.startsWith('connection.removeDirectory:'))
  remove.props.onClick()
  await wait(() => service.read().revision === 2 && !nodes(render()).some(row => row.props['aria-busy'] === true))
  assert.deepEqual(service.read().configuration.allowedDirectories, [])
  assert.deepEqual(service.read().configuration.knownDirectories, [])
  render = fixture(api); render()
  await wait(() => nodes(render()).some(row => row.children.includes('connection.addDirectory') && !row.props.disabled))
  assert.equal(rows(render()).length, 0, 'removed aliases must stay absent after reopening settings')
})

const budgetInitial = () => ({ revision: 4, writable: true, ptcMaxTimeoutMs: false, defaults: {}, configuration: {
    grillMeSkill: true, windowsBash: false, windowsBashForOfficialPresets: true, deletionProtection: 'strict',
    deletionProtectionForOfficialPresets: true, applyToOfficialPresets: true, maxTasks: 48,
    budgets: { summaryMaxTokens: 4096 },
  } })

for (const section of ['context', 'protection']) test(`${section} reset claims the operation before waiting for a pending autosave`, async () => {
  let stored = budgetInitial()
  const writes: any[] = []
  let finish!: () => void
  const api = {
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, revision: string) => {
      writes.push({ configuration: JSON.parse(content), revision })
      if (writes.length === 1) await new Promise<void>(resolve => { finish = resolve })
      if (revision !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: section })
  const action = (key: string) => nodes(render()).find(row => row.children.includes(key) && typeof row.props.onClick === 'function')
  const field = () => section === 'context' ? nodes(render()).find(row => row.props.id === 'super-code-budget-maxTasks').children[0]()
    : nodes(render()).find(row => row.props.name === 'super-code-deletion-mode')
  render(); await tick()
  const input = field()
  if (section === 'context') { input.props.onChange({ target: { value: '49' } }); input.props.onBlur() }
  else input.props.onChange('off')
  assert.equal(writes.length, 1)
  action('budget.reset').props.onClick()
  const resetting = action('budget.resetConfirm').props.onClick()
  const busyInput = field()
  const busyConfirm = nodes(render()).find(row => typeof row.props.onClick === 'function'
    && nodes(row).some(child => child.children.includes('budget.resetting')))
  assert.ok(busyConfirm, 'the confirmation remains visible while the previous write completes')
  assert.equal(busyConfirm.props.disabled, true)
  assert.equal(action('preset.cancel').props.disabled, true)
  finish(); await resetting; await tick()
  assert.equal(writes.length, 2, 'one autosave and one reset; repeated confirmation must not submit a stale revision')
  assert.equal(busyInput.props.disabled, true, 'reset must disable edits while waiting for the prior save')
  assert.deepEqual(writes.map(row => row.revision), ['4', '5'])
  assert.deepEqual(stored.configuration, section === 'context' ? { grillMeSkill: true, windowsBash: false, windowsBashForOfficialPresets: true,
    deletionProtection: 'strict', deletionProtectionForOfficialPresets: true }
    : { ...budgetInitial().configuration, deletionProtection: 'relaxed', deletionProtectionForOfficialPresets: false })
  assert.equal(nodes(render()).some(row => row.children.includes('budget.error.conflict')), false)
})

test('reset cancellation makes no write and a failed reset unlocks an explicit retry', async () => {
  let stored = budgetInitial(), fail = true
  const writes: any[] = [], api = {
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, revision: string) => {
      writes.push({ configuration: JSON.parse(content), revision })
      if (fail) return { ok: true, value: { ok: false, error: 'save-failed' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: 'context' })
  const action = (key: string) => nodes(render()).find(row => row.children.includes(key) && typeof row.props.onClick === 'function')
  render(); await tick()
  action('budget.reset').props.onClick(); action('preset.cancel').props.onClick()
  assert.equal(writes.length, 0)
  action('budget.reset').props.onClick(); await action('budget.resetConfirm').props.onClick()
  assert.deepEqual(stored, budgetInitial())
  assert.equal(nodes(render()).some(row => row.children.includes('budget.error.save-failed')), true)
  assert.equal(action('budget.resetConfirm').props.disabled, false)
  fail = false
  await action('budget.resetConfirm').props.onClick()
  assert.deepEqual(writes.map(row => row.revision), ['4', '4'])
  assert.equal(stored.revision, 5)
  assert.equal(nodes(render()).some(row => row.children.includes('budget.resetDone')), true)
})

test('a reset stops if its pending autosave returns a read-only snapshot', async () => {
  const initial = budgetInitial(), writes: any[] = []
  let finish!: (value: any) => void
  const api = {
    readConfig: async () => ({ ok: true, value: initial }),
    saveConfig: async (content: string, revision: string) => {
      writes.push({ content, revision })
      return new Promise(resolve => { finish = resolve })
    },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: 'context' })
  const action = (key: string) => nodes(render()).find(row => row.children.includes(key) && typeof row.props.onClick === 'function')
  render(); await tick()
  const input = nodes(render()).find(row => row.props.id === 'super-code-budget-maxTasks').children[0]()
  input.props.onChange({ target: { value: '49' } }); input.props.onBlur()
  action('budget.reset').props.onClick(); const resetting = action('budget.resetConfirm').props.onClick()
  finish({ ok: true, value: { ok: true, snapshot: { ...initial, revision: 5, writable: false,
    configuration: JSON.parse(writes[0].content) } } })
  await resetting; await tick()
  assert.equal(writes.length, 1, 'read-only response prevents the reset write')
  assert.equal(action('budget.resetConfirm').props.disabled, true)
  assert.equal(nodes(render()).some(row => row.children.includes('budget.resetDone')), false)
})


test('the Skill settings retain package versions after saving a switch and tolerate older hosts without metadata', async () => {
  for (const metadata of [undefined, { grillMeSkill: { version: '1.3.2' }, oilUiSkill: { version: '0.32.0' }, openspecSkills: { version: '1.17.0' }, mattpocockSkills: { version: '1.3.2' }, pstackSkills: { version: '0.15.36' } }]) {
    let stored = { revision: 1, writable: true, configuration: {} as Record<string, unknown>, skillPackages: metadata }
    const api = {
      readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
      saveConfig: async (content: string) => {
        stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
        return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
      },
    }
    const render = fixture(api, { budgetApi: api, budgetSection: 'skills' })
    render(); await tick()
    const groups = nodes(render()).filter(row => row.props.id?.startsWith('super-code-skills-'))
    assert.deepEqual(groups.map(row => row.props.title), ['skills.individual', 'skills.frontend', 'skills.workflows'])
    assert.deepEqual(groups.map(row => row.children.map((child: any) => child.props.id)), [
      ['super-code-skill-grillMeSkill'],
      ['super-code-skill-oilUiSkill', 'super-code-skill-uiUxProMaxSkill', 'super-code-skill-tasteSkill', 'super-code-skill-impeccableSkill'],
      ['super-code-skill-mattpocockSkills', 'super-code-skill-pstackSkills', 'super-code-skill-openspecSkills'],
    ])
    const versions = () => nodes(render()).flatMap(row => nodes(row.props.label))
      .filter(row => row.props.className === 'dsh-super-code-skill-version').map(row => row.children.join(''))
    assert.deepEqual(versions(), metadata ? ['v1.3.2', 'v0.32.0', 'v1.3.2', 'v0.15.36', 'v1.17.0'] : [])
    render.props.api.editors.skills.change({ grillMeSkill: true }); await render.props.api.editors.skills.flush()
    assert.equal(stored.configuration.grillMeSkill, true)
    assert.deepEqual(versions(), metadata ? ['v1.3.2', 'v0.32.0', 'v1.3.2', 'v0.15.36', 'v1.17.0'] : [])
    render.unmount()
  }
})

test('the Skill directory button calls the Remote, reports opener errors and disables headless hosts', async () => {
  let calls = 0, fail = false, canOpen = true
  const api = {
    readConfig: async () => ({ ok: true, value: { revision: 1, writable: true, configuration: {}, skills: { state: 'ready', canOpen, issues: [] } } }),
    openSkillsDirectory: async () => { calls++; if (fail) throw new Error('opener failed'); return { ok: true, value: { opened: true } } },
  }
  const render = fixture(api, { budgetApi: api, budgetSection: 'skills' })
  render(); await tick()
  const button = () => nodes(render()).find(row => row.children.includes('skills.openDirectory'))!
  assert.equal(button().props.disabled, false)
  await button().props.onClick()
  assert.equal(calls, 1)
  assert.ok(!nodes(render()).some(row => row.children.includes('skills.openFailed')))
  fail = true; await button().props.onClick()
  assert.ok(nodes(render()).some(row => row.children.includes('skills.openFailed')))
  render.unmount()
  canOpen = false
  render.reopen(); render(); await tick()
  assert.equal(button().props.disabled, true)
  assert.equal(button().props.title, 'skills.directoryUnavailable')
  render.unmount()
})

test('a hanging MCP read cannot delay budget display, a confirmed save or subsequent budget polling', async () => {
  let stored = { revision: 1, writable: true, configuration: { deletionProtection: 'relaxed' } }, reads = 0, writes = 0
  const pending = Promise.withResolvers<any>(), timers: Function[] = []
  const render = fixture({ readConfig: () => pending.promise, overview: () => pending.promise }, {
    home: true, timers, budgetApi: {
      readConfig: async () => { reads++; return { ok: true, value: structuredClone(stored) } },
      saveConfig: async (content: string) => {
        writes++; stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
        return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
      },
    },
  })
  const control = () => nodes(render()).find(row => row.props.label === 'delete.mode')!
  try {
    render(); await tick()
    assert.equal(control().props.value, 'relaxed')
    assert.equal(control().props.disabled, false)
    let completed = false
    const saving = control().props.onChange('strict').then(() => { completed = true })
    await tick()
    assert.equal(completed, true, 'an acknowledged save must not wait for optional MCP reads')
    await saving
    assert.equal(writes, 1)
    assert.equal(control().props.value, 'strict')
    assert.equal(control().props.disabled, false)
    const before = reads
    timers[0](); await tick()
    assert.ok(reads > before, 'the independent budget poll keeps running')
  } finally {
    render.unmount()
    pending.resolve({ ok: false })
    await tick()
  }
})
