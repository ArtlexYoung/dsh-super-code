/** Change pressure policy while retaining the host's compaction transaction. */
import type { Context } from '@deepseek-ai/cordis'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { CompactionEngine, toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { CompactionResult, CompactionTrigger } from '@deepseek-ai/dsh-compaction'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CONTEXT_WINDOW_EXCEEDED_CODE } from '@deepseek-ai/dsh-llm'
import type { FinishReason, LlmCallConfig, LlmFailure } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import type { CommandId } from '@deepseek-ai/dsh-commands/brand'
import { budgetSchema, configurationOf, validateConfiguration } from './budgets.js'
import type { Budgets } from './budgets.js'

export const name = 'super-code-compaction'
// Newer engines also read sessionProjections when they are constructed.
export const inject: readonly string[] = [...BasicCompactionEngine.inject]
export const Config: typeof budgetSchema = budgetSchema

/** Preserve the system head and extend the retained tail to a balanced tool boundary. */
export function compactableRange(session: Session, measurement: TokenMeasurement, retainTokens: number): { start: SessionSeq; end: SessionSeq } | { kind: 'none' } {
  const nodes = session.surface.nodes
  if (!nodes.length) return { kind: 'none' }
  if (nodes.length !== measurement.nodes.length || nodes.some((seq, index) => seq !== measurement.nodes[index]?.seq)) throw new Error('Compression measurement does not match the current surface')
  const first = session.eventAt(nodes[0]!)?.type === 'system/message' ? 1 : 0
  let tokens = 0, keep = nodes.length
  for (let index = nodes.length - 1; index >= 0; index--) {
    tokens += measurement.nodes[index]!.tokens
    keep = index
    if (tokens >= retainTokens) break
  }
  while (keep > first && !toolPairingBalancedBefore(session, nodes[keep]!)) keep--
  return keep <= first ? { kind: 'none' } : { start: nodes[first]!, end: nodes[keep - 1]! }
}

export class BudgetCompactionEngine extends BasicCompactionEngine {
  constructor(ctx: Context, private readonly budgets: Budgets = {}) {
    validateConfiguration({ budgets })
    super(ctx, {
      thresholdRatio: budgets.thresholdRatio,
      retainRatio: budgets.retainRatio,
      maxTokens: budgets.summaryMaxTokens,
      compactionRetries: budgets.compactionRetries,
      maxOverflowRetries: budgets.maxOverflowRetries,
    })
    if (budgets.pressureBasis === 'window') onCompactionRequest(ctx, (_agent, proceed) => proceed(true))
  }

  override async compactIfNeeded(agent: Agent, trigger: CompactionTrigger, signal: AbortSignal): Promise<CompactionResult | null> {
    if (this.budgets.pressureBasis !== 'window' || trigger !== 'pressure') return super.compactIfNeeded(agent, trigger, signal)
    return compactByWindow(this, this.budgets, agent, signal)
  }
}

type RequestAction = { kind: 'retry'; beforeResend?: () => Promise<void> } | undefined
type RequestFinish = { agent: Agent; reason: FinishReason; signal: AbortSignal }
type Proceed = (normalizeOverflow: boolean) => Promise<RequestAction>

export function onCompactionRequest(ctx: Context, withPolicy: (agent: Agent, proceed: Proceed) => Promise<RequestAction>): void {
  const options = { prepend: true }
  ctx.on('agent/request-error', (payload, next) => withPolicy(payload.agent, normalize => normalize
    ? withWindowOverflow(payload, payload.signal, next) : next()), options)

  // DSH 0.4 emits request-finish instead of request-error. Older hosts never dispatch it.
  const finishEvents = ctx as unknown as { on(name: 'agent/request-finish',
    listener: (payload: RequestFinish, next: () => Promise<RequestAction>) => Promise<RequestAction>, options: { prepend: boolean }): void }
  finishEvents.on('agent/request-finish', (payload, next) => withPolicy(payload.agent, async normalize => {
    const { reason, signal } = payload
    if (!normalize || reason.kind !== 'error') return next()
    const overflow = windowOverflowFailure(reason.failure, signal)
    if (!overflow) return next()
    // The host shares the frozen reason with the durable attempt record.
    payload.reason = { ...reason, failure: overflow }
    try { return await next() }
    finally { payload.reason = reason }
  }), options)
}

