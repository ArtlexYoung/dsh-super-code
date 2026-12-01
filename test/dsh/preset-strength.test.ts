import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import { SessionId, SessionStore } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { applyPresetStrength, markSuperCodePreset } from '../../src/dsh/preset-strength.js'
import type { StrengthSettings } from '../../src/dsh/preset-strength.js'

async function fixture(root: string, registryHost = false) {
  const ctx = new Context()
  new SystemPrompt(ctx, {})
  new ToolRuntime(ctx)
  if (registryHost) Object.defineProperty(ctx.tools, 'setRoot', { value: () => () => {} })
  new SessionStore(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin({ name: 'preset-strength', inject: ['storageDomain', 'tools', 'systemPrompt'], apply: applyPresetStrength })
  const settings = ctx.get('superCodeStrength') as StrengthSettings
  assert.ok(settings)
  const session = (name: string, superCode = true) => {
    const session = ctx.sessions.create(SessionId(name))
    const agent = { id: session.id, session } as Agent
    const scope = createScope(ctx, agent)
    Object.assign(agent, { ctx: scope.ctx })
    if (superCode) markSuperCodePreset(scope.ctx)
    return {
      session,
      start: (turn: number) => session.append('turn/start', { turn }),
      end: (turn: number) => session.append('turn/end', { turn, reason: { kind: 'completed' } }),
      assemble: () => ctx.systemPrompt.assemble({ agent, scope: scopeOf(scope.ctx) }),
      status: () => ctx.tools.execute({ name: 'harnessmm_status', arguments: {}, agent,
        signal: new AbortController().signal, callId: ToolCallId('fixture-status') }),
    }
  }
  return { ctx, settings, session }
}

test('registry hosts register the strength tool only inside Super Code preset scopes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-strength-registry-'))
  const h = await fixture(root, true)
  t.after(async () => { await h.ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const superCode = h.session('registry-super-code'), official = h.session('registry-standard', false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.ctx.tools.schemas().some(tool => tool.name === 'harnessmm_status'), false)
  await h.settings.save('registry-super-code', 'enhanced')
  superCode.start(1); official.start(1)
  assert.equal((await superCode.assemble()).tools.some(tool => tool.name === 'harnessmm_status'), true)
  assert.equal((await official.assemble()).tools.some(tool => tool.name === 'harnessmm_status'), false)
})

test('preset strength records survive restart and session updates preserve other selections', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-strength-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const first = await fixture(root)
  assert.deepEqual(first.settings.read(), { defaultStrength: 'balanced', overrides: {} })
  await Promise.all([first.settings.save('', 'enhanced'), first.settings.save('old-one', 'balanced'), first.settings.save('old-two', 'enhanced')])
  await assert.rejects(first.settings.save('', 'inherit'))
  await assert.rejects(first.settings.save('old-one', 'unsupported'))
  await first.ctx.fiber.dispose()
  const second = await fixture(root)
  t.after(() => second.ctx.fiber.dispose())
  assert.deepEqual(second.settings.read(), { defaultStrength: 'enhanced', overrides: { 'old-one': 'balanced', 'old-two': 'enhanced' } })
  assert.deepEqual(await second.settings.save('old-one', 'inherit'), { defaultStrength: 'enhanced', overrides: { 'old-two': 'enhanced' } })
})

test('only enhanced Super Code turns see the HarnessMM prompt and status tool', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-strength-'))
  const h = await fixture(root)
  t.after(async () => { await h.ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const enhanced = h.session('enhanced'), balanced = h.session('balanced'), official = h.session('official', false)
  await h.settings.save('enhanced', 'enhanced')
  await h.settings.save('official', 'enhanced')
  enhanced.start(1); balanced.start(1); official.start(1)
  const check = async (session: typeof enhanced, enabled: boolean) => {
    const assembly = await session.assemble()
    assert.equal(assembly.sections.some(section => section.name === 'harnessmm:plan' && section.text.includes('<CHISEL_PLAN>')), enabled)
    assert.equal(assembly.tools.some(tool => tool.name === 'harnessmm_status'), enabled)
    assert.equal((await session.status()).isError, !enabled)
  }
  await check(enhanced, true)
  await check(balanced, false)
  await check(official, false)
  await h.settings.save('enhanced', 'balanced')
  await h.settings.save('balanced', 'enhanced')
  await check(enhanced, true)
  await check(balanced, false)
  enhanced.end(1); balanced.end(1)
  enhanced.start(2); balanced.start(2)
  await check(enhanced, false)
  await check(balanced, true)
})


test('a saved default applies on the next turn and preserves explicit conversation modes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-strength-'))
  const fixtureState = await fixture(root)
  t.after(async () => { await fixtureState.ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const inherited = fixtureState.session('inherited'), explicit = fixtureState.session('explicit')
  const hasPlan = async (conversation: typeof inherited) => (await conversation.assemble()).sections
    .some(section => section.name === 'harnessmm:plan' && section.text.includes('<CHISEL_PLAN>'))

  await fixtureState.settings.save('explicit', 'balanced')
  inherited.start(1); explicit.start(1)
  await fixtureState.settings.save('', 'enhanced')
  assert.equal(await hasPlan(inherited), false)
  assert.equal(await hasPlan(explicit), false)
  inherited.end(1); explicit.end(1)
  inherited.start(2); explicit.start(2)
  assert.equal(await hasPlan(inherited), true)
  assert.equal(await hasPlan(explicit), false)

  await fixtureState.settings.save('', 'balanced')
  await fixtureState.settings.save('explicit', 'enhanced')
  assert.equal(await hasPlan(inherited), true)
  assert.equal(await hasPlan(explicit), false)
  inherited.end(2); explicit.end(2)
  inherited.start(3); explicit.start(3)
  assert.equal(await hasPlan(inherited), false)
  assert.equal(await hasPlan(explicit), true)
})
