import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Context } from '@deepseek-ai/cordis'
import { SettingsProvider } from '@deepseek-ai/dsh-settings'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { configurationSchema, settingsConfigurationSchema, configurationOf, configurationValues, validateConfiguration, deletionProtectionMode } from '../../src/dsh/budgets.js'
import type { Configuration } from '../../src/dsh/budgets.js'
import { BudgetSettings, SuperCodeBudgets, applyBudgetSettings } from '../../src/dsh/budget-settings.js'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { applyWindowsShell } from '../../src/dsh/windows-shell.js'

async function remoteReady(ctx: Context): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Budget Remote did not become available')), 2000)
    ctx.inject(['superCodeBudgets'], () => { clearTimeout(timer); resolve() })
  })
}

class MemorySettings extends SettingsProvider {
  writable = true
  fail = false
  stored: Record<string, unknown> = {}
  protected async load(): Promise<Record<string, unknown>> { return structuredClone(this.stored) }
  protected async persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    if (this.fail) throw new Error('disk full')
    this.stored[ns] = structuredClone(section)
  }
}

test('a failed optional Skill synchronization does not turn a confirmed settings save into failure', async t => {
  const { ctx, api, scope } = await fixture(t)
  ctx.provide('superCodeSkills', { synchronize: async () => { throw new Error('Skill provider unavailable') },
    status: () => ({ state: 'error', canOpen: false, issues: [] }) } as never)
  const remote = new SuperCodeBudgets(ctx, api)
  const saved = await remote.saveConfig('{"maxTasks":48}', String(api.read().revision))
  assert.equal(saved.ok, true)
  assert.equal(scope.get().maxTasks, 48)
  const reset = await remote.resetConfig(String(api.read().revision))
  assert.equal(reset.ok, true)
  assert.equal(scope.get().maxTasks, undefined)
})

test('a hanging optional Skill synchronization cannot delay confirmed saves or resets', async t => {
  const { ctx, api, scope } = await fixture(t)
  const gate = Promise.withResolvers<void>()
  t.after(() => gate.resolve())
  let synchronizations = 0
  ctx.provide('superCodeSkills', { synchronize: () => { synchronizations++; return gate.promise },
    status: () => ({ state: 'syncing', canOpen: false, issues: [] }) } as never)
  const remote = new SuperCodeBudgets(ctx, api)
  let saved: Awaited<ReturnType<typeof remote.saveConfig>> | undefined
  const saving = remote.saveConfig('{"maxTasks":48}', String(api.read().revision)).then(value => { saved = value })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(saved?.ok, true, 'persistence acknowledgement does not wait for the Skill copy')
  assert.equal(scope.get().maxTasks, 48)
  assert.equal(remote.readConfig().skills?.state, 'syncing')
  let reset: Awaited<ReturnType<typeof remote.resetConfig>> | undefined
  const resetting = remote.resetConfig(String(api.read().revision)).then(value => { reset = value })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reset?.ok, true)
  assert.equal(scope.get().maxTasks, undefined)
  assert.equal(synchronizations, 2)
  gate.resolve()
  await Promise.all([saving, resetting])
})

async function fixture(t: test.TestContext, base: Configuration = {}) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  await ctx.inject(['settings'], () => {})
  const scope = settings.register('super-code-budgets', settingsConfigurationSchema, { base, validate: validateConfiguration })
  const api = new BudgetSettings(settings, scope, () => 600000)
  return { ctx, settings, scope, api }
}

test('Loader volatile config references yield validated snapshots instead of live references', () => {
  let summaryMaxTokens = 2048
  const input = { budgets: { get: () => ({ summaryMaxTokens }) }, maxTasks: { get: () => 48 },
    maxContextBytes: { get: () => undefined } } as unknown as Configuration
  const first = configurationValues(input)
  summaryMaxTokens = 8192
  assert.deepEqual(first, { budgets: { summaryMaxTokens: 2048 }, maxTasks: 48 })
  assert.equal(configurationValues(input).budgets?.summaryMaxTokens, 8192)
  summaryMaxTokens = -1
  assert.throws(() => configurationValues(input))
})

