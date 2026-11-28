import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { hostModule } from './windows-shell.js'
import { toolAllowed, toolRuntime, installToolPresentation } from './tool-access.js'
import { projectToolSchemas } from './tool-providers.js'
import { toolGroups } from './tool-profiles.js'
import { toolUsageExamples } from './tool-usage.js'

export const name = 'super-code-tool-presentation'
export const inject: readonly string[] = ['tools', 'systemPrompt', 'agents']

const localTools = new Set([
  ...toolGroups.filter(group => ['shell', 'jobs', 'subagent', 'workflow'].includes(group.id)).flatMap(group => group.tools),
  'powershell', 'terminal', 'exec_command', 'write_stdin', 'spawn_agent', 'delegate_task',
  'create_agent', 'create_team', 'team', 'worktree', 'create_worktree', 'jobs',
])

// 轻量远程未提供挂载验证信号；文件修改统一交给远端，避免普通本机目录被当作挂载。
const mountedWriteTools = new Set([
  ...toolGroups.find(group => group.id === 'files')!.tools.filter(name => !['read', 'read_image'].includes(name)),
  'str_replace_editor',
])

function remoteUnsupported(name: string): boolean {
  return localTools.has(name) || /(?:^|_)(?:subagent|worktree)(?:_|$)/.test(name)
    || mountedWriteTools.has(name)
}

function remoteTools(tools: readonly ToolDefinition[]): boolean {
  return tools.some(tool => tool.name === 'remote_bash')
}

// Windows 创建进程还需要目录末尾的分隔符和终止字符。
const windowsWorkingDirectoryLimit = 259
function windowsLongDirectory(agent: Agent): boolean {
  return process.platform === 'win32' && (agent.session.header.cwd?.length ?? 0) >= windowsWorkingDirectoryLimit
}

export function toolExecution(ctx: Context, agent: Agent, requested: 'native' | 'ptc'): { execution: 'native' | 'ptc'; reason?: string } {
  if (ctx.tools.get('remote_bash', agent)) return { execution: 'native', reason: 'remote' }
  if (windowsLongDirectory(agent)) return { execution: 'native', reason: 'windows-path' }
  return { execution: requested }
}

// rc.3 将执行器从工具注册表中拆出；旧版仍使用 presentAs。
interface Batch { readonly agent?: Agent }
interface HostExecutor {
  readonly sections?: readonly {
    readonly name: string
    readonly order: number
    readonly interpolate?: boolean
    readonly text: string | ((tools: readonly ToolDefinition[]) => string)
  }[]
  describe(tools: readonly ToolDefinition[]): { schemas: readonly ToolSchema[]; knownNames?: readonly string[] }
  execute(input: Batch): Promise<unknown>
}
interface ExecutorTools { setExecutor(executor: HostExecutor): () => void }

async function applyExecutors(ctx: Context, tools: ExecutorTools): Promise<void> {
  const nativeModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-executor-native')
  const { NativeToolExecutor } = nativeModule as unknown as { NativeToolExecutor: new(ctx: Context) => HostExecutor }
  const native = new NativeToolExecutor(ctx)
  let ptc = native
  let ptcAvailable = false
  try {
    const ptcModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-executor-ptc')
    const { PtcExecutor } = ptcModule as unknown as { PtcExecutor: new(ctx: Context) => HostExecutor }
    ptc = new PtcExecutor(ctx)
    ptcAvailable = true
  } catch (error) { ctx.logger.warn('PTC is unavailable; using the native tool executor.', error) }
  const visible = (definitions: readonly ToolDefinition[], agent?: Agent): readonly ToolDefinition[] => projectToolSchemas(ctx, definitions.filter(tool => toolAllowed(ctx, agent, tool.name)), agent)
  const executor = (nativeOnly: boolean, agent?: Agent): HostExecutor => ({
    sections: nativeOnly ? [] : ptc.sections?.map(section => ({ ...section, text: definitions => {
        if (remoteTools(definitions)) return ''
        const selected = visible(definitions, agent)
        const text = typeof section.text === 'function' ? section.text(selected) : section.text
        const language = (ctx.get('codeRuntime') as { language?: string } | undefined)?.language ?? 'typescript'
        return text + (section.name === 'tools:sdk' ? toolUsageExamples(selected.map(tool => ({ ...tool, output: tool.output.schema })), language) : '')
      } })),
    describe: definitions => {
      const filtered = visible(definitions, agent)
      return remoteTools(definitions)
        ? { ...native.describe(filtered.filter(tool => !remoteUnsupported(tool.name))), knownNames: definitions.map(tool => tool.name) }
        : { ...(nativeOnly ? native : ptc).describe(filtered), knownNames: definitions.map(tool => tool.name) }
    },
    execute: input => (nativeOnly || ctx.tools.get('remote_bash', input.agent) ? native : ptc).execute(input),
  })
  tools.setExecutor(executor(false))
  const selected = new Map<Agent, { mode: boolean; release: () => void }>(), scope = scopeOf(ctx)
  const select = (agent: Agent, mode: 'native' | 'ptc'): void => {
    const nativeOnly = toolExecution(ctx, agent, mode).execution === 'native'
    if (!nativeOnly && !ptcAvailable) throw new Error('The selected PTC executor is unavailable')
    const previous = selected.get(agent)
    if (previous?.mode === nativeOnly) return
    previous?.release()
    const set = (native: boolean) => (agent.ctx.get('tools') as unknown as ExecutorTools).setExecutor(executor(native, agent))
    try { selected.set(agent, { mode: nativeOnly, release: set(nativeOnly) }) }
    catch (error) {
      if (previous) selected.set(agent, { mode: previous.mode, release: set(previous.mode) })
      throw error
    }
    if (!previous) agent.ctx.effect(() => () => { selected.get(agent)?.release(); selected.delete(agent) })
  }
  installToolPresentation(ctx, select)
  ctx.effect(() => () => { for (const value of selected.values()) value.release(); selected.clear() })
  const install = (agent: Agent): void => {
    if (selected.has(agent) || !windowsLongDirectory(agent) || !scopeChainOf(agent).includes(scope!)) return
    select(agent, 'native')
  }
  ctx.on('agent/created', ({ agent }) => { install(agent); return undefined })
  ctx.on('agent/pre-step', ({ agent }, next) => { install(agent); return next() })
  for (const agent of ctx.agents.list()) install(agent)
}

