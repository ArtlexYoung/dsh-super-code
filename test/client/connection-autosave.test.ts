import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

function editor(api: object, sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  let plugin: any
  runInNewContext(readFileSync(new URL('../../dist/client.js', import.meta.url), 'utf8'), {
    setTimeout, clearTimeout, sessionStorage,
    __ModuleLoader__: { load: ({ factory }: any) => { plugin = factory((id: string) => id === 'react' ? { forwardRef: () => 'button' } : {}) } },
  })
  return plugin.createConnectionAutosave(api)
}
const initial = () => ({ revision: 1, writable: true, state: 'disabled', configuration: {
  enabled: false, allowNewConversations: true, allowCallerApproval: false, port: 23457, maxConnections: 4, maxConcurrent: 4,
  allowedDirectories: ['/project'], knownDirectories: [], directoriesConfigured: true,
} })

test('new-conversation permission saves false automatically and survives reopening the editor', async () => {
  let stored = initial(), calls = 0
  const api = { saveConfig: async (content: string, revision: string) => {
    calls++
    stored = { ...stored, revision: Number(revision) + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const save = editor(api)
  save.receive(stored)
  save.change({ allowNewConversations: false }); await save.flush()
  assert.equal(calls, 1)
  assert.equal(stored.configuration.allowNewConversations, false)
  assert.equal(save.getSnapshot().draft.allowNewConversations, false)
  assert.equal(save.getSnapshot().notice, 'saved')
  const reopened = editor(api); reopened.receive(stored)
  assert.equal(reopened.getSnapshot().draft.allowNewConversations, false)
  reopened.change({ maxConnections: '6' }); await reopened.flush()
  assert.equal(stored.configuration.allowNewConversations, false, 'unrelated edits must not enable creation')
  reopened.change({ allowNewConversations: true }); await reopened.flush()
  assert.equal(stored.configuration.allowNewConversations, true)
})

test('caller approval defaults off and autosaves both choices without changing other permissions', async () => {
  let stored = initial()
  const api = { saveConfig: async (content: string, revision: string) => {
    stored = { ...stored, revision: Number(revision) + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const save = editor(api); save.receive(stored)
  assert.equal(save.getSnapshot().draft.allowCallerApproval, false)
  save.change({ allowCallerApproval: true }); await save.flush()
  assert.equal(stored.configuration.allowCallerApproval, true)
  const reopened = editor(api); reopened.receive(stored)
  assert.equal(reopened.getSnapshot().draft.allowCallerApproval, true)
  reopened.change({ maxConnections: '6' }); await reopened.flush()
  assert.equal(stored.configuration.allowCallerApproval, true)
  reopened.change({ allowCallerApproval: false }); await reopened.flush()
  assert.equal(stored.configuration.allowCallerApproval, false)
  assert.equal(stored.configuration.allowNewConversations, true)
})

test('local snapshot updates refresh untouched fields while retaining the connection draft', async () => {
  let stored = initial(), writes = 0
  const save = editor({ saveConfig: async (content: string, expected: string) => {
    writes++
    assert.equal(expected, String(stored.revision))
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
  } })
  save.receive(stored)
  save.change({ port: '' }); await save.flush()
  stored = { ...stored, revision: 2, configuration: { ...stored.configuration, enabled: true } }
  save.revision(stored)
  assert.equal(save.getSnapshot().draft.port, '')
  assert.equal(save.getSnapshot().error, 'invalid')
  save.change({ port: '24567' }); await save.flush()
  assert.equal(writes, 1)
  assert.equal(stored.configuration.enabled, true, 'correcting the draft must not undo the locally saved MCP switch')
  assert.equal(stored.configuration.port, 24567)
})

test('automatic connection writes serialize and retain edits made during an earlier save', async () => {
  let finish!: (value: object) => void
  const calls: any[] = []
  const save = editor({ saveConfig: async (content: string, revision: string) => {
    const configuration = JSON.parse(content); calls.push({ configuration, revision })
    if (calls.length === 1) await new Promise(resolve => { finish = resolve })
    return { ok: true, value: { ok: true, snapshot: { ...initial(), revision: Number(revision) + 1, configuration } } }
  } })
  save.receive(initial())
  save.change({ enabled: true })
  save.change({ maxConnections: '8' })
  save.change({ allowedDirectories: ['/project', '/second'] })
  assert.equal(calls.length, 1)
  finish({})
  await save.flush()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].revision, '2')
  assert.equal(calls[1].configuration.enabled, true)
  assert.equal(calls[1].configuration.maxConnections, 8)
  assert.equal(calls[1].configuration.maxConcurrent, 8)
  assert.deepEqual(calls[1].configuration.allowedDirectories, ['/project', '/second'])
  assert.equal(save.getSnapshot().snapshot.revision, 3)
  assert.equal(save.getSnapshot().notice, 'saved')
  assert.equal(save.hasChanges(), false)
})

test('invalid connection input never writes and delayed number edits flush on departure', async () => {
  const calls: any[] = []
  const save = editor({ saveConfig: async (content: string, revision: string) => {
    const configuration = JSON.parse(content); calls.push(configuration)
    return { ok: true, value: { ok: true, snapshot: { ...initial(), revision: Number(revision) + 1, configuration } } }
  } })
  save.receive(initial())
  save.change({ port: '' }); await save.flush()
  assert.equal(calls.length, 0)
  assert.equal(save.getSnapshot().error, 'invalid')
  save.change({ port: '24567' }, 10000)
  assert.equal(calls.length, 0)
  await save.flush()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].port, 24567)
  assert.equal(save.getSnapshot().error, '')
  save.change({ allowedDirectories: [], enabled: true }); await save.flush()
  assert.equal(calls.length, 1)
  assert.equal(save.getSnapshot().error, 'invalid')
})

test('save conflicts and failed writes retain input without reporting success or retrying blindly', async () => {
  for (const failure of ['conflict', 'save-failed', 'transport']) {
    let calls = 0
    const save = editor({ saveConfig: async () => {
      calls++
      if (failure === 'transport') throw new Error('offline')
      return { ok: true, value: { ok: false, error: failure } }
    } })
    save.receive(initial())
    save.change({ enabled: true }); await save.flush()
    await save.flush()
    assert.equal(calls, 1)
    assert.equal(save.getSnapshot().draft.enabled, true)
    assert.equal(save.getSnapshot().snapshot.configuration.enabled, false)
    assert.equal(save.getSnapshot().error, failure === 'transport' ? 'save-failed' : failure)
    assert.equal(save.getSnapshot().notice, '')
    assert.equal(save.getSnapshot().saving, false)
  }
})

test('a failed port draft survives refresh and retries once with suggested workspaces', async () => {
  const persisted = new Map<string, string>()
  const storage = {
    getItem: (key: string) => persisted.get(key) ?? null,
    setItem: (key: string, value: string) => { persisted.set(key, value) },
    removeItem: (key: string) => { persisted.delete(key) },
  }
  const saved = initial()
  const snapshot = { ...saved, configuration: { ...saved.configuration, allowedDirectories: [], directoriesConfigured: false } }
  const suggested = { ...snapshot.configuration, port: String(snapshot.configuration.port),
    maxConnections: String(snapshot.configuration.maxConnections), allowedDirectories: ['/project'] }
  const attempts: { port: number; revision: string }[] = []
  const api = { saveConfig: async (content: string, revision: string) => {
    const configuration = JSON.parse(content)
    attempts.push({ port: configuration.port, revision })
    if (attempts.length === 1) return { ok: false }
    return { ok: true, value: { ok: true, snapshot: { ...snapshot, revision: Number(revision) + 1, configuration } } }
  } }
  const first = editor(api, storage)
  first.receive(snapshot, suggested)
  first.change({ port: '41805' }); await first.flush()
  assert.equal(first.getSnapshot().error, 'save-failed')
  const refreshed = editor(api, storage)
  refreshed.receive(snapshot, suggested)
  await refreshed.flush()
  assert.equal(refreshed.getSnapshot().draft.port, '41805')
  assert.equal(refreshed.getSnapshot().error, 'save-failed')
  assert.deepEqual(attempts, [{ port: 41805, revision: '1' }])
  await refreshed.retry()
  assert.deepEqual(attempts, [{ port: 41805, revision: '1' }, { port: 41805, revision: '1' }])
  assert.equal(refreshed.getSnapshot().snapshot.configuration.port, 41805)
  assert.equal(persisted.size, 0)
})
