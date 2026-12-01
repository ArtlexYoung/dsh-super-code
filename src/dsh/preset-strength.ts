import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { DomainTableSpec, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { apply as applyHarnessMM } from '../../runtime/harnessmm/adapter.mjs'
import { registeredToolSchemas } from './tool-access.js'

type PresetStrength = 'balanced' | 'enhanced'
interface StrengthRecord { readonly strength: PresetStrength; readonly sessionId?: string }
interface StrengthSnapshot { readonly defaultStrength: PresetStrength; readonly overrides: Record<string, PresetStrength> }

const strength = z.enum(['balanced', 'enhanced'])
const sessionIdSchema = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/u)
const record: z.ZodType<StrengthRecord> = z.object({ strength, sessionId: sessionIdSchema.optional() }).strict()
const domainSpec: { readonly name: string; readonly version: number; readonly layout: 'per-record';
  readonly tables: { readonly modes: DomainTableSpec<string, StrengthRecord> } } = defineDomain({
  name: 'super_code_strength', version: 1, layout: 'per-record', tables: { modes: domainTable<string, StrengthRecord>(record) },
})
const defaultKey = 'default'
const sessionKey = (id: string): string => `session-${createHash('sha256').update(id).digest('hex')}`
export const strengthStatusTool = 'harnessmm_status'
const enhancedSessions = new WeakSet<Session>()
const presetScopes = new WeakSet<object>()

export function markSuperCodePreset(ctx: Context): void {
  const scope = scopeOf(ctx)
  if (!scope) return
  presetScopes.add(scope)
  ctx.effect(() => () => { presetScopes.delete(scope) })
  if ('setRoot' in ctx.tools) ctx.inject(['superCodeStrengthStatus'], ready => {
    ready.tools.register(ready.get('superCodeStrengthStatus') as ToolDefinition)
  })
}

export class StrengthSettings {
  constructor(private readonly modes: Pick<KvTable<string, StrengthRecord>, 'get' | 'entries' | 'put' | 'delete'>) {}

  modeFor(sessionId = ''): PresetStrength {
    return (sessionId === '' ? undefined : this.modes.get(sessionKey(sessionId))?.strength) ?? this.modes.get(defaultKey)?.strength ?? 'balanced'
  }

  read(): StrengthSnapshot {
    const overrides = Object.fromEntries(Array.from(this.modes.entries()).flatMap(([, value]) =>
      value.sessionId === undefined ? [] : [[value.sessionId, value.strength]]))
    return { defaultStrength: this.modeFor(), overrides }
  }

  async save(sessionId: string, mode: string): Promise<StrengthSnapshot> {
    if (sessionId === '') {
      await this.modes.put(defaultKey, { strength: strength.parse(mode) })
      return this.read()
    }
    const id = sessionIdSchema.parse(sessionId)
    if (mode === 'inherit') {
      await this.modes.delete(sessionKey(id))
      return this.read()
    }
    await this.modes.put(sessionKey(id), { sessionId: id, strength: strength.parse(mode) })
    return this.read()
  }
}

class SuperCodeStrength extends TypertRemoteService {
  constructor(ctx: Context, private readonly settings: StrengthSettings) { super(ctx, 'superCodeStrength') }
  @Remote
  read(): StrengthSnapshot { return this.settings.read() }
  @Remote
  save(sessionId: string, mode: string): Promise<StrengthSnapshot> { return this.settings.save(sessionId, mode) }
}

export function usesEnhancedTurn(agent?: Agent): boolean {
  return !!agent && enhancedSessions.has(agent.session) && scopeChainOf(agent).some(scope => presetScopes.has(scope))
}

function applyStrengthRuntime(ctx: Context, settings: Pick<StrengthSettings, 'modeFor'>): void {
  const enhancedTurns = new Set<Session>()
  const enhancedRequests = new Set<string>()
  const finish = (session: Session): void => {
    enhancedTurns.delete(session)
    enhancedSessions.delete(session)
    enhancedRequests.delete(session.id)
  }
  ctx.effect(() => () => { for (const session of enhancedTurns) finish(session) })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') finish(session)
    if (event.type !== 'turn/start' || settings.modeFor(session.id) !== 'enhanced') return
    enhancedTurns.add(session)
    enhancedSessions.add(session)
  })
  ctx.on('session/disposed', finish)
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembly = await next()
    if (context.agent && usesEnhancedTurn(context.agent)) {
      enhancedRequests.add(context.agent.session.id)
      return assembly
    }
    // alpha.3 在展示瀑布完成后才组装工具声明，由根注册表负责过滤。
    if (!('tools' in assembly)) return assembly
    const tools = assembly.tools.filter(tool => tool.name !== strengthStatusTool)
    return tools.length === assembly.tools.length ? assembly : { ...assembly, tools }
  }, { prepend: true })
  ctx.tools.guard(exec => exec.name === strengthStatusTool && !usesEnhancedTurn(exec.agent) ? 'This tool is available in Enhanced mode.' : undefined)
  applyHarnessMM(ctx, usesEnhancedTurn, sessionId => sessionId !== undefined && enhancedRequests.has(sessionId), {
    schemas: () => registeredToolSchemas(ctx),
    ...'setRoot' in ctx.tools ? { register: (tool: ToolDefinition) => ctx.provide('superCodeStrengthStatus', tool) } : {},
  })
}

export async function applyPresetStrength(ctx: Context): Promise<void> {
  await ctx.effect(async function* () {
    const domain = await ctx.storageDomain.open(domainSpec)
    yield () => domain.close()
    const settings = new StrengthSettings(domain.table('modes'))
    applyStrengthRuntime(ctx, settings)
    new SuperCodeStrength(ctx, settings)
  })
}