// Some gateways report a numeric context overflow as a generic HTTP 400.
// Let the host own recovery, including its progress check and per-Agent retry limit.
async function withWindowOverflow<T>(payload: { failure: LlmFailure }, signal: AbortSignal, next: () => Promise<T>): Promise<T> {
  const { failure } = payload
  const overflow = windowOverflowFailure(failure, signal)
  if (!overflow) return next()
  payload.failure = overflow
  try { return await next() }
  finally { payload.failure = failure }
}

function windowOverflowFailure(failure: LlmFailure, signal: AbortSignal): LlmFailure | undefined {
  if (signal.aborted || failure.code !== 'INVALID_REQUEST' || (failure.status !== undefined && failure.status !== 400)) return
  const match = /\bInput too long:\s*model limit (\d+) tokens, requested (\d+) tokens\b/i.exec(failure.message)
  if (!match || Number(match[1]) <= 0 || Number(match[2]) <= Number(match[1])) return
  return { ...failure, code: CONTEXT_WINDOW_EXCEEDED_CODE }
}

// The oldest supported compaction engines predate the headroom setting.
function hostHeadroom(policy: object | undefined): number | undefined {
  if (policy && 'headroomTokens' in policy && typeof policy.headroomTokens === 'number') return policy.headroomTokens
  return undefined
}

type EngineConfig = BasicCompactionEngine['config']
const defaultHeadroom = 65_536

function retainedTokens(config: EngineConfig, target: EngineConfig['modelPolicies'][number] | undefined, messages: number, ratio?: number) {
  if (ratio !== undefined) return Math.floor(messages * ratio)
  const policy = target?.retainTokens !== undefined || target?.retainRatio !== undefined ? target : config
  return policy.retainTokens ?? Math.floor(messages * (policy.retainRatio ?? 0.16))
}

function pressureCapacity(messages: number, retain: number, ratio: number, override: number | undefined, config: EngineConfig) {
  const headroom = override ?? hostHeadroom(config) ?? defaultHeadroom
  const capacity = messages - headroom
  // On small models the standard margin can leave less room than the retained tail.
  if (override === undefined && headroom === defaultHeadroom && capacity <= retain) return messages * ratio
  if (capacity <= 0) throw new Error(`Compression has no pressure budget: ${headroom} headroom tokens for ${messages} message tokens`)
  return capacity
}

function windowLimits(config: EngineConfig, budgets: Budgets, route: LlmCallConfig, window: number, reserved: number) {
  if (!Number.isSafeInteger(reserved) || reserved < 0) throw new Error('Compression requires a non-negative output reservation')
  const messages = window - reserved
  if (messages <= 0) throw new Error(`Compression has no message budget: ${reserved} output tokens in a ${window}-token window`)
  const target = config.modelPolicies.find(policy => policy.provider === route.provider && policy.model === route.model)
  const ratio = budgets.thresholdRatio ?? target?.thresholdRatio ?? config.thresholdRatio
  const retain = retainedTokens(config, target, messages, budgets.retainRatio)
  const capacity = pressureCapacity(messages, retain, ratio, budgets.headroomTokens ?? hostHeadroom(target), config)
  const threshold = Math.floor(Math.min(window * ratio, capacity))
  if (retain >= threshold) throw new Error(`Compression retention (${retain}) must be below the effective threshold (${threshold})`)
  return { threshold, retain }
}

/** Share the window policy with an official engine without replacing its transaction or listeners. */
export async function compactByWindow(engine: BasicCompactionEngine, budgets: Budgets, agent: Agent, signal: AbortSignal): Promise<CompactionResult | null> {
  const ctx = engine['ctx']
  signal.throwIfAborted()
  const config = agent.session.requestHeader()?.config
  if (!config?.provider || !config.model) return null
  const info = await ctx.llm.resolveModelInfo(config.provider, config.model, signal)
  signal.throwIfAborted()
  const window = info.context?.contextWindow
  if (!Number.isSafeInteger(window) || !window || window < 1) throw new Error('Compression requires the routed model context window')
  const { threshold, retain } = windowLimits(engine.config, budgets, config, window, config.maxTokens ?? info.defaultMaxTokens ?? 0)
  let measurement = ctx.tokenMeter.measure(agent.session)
  if (measurement.totalTokens < threshold) return null
  const pruner = ctx.get('toolResultPruner') as { pruneSession(session: Session): void } | undefined
  if (pruner) { pruner.pruneSession(agent.session); measurement = ctx.tokenMeter.measure(agent.session) }
  if (measurement.totalTokens < threshold) return null
  let result: CompactionResult | null = null
  for (let attempt = 0; attempt <= (budgets.compactionRetries ?? engine.config.compactionRetries); attempt++) {
    signal.throwIfAborted()
    const range = compactableRange(agent.session, measurement, retain)
    if ('kind' in range) return result
    result = await engine.compactRegion(range.start, range.end, agent, signal)
    measurement = ctx.tokenMeter.measure(agent.session)
    if (measurement.totalTokens < threshold) return result
  }
  throw new Error('Compression remains above the configured window threshold after its retry budget')
}

