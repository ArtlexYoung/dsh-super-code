import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeTarget } from '@deepseek-ai/dsh-scope'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { LlmRuntime, LlmAdapter, createSystemMessage, createUserMessage, createMessage, createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import Projection from '@deepseek-ai/dsh-session-projection'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { AgentBudgetCompaction, BudgetCompactionEngine, compactableRange } from '../../src/dsh/compaction.js'
import { configurationOf, validateConfiguration } from '../../src/dsh/budgets.js'
import type { Budgets, Configuration } from '../../src/dsh/budgets.js'
import { applyOfficialBudgets } from '../../src/dsh/official-budgets.js'
import { CONTEXT_WINDOW_EXCEEDED_CODE } from '@deepseek-ai/dsh-llm'
import { applyPtcBudget } from '../../src/dsh/ptc-budget.js'
import { applyBudgetSettings } from '../../src/dsh/budget-settings.js'

test('budget validation rejects invalid and contradictory overrides without adding defaults', () => {
  assert.deepEqual(validateConfiguration({}), {})
  for (const budgets of [{ thresholdRatio: NaN }, { summaryMaxTokens: -1 }, { retainRatio: 0.9 },
    { ptcTimeoutMs: 500, ptcMaxTimeoutMs: 100 }, { compactionRetries: 1.5 }, { headroomTokens: -1 },
    { headroomTokens: 1.5 }, { unknown: true }]) {
    assert.throws(() => validateConfiguration({ budgets }))
  }
})

class Adapter extends LlmAdapter {
  calls: number[] = []
  fail = false
  contextWindow = 100_000
  defaultMaxTokens = 38_400
  async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model, context: { contextWindow: this.contextWindow }, defaultMaxTokens: this.defaultMaxTokens }
  }
  async *stream(options: any) {
    this.calls.push(options.maxTokens)
    options.signal?.throwIfAborted()
    if (this.fail) throw new Error('summary fixture failure')
    yield { type: 'block-start' as const, index: 0, blockType: 'text' as const }
    yield { type: 'text-delta' as const, index: 0, text: 'Keep the accepted decision and pending work.' }
    yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
  }
}

