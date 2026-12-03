import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { validateConfiguration } from '../../src/dsh/budgets.js'

type SettingsClient = Pick<typeof import('../../builtin/settings/budgets.js'), 'createBudgetAutosave' | 'createBudgetEditors'>

function loadSettingsClient(sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): SettingsClient {
  let plugin: SettingsClient | undefined
  runInNewContext(readFileSync(new URL('../../dist/client.js', import.meta.url), 'utf8'), {
    setTimeout, clearTimeout, sessionStorage,
    __ModuleLoader__: {
      load: ({ factory }: { factory: (requireModule: (id: string) => object) => SettingsClient }) => {
        plugin = factory(id => id === 'react' ? { forwardRef: () => 'button' } : {})
      },
    },
  })
  assert.ok(plugin, 'The built client must register its settings exports')
  return plugin
}

// Each editor owns its state, so the tests can share the loaded client bundle.
const { createBudgetAutosave, createBudgetEditors } = loadSettingsClient()
const editor = (api: object, section: string) => createBudgetAutosave(api, section)

for (const [section, key, initial, changed] of [
  ['skills', 'grillMeSkill', false, true],
  ['shell', 'windowsBash', true, false],
  ['protection', 'deletionProtection', 'relaxed', 'strict'],
  ['context', 'maxTasks', '32', '48'],
] as const) test(`${section} keeps a return to the original value while its first save is pending`, async () => {
  let stored = { revision: 1, writable: true, configuration: { maxTasks: 32 } as Record<string, unknown> }
  let release!: () => void
  const writes: Record<string, unknown>[] = []
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, expected: string) => {
      const configuration = JSON.parse(content)
      writes.push(configuration)
      if (writes.length === 1) await new Promise<void>(resolve => { release = resolve })
      assert.equal(expected, String(stored.revision))
      stored = { ...stored, revision: stored.revision + 1, configuration }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const active = settings.editors[section]
  active.receive((await settings.readConfig()).value)
  assert.equal(active.getSnapshot().draft[key], initial)
  active.change({ [key]: changed })
  active.change({ [key]: initial })
  assert.equal(writes.length, 1)
  release(); await active.flush()
  assert.equal(writes.length, 2)
  assert.equal(stored.configuration[key], section === 'context' ? Number(initial) : initial)
  assert.equal(active.getSnapshot().draft[key], initial)
  assert.equal(active.getSnapshot().error, '')
  assert.equal(active.hasChanges(), false)
})

for (const [section, key, baseline, changed, otherKey, otherValue] of [
  ['context', 'maxTasks', 32, '48', 'windowsBash', false],
  ['protection', 'deletionProtection', 'relaxed', 'strict', 'grillMeSkill', true],
  ['skills', 'grillMeSkill', false, true, 'maxTasks', 63],
  ['shell', 'windowsBash', true, false, 'deletionProtection', 'strict'],
] as const) test(`${section} restores a failed draft after reload without overwriting another section`, async () => {
  const storage = new Map<string, string>()
  const client = loadSettingsClient({ getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value) }, removeItem: key => { storage.delete(key) } })
  const original = { revision: 1, writable: true, configuration: { [key]: baseline } }
  const initial = client.createBudgetAutosave({ saveConfig: async () => ({ ok: false }) }, section)
  initial.receive(original)
  initial.change({ [key]: changed })
  await initial.flush()
  assert.equal(initial.getSnapshot().error, 'save-failed')

  let stored = { ...original, revision: 2, configuration: { ...original.configuration, [otherKey]: otherValue } }
  let writes = 0
  const api = { saveConfig: async (content: string, expected: string) => {
    writes++
    assert.equal(expected, String(stored.revision))
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const reloaded = client.createBudgetAutosave(api, section)
  reloaded.receive(stored)
  await reloaded.flush()
  assert.equal(reloaded.getSnapshot().draft[key], changed)
  assert.equal(reloaded.getSnapshot().error, 'save-failed')
  assert.equal(writes, 0)
  await reloaded.retry()
  assert.equal(writes, 1)
  assert.equal(stored.configuration[key], section === 'context' ? Number(changed) : changed)
  assert.equal(stored.configuration[otherKey], otherValue)
  assert.equal(storage.size, 0)
})

