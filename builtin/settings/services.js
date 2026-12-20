import { createBudgetEditors } from './budgets.js'
import { createConnectionAutosave } from './connection.js'
import { createSettingsEditors } from './editors.js'
import { createToolAutosave } from './tools.js'
import { budgetRemoteContribution, connectionRemoteContribution, presetRemoteContribution, toolRemoteContribution } from './remote.js'
import { connectRemote } from '../ui/remote.js'

// 编辑器属于设置页生命周期，Remote 替换时保留草稿；断连不会自动重放保存。
function createSettingsServices(ctx) {
  const api = connectRemote(ctx, presetRemoteContribution)
  const budgetApi = createBudgetEditors(connectRemote(ctx, budgetRemoteContribution))
  const connectionApi = connectRemote(ctx, connectionRemoteContribution)
  const connectionSettings = createSettingsEditors(connectionApi, { connection: createConnectionAutosave })
  const toolApi = connectRemote(ctx, toolRemoteContribution)
  const toolEditor = createToolAutosave(toolApi)
  const watchSettings = refresh => {
    const off = ctx.remote.$on?.('settings/document-updated', refresh)
    const reset = ctx.on?.('connection/reset', refresh)
    return () => { off?.(); reset?.() }
  }
  return { api, budgetApi, connectionApi, connectionSettings, toolApi, toolEditor, watchSettings }
}

export { createSettingsServices }
