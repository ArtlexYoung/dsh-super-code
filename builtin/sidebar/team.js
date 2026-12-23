import React from '../ui/react.js'
import { text } from '../ui/locale.js'

/** Team mode belongs to the root conversation. Child catalogs only describe actual delegation. */
export function TeamMode({ node, t }) {
  const team = node?.projectionValues?.agentTeam
  if (typeof team?.enabled !== 'boolean') return null
  return React.createElement('span', { className: 'dsh-super-code-team-mode', 'data-enabled': team.enabled },
    text(t, team.enabled ? 'tree.teamOn' : 'tree.teamOff'))
}

/** The shared board spans turns. Keep it separate from the current agent's checklist. */
export function sharedTasks(view) {
  const team = view.nodes.get(view.root)?.projectionValues?.agentTeam
  if (team?.enabled !== true) return { tasks: [] }
  if (team.failure || !Array.isArray(team.tasks)) return { tasks: [], unavailable: true }
  const active = [], ready = [], waiting = [], completed = []
  const pending = new Map(team.tasks.filter(task => task.status === 'pending' || task.status === 'in_progress')
    .map(task => [task.id, task.subject || task.id]))
  for (const task of team.tasks) {
    if (task.status === 'deleted') continue
    const owner = task.ownerId && view.nodes.get(task.ownerId)
    const entry = { id: task.id, subject: task.subject, status: task.status, ownerId: task.ownerId,
      ownerName: task.ownerName || owner?.title || owner?.displayTitle, blocked: task.status === 'pending' && task.ready === false }
    if (typeof task.result === 'string') entry.result = task.result.slice(0, 2000)
    if (typeof task.description === 'string') entry.description = task.description.slice(0, 2000)
    if (entry.blocked && Array.isArray(task.blockedBy))
      entry.waitingFor = task.blockedBy.map(id => pending.get(id)).filter(Boolean)
    if (task.status === 'in_progress') active.push(entry)
    if (task.status === 'pending') (entry.blocked ? waiting : ready).push(entry)
    if (task.status === 'completed') completed.push(entry)
  }
  return { tasks: [...active, ...ready, ...waiting, ...completed] }
}

// Track only observed transitions for the same host task id within this tab.
export function recordAssignments(history, tasks) {
  for (const task of tasks) {
    const events = history.get(task.id) || []
    const current = { owner: task.ownerName || task.ownerId, id: task.ownerId, status: task.status, blocked: task.blocked }
    if (JSON.stringify(events.at(-1)) === JSON.stringify(current)) continue
    history.set(task.id, [...events.slice(-19), current])
    if (history.size > 128) history.delete(history.keys().next().value)
  }
}