test('a recovered context draft cannot overwrite another tab’s newer context settings', async () => {
  const storage = new Map<string, string>()
  const client = loadSettingsClient({ getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value) }, removeItem: key => { storage.delete(key) } })
  const original = { revision: 1, writable: true, configuration: { maxTasks: 32 } }
  const initial = client.createBudgetAutosave({ saveConfig: async () => ({ ok: false }) })
  initial.receive(original)
  initial.change({ maxTasks: '48' })
  await initial.flush()
  let writes = 0
  const reloaded = client.createBudgetAutosave({ saveConfig: async () => { writes++; return { ok: false } } })
  reloaded.receive({ ...original, revision: 2, configuration: { maxTasks: 64 } })
  assert.equal(reloaded.getSnapshot().draft.maxTasks, '48')
  assert.equal(reloaded.getSnapshot().error, 'conflict')
  await reloaded.retry()
  assert.equal(writes, 0)
})

for (const localWrites of [1, 2]) test(`a restarted settings service cannot rebase or save an old draft after ${localWrites} new Skill saves`, async () => {
  let stored = { revision: 1, generation: 'first-service', writable: true,
    configuration: { maxTasks: 32 } as Record<string, unknown> }
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, expected: string) => {
      const [revision, generation] = expected.split(':')
      if (Number(revision) !== stored.revision || (generation !== undefined && generation !== stored.generation)) {
        return { ok: true, value: { ok: false, error: 'conflict' } }
      }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const { context, skills } = settings.editors
  context.receive((await settings.readConfig()).value)
  context.change({ maxTasks: '0' }); await context.flush()
  stored = { revision: 0, generation: 'second-service', writable: true, configuration: { maxTasks: 16 } }
  skills.receive((await settings.readConfig()).value)
  skills.change({ openspecSkills: true }); await skills.flush()
  if (localWrites === 2) { skills.change({ mattpocockSkills: true }); await skills.flush() }
  context.change({ maxTasks: '48' }); await context.flush()
  assert.equal(context.getSnapshot().error, 'conflict', 'a reused numeric revision is not the old service baseline')
  assert.equal(context.getSnapshot().draft.maxTasks, '48')
  assert.equal(stored.configuration.maxTasks, 16)
  assert.equal(stored.configuration.openspecSkills, true)
  if (localWrites === 2) assert.equal(stored.configuration.mattpocockSkills, true)
  context.receive((await settings.readConfig()).value)
  context.change({ maxTasks: '48' }); await context.flush()
  assert.equal(context.getSnapshot().error, '')
  assert.equal(stored.configuration.maxTasks, 48)
  assert.equal(stored.configuration.openspecSkills, true)
})

test('a late save from the old service cannot replace a read from a restarted service', async () => {
  let stored = { revision: 4, generation: 'first-service', writable: true, configuration: {} }
  let hold = false, release!: () => void
  const settings = createBudgetEditors({
    readConfig: async () => {
      const captured = structuredClone(stored)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      return { ok: true, value: captured }
    },
    saveConfig: async (content: string) => ({ ok: true, value: { ok: true,
      snapshot: { revision: 5, generation: 'first-service', writable: true, configuration: JSON.parse(content) } } }),
  })
  const old = (await settings.readConfig()).value
  stored = { revision: 0, generation: 'second-service', writable: true, configuration: { maxTasks: 16 } }
  hold = true
  const read = settings.readConfig()
  while (!release) await Promise.resolve()
  await settings.saveConfig('{"maxTasks":48}', `${old.revision}:${old.generation}`)
  release()
  const response = await read
  assert.equal(response.value.generation, 'second-service')
  assert.equal(response.value.revision, 0)
  assert.equal(response.value.configuration.maxTasks, 16)
})

