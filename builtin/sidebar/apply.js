import { agentDetailAddress } from './address.js'
import { AgentDetailTitle, agentTabTitle } from './agents.js'
import { AgentDetail, createAgentInspector } from './detail.js'
import { memoryLibraryAddress } from './memory.js'
import { SuperCodeWorkspace } from './workspace.js'
import { memoryRemoteContribution, toolRemoteContribution } from '../settings/remote.js'
import { LOCALE_NS, LocalizedTabTitle } from '../ui/locale.js'
import { connectRemote } from '../ui/remote.js'
import { watchAgentCatalog } from './catalog.js'

function applySidebar(ctx, t, state) {
  const { memoryStates, workspaceStates, treeStates, detailStates, workbenchState, workbenchRemote } = state
  // 保留旧页签类型，以便恢复已有的工作区和记忆页面。
  const treeId = 'dsh-super-code'
  const treeKind = 'super-agent-agents'
  const disposeTreeType = ctx.sidebarRightTabs.register({
    id: treeId, kind: treeKind,
    title: () => t('workspace.title'),
    guide: [{ order: 40, title: () => t('workspace.title'), description: () => t('workspace.description') }],
  })
  ctx.effect(() => disposeTreeType, 'super-code: workspace tab')
  const disposeMemoryType = ctx.sidebarRightTabs.register({ id: 'dsh-super-code-memory', kind: 'super-code-memory',
    patterns: ['dsh-resource://super-code-memory/**'], title: () => t('workspace.title'),
  })
  ctx.effect(() => disposeMemoryType, 'super-code: memory library tab')
  const openMemory = (sessionId, row) => ctx.sidebarRight.openTab(treeKind, { params: { memory: memoryLibraryAddress(sessionId, row) } })
  const tools = connectRemote(ctx, toolRemoteContribution)
  const treeActions = {
    treeStates,
    readTurn: (request, signal) => ctx.remote.session.page(request, signal),
    review: async (sessionId, action, content = '') => {
      const result = await tools.review(sessionId, action, content)
      if (!result.ok) throw new Error('Review unavailable')
      return result.value
    },
    readDelegation: async id => {
      const result = await tools.status()
      if (!result.ok) return
      const status = result.value.find(item => item.sessionId === id)
      if (!status || status.state === 'error') return
      return status.reason === 'remote' ? 'remote' : status.delegation
    },
    watchDelegation: refresh => {
      const off = ctx.remote.$on?.('settings/document-updated', refresh)
      const reset = ctx.on('connection/reset', refresh)
      return () => { off?.(); reset() }
    },
    refresh: async id => {
      const sessions = ctx.sessions
      if (!sessions.refreshSubagents) return sessions.refreshProjections(id)
      await sessions.refreshSubagents(id)
      // The host reports recoverable catalog errors in its snapshot, even when the promise resolves.
      if (sessions.list.getSnapshot().subagentsByParent?.[id]?.state === 'error') throw new Error('Agent catalog could not be refreshed')
    },
    watchCatalog: (id, open) => watchAgentCatalog(ctx.sessions, id, open),
    openDetail: (child, seq) => ctx.sidebarRight.openResource(agentDetailAddress(child, seq), { kind: 'super-agent-detail' }),
  }
  const disposeDetailType = ctx.sidebarRightTabs.register({
    id: 'dsh-super-code-detail', kind: 'super-agent-detail', patterns: ['dsh-resource://super-agent/**'],
    title: address => agentTabTitle(ctx.sessions.list.getSnapshot(), address, t),
  })
  ctx.effect(() => disposeDetailType, 'super-code: Agent detail tab')
  ctx.slots.inject('sidebar.right.pane.tab.title', function* () {
    for (const [key, titleKey] of [[treeId, 'workspace.title'], ['dsh-super-code-memory', 'workspace.title']]) {
      yield ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key, locale: LOCALE_NS,
        inject: () => ({ titleKey }),
      }, LocalizedTabTitle)
    }
    yield ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: 'dsh-super-code-detail', locale: LOCALE_NS }, AgentDetailTitle)
  })
  const detailActions = { openMemory, detailStates, workbenchState, createInspector: (address, initial) => createAgentInspector(
    (target, options) => new (require('@deepseek-ai/dsh-api-session-controller').SessionEventStream)(ctx.remote, target, options), address,
    (request, signal) => ctx.remote.session.page(request, signal), initial, t) }
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: 'dsh-super-code-detail', locale: LOCALE_NS, inject: () => ({ ...detailActions }),
  }, AgentDetail))
  const memoryApi = connectRemote(ctx, memoryRemoteContribution)
  ctx.slots.inject('sidebar.right.pane.tab', function* () {
    // 记忆服务不可用时，任务和 Agent 树仍可打开。
    for (const key of [treeId, 'dsh-super-code-memory']) yield ctx.slots.register({
      name: 'sidebar.right.pane.tab', key, locale: LOCALE_NS,
      inject: () => ({ ...treeActions, api: memoryApi, memoryStates, workspaceStates, workbenchState, workbenchRemote }),
    }, SuperCodeWorkspace)
  })
}

export { applySidebar }