test('budget UI settings persist, restore composition defaults and reject stale writes', async t => {
  const { settings, scope, api } = await fixture(t, { maxTasks: 20 })
  const first = api.read()
  const saved = await api.save(JSON.stringify({ applyToOfficialPresets: true, budgets: { pressureBasis: 'window', thresholdRatio: 0.8,
    retainRatio: 0.16, headroomTokens: 32768, summaryMaxTokens: 8192, ptcTimeoutMs: 600000 } }), String(first.revision))
  assert.equal(saved.ok, true)
  assert.equal(scope.get().applyToOfficialPresets, true)
  assert.equal((settings.stored['super-code-budgets'] as Configuration).applyToOfficialPresets, true)
  assert.equal(scope.get().budgets?.summaryMaxTokens, 8192)
  assert.equal(scope.get().budgets?.headroomTokens, 32768)
  assert.equal((settings.stored['super-code-budgets'] as Configuration).budgets?.ptcTimeoutMs, 600000)
  assert.deepEqual(await api.reset(String(first.revision)), { ok: false, error: 'conflict' })
  const reset = await api.reset(String(api.read().revision))
  assert.equal(reset.ok, true)
  assert.deepEqual(scope.get(), first.configuration)
  assert.deepEqual(settings.stored['super-code-budgets'], {})
})

test('budget service instances reject an old generation even when the numeric revision matches', async t => {
  const first = (await fixture(t)).api, second = (await fixture(t)).api
  await first.save('{"maxTasks":32}', String(first.read().revision))
  await second.save('{"openspecSkills":true,"maxTasks":16}', String(second.read().revision))
  const before = second.read(), stale = first.read() as typeof before & { generation?: string }
  assert.equal(stale.revision, before.revision)
  const rejected = await second.save('{"maxTasks":48}', `${stale.revision}:${stale.generation}`)
  assert.deepEqual(rejected, { ok: false, error: 'conflict' })
  assert.deepEqual(await second.reset(`${stale.revision}:${stale.generation}`), { ok: false, error: 'conflict' })
  assert.deepEqual(second.read().configuration, before.configuration)
  const current = second.read() as typeof before & { generation?: string }
  const saved = await second.save('{"openspecSkills":true,"maxTasks":48}', `${current.revision}:${current.generation}`)
  assert.equal(saved.ok, true)
  assert.equal(second.read().configuration.openspecSkills, true)
  assert.equal(second.read().configuration.maxTasks, 48)
  for (const expected of ['', '01', '-1', '1:', '1:one:two', '9007199254740992']) {
    assert.deepEqual(await second.save('{"maxTasks":64}', expected), { ok: false, error: 'invalid' })
  }
})

test('deletion settings persist independently of budgets and reset to relaxed with official opt-in off', async t => {
  const { api, settings } = await fixture(t)
  const initial = api.read()
  const saved = await api.save(JSON.stringify({ deletionProtection: false, deletionProtectionForOfficialPresets: true,
    applyToOfficialPresets: false, budgets: { summaryMaxTokens: 4096 } }), String(initial.revision))
  assert.equal(saved.ok, true)
  assert.equal(api.read().configuration.deletionProtection, false)
  assert.equal(api.read().configuration.deletionProtectionForOfficialPresets, true)
  assert.equal(api.read().configuration.applyToOfficialPresets, false)
  assert.equal((settings.stored['super-code-budgets'] as Configuration).deletionProtection, false)
  for (const input of ['{"deletionProtection":"false"}', '{"deletionProtectionForOfficialPresets":1}']) {
    assert.deepEqual(await api.save(input, String(api.read().revision)), { ok: false, error: 'invalid' })
  }
  assert.equal((await api.reset(String(api.read().revision))).ok, true)
  assert.equal(deletionProtectionMode(api.read().configuration), 'relaxed')
  assert.equal(api.read().configuration.deletionProtectionForOfficialPresets ?? false, false)
})

test('the Windows shell choice persists and rejects invalid input', async t => {
  const { api, scope } = await fixture(t)
  for (const windowsBash of [false, true]) {
    assert.equal((await api.save(JSON.stringify({ windowsBash, budgets: { summaryMaxTokens: 8192 } }), String(api.read().revision))).ok, true)
    assert.equal(scope.get().windowsBash, windowsBash)
    assert.equal(api.read().configuration.budgets?.summaryMaxTokens, 8192)
  }
  for (const value of [null, 'true', 1, []]) {
    assert.equal((await api.save(JSON.stringify({ windowsBash: value }), String(api.read().revision))).ok, false)
  }
})