test('a late read from the old service cannot undo a newer read and its local Skill saves', async () => {
  let stored = { revision: 1, generation: 'first-service', writable: true, configuration: {} }
  let hold = false, release!: () => void
  const settings = createBudgetEditors({
    readConfig: async () => {
      const captured = structuredClone(stored)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      return { ok: true, value: captured }
    },
    saveConfig: async (content: string) => {
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  await settings.readConfig()
  hold = true
  const older = settings.readConfig()
  while (!release) await Promise.resolve()
  stored = { revision: 0, generation: 'second-service', writable: true, configuration: { maxTasks: 16 } }
  const { skills } = settings.editors
  skills.receive((await settings.readConfig()).value)
  skills.change({ openspecSkills: true }); await skills.flush()
  skills.change({ mattpocockSkills: true }); await skills.flush()
  release()
  const response = await older
  assert.equal(response.value.generation, 'second-service')
  assert.equal(response.value.revision, 2)
  assert.equal(response.value.configuration.openspecSkills, true)
  assert.equal(response.value.configuration.mattpocockSkills, true)
})

for (const section of ['context', 'protection']) test(`${section} preserves unchanged budget precision when saving unrelated fields`, async () => {
  const budgets = { thresholdRatio: 0.8683089004410431, retainRatio: 0.868308900441043,
    ptcTimeoutMs: 450001, ptcMaxTimeoutMs: 600001 }
  validateConfiguration({ budgets })
  let stored = { revision: 1, writable: true, configuration: { budgets, maxTasks: 32, deletionProtection: 'relaxed' } }
  let writes = 0
  const save = editor({ saveConfig: async (content: string, expected: string) => {
    writes++
    assert.equal(expected, String(stored.revision))
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
  } }, section)
  save.receive(structuredClone(stored))
  save.change(section === 'context' ? { maxTasks: '48' } : { deletionProtection: 'strict' }); await save.flush()
  assert.equal(save.getSnapshot().error, '', 'formatting unchanged percentages must not make a valid retention budget invalid')
  assert.equal(writes, 1)
  assert.deepEqual(stored.configuration.budgets, budgets)
  if (section === 'context') {
    assert.equal(stored.configuration.maxTasks, 48)
    save.change({ thresholdRatio: '80' }); await save.flush()
    assert.equal(save.getSnapshot().error, 'retain', 'an actual invalid budget change is still rejected')
    assert.equal(writes, 1)
    save.change({ retainRatio: '16' }); await save.flush()
    assert.equal(save.getSnapshot().error, '')
    assert.equal(stored.configuration.budgets.thresholdRatio, 0.8)
    assert.equal(stored.configuration.budgets.retainRatio, 0.16)
    save.change({ ptcTimeoutMs: '' }); await save.flush()
    assert.equal(stored.configuration.budgets.ptcTimeoutMs, undefined, 'clearing an override still restores inheritance')
  } else assert.equal(stored.configuration.deletionProtection, 'strict')
})

test('unchanged safe-integer execution budgets survive seconds conversion without blocking another edit', async () => {
  const budgets = { ptcTimeoutMs: Number.MAX_SAFE_INTEGER, ptcMaxTimeoutMs: Number.MAX_SAFE_INTEGER }
  validateConfiguration({ budgets })
  let stored = { revision: 1, writable: true, configuration: { budgets, maxTasks: 32 } }
  const save = editor({ saveConfig: async (content: string) => {
    const configuration = validateConfiguration(JSON.parse(content))
    stored = { ...stored, revision: stored.revision + 1, configuration } as typeof stored
    return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
  } }, 'context')
  save.receive(structuredClone(stored))
  save.change({ maxTasks: '48' }); await save.flush()
  assert.equal(save.getSnapshot().error, '')
  assert.deepEqual(stored.configuration.budgets, budgets)
  assert.equal(stored.configuration.maxTasks, 48)
  save.change({ ptcTimeoutMs: '1.0001' }); await save.flush()
  assert.equal(save.getSnapshot().error, 'invalid', 'a new fractional millisecond value is still invalid')
})

test('an older overlapping read cannot change the permissions of an editor that received a newer snapshot', async () => {
  let stored = { revision: 1, writable: true, configuration: {} }
  let hold = false, release!: () => void
  const settings = createBudgetEditors({ readConfig: async () => {
    const captured = structuredClone(stored)
    if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
    return { ok: true, value: captured }
  } })
  const { skills } = settings.editors
  skills.receive((await settings.readConfig()).value)
  hold = true
  const older = settings.readConfig()
  while (!release) await Promise.resolve()
  stored = { ...stored, writable: false }
  skills.receive((await settings.readConfig()).value)
  release(); await older
  assert.equal(skills.getSnapshot().snapshot.writable, false, 'discarded reads must have no side effects on another page')
})

test('home changes carry untouched protection fields into a retained draft without losing edited fields', async () => {
  let stored = { revision: 1, writable: true, configuration: { deletionProtection: 'relaxed', deletionProtectionForOfficialPresets: false } }
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, expected: string) => {
      assert.equal(expected, String(stored.revision))
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const { protection } = settings.editors
  protection.receive((await settings.readConfig()).value)
  await settings.saveConfig(JSON.stringify({ ...stored.configuration, deletionProtection: 'strict' }), '1')
  protection.change({ deletionProtectionForOfficialPresets: true }); await protection.flush()
  assert.equal(stored.configuration.deletionProtection, 'strict', 'editing the official scope must not undo the home mode change')
  assert.equal(stored.configuration.deletionProtectionForOfficialPresets, true)
})

test('a retained invalid or failed budget draft can save after another local tab writes without losing either change', async () => {
  for (const failure of ['invalid', 'save-failed']) {
    let stored = { revision: 1, writable: true, configuration: { budgets: { summaryMaxTokens: 8192 } } as Record<string, any> }
    let unavailable = failure === 'save-failed'
    const settings = createBudgetEditors({
      readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
      saveConfig: async (content: string, expected: string) => {
        if (unavailable) return { ok: false }
        if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
        stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
        return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
      },
    })
    const { context, skills } = settings.editors
    context.receive((await settings.readConfig()).value)
    context.change({ summaryMaxTokens: failure === 'invalid' ? 'bad input' : '4096' }); await context.flush()
    assert.equal(context.getSnapshot().error, failure)
    unavailable = false
    skills.receive((await settings.readConfig()).value)
    skills.change({ openspecSkills: true }); await skills.flush()
    assert.equal(context.getSnapshot().draft.summaryMaxTokens, failure === 'invalid' ? 'bad input' : '4096')
    if (failure === 'invalid') context.change({ summaryMaxTokens: '4096' })
    else await context.retry()
    await context.flush()
    assert.equal(context.getSnapshot().error, '')
    assert.equal(stored.configuration.budgets.summaryMaxTokens, 4096)
    assert.equal(stored.configuration.openspecSkills, true)
  }
})

test('an older read waits for every queued local Skill save and cannot regress its revision', async () => {
  let stored = { revision: 1, writable: true, configuration: {} as Record<string, unknown> }
  let release!: () => void, finishSave!: () => void, hold = false, writes = 0
  const settings = createBudgetEditors({
    readConfig: async () => {
      const captured = structuredClone(stored)
      if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve }) }
      return { ok: true, value: captured }
    },
    saveConfig: async (content: string, expected: string) => {
      if (++writes === 2) await new Promise<void>(resolve => { finishSave = resolve })
      if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const { skills } = settings.editors
  skills.receive((await settings.readConfig()).value)
  hold = true
  const oldRead = settings.readConfig()
  while (!release) await Promise.resolve()
  skills.change({ openspecSkills: true }); skills.change({ mattpocockSkills: true })
  while (!finishSave) await Promise.resolve()
  let settled = false
  void oldRead.then(() => { settled = true })
  release()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false, 'a delayed read must also wait for writes started while it was in flight')
  finishSave(); await skills.flush()
  const response = await oldRead
  assert.equal(response.value.revision, 3)
  assert.equal(response.value.configuration.openspecSkills, true)
  assert.equal(response.value.configuration.mattpocockSkills, true)
})

test('fresh reads accept a restarted settings service and its lower revision', async () => {
  let stored = { revision: 4, writable: true, configuration: {} as Record<string, unknown> }
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string) => {
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const { skills } = settings.editors
  skills.receive((await settings.readConfig()).value)
  skills.change({ openspecSkills: true }); await skills.flush()
  stored = { revision: 0, writable: false, configuration: { mattpocockSkills: true } }
  const response = await settings.readConfig()
  assert.equal(response.value.revision, 0)
  assert.equal(response.value.writable, false)
  assert.equal(response.value.configuration.mattpocockSkills, true)
  assert.equal(response.value.configuration.openspecSkills, undefined)
})

test('local saves do not silently rebase a draft across an external budget revision', async () => {
  let stored = { revision: 1, writable: true, configuration: { budgets: { summaryMaxTokens: 8192 } } as Record<string, any> }
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, expected: string) => {
      if (expected !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    },
  })
  const { context, skills } = settings.editors
  context.receive((await settings.readConfig()).value)
  context.change({ summaryMaxTokens: 'bad input' }); await context.flush()
  stored = { ...stored, revision: 2, configuration: { budgets: { summaryMaxTokens: 2048 } } }
  skills.receive((await settings.readConfig()).value)
  skills.change({ openspecSkills: true }); await skills.flush()
  context.change({ summaryMaxTokens: '4096' }); await context.flush()
  assert.equal(context.getSnapshot().error, 'conflict')
  assert.equal(context.getSnapshot().draft.summaryMaxTokens, '4096')
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 2048)
  assert.equal(stored.configuration.openspecSkills, true)
})

