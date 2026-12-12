import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { AssembleContext, PromptAssembly } from '@deepseek-ai/dsh-system-prompt'
import type { InstructionTools } from '../../core/teams.js'
import type { ToolModeDecision } from '../../core/tool-policy.js'
import { toolModePolicy } from '../../core/tool-policy.js'
import { toolAllowed, registeredTool, toolRuntime } from '../tool-access.js'
import { delegationTools, toolGroups } from '../tool-profiles.js'
import { strengthStatusTool, usesEnhancedTurn } from '../preset-strength.js'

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

export function remoteUnsupported(name: string): boolean {
  return localTools.has(name) || /(?:^|_)(?:subagent|worktree)(?:_|$)/.test(name)
    || mountedWriteTools.has(name)
}

export function remoteTools(tools: readonly ToolDefinition[]): boolean {
  return tools.some(tool => tool.name === 'remote_bash')
}

// Windows 创建进程还需要目录末尾的分隔符和终止字符。
const windowsWorkingDirectoryLimit = 259
export function windowsLongDirectory(agent: Agent): boolean {
  return process.platform === 'win32' && (agent.session.header.cwd?.length ?? 0) >= windowsWorkingDirectoryLimit
}

export function toolExecution(ctx: Context, agent: Agent, requested: 'native' | 'ptc'): ToolModeDecision {
  return toolModePolicy({ requested, remote: !!registeredTool(ctx, 'remote_bash', agent),
    windowsLongDirectory: windowsLongDirectory(agent), enhanced: usesEnhancedTurn(agent) })
}

function isTeamLead(ctx: Context, agent: Agent): boolean {
  const service = ctx.get('subagents') as { rootOf?: (member: Agent) => Agent } | undefined
  try { return service?.rootOf?.(agent) === agent }
  catch (error) {
    // The host may be assembling the first step before it has registered ownership.
    if (error instanceof Error && 'code' in error && error.code === 'UNAUTHORIZED') return false
    throw error
  }
}

/** alpha.3+ supplies declarations on the step. Older executors may expose only SDK text. */
export function instructionTools(ctx: Context, context: AssembleContext, prompt: PromptAssembly): InstructionTools {
  const { agent } = context
  const step: { agent: Agent; declarations: readonly { name: string }[] } | undefined = Reflect.get(context, 'toolStep')
  const declarations = step && step.agent === context.scope ? step.declarations : prompt.tools
  const program = declarations ? declarations.some(tool => tool.name === 'run_code')
    : prompt.sections.some(section => section.name === 'tools:sdk' && section.text.trim().length > 0)
  // PTC exposes only run_code directly. Its SDK bindings come from the applied profile.
  const available = (name: string): boolean => toolAllowed(ctx, agent, name) && (program || !declarations
    ? !!registeredTool(ctx, name, agent) : declarations.some(tool => tool.name === name))
  const local = !registeredTool(ctx, 'remote_bash', agent)
  const delegate = local && delegationTools.some(available)
  return {
    method: available('super_code_method'), task: available('super_code_task'), program: local && program,
    shell: local && (available('bash') || available('pwsh')) ? toolRuntime(ctx, agent)?.profile(agent).shell ?? 'standard' : undefined,
    write: local && available('write'), delegate,
    teamLead: !!agent && delegate && prompt.sections.some(section => section.name === 'team:policy' && section.text.trim())
      && available('team_task_create') && isTeamLead(ctx, agent),
  }
}

export function visible<T extends { readonly name: string }>(ctx: Context, tools: readonly T[], agent?: Agent): T[] {
  const enhanced = usesEnhancedTurn(agent)
  return tools.filter(tool => (tool.name !== strengthStatusTool || enhanced) && toolAllowed(ctx, agent, tool.name))
}