test('all package switches persist independently and reject non-boolean values', async t => {
  const { api, scope } = await fixture(t)
  for (const key of ['grillMeSkill', 'oilUiSkill', 'uiUxProMaxSkill', 'tasteSkill', 'impeccableSkill', 'openspecSkills', 'mattpocockSkills', 'pstackSkills'] as const) {
    for (const value of [true, false]) {
      const configuration = { ...api.read().configuration, [key]: value }
      assert.equal((await api.save(JSON.stringify(configuration), String(api.read().revision))).ok, true)
      assert.equal(scope.get()[key], value)
      assert.equal(configurationValues({ [key]: value })[key], value)
    }
    for (const value of [null, 'true', 1, []]) {
      assert.deepEqual(await api.save(JSON.stringify({ [key]: value }), String(api.read().revision)), { ok: false, error: 'invalid' })
      assert.equal(scope.get()[key], false)
    }
  }
})

test('unchanged stored PTC budgets do not block unrelated settings after host capability changes', async t => {
  const { settings, scope } = await fixture(t)
  let ceiling: number | false = 1800000
  const api = new BudgetSettings(settings, scope, () => ceiling)
  const budgets = { ptcTimeoutMs: 600000, ptcMaxTimeoutMs: 600000 }
  assert.equal((await api.save(JSON.stringify({ budgets, openspecSkills: true }), String(api.read().revision))).ok, true)
  for (const next of [300000, false] as const) {
    ceiling = next
    const configuration = { ...api.read().configuration, mattpocockSkills: true, deletionProtection: 'strict' }
    const result = await api.save(JSON.stringify(configuration), String(api.read().revision))
    assert.equal(result.ok, true)
    assert.equal(scope.get().mattpocockSkills, true)
    assert.equal(scope.get().deletionProtection, 'strict')
    assert.deepEqual(scope.get().budgets, budgets, 'unrelated switches must not erase the stored execution budget')
    for (const key of ['ptcTimeoutMs', 'ptcMaxTimeoutMs']) {
      const changed = { ...configuration, budgets: { ...budgets, [key]: key === 'ptcTimeoutMs' ? 500000 : 900000 } }
      const rejected = await api.save(JSON.stringify(changed), String(api.read().revision))
      assert.deepEqual(rejected, { ok: false, error: next === false ? 'ptc-unavailable' : 'ptc-ceiling' })
    }
    assert.deepEqual(await api.save(JSON.stringify(configuration), '0'), { ok: false, error: 'conflict' })
  }
  assert.equal((await api.save('{"openspecSkills":false}', String(api.read().revision))).ok, true, 'obsolete budgets can still be removed explicitly')
  assert.equal(scope.get().budgets?.ptcTimeoutMs, undefined)
})

test('official-preset Bash choice is saved independently of budget and deletion scope', async t => {
  const { api, scope } = await fixture(t)
  for (const enabled of [true, false]) {
    const configuration = { windowsBash: true, windowsBashForOfficialPresets: enabled,
      applyToOfficialPresets: false, deletionProtectionForOfficialPresets: false, budgets: { summaryMaxTokens: 8192 } }
    assert.equal((await api.save(JSON.stringify(configuration), String(api.read().revision))).ok, true)
    assert.deepEqual(scope.get(), configuration)
  }
  for (const value of [null, 'true', 1, []]) {
    assert.equal((await api.save(JSON.stringify({ windowsBashForOfficialPresets: value }), String(api.read().revision))).ok, false)
  }
})