test('switching budget tabs waits for all local Skill saves, including edits queued during a save', async () => {
  let stored = { revision: 1, writable: true, configuration: { windowsBash: true } as Record<string, unknown> }
  let finish!: () => void, writes = 0
  const api = { readConfig: async () => ({ ok: true, value: structuredClone(stored) }),
    saveConfig: async (content: string, revision: string) => {
      if (++writes === 1) await new Promise<void>(resolve => { finish = resolve })
      if (revision !== String(stored.revision)) return { ok: true, value: { ok: false, error: 'conflict' } }
      stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
      return { ok: true, value: { ok: true, snapshot: structuredClone(stored) } }
    } }
  const settings = createBudgetEditors(api), { skills, shell } = settings.editors
  skills.receive((await settings.readConfig()).value)
  skills.change({ openspecSkills: true })
  skills.change({ mattpocockSkills: true })
  let loaded = false
  const visit = settings.readConfig().then((response: any) => { loaded = true; shell.receive(response.value) })
  await Promise.resolve()
  assert.equal(loaded, false, 'the next tab cannot read a revision that is still being saved')
  finish(); await visit
  assert.equal(shell.getSnapshot().snapshot.revision, 3)
  shell.change({ windowsBash: false }); await shell.flush()
  assert.equal(shell.getSnapshot().error, '')
  assert.equal(stored.configuration.windowsBash, false)
  assert.equal(stored.configuration.openspecSkills, true)
  assert.equal(stored.configuration.mattpocockSkills, true)
})

