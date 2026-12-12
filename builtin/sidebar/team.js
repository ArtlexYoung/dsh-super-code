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
    if (entry.blocked && Array.isArray(task.blockedBy))
      entry.waitingFor = task.blockedBy.map(id => pending.get(id)).filter(Boolean)
    if (task.status === 'in_progress') active.push(entry)
    if (task.status === 'pending') (entry.blocked ? waiting : ready).push(entry)
    if (task.status === 'completed') completed.push(entry)
  }
  return { tasks: [...active, ...ready, ...waiting, ...completed] }
}