function conversation(chars: number, maxTokens: number | null = 38_400) {
  const session = Session.create(SessionId(`budget-${Math.random()}`))
  const text = 'x'.repeat(chars)
  for (let turn = 1; turn <= 32; turn++) {
    session.append('turn/start', { turn })
    if (turn === 1) session.append('system/message', { turn, step: 1, message: createSystemMessage('SYSTEM PREFIX', 'fixture') }, { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({ content: [{ type: 'text', text: `user ${turn} ${text}` }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    session.append('step/start', { turn, step: 1 })
    if (turn === 1) session.append('request/header', { header: { config: { provider: 'fixture', model: 'fixture',
      ...(maxTokens === null ? {} : { maxTokens }) } }, reason: 'initial' })
    const callId = ToolCallId(`call-${turn}`)
    session.append('assistant/message', { stream: [], turn, step: 1, message: createMessage({ role: 'assistant', content: [{ type: 'text', text }, { type: 'tool-call', id: callId, name: 'echo', arguments: '{}' }], source: { kind: 'model', provider: 'fixture', model: 'fixture' } }) }, { surfaceOp: 'append' })
    session.append('tool/call', { turn, step: 1, callId, name: 'echo', arguments: '{}' })
    session.append('tool/result', { turn, step: 1, message: createToolResultMessage({ callId, content: [{ type: 'text', text }], isError: false }) }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  session.append('turn/start', { turn: 33 })
  return session
}

test('window pressure reserves request output and scales retained history before summarizing', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  new TokenMeter(ctx)
  const hostDefault = new BasicCompactionEngine(ctx.isolate('compaction'), { auto: false })
  const unchanged = new BudgetCompactionEngine(ctx.isolate('compaction'))
  assert.deepEqual(unchanged.config, { ...hostDefault.config, auto: true })
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  const engine = new BudgetCompactionEngine(ctx.isolate('compaction'), { pressureBasis: 'window', thresholdRatio: 0.8, retainRatio: 0.16, summaryMaxTokens: 8192 })
  const priced = (target: number) => {
    const base = ctx.tokenMeter.measure(conversation(100)).totalTokens
    const increment = ctx.tokenMeter.measure(conversation(200)).totalTokens - base
    return conversation(Math.round(100 + (target - base) * 100 / increment))
  }
  const signal = new AbortController().signal
  const owner = (session: Session) => ({ session, options: { provider: 'fixture', model: 'fixture' } }) as Agent
  const below = priced(45_000)
  assert.equal(await engine.compactIfNeeded(owner(below), 'pressure', signal), null)
  assert.equal(adapter.calls.length, 0)
  const above = priced(74_372)
  const result = await engine.compactIfNeeded(owner(above), 'pressure', signal)
  assert.ok(result)
  assert.equal(adapter.calls.at(-1), 8192)
  assert.deepEqual(above.deriveMessages().filter(m => m.content.some(b => b.type === 'text' && b.text.startsWith('user ')))
    .map(m => (m.content[0] as { text: string }).text.split(' ')[1]), ['29', '30', '31', '32'])
  const retained = ctx.tokenMeter.measure(above).surfaceTokens
  assert.ok(retained >= 9_856 && retained < 13_000)
  assert.equal(above.deriveMessages()[0]?.content[0]?.type, 'text')
  const failed = priced(85_000), nodes = [...failed.surface.nodes]
  adapter.fail = true
  await assert.rejects(engine.compactIfNeeded(owner(failed), 'pressure', signal), /summary fixture failure/)
  assert.deepEqual([...failed.surface.nodes], nodes)
  adapter.fail = false
  assert.ok(await engine.compactIfNeeded(owner(failed), 'pressure', signal))
  const aborted = new AbortController(); aborted.abort()
  await assert.rejects(engine.compactIfNeeded(owner(priced(85_000)), 'pressure', aborted.signal), /abort/i)
  const empty = Session.create(SessionId('empty'))
  assert.deepEqual(compactableRange(empty, ctx.tokenMeter.measure(empty), 100), { kind: 'none' })
  const noRoute = Session.create(SessionId('no-route'))
  assert.equal(await engine.compactIfNeeded(owner(noRoute), 'pressure', signal), null)
  const incompatible = ctx.tokenMeter.measure(above)
  assert.throws(() => compactableRange(above, { ...incompatible, nodes: [] }, 100), /surface/)
  const auto = priced(85_000), before = adapter.calls.length
  const step = { messages: [], turn: 33, step: 1, signal, modelSelection: { provider: 'fixture', model: 'fixture' } }
  await agentEvents(engine['ctx'], owner(auto)).waterfall('agent/pre-step', step, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(adapter.calls.length, before + 1)
})

for (const chars of [100, 4000]) {
  test(`cancelling a pending model lookup stops pressure checks before pruning or reporting success (${chars} chars)`, async t => {
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(Projection)
    new TokenMeter(ctx)
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    t.after(() => resume.resolve())
    class PendingAdapter extends Adapter {
      override async resolveModel(provider: string, model: string) {
        entered.resolve()
        await resume.promise
        return super.resolveModel(provider, model)
      }
    }
    const adapter = new PendingAdapter()
    ctx.llm.registerAdapter(['fixture'], adapter)
    let prunes = 0
    ctx.provide('toolResultPruner', { pruneSession() { prunes++ } })
    const engine = new BudgetCompactionEngine(ctx.isolate('compaction'), { pressureBasis: 'window' })
    const session = conversation(chars), before = session.snapshotEvents()
    const controller = new AbortController()
    const pending = engine.compactIfNeeded({ session } as Agent, 'pressure', controller.signal)
    await entered.promise
    controller.abort(new Error('cancelled during model lookup'))
    resume.resolve()
    const outcome = await pending.then(() => ({ kind: 'returned' as const }), error => ({ kind: 'error' as const, error }))
    assert.equal(prunes, 0, 'an aborted check must not start a model-free pruning mutation')
    assert.equal(outcome.kind, 'error', 'a cancelled pressure check must reject even below its threshold')
    if (outcome.kind === 'error') assert.match(outcome.error.message, /cancelled during model lookup/)
    assert.equal(adapter.calls.length, 0)
    assert.deepEqual(session.snapshotEvents(), before)
  })
}

test('PTC policy isolates concurrent scopes, preserves explicit deadlines and restores the provider', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  const original = runtime.resolve
  ctx.provide('ptcRuntime', runtime)
  const a = {} as Agent, b = {} as Agent
  const sa = createScope(ctx, a), sb = createScope(ctx, b)
  await sa.ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600, ptcMaxTimeoutMs: 600 }) } })
  await sb.ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 300, ptcMaxTimeoutMs: 400 }) } })
  const call = (agent?: Agent, args = {}) => ctx.waterfall(scopeTarget({}, agent), 'tools/execute', { agent, name: 'run_code' } as any, async () => {
    await new Promise(resolve => setTimeout(resolve, 5))
    return { isError: false as const, value: runtime.resolve(args), content: [] }
  })
  const values = await Promise.all([call(a), call(b), call(), call(a, { timeoutMs: 50 }), call(b, { timeoutMs: 500 })])
  assert.deepEqual(values.map(r => r.value), [{ timeoutMs: 600 }, { timeoutMs: 300 }, { timeoutMs: 120 }, { timeoutMs: 50 }, { timeoutMs: 400 }])
  await sa.dispose()
  assert.deepEqual((await call(b)).value, { timeoutMs: 300 })
  await sb.dispose()
  assert.equal(runtime.resolve, original)
})

test('PTC unload restores an inherited resolve method without leaving an own property', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  class Runtime {
    readonly timeout = { defaultMs: 120, maxMs: 600 }
    resolve(request: { timeoutMs?: number }) { return { timeoutMs: request.timeoutMs ?? 120 } }
  }
  const runtime = new Runtime(), original = runtime.resolve
  ctx.provide('ptcRuntime', runtime)
  const feature = ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 300 }) } })
  await feature
  assert.ok(Object.hasOwn(runtime, 'resolve'))
  await feature.dispose()
  assert.equal(runtime.resolve, original)
  assert.equal(Object.getOwnPropertyDescriptor(runtime, 'resolve'), undefined)
})

