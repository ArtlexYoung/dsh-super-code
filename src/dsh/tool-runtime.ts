import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { delegationTools, isManagedTool } from './tool-profiles.js'
import type { ToolProfile } from './tool-profiles.js'
import type { ToolRuntime, ToolRuntimeStatus } from './tool-access.js'
import { installToolRuntime, registeredTool, selectToolPresentation } from './tool-access.js'
import { mountToolProviders } from './tool-providers.js'
import { creatorOf, applyShellLifecycle } from './windows-shell-lifecycle.js'
import { toolExecution } from './tool-presentation.js'
import * as presentation from './tool-presentation.js'
import { releaseWindowsShell, selectWindowsShell } from './windows-shell.js'
import { IndependentReviews } from './independent-review.js'

export const name = 'super-code-tool-runtime'
export const inject: string[] = ['tools', 'systemPrompt', 'agents', 'superCodeTools']
interface Selection {
  profile: ToolProfile
  desired: ToolProfile
  state: ToolRuntimeStatus['state']
  error?: string
  work?: Promise<void>
  disposed: boolean
}
const fingerprint = (profile: ToolProfile): string => JSON.stringify([profile.execution, profile.shell, [...profile.tools].sort(), [...profile.disabledExternalTools ?? []].sort()])

/** 每个会话独立保存已应用版本；保存配置不等待其他会话的提问完成。 */
export class ToolSelections implements ToolRuntime {
  private readonly selections = new Map<Agent, Selection>()
  constructor(private readonly current: () => ToolProfile,
    private readonly select: (agent: Agent, profile: ToolProfile) => void,
    private readonly execution = (_agent: Agent, profile: ToolProfile): Pick<ToolRuntimeStatus, 'execution' | 'reason'> => ({ execution: profile.execution }),
    private readonly registered?: (agent: Agent, tool: string) => boolean,
    private readonly review?: Pick<IndependentReviews, 'allows' | 'isReviewer'> | undefined) {}
  profile(agent?: Agent): ToolProfile { return agent ? this.selections.get(agent)?.profile ?? this.current() : this.current() }
  allows(agent: Agent | undefined, name: string): boolean {
    if (!agent) return true
    if (this.review && !this.review.allows(agent, name)) return false
    const profile = this.selections.get(agent)?.profile
    return isManagedTool(name) ? profile?.tools.includes(name) === true : !profile?.disabledExternalTools?.includes(name)
  }
  add(agent: Agent, inherited?: ToolProfile): void {
    if (this.selections.has(agent)) return
    const profile = structuredClone(inherited ?? this.current())
    const selection: Selection = { profile, desired: profile, state: 'applied', disposed: false }
    this.selections.set(agent, selection)
    try { this.select(agent, profile) }
    catch (error) { selection.state = 'error'; selection.error = error instanceof Error ? error.message : String(error) }
  }
  remove(agent: Agent): void {
    const selection = this.selections.get(agent)
    if (selection) selection.disposed = true
    this.selections.delete(agent)
  }
  refresh(): void {
    for (const [agent, selection] of this.selections) {
      selection.desired = structuredClone(this.current())
      if (fingerprint(selection.desired) === fingerprint(selection.profile) && selection.state !== 'error') {
        selection.profile = selection.desired; selection.state = 'applied'
        continue
      }
      selection.state = 'pending'
      this.schedule(agent, selection)
    }
  }
  status(): ToolRuntimeStatus[] {
    const registered = this.registered
    return [...this.selections].map(([agent, selection]) => {
      const mode = this.review?.isReviewer(agent) ? { execution: 'native' as const, reason: 'review' } : this.execution(agent, selection.profile)
      const allowed = delegationTools.filter(tool => this.allows(agent, tool))
      const delegation = mode.reason === 'remote' ? 'remote' : !allowed.length ? 'disabled'
        : !registered ? undefined : allowed.some(tool => registered(agent, tool)) ? 'registered' : 'unavailable'
      return { sessionId: String(agent.id), profileId: selection.profile.id, desiredProfileId: selection.desired.id,
        state: selection.state, ...mode, delegation, ...(selection.error ? { error: selection.error } : {}) }
    })
  }
  async settled(): Promise<void> { await Promise.all([...this.selections.values()].map(selection => selection.work)) }
  private schedule(agent: Agent, selection: Selection): void {
    if (selection.work) return
    selection.work = this.applyWhenIdle(agent, selection).finally(() => { delete selection.work })
  }
  private async applyWhenIdle(agent: Agent, selection: Selection): Promise<void> {
    if (typeof agent.runMaintenance !== 'function') {
      selection.state = 'error'; selection.error = 'This host has no exclusive idle maintenance API; dynamic switching is unavailable.'
      return
    }
    try {
      while (!selection.disposed) {
        await agent.whenIdle()
        if (selection.disposed) return
        let task: Promise<void>
        try {
          task = agent.runMaintenance(async () => {
            if (selection.disposed) return
            const desired = selection.desired
            selection.state = 'applying'
            this.select(agent, desired)
            selection.profile = desired
            selection.state = 'applied'
            delete selection.error
          })
        // 宿主只在另一个任务先取得空闲互斥区时同步拒绝；维护任务对外仍可能显示 idle。
        } catch (error) {
          if (error instanceof Error && /already has active work/.test(error.message)) continue
          throw error
        }
        await task
        if (fingerprint(selection.desired) === fingerprint(selection.profile)) return
      }
    } catch (error) {
      if (!selection.disposed) { selection.state = 'error'; selection.error = error instanceof Error ? error.message : String(error) }
    }
  }
}