test('settings responses retain host shell status after saving and resetting', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new MemorySettings(ctx)
  applyWindowsShell(ctx)
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, {}) } })
  await remoteReady(ctx)
  const api = ctx.get('superCodeBudgets') as { readConfig(): any; saveConfig(content: string, revision: string): Promise<any>; resetConfig(revision: string): Promise<any> }
  const first = api.readConfig()
  assert.equal(first.shell.platform, process.platform)
  assert.equal(first.skillPackages.grillMeSkill.version, '1.3.2')
  assert.equal(first.skillPackages.openspecSkills.version, '1.17.0')
  assert.equal(first.skillPackages.oilUiSkill.version, JSON.parse(await readFile(new URL('../../builtin/skills/oil-ui/distribution.json', import.meta.url), 'utf8')).version)
  assert.equal(first.skillPackages.mattpocockSkills.version, '1.3.2')
  assert.equal(first.skillPackages.pstackSkills.version, '0.15.36')
  const saved = await api.saveConfig('{"windowsBash":false}', String(first.revision))
  assert.equal(saved.ok, true)
  assert.equal(saved.snapshot.shell.platform, process.platform)
  assert.deepEqual(saved.snapshot.skillPackages, first.skillPackages)
  const reset = await api.resetConfig(String(saved.snapshot.revision))
  assert.equal(reset.ok, true)
  assert.equal(reset.snapshot.shell.platform, process.platform)
  assert.deepEqual(reset.snapshot.skillPackages, first.skillPackages)
})

test('all deletion modes persist and validate through both host and JSON schemas', async t => {
  const { api, settings } = await fixture(t)
  for (const mode of ['off', 'relaxed', 'strict', false, true] as const) {
    assert.equal((await api.save(JSON.stringify({ deletionProtection: mode }), String(api.read().revision))).ok, true)
    assert.equal(api.read().configuration.deletionProtection, mode)
    assert.equal((settings.stored['super-code-budgets'] as Configuration).deletionProtection, mode)
    assert.equal(configurationValues({ deletionProtection: mode }).deletionProtection, mode)
    assert.equal(settingsConfigurationSchema({ deletionProtection: mode }).deletionProtection, mode)
    assert.equal(deletionProtectionMode(api.read().configuration), mode === true ? 'strict' : mode === false ? 'off' : mode)
  }
  for (const value of ['unknown', 1, null, []]) {
    assert.deepEqual(await api.save(JSON.stringify({ deletionProtection: value }), String(api.read().revision)), { ok: false, error: 'invalid' })
  }
})

test('invalid, over-ceiling, unavailable, read-only and failed writes preserve the prior budget', async t => {
  const { settings, scope, api } = await fixture(t)
  const revision = String(api.read().revision)
  for (const input of ['{', 'null', '{"budgets":{"retainRatio":0.9}}', '{"maxTasks":0}', '{"unexpected":true}', '{"applyToOfficialPresets":"true"}']) {
    assert.deepEqual(await api.save(input, revision), { ok: false, error: 'invalid' })
  }
  assert.deepEqual(await api.save('{"budgets":{"ptcTimeoutMs":600001}}', revision), { ok: false, error: 'ptc-ceiling' })
  assert.deepEqual(await new BudgetSettings(settings, scope, () => false).save('{"budgets":{"ptcTimeoutMs":500}}', revision), { ok: false, error: 'ptc-unavailable' })
  settings.fail = true
  assert.deepEqual(await api.save('{"maxTasks":24}', revision), { ok: false, error: 'save-failed' })
  assert.deepEqual(scope.get(), { budgets: {} })
  settings.writable = false
  assert.deepEqual(await api.save('{}', revision), { ok: false, error: 'read-only' })
  assert.deepEqual(await api.reset(revision), { ok: false, error: 'read-only' })
})

test('configuration readers provide detached creation-time snapshots without changing other settings', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  await ctx.inject(['settings'], () => {})
  const other = settings.register('unrelated-preset', settingsConfigurationSchema, { base: { maxTasks: 11 } })
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, { maxTasks: 32 }) } })
  await remoteReady(ctx)
  const oldAgent = configurationOf(ctx)
  await settings.replace('super-code-budgets', { maxTasks: 64, budgets: { summaryMaxTokens: 2048 } })
  const newAgent = configurationOf(ctx)
  assert.deepEqual(oldAgent, { applyToOfficialPresets: false, maxTasks: 32, maxContextBytes: 32768,
    budgets: { pressureBasis: 'window', thresholdRatio: 0.8, retainRatio: 0.16,
      summaryMaxTokens: 8192, compactionRetries: 1, maxOverflowRetries: 1 } })
  assert.equal(newAgent.maxTasks, 64)
  assert.equal(newAgent.budgets?.summaryMaxTokens, 2048)
  assert.deepEqual(other.get(), { maxTasks: 11, budgets: {} })
  assert.ok(newAgent.budgets)
  ;(newAgent.budgets as { summaryMaxTokens: number }).summaryMaxTokens = 1
  assert.equal(configurationOf(ctx).budgets?.summaryMaxTokens, 2048)
})