test('PTC unload revokes a waiting scope policy while another scope remains active', async t => {
  const ctx = new Context()
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  t.after(async () => { resume.resolve(); await ctx.fiber.dispose() })
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  const original = runtime.resolve
  ctx.provide('ptcRuntime', runtime)
  const a = {} as Agent, b = {} as Agent
  const sa = createScope(ctx, a), sb = createScope(ctx, b)
  await sa.ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600 }) } })
  await sb.ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 300 }) } })
  const pending = ctx.waterfall(scopeTarget({}, a), 'tools/execute', { agent: a, name: 'run_code' } as any, async () => {
    entered.resolve(); await resume.promise
    return { isError: false, content: [], value: runtime.resolve({}) }
  })
  await entered.promise
  await sa.dispose()
  const active = await ctx.waterfall(scopeTarget({}, b), 'tools/execute', { agent: b, name: 'run_code' } as any,
    async () => ({ isError: false, content: [], value: runtime.resolve({}) }))
  resume.resolve()
  assert.equal(active.value.timeoutMs, 300, 'the surviving scope keeps its own budget')
  assert.equal((await pending).value.timeoutMs, 120, 'the unloaded scope must not retain its old budget')
  await sb.dispose()
  assert.equal(runtime.resolve, original)
})

test('PTC middleware queued before unload no longer rejects the original provider', async t => {
  const ctx = new Context()
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  t.after(async () => { resume.resolve(); await ctx.fiber.dispose() })
  const runtime = { resolve: () => ({ timeoutMs: 120 }) }
  ctx.provide('ptcRuntime', runtime)
  ctx.on('tools/execute', async (_exec, next) => { entered.resolve(); await resume.promise; return next() })
  const feature = ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600 }) } })
  await feature
  const pending = ctx.waterfall('tools/execute', { name: 'run_code' } as any,
    async () => ({ isError: false, content: [], value: runtime.resolve() }))
  await entered.promise
  await feature.dispose()
  resume.resolve()
  assert.equal((await pending).value.timeoutMs, 120, 'a disposed listener must not validate an override the host no longer uses')
})

test('PTC unload leaves a later wrapper intact and deactivates its captured budget method', async t => {
  const ctx = new Context()
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  t.after(async () => { resume.resolve(); await ctx.fiber.dispose() })
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  ctx.provide('ptcRuntime', runtime)
  const feature = ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600 }) } })
  await feature
  const captured = runtime.resolve
  let calls = 0
  const later: typeof captured = function (request) { calls++; return captured.call(this, request) }
  runtime.resolve = later
  const pending = ctx.waterfall('tools/execute', { name: 'run_code' } as any, async () => {
    entered.resolve(); await resume.promise
    return { isError: false, content: [], value: runtime.resolve({}) }
  })
  await entered.promise
  await feature.dispose()
  assert.equal(runtime.resolve, later)
  resume.resolve()
  assert.equal((await pending).value.timeoutMs, 120)
  assert.equal(calls, 1, 'the later wrapper remains in the call chain')
})

test('PTC reload keeps a retired bridge transparent to a later provider wrapper', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  ctx.provide('ptcRuntime', runtime)
  const old = ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600 }) } })
  await old
  const captured = runtime.resolve
  let calls = 0
  const later: typeof captured = function (request) {
    calls++
    // This provider wrapper deliberately chooses the host default deadline.
    return captured.call(this, { ...request, timeoutMs: undefined })
  }
  runtime.resolve = later
  await old.dispose()
  const next = ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 300 }) } })
  await next
  const result = await ctx.waterfall('tools/execute', { name: 'run_code' } as any,
    async () => ({ isError: false, content: [], value: runtime.resolve({}) }))
  assert.equal(result.value.timeoutMs, 120, 'the retired bridge cannot reapply the new scope budget after the later wrapper')
  assert.equal(calls, 1)
  await next.dispose()
  assert.equal(runtime.resolve, later)
})

for (const globalFirst of [true, false]) {
  test(`PTC nested unconfigured Agents keep host deadlines with the global listener ${globalFirst ? 'first' : 'last'}`, async t => {
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
    ctx.provide('ptcRuntime', runtime)
    const a = {} as Agent, b = {} as Agent, scope = createScope(ctx, a)
    const global = () => ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, () => ({})) } })
    const scoped = () => scope.ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, { ptcTimeoutMs: 600 }) } })
    if (globalFirst) { await global(); await scoped() }
    else { await scoped(); await global() }
    const call = (agent: Agent, action: () => Promise<unknown>) => ctx.waterfall(scopeTarget({}, agent), 'tools/execute', { agent, name: 'run_code' } as any, action as any)
    const observed: number[] = []
    await call(a, async () => {
      observed.push(runtime.resolve({}).timeoutMs)
      await call(b, async () => { observed.push(runtime.resolve({}).timeoutMs); return { isError: false, content: [] } })
      observed.push(runtime.resolve({}).timeoutMs)
      return { isError: false, content: [] }
    })
    assert.deepEqual(observed, [600, 120, 600], 'the nested Agent has no budget override; the parent policy resumes afterwards')
  })
}

test('an unconfigured plugin applies legacy compaction and elapsed budgets to a real Agent', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  ctx.provide('sessions', { flush: async () => true })
  new TokenMeter(ctx)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  const runtime = { timeout: { defaultMs: 120000, maxMs: 600000 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120000 }) }
  ctx.provide('ptcRuntime', runtime)
  await ctx.plugin({ apply(owner: Context) { applyBudgetSettings(owner, {}) } })
  const agent = { session: conversation(5000), options: { provider: 'fixture', model: 'fixture' } } as Agent
  const scope = createScope(ctx, agent)
  await scope.ctx.plugin({ apply(owner: Context) {
    applyPtcBudget(owner, callingAgent => configurationOf(owner, callingAgent).budgets ?? {})
  } })
  const router = new AgentBudgetCompaction(ctx.isolate('compaction'))
  const engine = await router.forAgent(agent)
  assert.equal(engine.config.maxTokens, 8192)
  assert.equal(engine.config.thresholdRatio, 0.8)
  assert.equal(engine.config.retainRatio, 0.16)
  assert.ok(await router.compactIfNeeded(agent, 'pressure', new AbortController().signal))
  assert.equal(adapter.calls.at(-1), 8192)
  const execute = (request = {}) => ctx.waterfall(scopeTarget({}, agent), 'tools/execute', { agent, name: 'run_code' } as any,
    async () => ({ isError: false, content: [], value: runtime.resolve(request) }))
  assert.equal((await execute()).value.timeoutMs, 600000)
  assert.equal((await execute({ timeoutMs: 5000 })).value.timeoutMs, 5000)
})

