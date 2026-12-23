import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { win32 } from 'node:path'
import { workspaceDirectory } from './adapters/workspace-directory.js'
import type { WorkspaceDirectoryRegistry, WorkspaceLocation } from './adapters/workspace-directory.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'agent-preset/selected'(sessionId: Agent['id'], presetId: string): void
  }
}

class ShellOwnershipPending extends Error {}

/** 仅在受影响命令已经禁用后使用，归属或权限安装失败不能转换为此错误。 */
export class ShellPreparationError extends Error {}

export function shellPreparationFailure(message: string, cause: unknown): Error {
  if (cause instanceof Error && cause.name === 'AbortError') return cause
  if (cause instanceof Error && 'code' in cause && ['UNAUTHORIZED', 'EACCES', 'EPERM'].includes(String(cause.code))) return cause
  return new ShellPreparationError(message, { cause })
}

interface RuntimeOwnership {
  rootOf(agent: Agent): Agent
  namesOf(agent: Agent): { self: string; parent?: string }
}

interface SubagentLifecycle {
  on(name: 'subagent/start', listener: (info: { id: Agent['id']; local: boolean }) => void | Promise<void>): () => void
}

function ownershipUnavailable(error: unknown): error is Error & { code: 'UNAUTHORIZED' } {
  return error instanceof Error && 'code' in error && error.code === 'UNAUTHORIZED'
}

function runtimeCreatorOf(subagents: RuntimeOwnership, agents: readonly Agent[], agent: Agent): Agent | false {
  const root = subagents.rootOf(agent)
  if (root === agent) return false
  const parent = subagents.namesOf(agent).parent
  for (const candidate of agents) {
    try {
      if (subagents.rootOf(candidate) === root && subagents.namesOf(candidate).self === parent) return candidate
    } catch (error) {
      // 其他尚未登记归属的 Agent 不参与直属创建者查找。
      if (!ownershipUnavailable(error)) throw error
    }
  }
  return false
}

/** 运行时归属与持久化会话来源、共享预设作用域不同。 */
export function creatorOf(ctx: Context, agent: Agent): Agent | false {
  const agents = ctx.get('agents')
  if (typeof agents?.isOwnedBy === 'function') {
    return agents.list().find(candidate => agents.isOwnedBy(agent.id, candidate)) ?? false
  }
  const subagents = ctx.get('subagents') as RuntimeOwnership | undefined
  if (typeof subagents?.rootOf !== 'function') return false
  try {
    return runtimeCreatorOf(subagents, agents?.list() ?? [], agent)
  } catch (error) {
    // rc.2 先发布子 Agent，再登记运行时归属；此时不能把它当作根节点。
    if (ownershipUnavailable(error)) {
      throw new ShellOwnershipPending(error.message, { cause: error })
    }
    throw error
  }
}

interface ShellLifecycleOptions {
  prepend?: boolean
  preparePendingOwnership?: (agent: Agent) => Promise<void>
  waitForWorkspaceTools?: boolean
  mountPendingWorkspace?: (agent: Agent) => Promise<void>
}

function hasPublishedWorkspace(ctx: Context, agent: Agent): boolean {
  const tools = agent.ctx.get('tools')
  // 早期宿主保留创建阶段的准备时序。新的执行器接口支持按会话选择工具。
  if (!tools || !('setExecutor' in tools || 'setRoot' in tools)) return false
  const cwd = agent.session?.header.cwd
  if (!cwd || !win32.isAbsolute(cwd)) return false
  const registry = ctx.get('workspaceRegistry') as (WorkspaceDirectoryRegistry & { list(): readonly WorkspaceLocation[] }) | undefined
  return registry?.list().some(workspace => {
    const path = workspaceDirectory(registry, workspace)
    if (!path) return false
    const relative = win32.relative(path, cwd)
    return relative !== '..' && !relative.startsWith('..\\') && !win32.isAbsolute(relative)
  }) ?? false
}

/** 在创建或发布子任务时准备工具，首次执行前补齐。 */
export function applyShellLifecycle(
  ctx: Context,
  install: (agent: Agent) => void | Promise<void>,
  { prepend = false, preparePendingOwnership, waitForWorkspaceTools = true, mountPendingWorkspace }: ShellLifecycleOptions = {},
): (agent: Agent) => Promise<void> {
  const reported = new WeakSet<Agent>()
  const prepare = async (agent: Agent): Promise<void> => {
    try { await install(agent) }
    catch (error) {
      if (!(error instanceof ShellPreparationError)) throw error
      if (!reported.has(agent)) {
        reported.add(agent)
        ctx.logger.warn('Shell preparation failed; command tools are disabled for this conversation.', error)
      }
    }
  }
  const pending = new WeakSet<Agent>()
  let active = true
  ctx.effect(() => () => { active = false })
  const prepareAfterPublication = (agent: Agent): void => {
    if (!active || !pending.has(agent)) return
    pending.delete(agent)
    void prepare(agent).catch(error => ctx.logger.warn('Failed to prepare Shell after workspace publication.', error))
  }
  ctx.on('agent/created', async ({ agent }) => {
    if (waitForWorkspaceTools && hasPublishedWorkspace(ctx, agent)) {
      // 创建监听器可能串行等待。宿主结束创建维护任务后，远程插件已经完成绑定。
      await mountPendingWorkspace?.(agent)
      pending.add(agent)
      void agent.whenIdle().then(() => prepareAfterPublication(agent), error => {
        ctx.logger.warn('Failed to wait for workspace publication.', error)
      })
      return
    }
    try { await prepare(agent) }
    catch (error) {
      if (!(error instanceof ShellOwnershipPending)) throw error
      await preparePendingOwnership?.(agent)
    }
  })
  ctx.on('agent/disposed', ({ agent }) => { pending.delete(agent) })
  // 已排队的输入可在维护任务完成时立刻启动，早于 whenIdle 回调和首步工具解析。
  ctx.on('agent/status', ({ agent, status }) => { if (status === 'running') prepareAfterPublication(agent) }, { prepend: true })
  // 新版宿主在发布子任务时已登记归属；首步工具解析早于 agent/pre-step。
  ;(ctx as unknown as SubagentLifecycle).on('subagent/start', ({ id, local }) => {
    if (!local) return
    const agent = ctx.agents.list().find(agent => agent.id === id)
    if (agent) return prepare(agent)
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    await prepare(agent)
    return next()
  }, { prepend })
  return prepare
}