test('legacy settings remain plain data when Schemastery supports volatile Loader fields', async t => {
  const { api } = await fixture(t, { budgets: { summaryMaxTokens: 2048 }, maxTasks: 24 })
  assert.deepEqual(api.read().configuration, { budgets: { summaryMaxTokens: 2048 }, maxTasks: 24 })
  assert.equal(settingsConfigurationSchema.dict!.budgets!.meta.volatile, undefined)
  assert.equal(configurationSchema.dict!.budgets!.meta.volatile, true)
  assert.equal((await api.save('{"maxTasks":48}', String(api.read().revision))).ok, true)
  assert.equal(api.read().configuration.maxTasks, 48)
})

test('retained presets read a separate creation-time snapshot for each Agent', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  await ctx.inject(['settings'], () => {})
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, {}) } })
  await remoteReady(ctx)
  const first = {} as any, second = {} as any
  await settings.replace('super-code-budgets', { windowsBash: false, applyToOfficialPresets: true, maxTasks: 1, budgets: { summaryMaxTokens: 2048 } })
  ctx.emit(scopeTarget(first, first), 'agent/created', { agent: first })
  await settings.replace('super-code-budgets', { windowsBash: true, applyToOfficialPresets: false, maxTasks: 2, budgets: { summaryMaxTokens: 4096 } })
  ctx.emit(scopeTarget(second, second), 'agent/created', { agent: second })
  assert.equal(configurationOf(ctx, first).maxTasks, 1)
  assert.equal(configurationOf(ctx, first).applyToOfficialPresets, true)
  assert.equal(configurationOf(ctx, second).applyToOfficialPresets, false)
  assert.equal(configurationOf(ctx, first).windowsBash, false)
  assert.equal(configurationOf(ctx, second).windowsBash, true)
  assert.equal(configurationOf(ctx, first).budgets?.summaryMaxTokens, 2048)
  assert.equal(configurationOf(ctx, second).maxTasks, 2)
  assert.equal(configurationOf(ctx, second).budgets?.summaryMaxTokens, 4096)
  ;(configurationOf(ctx, first) as { maxTasks: number }).maxTasks = 99
  assert.equal(configurationOf(ctx, first).maxTasks, 1)
})

test('settings show actual host defaults separately from saved overrides', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new MemorySettings(ctx)
  const runtime = { timeout: { defaultMs: 150, maxMs: 600 } }
  ctx.provide('ptcRuntime', runtime)
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, { budgets: { summaryMaxTokens: 1024 } }) } })
  await remoteReady(ctx)
  const api = ctx.get('superCodeBudgets') as { readConfig(): any }
  const native = new BasicCompactionEngine(ctx.isolate('compaction'), { auto: false }).config
  const first = api.readConfig()
  assert.equal(first.defaults.applyToOfficialPresets, false)
  assert.equal(first.defaults.maxTasks, 32)
  assert.equal(first.defaults.maxContextBytes, 32768)
  assert.equal(first.defaults.budgets.summaryMaxTokens, native.maxTokens)
  assert.equal(first.defaults.budgets.thresholdRatio, native.thresholdRatio)
  assert.equal(first.defaults.budgets.retainRatio, native.retainRatio)
  assert.equal(first.defaults.budgets.compactionRetries, native.compactionRetries)
  assert.equal(first.defaults.budgets.maxOverflowRetries, native.maxOverflowRetries)
  assert.equal(first.defaults.budgets.ptcTimeoutMs, 150)
  assert.equal(first.defaults.budgets.ptcMaxTimeoutMs, 600)
  assert.equal(first.configuration.budgets.summaryMaxTokens, 1024)
  assert.equal(first.configuration.budgets.pressureBasis, 'window')
  assert.equal(first.configuration.budgets.ptcTimeoutMs, 600, 'implicit legacy deadline respects the actual host ceiling')
  assert.equal(first.configuration.budgets.ptcMaxTimeoutMs, 600)
  first.defaults.budgets.summaryMaxTokens = 1
  assert.equal(api.readConfig().defaults.budgets.summaryMaxTokens, native.maxTokens)
})