test('a retained preset creates independent host compaction engines for concurrent Agents', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  ctx.provide('sessions', { flush: async () => true })
  new TokenMeter(ctx)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  let summaryMaxTokens = 2048
  ctx.provide('superCodeConfiguration', { forAgent: () => ({ budgets: { pressureBasis: 'window', summaryMaxTokens } }), get: () => ({}) })
  const router = new AgentBudgetCompaction(ctx.isolate('compaction'))
  const a = { session: conversation(5000), options: { provider: 'fixture', model: 'fixture' } } as Agent
  const b = { session: conversation(5000), options: { provider: 'fixture', model: 'fixture' } } as Agent
  const first = await router.forAgent(a)
  summaryMaxTokens = 4096
  const second = await router.forAgent(b)
  assert.notEqual(first, second)
  assert.equal(first.config.maxTokens, 2048)
  assert.equal(second.config.maxTokens, 4096)
  await Promise.all([a, b].map(agent => router.compactIfNeeded(agent, 'pressure', new AbortController().signal)))
  assert.deepEqual(adapter.calls.toSorted(), [2048, 4096])
  assert.equal(await router.forAgent(a), first)
})

test('a retained PTC listener resolves the calling Agent budget at execution time', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  ctx.provide('ptcRuntime', runtime)
  const values = new WeakMap<Agent, { ptcTimeoutMs: number }>()
  await ctx.plugin({ apply(owner: Context) { applyPtcBudget(owner, agent => agent ? values.get(agent) ?? {} : {}) } })
  const a = {} as Agent, b = {} as Agent
  values.set(a, { ptcTimeoutMs: 300 }); values.set(b, { ptcTimeoutMs: 500 })
  const call = (agent?: Agent) => ctx.waterfall(scopeTarget({}, agent), 'tools/execute', { name: 'run_code', agent } as any,
    async () => ({ isError: false, content: [], value: runtime.resolve({}) }))
  const results = await Promise.all([call(a), call(b), call()])
  assert.deepEqual(results.map(r => r.value), [{ timeoutMs: 300 }, { timeoutMs: 500 }, { timeoutMs: 120 }])
})

test('the first pressure check preserves host failure recovery while an Agent engine is starting', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  ctx.provide('sessions', { flush: async () => true })
  new TokenMeter(ctx)
  const adapter = new Adapter()
  adapter.fail = true
  ctx.llm.registerAdapter(['fixture'], adapter)
  ctx.provide('superCodeConfiguration', { forAgent: () => ({ budgets: { pressureBasis: 'window' } }), get: () => ({}) })
  const owner = ctx.isolate('compaction')
  new AgentBudgetCompaction(owner)
  const session = conversation(5000), nodes = [...session.surface.nodes]
  const agent = { session, options: { provider: 'fixture', model: 'fixture' } } as Agent
  const result = await agentEvents(owner, agent).waterfall('agent/pre-step',
    { messages: [], turn: 33, step: 1, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(result.kind, 'enter')
  assert.ok(adapter.calls.length > 0)
  assert.deepEqual([...session.surface.nodes], nodes)
})

async function compactionFixture(t: test.TestContext) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  ctx.provide('sessions', { flush: async () => true })
  new TokenMeter(ctx)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  return { ctx, adapter }
}

async function officialFixture(t: test.TestContext, foreignModule = false) {
  const { ctx, adapter } = await compactionFixture(t)
  const Engine = foreignModule
    ? (await import(import.meta.resolve('@deepseek-ai/dsh-compaction-basic') + '?foreign-module')).BasicCompactionEngine
    : BasicCompactionEngine
  const engine: BasicCompactionEngine = new Engine(ctx.isolate('compaction'))
  const nativeConfig = engine.config, original = engine.compactIfNeeded
  const presets = new WeakMap<Context, string>(), snapshots = new WeakMap<Agent, Configuration>()
  let config: Configuration = {}
  ctx.provide('superCodeConfiguration', { get: () => config, forAgent: (agent: Agent) => {
    if (!snapshots.has(agent)) snapshots.set(agent, structuredClone(config))
    return snapshots.get(agent)!
  } })
  ctx.provide('agentPresets', { composedPreset: (scope: Context) => presets.get(scope), serviceFor: () => engine })
  const runtime = { timeout: { defaultMs: 120, maxMs: 600 }, resolve: (request: any) => ({ timeoutMs: request.timeoutMs ?? 120 }) }
  const originalResolve = runtime.resolve
  ctx.provide('ptcRuntime', runtime)
  const fiber = await ctx.plugin({ apply: applyOfficialBudgets })
  await ctx.inject(['agentPresets', 'ptcRuntime'], () => {})
  const agent = (preset: string, configuration: Configuration) => {
    config = configuration
    const value = { session: conversation(5000), options: { provider: 'fixture', model: 'fixture' } } as Agent
    Object.assign(value, { runMaintenance: (work: (signal: AbortSignal) => Promise<unknown>) => work(new AbortController().signal) })
    const scope = createScope(ctx, value)
    Object.assign(value, { ctx: scope.ctx })
    presets.set(scope.ctx, preset)
    // Snapshot is normally supplied by applyBudgetSettings on this same event.
    snapshots.set(value, structuredClone(config))
    ctx.emit(scopeTarget(value, value), 'agent/created', { agent: value })
    return value
  }
  const deadline = (agent: Agent) => ctx.waterfall(scopeTarget({}, agent), 'tools/execute', { name: 'run_code', agent } as any, async () => {
    await new Promise(resolve => setTimeout(resolve, 2))
    return { isError: false, content: [], value: runtime.resolve({}) }
  })
  return { ctx, engine, adapter, nativeConfig, original, originalResolve, runtime, fiber, agent, deadline }
}