export async function apply(ctx: Context): Promise<void> {
  await ctx.plugin(presentation)
  const source = ctx.get('superCodeTools')!
  let providers: Awaited<ReturnType<typeof mountToolProviders>> | undefined
  const reviews = new IndependentReviews(ctx, () => runtime.status())
  const runtime: ToolSelections = new ToolSelections(() => source.profile(), (agent, profile) => {
    if (profile.tools.some(name => name === 'bash' || name === 'pwsh') && !providers?.shellAvailable(profile.shell))
      throw new Error('The selected host shell is unavailable')
    selectToolPresentation(ctx, agent, reviews.isReviewer(agent) ? 'native' : profile.execution)
    selectWindowsShell(ctx, agent, profile.shell)
  }, (agent, profile) => toolExecution(ctx, agent, profile.execution),
  (agent, tool) => Boolean(registeredTool(ctx, tool, agent)), reviews)
  ctx.effect(() => source.attach({ status: () => runtime.status(), catalog: () => providers?.catalog() ?? [], reviews }))
  ctx.tools.guard(exec => !runtime.allows(exec.agent, exec.name) ? 'This tool is disabled by the applied Super Code tool profile. No tool was executed.' : undefined)
  const scope = scopeOf(ctx)
  const belongs = (agent: Agent): boolean => scopeChainOf(agent).includes(scope!)
  const add = (agent: Agent): void => {
    if (!belongs(agent)) return
    const creator = creatorOf(ctx, agent)
    runtime.add(agent, creator ? runtime.profile(creator) : undefined)
  }
  ctx.systemPrompt.section({ name: 'super-code:tool-profile', order: 93, text: ({ agent }) => {
    if (agent && reviews.isReviewer(agent)) return !reviews.allows(agent, 'read') ? 'Review the supplied staged snapshot only. No tools are available.' : 'Review saved files using only the available native read and search tools.'
    const profile = runtime.profile(agent)
    const execution = agent ? toolExecution(ctx, agent, profile.execution) : { execution: profile.execution }
    if (execution.reason === 'remote' || !profile.tools.some(name => name === 'bash' || name === 'pwsh'))
      return `The applied tool profile uses ${execution.execution} execution. Only use currently provided tools.`
    return `The applied tool profile uses ${execution.execution} execution and a ${profile.shell} shell. Only use currently provided tools. `
      + (profile.shell === 'persistent' ? 'Shell state persists for this agent; call the shell with only command, without ordinary-shell options.' : '')
  } })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    if (!agent || !belongs(agent)) return assembled
    const profile = runtime.profile(agent)
    return { ...assembled,
      ...assembled.tools ? { tools: assembled.tools.filter(tool => runtime.allows(agent, tool.name) || (tool.name === 'run_code' && !reviews.isReviewer(agent))) } : {},
      sections: assembled.sections.filter(section => {
        if (section.name === 'super-code:windows-shell' && (profile.shell !== 'standard' || !profile.tools.includes('bash'))) return false
        const name = section.name.replace(/^tool:/, '').split(':')[0]!
        return !section.name.startsWith('tool:') || runtime.allows(agent, name)
      }) }
  })
  providers = await mountToolProviders(ctx, runtime)
  installToolRuntime(ctx, runtime)
  ctx.effect(() => source.watch(() => runtime.refresh()))
  applyShellLifecycle(ctx, add, { waitForWorkspaceTools: false })
  ctx.on('agent/disposed', ({ agent }) => { runtime.remove(agent) })
  ctx.on('agent-preset/selected', sessionId => {
    const agent = ctx.agents.list().find(candidate => candidate.id === sessionId)
    if (!agent) return
    if (belongs(agent)) { add(agent); return }
    releaseWindowsShell(ctx, agent)
    runtime.remove(agent)
  })
  ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle' && belongs(agent)) runtime.refresh() })
  for (const agent of ctx.agents.list()) add(agent)
  ctx.effect(() => () => { for (const agent of ctx.agents.list()) runtime.remove(agent) })
}