test('zero configuration uses the Pro legacy budgets before any write and reset restores them', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  ctx.provide('ptcRuntime', { timeout: { defaultMs: 120000, maxMs: 1800000 } })
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, {}) } })
  await remoteReady(ctx)
  const api = ctx.get('superCodeBudgets') as { readConfig(): any; saveConfig(content: string, revision: string): Promise<any>; resetConfig(revision: string): Promise<any> }
  const initial = api.readConfig()
  assert.deepEqual(initial.configuration, { applyToOfficialPresets: false, maxTasks: 32, maxContextBytes: 32768,
    budgets: { pressureBasis: 'window', thresholdRatio: 0.8, retainRatio: 0.16, summaryMaxTokens: 8192,
      compactionRetries: 1, maxOverflowRetries: 1, ptcTimeoutMs: 600000, ptcMaxTimeoutMs: 600000 } })
  assert.deepEqual(settings.stored, {}, 'reading defaults never writes a user override')
  assert.equal(initial.defaults.budgets.pressureBasis, 'host')
  assert.equal(initial.defaults.budgets.ptcTimeoutMs, 120000, 'host-default hints are unchanged')
  const oldAgent = {} as any
  ctx.emit(scopeTarget(oldAgent, oldAgent), 'agent/created', { agent: oldAgent })
  assert.equal((await api.saveConfig('{"budgets":{"summaryMaxTokens":2048,"ptcMaxTimeoutMs":5000}}', String(initial.revision))).ok, true)
  const changed = api.readConfig()
  assert.equal(changed.configuration.budgets.summaryMaxTokens, 2048)
  assert.equal(changed.configuration.budgets.ptcTimeoutMs, 5000, 'an inherited deadline fits a user-configured lower ceiling')
  assert.equal(changed.configuration.budgets.pressureBasis, 'window')
  assert.deepEqual(configurationOf(ctx, oldAgent), initial.configuration)
  const newAgent = {} as any
  ctx.emit(scopeTarget(newAgent, newAgent), 'agent/created', { agent: newAgent })
  assert.equal(configurationOf(ctx, newAgent).budgets?.summaryMaxTokens, 2048)
  assert.equal((await api.resetConfig(String(changed.revision))).ok, true)
  assert.deepEqual(api.readConfig().configuration, initial.configuration)
  assert.deepEqual(settings.stored['super-code-budgets'], {})
  assert.equal(configurationOf(ctx, newAgent).budgets?.summaryMaxTokens, 2048)
})

test('legacy hosts without a PTC provider can save and reset the automatic compression budgets', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new MemorySettings(ctx)
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, { budgets: { retainRatio: 0.12 }, maxTasks: 24 }) } })
  await remoteReady(ctx)
  const api = ctx.get('superCodeBudgets') as { readConfig(): any; saveConfig(content: string, revision: string): Promise<any>; resetConfig(revision: string): Promise<any> }
  const initial = api.readConfig()
  assert.equal(initial.ptcMaxTimeoutMs, false)
  assert.equal(initial.configuration.budgets.ptcTimeoutMs, undefined)
  assert.equal(initial.configuration.budgets.ptcMaxTimeoutMs, undefined)
  assert.equal(initial.configuration.budgets.summaryMaxTokens, 8192)
  assert.equal(initial.configuration.budgets.retainRatio, 0.12, 'explicit plugin configuration takes precedence')
  initial.configuration.budgets.summaryMaxTokens = 4096
  assert.equal((await api.saveConfig(JSON.stringify(initial.configuration), String(initial.revision))).ok, true)
  assert.equal(api.readConfig().configuration.budgets.summaryMaxTokens, 4096)
  assert.equal((await api.resetConfig(String(api.readConfig().revision))).ok, true)
  assert.equal(api.readConfig().configuration.budgets.summaryMaxTokens, 8192)
  assert.equal(api.readConfig().configuration.budgets.retainRatio, 0.12)
  assert.equal(api.readConfig().configuration.maxTasks, 24)
})