/** Retained preset generations share this router, while each Agent owns its host engine. */
export class AgentBudgetCompaction extends CompactionEngine {
  private readonly engines = new WeakMap<Agent, { ready: boolean; engine: Promise<BasicCompactionEngine>; dispose(): Promise<void> }>()

  constructor(ctx: Context, private readonly overrides: Budgets = {}) {
    super(ctx)
    validateConfiguration({ budgets: overrides })
    ctx.on('agent/created', async ({ agent }) => { await this.forAgent(agent) })
    ctx.on('agent/disposed', async ({ agent }) => {
      const entry = this.engines.get(agent)
      this.engines.delete(agent)
      await entry?.dispose()
    })
    // Older creation events do not await listeners; finish setup before the first pressure check.
    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      const ready = this.engines.get(agent)?.ready
      const engine = await this.forAgent(agent)
      if (!ready && !signal.aborted) {
        try { await engine.compactIfNeeded(agent, 'pressure', signal) }
        catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          ctx.logger.warn(`step compaction failed: ${message}; continuing the turn`)
        }
      }
      return next()
    })
  }

  forAgent(agent: Agent): Promise<BasicCompactionEngine> {
    let entry = this.engines.get(agent)
    if (!entry) {
      const budgets = { ...configurationOf(this.ctx, agent).budgets, ...this.overrides }
      validateConfiguration({ budgets })
      let scope = createScope(this.ctx, agent), disposed = false
      const load = async (native: boolean): Promise<BasicCompactionEngine> => {
        const fiber = scope.ctx.isolate('compaction').plugin({ inject, apply(owner: Context) {
          if (native) new BasicCompactionEngine(owner)
          else new BudgetCompactionEngine(owner, budgets)
        } })
        await fiber.await()
        const engine = fiber.ctx.get('compaction') as BasicCompactionEngine | undefined
        if (!engine || disposed) throw new Error('Agent compression engine did not become available')
        return engine
      }
      const created = {
        ready: false,
        dispose: async (): Promise<void> => { disposed = true; await scope.dispose() },
        engine: load(false).catch(async error => {
          await scope.dispose()
          if (disposed) throw error
          if (error instanceof Error && (error.name === 'AbortError'
            || 'code' in error && ['UNAUTHORIZED', 'EACCES', 'EPERM'].includes(String(error.code)))) throw error
          // 只在初始化阶段回退；压缩事务一旦开始，任何失败都由原事务处理。
          this.ctx.logger.warn('Budget compression initialization failed; using the host compression policy.', error)
          scope = createScope(this.ctx, agent)
          try { return await load(true) }
          catch (failure) { await scope.dispose(); throw failure }
        }).then(engine => { created.ready = true; return engine }),
      }
      entry = created
      this.engines.set(agent, entry)
    }
    return entry.engine
  }

  override async compactIfNeeded(agent: Agent, trigger: CompactionTrigger, signal: AbortSignal): Promise<CompactionResult | null> {
    return (await this.forAgent(agent)).compactIfNeeded(agent, trigger, signal)
  }

  override async compactRegion(start: SessionSeq, end: SessionSeq, agent: Agent, signal?: AbortSignal): Promise<CompactionResult> {
    return (await this.forAgent(agent)).compactRegion(start, end, agent, signal)
  }

  override async compactNow(agent: Agent, signal: AbortSignal, sourceCommandId?: CommandId): Promise<CompactionResult | null> {
    return (await this.forAgent(agent)).compactNow(agent, signal, sourceCommandId)
  }
}

export function apply(ctx: Context, config: Budgets = {}): void {
  new AgentBudgetCompaction(ctx, config)
}
