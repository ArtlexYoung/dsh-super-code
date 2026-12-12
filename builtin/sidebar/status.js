import { text, zh } from '../ui/locale.js'

export function agentExecutionStatus(node, isRoot, t = key => zh[key] || key) {
  if (!node || node.unavailable || typeof node.running !== 'boolean') return { tone: 'unavailable', label: text(t, 'tree.legend.unavailable') }
  if (node.running) return { tone: 'active', label: text(t, 'tree.legend.active') }
  return isRoot || node.mode === 'continuable' ? { tone: 'idle', label: text(t, 'tree.legend.idle') } : { tone: 'stopped', label: text(t, 'tree.legend.stopped') }
}

export function feedbackStatus(row, t = key => zh[key] || key) {
  if (row.node.unavailable) return { tone: 'unavailable', label: text(t, 'tree.legend.unavailable') }
  const phase = row.facts?.phase
  if (phase === 'waiting') return { tone: 'active', label: text(t, 'feedback.waiting') }
  if (row.node.running === true || row.node.running === undefined && phase === 'running') return { tone: 'active', label: text(t, 'tree.legend.active') }
  if (phase === 'error' || phase === 'interrupted') return { tone: 'error', label: text(t, `feedback.${phase}`) }
  if (['completed', 'cancelled', 'paused', 'blocked'].includes(row.taskStatus)) return { tone: row.taskStatus === 'completed' ? 'success' : 'idle', label: text(t, `status.${row.taskStatus}`) }
  // Host inactivity or a completed turn does not establish task completion.
  return agentExecutionStatus(row.node, row.id === row.root, t)
}