test('optional status readers cannot replace a confirmed settings receipt with an exception', async t => {
  const { ctx, api, scope } = await fixture(t)
  ctx.provide('superCodeSkills', { status: () => { throw new Error('Broken Skill status') }, synchronize: async () => {} } as never)
  ctx.provide('superCodeShell', { status: () => { throw new Error('Broken shell status') } } as never)
  const remote = new SuperCodeBudgets(ctx, api), first = remote.readConfig()
  const saved = await remote.saveConfig('{"maxTasks":48}', String(first.revision))
  assert.equal(saved.ok, true)
  assert.equal(scope.get().maxTasks, 48)
  if (!saved.ok) throw new Error('Save failed')
  const reset = await remote.resetConfig(String(saved.snapshot.revision))
  assert.equal(reset.ok, true)
  assert.deepEqual(scope.get(), first.configuration)
})

test('unchanged budget reads avoid rebuilding unrelated settings forms and retain revision conflicts', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, {}) } })
  await remoteReady(ctx)
  const remote = ctx.get('superCodeBudgets') as SuperCodeBudgets
  const describe = settings.describe.bind(settings)
  let descriptions = 0
  settings.describe = options => { descriptions++; return describe(options) }
  const first = remote.readConfig()
  for (let count = 0; count < 25; count++) assert.deepEqual(remote.readConfig(), first)
  assert.equal(descriptions, 1, 'unchanged reads do not reconstruct every host settings form')

  await settings.replace('super-code-budgets', { maxTasks: 48 })
  const external = remote.readConfig()
  assert.equal(external.configuration.maxTasks, 48)
  assert.notEqual(external.revision, first.revision)
  assert.deepEqual(await remote.saveConfig('{"maxTasks":64}', `${first.revision}:${first.generation}`), { ok: false, error: 'conflict' })
  const saved = await remote.saveConfig('{"maxTasks":64}', `${external.revision}:${external.generation}`)
  assert.equal(saved.ok, true)
  if (!saved.ok) throw new Error('Save failed')
  assert.equal(saved.snapshot.configuration.maxTasks, 64)
  const afterSave = descriptions
  for (let count = 0; count < 25; count++) assert.deepEqual(remote.readConfig(), saved.snapshot)
  assert.equal(descriptions, afterSave)
  const reset = await remote.resetConfig(`${saved.snapshot.revision}:${saved.snapshot.generation}`)
  assert.equal(reset.ok, true)
  if (!reset.ok) throw new Error('Reset failed')
  assert.deepEqual(reset.snapshot.configuration, first.configuration)
})

test('budget descriptor reuse does not hide host revision errors, failed writes or writable changes', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const settings = new MemorySettings(ctx)
  await ctx.plugin({ apply(owner: Context) { return applyBudgetSettings(owner, {}) } })
  await remoteReady(ctx)
  const remote = ctx.get('superCodeBudgets') as SuperCodeBudgets
  const describe = settings.describe.bind(settings)
  let descriptions = 0, unavailable = false
  settings.describe = options => {
    descriptions++
    if (unavailable) throw new Error('Host settings unavailable')
    return describe(options)
  }
  const first = remote.readConfig()
  settings.writable = false
  assert.equal(remote.readConfig().writable, false)
  assert.deepEqual(await remote.saveConfig('{}', `${first.revision}:${first.generation}`), { ok: false, error: 'read-only' })
  assert.equal(descriptions, 1)
  settings.writable = true
  unavailable = true
  ctx.emit('settings/document-updated', 'super-code-budgets', first.revision)
  assert.throws(() => remote.readConfig(), /Host settings unavailable/)
  unavailable = false
  assert.deepEqual(remote.readConfig().configuration, first.configuration)
  settings.fail = true
  assert.deepEqual(await remote.saveConfig('{"maxTasks":64}', `${first.revision}:${first.generation}`), { ok: false, error: 'save-failed' })
  const afterFailure = descriptions
  assert.deepEqual(remote.readConfig().configuration, first.configuration)
  assert.equal(descriptions, afterFailure + 1, 'an uncertain write forces a fresh host revision read')
})