test('budget tab reads wait for direct reset/home saves and recover from a rejected write', async () => {
  let release!: () => void, reject = false, reads = 0
  const settings = createBudgetEditors({
    readConfig: async () => { reads++; return { ok: true, value: { revision: 2, writable: true, configuration: {} } } },
    saveConfig: async () => { await new Promise<void>(resolve => { release = resolve }); if (reject) throw new Error('offline'); return { ok: true } },
  })
  for (const fail of [false, true]) {
    reject = fail
    const writing = settings.saveConfig('{}', '1').catch(() => {})
    const before = reads, reading = settings.readConfig()
    await Promise.resolve(); assert.equal(reads, before)
    release(); await writing; await reading
    assert.equal(reads, before + 1)
  }
})

test('a real external budget conflict retains the draft without blind retries or overwriting it on another tab', async () => {
  let writes = 0
  const settings = createBudgetEditors({
    readConfig: async () => ({ ok: true, value: { revision: 2, writable: true, configuration: { openspecSkills: false } } }),
    saveConfig: async () => { writes++; return { ok: true, value: { ok: false, error: 'conflict' } } },
  })
  const { skills } = settings.editors
  skills.receive({ revision: 1, writable: true, configuration: {} })
  skills.change({ openspecSkills: true }); await skills.flush()
  assert.equal((await settings.readConfig()).value.revision, 2)
  assert.equal(skills.getSnapshot().error, 'conflict')
  assert.equal(skills.getSnapshot().draft.openspecSkills, true)
  assert.equal(writes, 1)
})

