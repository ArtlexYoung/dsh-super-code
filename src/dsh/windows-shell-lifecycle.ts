import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { win32 } from 'node:path'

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
}

function hasPublishedWorkspace(ctx: Context, agent: Agent): boolean {
  // 新宿主同步分发创建通知，旧宿主可能逐个等待监听器，保留其原有时序。
  if (typeof ctx.get('agents')?.isOwnedBy !== 'function') return false
  const cwd = agent.session?.header.cwd
  if (!cwd || !win32.isAbsolute(cwd)) return false
  const workspaceRegistry = ctx.get('workspaceRegistry') as { list(): readonly { path: string }[] } | undefined
  const path = win32.normalize(cwd)
  return workspaceRegistry?.list().some(workspace => win32.normalize(workspace.path) === path) ?? false
}

/** 在创建或发布子任务时准备工具，首次执行前补齐。 */
export function applyShellLifecycle(
  ctx: Context,
  install: (agent: Agent) => void | Promise<void>,
  { prepend = false, preparePendingOwnership, waitForWorkspaceTools = true }: ShellLifecycleOptions = {},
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
  ctx.on('agent/created', async ({ agent }) => {
    // 轻量远程插件也在创建通知中同步注册会话工具。等本轮监听器完成后再判断 Shell。
    if (waitForWorkspaceTools && hasPublishedWorkspace(ctx, agent)) await Promise.resolve()
    try { await prepare(agent) }
    catch (error) {
      if (!(error instanceof ShellOwnershipPending)) throw error
      await preparePendingOwnership?.(agent)
    }
  })
  // 新版宿主在发布子任务时已登记归属；首步工具解析早于 agent/pre-step。
  ;(ctx as unknown as SubagentLifecycle).on('subagent/start', ({ id, local }) => {
    if (!local) return
    const agent = ctx.agents.list().find(agent => agent.id === id)
    if (agent) return prepare(agent)
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    await prepare(agent)
    return next()
  }, prepend)
  return prepare
}