async function presetFixture(t: test.TestContext, preset: string, budgets: Budgets) {
  if (preset === 'standard') {
    const f = await officialFixture(t)
    return { ...f, agent: f.agent(preset, { applyToOfficialPresets: true, budgets }) }
  }
  const { ctx, adapter } = await compactionFixture(t)
  const agent = { session: conversation(5000), options: { provider: 'fixture', model: 'fixture' } } as Agent
  const router = new AgentBudgetCompaction(ctx.isolate('compaction'), budgets)
  const engine = await router.forAgent(agent)
  return { ctx, adapter, agent, engine }
}

for (const route of [
  { window: 1_000_000, maxTokens: 384_000, modelDefault: 8_192, threshold: 550_464, messages: 743_722 },
  { window: 1_048_576, maxTokens: 256_000, modelDefault: 8_192, threshold: 727_040, messages: 847_821 },
  { window: 1_000_000, maxTokens: null, modelDefault: 384_000, threshold: 550_464, messages: 743_722 },
  { window: 1_000_000, maxTokens: 8_192, modelDefault: 384_000, threshold: 800_000, messages: 810_000 },
  { window: 1_000_000, maxTokens: 384_000, modelDefault: 8_192, headroomTokens: 32_768, threshold: 583_232, messages: 743_722 },
  { window: 100_000, maxTokens: 38_400, modelDefault: 8_192, threshold: 49_280, messages: 74_372 },
]) test(`issue #7: both presets start pruning at ${route.threshold} tokens (output ${route.maxTokens ?? 'inherited'})`, async t => {
  const budgets: Budgets = { pressureBasis: 'window', thresholdRatio: 0.8, retainRatio: 0.16, headroomTokens: route.headroomTokens }
  for (const preset of ['super-code', 'standard']) {
    const { ctx, adapter, agent, engine } = await presetFixture(t, preset, budgets)
    adapter.contextWindow = route.window
    adapter.defaultMaxTokens = route.modelDefault
    Object.assign(agent, { session: conversation(100, route.maxTokens) })
    const measurement = ctx.tokenMeter.measure(agent.session)
    let messages = 0
    t.mock.method(ctx.tokenMeter, 'measure', () => ({ ...measurement, totalTokens: messages }))
    const pruned: number[] = []
    ctx.provide('toolResultPruner', { pruneSession() { pruned.push(messages); messages = 100 } })
    for (const count of [route.threshold - 1, route.threshold, route.messages]) {
      messages = count
      await engine.compactIfNeeded(agent, 'pressure', new AbortController().signal)
    }
    assert.deepEqual(pruned, [route.threshold, route.messages])
    assert.deepEqual(adapter.calls, [], 'successful pruning avoids a summary request')
  }
})

test('explicit window headroom accepts zero and impossible budgets fail before pruning', async t => {
  const f = await officialFixture(t)
  const agent = f.agent('standard', { applyToOfficialPresets: true, budgets: { pressureBasis: 'window', headroomTokens: 0 } })
  const signal = new AbortController().signal
  let prunes = 0
  f.ctx.provide('toolResultPruner', { pruneSession() { prunes++ } })
  const measurement = f.ctx.tokenMeter.measure(agent.session)
  t.mock.method(f.ctx.tokenMeter, 'measure', () => ({ ...measurement, totalTokens: prunes ? 100 : 61_600 }))
  await f.engine.compactIfNeeded(agent, 'pressure', signal)
  assert.equal(prunes, 1)
  for (const [maxTokens, headroomTokens, error] of [
    [100_000, 0, /message budget/i], [38_400, 61_600, /pressure budget/i], [38_400, 65_536, /pressure budget/i],
    [38_400, 60_000, /retention/i],
  ] as const) {
    const engine = new BudgetCompactionEngine(f.ctx.isolate('compaction'), { pressureBasis: 'window', headroomTokens })
    Object.assign(agent, { session: conversation(100, maxTokens) })
    await assert.rejects(engine.compactIfNeeded(agent, 'pressure', signal), error)
  }
  assert.equal(prunes, 1)
  assert.deepEqual(f.adapter.calls, [])
})