test('whole Skill package choices autosave and survive all other settings tabs', async () => {
  let stored = { revision: 1, writable: true, configuration: {
    oilUiSkill: true, openspecSkills: false, mattpocockSkills: false, pstackSkills: false,
    windowsBash: true, deletionProtection: 'strict', budgets: { summaryMaxTokens: 8192 },
  } }
  const api = { saveConfig: async (content: string, revision: string) => {
    assert.equal(revision, String(stored.revision))
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const skills = editor(api, 'skills'); skills.receive(stored)
  assert.equal(skills.getSnapshot().draft.oilUiSkill, true)
  assert.equal(skills.getSnapshot().draft.openspecSkills, false)
  assert.equal(skills.getSnapshot().draft.mattpocockSkills, false)
  assert.equal(skills.getSnapshot().draft.pstackSkills, false)
  skills.change({ oilUiSkill: false, openspecSkills: true, mattpocockSkills: true, pstackSkills: true }); await skills.flush()
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 8192)
  assert.equal(stored.configuration.deletionProtection, 'strict')
  for (const [section, patch] of [['shell', { windowsBash: false }], ['protection', { deletionProtection: 'relaxed' }], ['context', { summaryMaxTokens: '4096' }]] as const) {
    const save = editor(api, section); save.receive(stored); save.change(patch); await save.flush()
    assert.equal(stored.configuration.oilUiSkill, false)
    assert.equal(stored.configuration.openspecSkills, true)
    assert.equal(stored.configuration.mattpocockSkills, true)
    assert.equal(stored.configuration.pstackSkills, true)
  }
  const reopened = editor(api, 'skills'); reopened.receive(stored)
  assert.equal(reopened.getSnapshot().draft.mattpocockSkills, true)
  assert.equal(reopened.getSnapshot().draft.pstackSkills, true)
  reopened.change({ openspecSkills: false }); await reopened.flush()
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 4096)
  assert.equal(stored.configuration.windowsBash, false)
})

test('invalid, failed and stale Skill package writes retain the last accepted configuration', async () => {
  for (const failure of ['conflict', 'save-failed']) {
    let writes = 0
    const save = editor({ saveConfig: async () => { writes++; return { ok: true, value: { ok: false, error: failure } } } }, 'skills')
    save.receive({ configuration: {}, revision: 1, writable: true })
    save.change({ mattpocockSkills: 'true' }); await save.flush()
    assert.equal(writes, 0)
    save.change({ mattpocockSkills: true }); await save.flush()
    assert.equal(writes, 1)
    assert.equal(save.getSnapshot().draft.mattpocockSkills, true)
    assert.equal(save.getSnapshot().snapshot.configuration.mattpocockSkills, undefined)
    assert.equal(save.getSnapshot().error, failure)
    await save.flush(); assert.equal(writes, 1)
  }
})

test('new command environment settings default to bundled Bash on and official scope off', () => {
  const shell = editor({}, 'shell')
  shell.receive({ configuration: {}, revision: 1, writable: true })
  assert.equal(shell.getSnapshot().draft.windowsBash, true)
  assert.equal(shell.getSnapshot().draft.windowsBashForOfficialPresets, false)
  shell.receive({ configuration: { windowsBash: false, windowsBashForOfficialPresets: true }, revision: 2, writable: true })
  assert.equal(shell.getSnapshot().draft.windowsBash, false)
  assert.equal(shell.getSnapshot().draft.windowsBashForOfficialPresets, true)
})