async function applyLegacy(ctx: Context): Promise<void> {
  const presentation = await hostModule(ctx, '@deepseek-ai/dsh-agent-tool-presentation')
  await ctx.plugin(presentation as unknown as Plugin.Object, { mode: 'ptc' })
  const selected = new Map<Agent, () => void>(), disposed = new WeakSet<Agent>(), scope = scopeOf(ctx)
  const requested = new WeakMap<Agent, 'native' | 'ptc'>(), applied = new WeakMap<Agent, 'native' | 'ptc'>()
  let refreshing = false, active = true
  const refreshAgent = (agent: Agent): void => {
    if (disposed.has(agent) || !scopeChainOf(agent).includes(scope!)) return
    const mode = ctx.tools.get('remote_bash', agent) || windowsLongDirectory(agent) ? 'native' : requested.get(agent)
    if (mode) {
      if (applied.get(agent) === mode && selected.has(agent)) return
      selected.get(agent)?.()
      // 先占位，避免注册通知重入同一会话。
      selected.set(agent, () => {})
      const release = agent.ctx.get('tools')!.presentAs(mode)
      selected.set(agent, release)
      applied.set(agent, mode)
      agent.ctx.effect(() => () => { disposed.add(agent); selected.delete(agent); release() })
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
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    if (!agent || !toolRuntime(ctx, agent)) return assembled
    const hostTools = await hostModule(ctx, '@deepseek-ai/dsh-tools')
    const schemas = projectToolSchemas(ctx, ctx.tools.schemas(agent).filter(tool => toolAllowed(ctx, agent, tool.name)), agent)
    const runtime = ctx.get('codeRuntime') as { language?: string } | undefined
    const render = hostTools[runtime?.language === 'python' ? 'renderToolsSdkPy' : 'renderToolsSdk']
    if (typeof render !== 'function') throw new Error('The host SDK renderer is unavailable')
    return { ...assembled, tools: projectToolSchemas(ctx, assembled.tools, agent), sections: assembled.sections.map(section => section.name === 'tools:sdk'
      ? { ...section, text: String(render(schemas)) + toolUsageExamples(schemas, runtime?.language ?? 'typescript') } : section) }
  })
  ctx.on('agent/created', ({ agent }) => { refresh(agent); return undefined })
  ctx.on('agent/pre-step', ({ agent }, next) => { refresh(agent); return next() })
  ctx.effect(() => () => { active = false; for (const release of selected.values()) release(); selected.clear() })
  refresh()
}

/** 仅选择宿主执行器，执行和权限检查仍由宿主及远程插件负责。 */
export async function apply(ctx: Context): Promise<void> {
  const legacy = !('setExecutor' in ctx.tools)
  let unavailable = false
  ctx.tools.guard(execution => unavailable && execution.agent
    && (ctx.tools.get('remote_bash', execution.agent) || windowsLongDirectory(execution.agent))
    ? 'The required native tool executor is unavailable. No tool was executed; restore the host executor before retrying.' : undefined)
  ctx.tools.guard(execution => execution.agent && ctx.tools.get('remote_bash', execution.agent) && remoteUnsupported(execution.name)
    ? 'This tool is unavailable in a lightweight remote project. Use remote_bash for commands and file changes, with its normal DSH approval. No command was run or retried.' : undefined)
  ctx.systemPrompt.section({ name: 'super-code:remote-tools', order: 94, text: ({ agent }) =>
    agent && ctx.tools.get('remote_bash', agent)
      ? 'This is a lightweight remote project. Call remote_bash directly for commands and file changes on the remote machine. Native file mutation tools are unavailable because the mount is not verified. Use native file tools only for reads through a working mount; if reads fail or search is unexpectedly empty, inspect the remote project through remote_bash before concluding files are absent. Super Code task and memory tools remain available. Local shells, background jobs, interactive terminals, worktrees, workflows and subagent execution are unavailable. CLI programs and Skill scripts must exist on the remote machine; bundled local executables are not installed there. Check recoverable trash commands on the remote machine, such as gio trash or trash-put; if none is available, stop. Inspect existing content before changing it and verify the result afterward. If a command fails or is interrupted, inspect its effects before deciding what remains; never replay a write automatically. Remote command approval, cancellation and disconnection checks still apply. Never fall back to local execution when disconnected.' : '' })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    if (!agent || !ctx.tools.get('remote_bash', agent)) return assembled
    return { ...assembled,
      ...legacy ? { tools: unavailable ? [] : assembled.tools.filter(tool => !remoteUnsupported(tool.name)) } : {},
      sections: assembled.sections.filter(section => section.name !== 'super-code:windows-shell'
        && (!section.name.startsWith('tool:') || !remoteUnsupported(section.name.slice(5).split(':')[0]!.replaceAll('-', '_')))),
    }
  })
  try {
    if (!legacy) await applyExecutors(ctx, ctx.tools as unknown as ExecutorTools)
    else await applyLegacy(ctx)
  } catch (error) {
    unavailable = true
    ctx.logger.warn('Tool presentation is unavailable; required remote and long-directory execution is disabled.', error)
  }
}
