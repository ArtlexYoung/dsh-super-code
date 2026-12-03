import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { hostModule } from './host-modules.js'
import { toolRuntime, installToolPresentation } from '../tool-access.js'
import { projectToolSchemas } from '../tool-providers.js'
import { usesEnhancedTurn } from '../preset-strength.js'
import { toolUsageExamples } from '../tool-usage.js'
import { toolExecution, visible, remoteTools, remoteUnsupported } from './tool-facts.js'

export async function applyLegacy(ctx: Context): Promise<void> {
  const presentation = await hostModule(ctx, '@deepseek-ai/dsh-agent-tool-presentation')
  await ctx.plugin(presentation as unknown as Plugin.Object, { mode: 'ptc' })
  const selected = new Map<Agent, () => void>(), tracked = new WeakSet<Agent>(), disposed = new WeakSet<Agent>()
  const enhanced = new WeakSet<Agent>(), scope = scopeOf(ctx)
  const requested = new WeakMap<Agent, 'native' | 'ptc'>(), applied = new WeakMap<Agent, 'native' | 'ptc'>()
  let refreshing = false, active = true
  const refreshAgent = (agent: Agent): void => {
    if (disposed.has(agent) || !scopeChainOf(agent).includes(scope!)) return
    const preferred = requested.get(agent)
    const execution = toolExecution(ctx, agent, preferred ?? 'ptc')
    const mode = execution.reason ? execution.execution : preferred
    if (mode) {
      if (applied.get(agent) === mode && selected.has(agent)) return
      selected.get(agent)?.()
      // 先占位，避免注册通知重入同一会话。
      selected.set(agent, () => {})
      const release = agent.ctx.get('tools')!.presentAs(mode)
      selected.set(agent, release)
      applied.set(agent, mode)
      if (tracked.has(agent)) return
      tracked.add(agent)
      agent.ctx.effect(() => () => {
        disposed.add(agent)
        const disposePresentation = selected.get(agent)
        selected.delete(agent)
        disposePresentation?.()
      })
    } else {
      const release = selected.get(agent)
      selected.delete(agent)
      release?.()
    }
  }
  const refresh = (target?: Agent): void => {
    if (refreshing || !active) return
    refreshing = true
    try {
      if (target) refreshAgent(target)
      else for (const agent of ctx.agents.list()) refreshAgent(agent)
    } finally { refreshing = false }
  }
  ctx.on('tools/change', () => refresh())
  installToolPresentation(ctx, (agent, mode) => { requested.set(agent, mode); refresh(agent) })
  // Legacy hosts collect tool schemas before the prompt assembly waterfall.
  ctx.on('agent/inbox/claimed', ({ agent }) => {
    if (usesEnhancedTurn(agent)) {
      enhanced.add(agent)
      refresh(agent)
      return
    }
    if (enhanced.delete(agent)) refresh(agent)
  })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    if (!agent || !toolRuntime(ctx, agent)) return assembled
    const hostTools = await hostModule(ctx, '@deepseek-ai/dsh-tools')
    const schemas = projectToolSchemas(ctx, visible(ctx, ctx.tools.schemas(agent), agent), agent)
    const runtime = ctx.get('codeRuntime') as { language?: string } | undefined
    const render = hostTools[runtime?.language === 'python' ? 'renderToolsSdkPy' : 'renderToolsSdk']
    if (typeof render !== 'function') throw new Error('The host SDK renderer is unavailable')
    return { ...assembled, tools: projectToolSchemas(ctx, assembled.tools, agent), sections: assembled.sections.map(section => section.name === 'tools:sdk'
      ? { ...section, text: String(render(schemas)) + toolUsageExamples(schemas, runtime?.language ?? 'typescript') } : section) }
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle' && enhanced.delete(agent)) refresh(agent)
  })
  ctx.on('agent/created', ({ agent }) => { refresh(agent); return undefined })
  ctx.on('agent/pre-step', ({ agent }, next) => { refresh(agent); return next() })
  ctx.effect(() => () => { active = false; for (const release of selected.values()) release(); selected.clear() })
  refresh()
}