test('shell, protection and budget autosaves preserve each other across visits', async () => {
  let stored = { revision: 1, writable: true, defaults: {}, shell: { platform: 'win32', state: 'pending' },
    configuration: { windowsBash: true, deletionProtection: 'strict', deletionProtectionForOfficialPresets: true,
      applyToOfficialPresets: false, budgets: { summaryMaxTokens: 8192 } } }
  let writes = 0
  const api = { saveConfig: async (content: string, revision: string) => {
    writes++
    assert.equal(String(stored.revision), revision)
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const shell = editor(api, 'shell'); shell.receive(stored)
  shell.change({ windowsBash: false }); await shell.flush()
  assert.equal(stored.configuration.windowsBash, false)
  assert.equal(stored.configuration.deletionProtection, 'strict')
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 8192)
  assert.equal(shell.getSnapshot().snapshot.shell.platform, 'win32')
  const context = editor(api, 'context'); context.receive(stored)
  context.change({ summaryMaxTokens: '4096' }); await context.flush()
  assert.equal(stored.configuration.windowsBash, false)
  assert.equal(stored.configuration.deletionProtection, 'strict')
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 4096)
  const protection = editor(api, 'protection'); protection.receive(stored)
  protection.change({ deletionProtection: 'relaxed' }); await protection.flush()
  assert.equal(stored.configuration.windowsBash, false)
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 4096)
  const reopened = editor(api, 'shell'); reopened.receive(stored)
  assert.equal(reopened.getSnapshot().draft.windowsBash, false)
  reopened.change({ windowsBash: true }); await reopened.flush()
  assert.equal(stored.configuration.windowsBash, true)
  assert.equal(stored.configuration.deletionProtection, 'relaxed')
  assert.equal(writes, 4)
})

test('shell setting rejects invalid drafts and preserves failed or conflicting edits', async () => {
  for (const failure of ['conflict', 'save-failed']) {
    let writes = 0
    const save = editor({ saveConfig: async () => { writes++; return { ok: true, value: { ok: false, error: failure } } } }, 'shell')
    save.receive({ configuration: {}, revision: 1, writable: true })
    save.change({ windowsBash: 'true' }); await save.flush()
    assert.equal(writes, 0)
    assert.equal(save.getSnapshot().error, 'invalid')
    save.change({ windowsBash: false }); await save.flush()
    assert.equal(writes, 1)
    assert.equal(save.getSnapshot().error, failure)
    assert.equal(save.getSnapshot().draft.windowsBash, false)
    await save.flush()
    assert.equal(writes, 1)
  }
})

test('official shell scope autosaves independently and survives other tabs and a disabled master switch', async () => {
  let stored = { revision: 1, writable: true, configuration: { windowsBash: true,
    windowsBashForOfficialPresets: false, applyToOfficialPresets: false, budgets: { summaryMaxTokens: 8192 } } }
  const api = { saveConfig: async (content: string) => {
    stored = { ...stored, revision: stored.revision + 1, configuration: JSON.parse(content) }
    return { ok: true, value: { ok: true, snapshot: stored } }
  } }
  const shell = editor(api, 'shell'); shell.receive(stored)
  assert.equal(shell.getSnapshot().draft.windowsBashForOfficialPresets, false)
  shell.change({ windowsBashForOfficialPresets: true }); await shell.flush()
  assert.equal(stored.configuration.windowsBashForOfficialPresets, true)
  assert.equal(stored.configuration.applyToOfficialPresets, false)
  const context = editor(api, 'context'); context.receive(stored)
  context.change({ summaryMaxTokens: '4096' }); await context.flush()
  assert.equal(stored.configuration.windowsBashForOfficialPresets, true)
  const reopened = editor(api, 'shell'); reopened.receive(stored)
  reopened.change({ windowsBash: false }); await reopened.flush()
  assert.equal(stored.configuration.windowsBashForOfficialPresets, true)
  assert.equal(stored.configuration.windowsBash, false)
  assert.equal(stored.configuration.budgets.summaryMaxTokens, 4096)
  reopened.change({ windowsBashForOfficialPresets: 'true' }); await reopened.flush()
  assert.equal(reopened.getSnapshot().error, 'invalid')
})

test('a late settings read failure uses the newer successful read across sections', async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const latest = { revision: 3, generation: 'current', writable: true, configuration: { maxTasks: 16 } }
  let reads = 0
  const settings = createBudgetEditors({ async readConfig() {
    if (++reads === 1) { started.resolve(); await release.promise; return { ok: false } }
    return { ok: true, value: latest }
  } })
  const older = settings.readConfig()
  await started.promise
  try { assert.deepEqual((await settings.readConfig()).value, latest) }
  finally { release.resolve() }
  const response = await older
  assert.equal(response.ok, true)
  assert.deepEqual(response.value, latest)
})