test('official budgets are opt-in for all four presets and leave custom and Super Code policies alone', async t => {
  const f = await officialFixture(t)
  const off = f.agent('standard', { budgets: { summaryMaxTokens: 2048, ptcTimeoutMs: 500 } })
  assert.equal(f.engine.compactIfNeeded, f.original)
  assert.equal((await f.deadline(off)).value.timeoutMs, 120)
  const limits: Configuration = { applyToOfficialPresets: true, maxTasks: 1, maxContextBytes: 1024,
    budgets: { pressureBasis: 'window', summaryMaxTokens: 2048, ptcTimeoutMs: 500 } }
  for (const preset of ['standard', 'ptc', 'minimal', 'cordis']) {
    const agent = f.agent(preset, limits)
    const result = await f.engine.compactIfNeeded(agent, 'pressure', new AbortController().signal)
    assert.ok(result)
    assert.equal(f.adapter.calls.at(-1), 2048)
    assert.equal((await f.deadline(agent)).value.timeoutMs, 500)
    assert.deepEqual(f.engine.config, f.nativeConfig, 'shared engine config is not mutated')
  }
  for (const preset of ['custom', 'super-code']) {
    assert.equal((await f.deadline(f.agent(preset, limits))).value.timeoutMs, 120)
  }
  assert.equal((await f.deadline(off)).value.timeoutMs, 120, 'the earlier disabled Agent remains disabled')
})

test('official preset budget bridges stop before pruning when metadata lookup is cancelled', async t => {
  const f = await officialFixture(t)
  const resolve = f.adapter.resolveModel.bind(f.adapter)
  let prunes = 0
  f.ctx.provide('toolResultPruner', { pruneSession() { prunes++ } })
  for (const preset of ['standard', 'ptc', 'minimal', 'cordis']) {
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    t.after(() => resume.resolve())
    f.adapter.resolveModel = async (provider, model) => {
      entered.resolve()
      await resume.promise
      return resolve(provider, model)
    }
    const agent = f.agent(preset, { applyToOfficialPresets: true, budgets: { pressureBasis: 'window' } })
    const before = agent.session.snapshotEvents(), controller = new AbortController()
    const pending = f.engine.compactIfNeeded(agent, 'pressure', controller.signal)
    await entered.promise
    controller.abort(new Error('cancelled official pressure check'))
    resume.resolve()
    await assert.rejects(pending, /cancelled official pressure check/)
    assert.equal(prunes, 0)
    assert.equal(f.adapter.calls.length, 0)
    assert.deepEqual(agent.session.snapshotEvents(), before)
    assert.deepEqual(f.engine.config, f.nativeConfig)
  }
})

test('official shared engines isolate concurrent snapshots, manual compaction and unload cleanly', async t => {
  const f = await officialFixture(t)
  const make = (summaryMaxTokens: number, ptcTimeoutMs: number) => f.agent('ptc', { applyToOfficialPresets: true,
    budgets: { pressureBasis: 'window', summaryMaxTokens, ptcTimeoutMs } })
  const a = make(2048, 300), b = make(4096, 500)
  const off = f.agent('ptc', { applyToOfficialPresets: false, budgets: { summaryMaxTokens: 1024, ptcTimeoutMs: 200 } })
  const results = await Promise.all([a, b, off].map(agent => f.deadline(agent)))
  assert.deepEqual(results.map(r => r.value.timeoutMs), [300, 500, 120])
  for (const agent of [a, b]) agent.session.append('turn/end', { turn: 33, reason: { kind: 'completed' } })
  await Promise.all([a, b].map(agent => f.engine.compactNow(agent, new AbortController().signal)))
  assert.deepEqual(f.adapter.calls.toSorted(), [2048, 4096])
  assert.equal((await f.deadline(a)).value.timeoutMs, 300)
  assert.deepEqual(f.engine.config, f.nativeConfig)
  await f.fiber.dispose()
  assert.equal(f.engine.compactIfNeeded, f.original)
  assert.equal(f.runtime.resolve, f.originalResolve)
  assert.deepEqual(f.engine.config, f.nativeConfig)
})

test('official budget unload preserves a later plugin wrapper and deactivates a captured budget method', async t => {
  const f = await officialFixture(t)
  // After unload the native host needs room for both its output and fixed headroom.
  f.adapter.contextWindow = 200_000
  const agent = f.agent('standard', { applyToOfficialPresets: true,
    budgets: { pressureBasis: 'window', thresholdRatio: 0.001, retainRatio: 0, summaryMaxTokens: 2048 } })
  Object.assign(agent, { session: conversation(20) })
  const captured = f.engine.compactIfNeeded
  const config = Object.getOwnPropertyDescriptor(f.engine, 'config')!
  const laterConfig = function () { return config.get!.call(this) }
  Object.defineProperty(f.engine, 'config', { ...config, get: laterConfig })
  let calls = 0
  const later: typeof captured = function (...args) { calls++; return captured.apply(this, args) }
  f.engine.compactIfNeeded = later
  await f.fiber.dispose()
  assert.equal(f.engine.compactIfNeeded, later, 'the later plugin still owns the method')
  assert.equal(Object.getOwnPropertyDescriptor(f.engine, 'config')?.get, laterConfig)
  assert.deepEqual(f.engine.config, f.nativeConfig)
  assert.equal(await f.engine.compactIfNeeded(agent, 'pressure', new AbortController().signal), null)
  assert.equal(calls, 1)
  assert.equal(f.adapter.calls.length, 0, 'captured Super Code code no longer applies its pressure policy')
})

