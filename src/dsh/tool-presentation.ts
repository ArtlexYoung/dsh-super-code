import type { Context } from '@deepseek-ai/cordis'
import { registeredTool, toolAllowed } from './tool-access.js'
import { applyToolRegistries } from './adapters/tool-registries.js'
import { applyExecutors } from './adapters/tool-executors.js'
import type { ExecutorTools } from './adapters/tool-executors.js'
import { applyLegacy } from './adapters/tool-legacy.js'
import { toolExecution, windowsLongDirectory, remoteUnsupported, remoteTools, visible } from './adapters/tool-facts.js'
import { projectToolSchemas } from './tool-providers.js'
import { usesEnhancedTurn } from './preset-strength.js'
export { toolExecution } from './adapters/tool-facts.js'

export const name = 'super-code-tool-presentation'
export const inject: readonly string[] = ['tools', 'systemPrompt', 'agents']
const restrictedRemote = 'This is a lightweight remote project. The applied profile disables remote commands and file changes. Never fall back to local execution.'

/** 仅选择宿主执行器，执行和权限检查仍由宿主及远程插件负责。 */
export async function apply(ctx: Context): Promise<void> {
  const registry = 'setRoot' in ctx.tools
  const legacy = !registry && !('setExecutor' in ctx.tools)
  let unavailable = false
  ctx.tools.guard(execution => unavailable && execution.agent
    && (registeredTool(ctx, 'remote_bash', execution.agent) || windowsLongDirectory(execution.agent))
    ? 'The required native tool executor is unavailable. No tool was executed; restore the host executor before retrying.' : undefined)
  ctx.tools.guard(({ agent, name }) => {
    if (!agent || !remoteUnsupported(name) || !registeredTool(ctx, 'remote_bash', agent)) return undefined
    if (!toolAllowed(ctx, agent, 'remote_bash')) return restrictedRemote
    return 'This tool is unavailable in a lightweight remote project. Use remote_bash for commands and file changes, with its normal DSH approval. No command was run or retried.'
  })
  ctx.systemPrompt.section({ name: 'super-code:remote-tools', order: 94, text: ({ agent }) => {
    if (!agent || !registeredTool(ctx, 'remote_bash', agent)) return ''
    if (!toolAllowed(ctx, agent, 'remote_bash')) return restrictedRemote
    return 'This is a lightweight remote project. Call remote_bash directly for commands and file changes on the remote machine. Native file mutation tools are unavailable because the mount is not verified. Use native file tools only for reads through a working mount; if reads fail or search is unexpectedly empty, inspect the remote project through remote_bash before concluding files are absent. Local shells, background jobs, interactive terminals, worktrees, workflows and subagent execution are unavailable. CLI programs and Skill scripts must exist on the remote machine; bundled local executables are not installed there. Check recoverable trash commands on the remote machine, such as gio trash or trash-put; if none is available, stop. Inspect existing content before changing it and verify the result afterward. If a command fails or is interrupted, inspect its effects before deciding what remains; never replay a write automatically. Remote command approval, cancellation and disconnection checks still apply. Never fall back to local execution when disconnected.'
  } })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    if (!agent || !registeredTool(ctx, 'remote_bash', agent)) return assembled
    return { ...assembled,
      ...legacy ? { tools: unavailable ? [] : assembled.tools.filter(tool => !remoteUnsupported(tool.name)) } : {},
      sections: assembled.sections.filter(section => section.name !== 'super-code:windows-shell'
        && section.name !== 'tools:sdk' && section.name !== 'tools:ptc-only'
        && (!section.name.startsWith('tool:') || !remoteUnsupported(section.name.slice(5).split(':')[0]!.replaceAll('-', '_')))),
    }
  })
  try {
    if (registry) {
      await applyToolRegistries(ctx, {
        native: agent => !!(agent && (usesEnhancedTurn(agent) || windowsLongDirectory(agent) || registeredTool(ctx, 'remote_bash', agent))),
        project: (definitions, agent) => projectToolSchemas(ctx, visible(ctx,
          remoteTools(definitions) ? definitions.filter(tool => !remoteUnsupported(tool.name)) : definitions, agent), agent),
      })
      return
    }
    if (!legacy) { await applyExecutors(ctx, ctx.tools as unknown as ExecutorTools); return }
    await applyLegacy(ctx)
  } catch (error) {
    unavailable = true
    ctx.logger.warn('Tool presentation is unavailable; required remote and long-directory execution is disabled.', error)
  }
}
