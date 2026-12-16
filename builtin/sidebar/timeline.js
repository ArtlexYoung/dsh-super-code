// Only the current full session snapshot has the optional Timeline view.
// A previous plan must not become the checklist for an unrelated new turn.
export function activeTimeline(values) {
  const view = values?.timeline
  if (!view?.activeTreeId || view.error || !Array.isArray(view.trees)) return
  const tree = view.trees.find(entry => entry?.id === view.activeTreeId)
  if (!Array.isArray(tree?.tasks) || typeof tree.title !== 'string') return
  const start = values.superCodeFeedback?.progress?.startedAt
  const tasks = tree.tasks.filter(task => task && typeof task.id === 'string' && typeof task.title === 'string'
    && ['pending', 'active', 'paused', 'blocked', 'done'].includes(task.status))
  if (!tasks.length || (start && !tasks.some(task => task.updatedAt >= start))) return
  const titles = new Map(tasks.map(task => [task.id, task.title]))
  if (titles.size !== tasks.length) return
  return { id: tree.id, title: tree.title, tasks: tasks.map(({ id, title, status, parent, note }) => ({
    id, title, status, parent: titles.get(parent), note: typeof note === 'string' ? note : '',
  })) }
}