for (const mode of ['pressure', 'region', 'manual'] as const) test(`retired official budget wrappers preserve a reloaded ${mode} policy`, async t => {
  const f = await officialFixture(t)
  f.adapter.contextWindow = 200_000
  f.agent('standard', { applyToOfficialPresets: true, budgets: { summaryMaxTokens: 1024 } })
  const config = Object.getOwnPropertyDescriptor(f.engine, 'config')!
  const laterConfig = function (this: BasicCompactionEngine) { return config.get!.call(this) }
  Object.defineProperty(f.engine, 'config', { ...config, get: laterConfig })
  const calls: string[] = [], later: Record<string, Function> = {}
  for (const name of ['compactIfNeeded', 'compactRegion', 'compactNow'] as const) {
    const captured = f.engine[name]
    later[name] = function (this: BasicCompactionEngine, ...args: any[]) {
      calls.push(name)
      return (captured as Function).apply(this, args)
    }
    Object.assign(f.engine, { [name]: later[name] })
  }
  await f.fiber.dispose()
  const reloaded = await f.ctx.plugin({ apply: applyOfficialBudgets })
  const agents = [2048, 4096].map(summaryMaxTokens => f.agent('standard', { applyToOfficialPresets: true,
    budgets: { pressureBasis: 'host', thresholdRatio: 0.5, retainRatio: 0, summaryMaxTokens } }))
  for (const agent of agents) {
    Object.assign(agent, { session: conversation(10_000) })
    if (mode === 'manual') agent.session.append('turn/end', { turn: 33, reason: { kind: 'completed' } })
  }
  const results = await Promise.all(agents.map(agent => {
    const signal = new AbortController().signal, nodes = agent.session.surface.nodes
    return mode === 'pressure' ? f.engine.compactIfNeeded(agent, 'pressure', signal)
      : mode === 'region' ? f.engine.compactRegion(nodes[1]!, nodes.at(-4)!, agent, signal)
      : f.engine.compactNow(agent, signal)
  }))
  assert.ok(results.every(Boolean))
  assert.deepEqual(f.adapter.calls.toSorted(), [2048, 4096], 'retired wrappers must not erase the active per-Agent summary budget')
  assert.ok(calls.includes(mode === 'pressure' ? 'compactIfNeeded' : mode === 'region' ? 'compactRegion' : 'compactNow'))
  assert.deepEqual(f.engine.config, f.nativeConfig, 'policy state stays inside each asynchronous call')
  const off = f.agent('standard', { applyToOfficialPresets: false, budgets: { summaryMaxTokens: 512 } })
  off.session.append('turn/end', { turn: 33, reason: { kind: 'completed' } })
  assert.ok(await f.engine.compactNow(off, new AbortController().signal))
  assert.equal(f.adapter.calls.at(-1), f.nativeConfig.maxTokens, 'the reloaded bridge still isolates an opted-out Agent')
  await reloaded.dispose()
  for (const name of ['compactIfNeeded', 'compactRegion', 'compactNow'] as const) assert.equal(f.engine[name], later[name])
  assert.equal(Object.getOwnPropertyDescriptor(f.engine, 'config')?.get, laterConfig)
  assert.deepEqual(f.engine.config, f.nativeConfig)
})

const gatewayOverflow = Object.freeze({ code: 'INVALID_REQUEST', status: 400,
  message: '400 invalid_request_error\nInput too long: model limit 1048576 tokens, requested 1127722 tokens' })

test('DSH 0.4 request-finish normalizes gateway overflows only during the host retry decision', async t => {
  const fixture = await officialFixture(t)
  const agent = fixture.agent('standard', { applyToOfficialPresets: true, budgets: { pressureBasis: 'window', maxOverflowRetries: 1 } })
  type Reason = { kind: 'stop' | 'max-tokens' } | { kind: 'error'; failure: typeof gatewayOverflow }
  const events = fixture.ctx as unknown as { waterfall(target: ReturnType<typeof scopeTarget>, name: 'agent/request-finish',
    payload: { agent: Agent; reason: Reason; signal: AbortSignal }, next: () => Promise<{ kind: 'retry' } | undefined>): Promise<unknown> }
  const dispatch = async (reason: Reason, signal = new AbortController().signal) => {
    const payload = { agent, reason, signal }
    const result = await events.waterfall(scopeTarget({}, agent), 'agent/request-finish', payload, async () => {
      assert.equal(fixture.engine.config.maxOverflowRetries, 1)
      if (payload.reason.kind === 'error' && !signal.aborted) {
        assert.equal(payload.reason.failure.code, CONTEXT_WINDOW_EXCEEDED_CODE)
        return { kind: 'retry' }
      }
      assert.equal(payload.reason, reason)
      return undefined
    })
    assert.equal(payload.reason, reason)
    return result
  }
  assert.equal(await dispatch({ kind: 'stop' }), undefined)
  assert.equal(await dispatch({ kind: 'max-tokens' }), undefined)
  const rejected = Object.freeze({ kind: 'error', failure: gatewayOverflow } as const)
  assert.equal(await dispatch(rejected, AbortSignal.abort()), undefined)
  assert.deepEqual(await dispatch(rejected), { kind: 'retry' })
  assert.equal(rejected.failure, gatewayOverflow)
  assert.deepEqual(fixture.engine.config, fixture.nativeConfig)
})

for (const preset of ['super-code', 'standard']) test(`issue #7: ${preset} shares the host retry limit for gateway overflows`, async t => {
  const budgets = { pressureBasis: 'window' as const, maxOverflowRetries: 1, summaryMaxTokens: 2048 }
  const { ctx, adapter, agent } = await presetFixture(t, preset, budgets)
  const failure = gatewayOverflow
  const dispatch = (error: { code: string; message: string; status?: number }, signal = new AbortController().signal) =>
    agentEvents(ctx, agent).waterfall('agent/request-error', {
      turn: 33, step: 1, provider: 'fixture', failure: error, retryPolicy: undefined, signal,
    }, async () => undefined)
  for (const other of [{ ...failure, message: 'Input too long' }, { ...failure, status: 429 },
    { ...failure, code: 'UNAUTHORIZED' }, { ...failure, message: 'Input too long: model limit 200 tokens, requested 100 tokens' }]) {
    assert.equal(await dispatch(other), undefined)
  }
  assert.equal(await dispatch(failure, AbortSignal.abort()), undefined)
  assert.deepEqual(adapter.calls, [])
  const before = agent.session.surface.replaceGeneration
  assert.deepEqual(await dispatch(failure), { kind: 'retry' })
  assert.ok(agent.session.surface.replaceGeneration > before)
  assert.equal(await dispatch({ ...failure, code: CONTEXT_WINDOW_EXCEEDED_CODE }), undefined)
  assert.deepEqual(adapter.calls, [2048])
})

test('issue #7: opt-out, host policy and zero retries leave gateway failures alone', async t => {
  const f = await officialFixture(t)
  for (const config of [
    { applyToOfficialPresets: false, budgets: { pressureBasis: 'window' } },
    { applyToOfficialPresets: true, budgets: { pressureBasis: 'host' } },
    { applyToOfficialPresets: true, budgets: { pressureBasis: 'window', maxOverflowRetries: 0 } },
  ] as const) {
    const agent = f.agent('standard', config)
    const result = await agentEvents(f.ctx, agent).waterfall('agent/request-error', {
      turn: 33, step: 1, provider: 'fixture', failure: gatewayOverflow, retryPolicy: undefined, signal: new AbortController().signal,
    }, async () => undefined)
    assert.equal(result, undefined)
  }
  assert.deepEqual(f.adapter.calls, [])
})

test('issue #7: a failed summary preserves both the original gateway error and conversation', async t => {
  const { ctx, adapter, agent } = await presetFixture(t, 'super-code', { pressureBasis: 'window' })
  const nodes = [...agent.session.surface.nodes]
  adapter.fail = true
  let observed: unknown
  ctx.on('agent/request-error', async (payload, next) => {
    const result = await next()
    observed = payload.failure
    return result
  }, true)
  const result = await agentEvents(ctx, agent).waterfall('agent/request-error', {
    turn: 33, step: 1, provider: 'fixture', failure: gatewayOverflow, retryPolicy: undefined, signal: new AbortController().signal,
  }, async () => undefined)
  assert.equal(result, undefined)
  assert.equal(observed, gatewayOverflow)
  assert.equal(adapter.calls.length, 1)
  assert.deepEqual([...agent.session.surface.nodes], nodes)
})

test('official overflow retry limits are read in the calling Agent policy before compaction', async t => {
  const f = await officialFixture(t)
  const zero = f.agent('standard', { applyToOfficialPresets: true, budgets: { maxOverflowRetries: 0 } })
  const one = f.agent('standard', { applyToOfficialPresets: true, budgets: { maxOverflowRetries: 1, summaryMaxTokens: 2048 } })
  const overflow = (agent: Agent) => agentEvents(f.ctx, agent).waterfall('agent/request-error', {
    failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE }, signal: new AbortController().signal,
  } as any, async () => ({ kind: 'throw' as const }))
  assert.deepEqual(await overflow(zero), { kind: 'throw' })
  assert.equal(f.adapter.calls.length, 0)
  assert.deepEqual(await overflow(one), { kind: 'retry' })
  assert.equal(f.adapter.calls.at(-1), 2048)
  assert.deepEqual(await overflow(one), { kind: 'throw' })
})

test('official budgets work when the host loads a separate instance of the same engine package', async t => {
  const f = await officialFixture(t, true)
  assert.equal(f.engine instanceof BasicCompactionEngine, false)
  const agent = f.agent('standard', { applyToOfficialPresets: true, budgets: { pressureBasis: 'window', summaryMaxTokens: 2048 } })
  assert.ok(await f.engine.compactIfNeeded(agent, 'pressure', new AbortController().signal))
  assert.equal(f.adapter.calls.at(-1), 2048)
})

test('budget engine initialization falls back once before any compression transaction', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Projection)
  ctx.provide('sessions', { flush: async () => true })
  new TokenMeter(ctx)
  let failedStarts = 0
  const provide = ctx.reflect.provide
  ctx.reflect.provide = function (name, value, ...args) {
    if (name === 'compaction' && value instanceof BudgetCompactionEngine) {
      failedStarts++
      throw new Error('Budget engine registration unavailable')
    }
    return Reflect.apply(provide, this, [name, value, ...args])
  }
  const router = new AgentBudgetCompaction(ctx.isolate('compaction'))
  const agent = { session: conversation(100) } as Agent
  const engine = await router.forAgent(agent)
  assert.equal(failedStarts, 1)
  assert.ok(engine instanceof BasicCompactionEngine)
  assert.ok(!(engine instanceof BudgetCompactionEngine))
  let transactions = 0
  engine.compactIfNeeded = async () => { transactions++; throw new Error('Unconfirmed compaction transaction') }
  await assert.rejects(router.compactIfNeeded(agent, 'pressure', new AbortController().signal), /Unconfirmed/)
  assert.equal(transactions, 1)
  assert.equal(await router.forAgent(agent), engine)
  assert.equal(failedStarts, 1, 'a transaction error must not start another engine or replay it')
})
