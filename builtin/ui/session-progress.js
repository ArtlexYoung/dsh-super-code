/** A call id can be reused later in the same turn. Match each child to the nearest preceding wrapper. */
function visibleActions(activities, start) {
  const actions = start === undefined ? activities : activities.filter(action => action.seq === undefined || action.seq >= start)
  const wrappers = new Map(), hidden = new Set()
  for (const action of actions) {
    const parent = action.parent && wrappers.get(action.parent)
    // A wrapper can fail after its last successful child. Keep that failure visible.
    if (parent && (parent.status === 'running' || parent.status === 'succeeded' || action.status === parent.status)) hidden.add(parent)
    if (action.tool === 'run_code') wrappers.set(action.callId, action)
  }
  return actions.filter(action => !hidden.has(action)).map(action => {
    // Older journals use a raw command as the shell description.
    if (['bash', 'pwsh', 'remote_bash'].includes(action.tool)) return { ...action, description: '' }
    return action
  })
}

/** Read the same public session facts for the sidebar and workflow. An explicit empty list clears native todos. */
export function sessionProgress(values) {
  const facts = values.superCodeFeedback
  const current = values.superCodeTasks?.current
  const task = current?.kind === 'task' ? current : undefined
  const recordedGoal = facts?.goal?.kind === 'recorded' ? facts.goal : undefined
  const goal = task?.goal || recordedGoal?.text || ''
  const requirement = facts?.latestRequest || facts?.request || ''
  const todos = facts?.todos ?? values.todos ?? []
  return {
    facts, task, goal, requirement, title: task?.title || goal || requirement,
    source: task || recordedGoal ? 'record' : requirement ? 'request' : 'none',
    taskStatus: task?.status || recordedGoal?.status || '',
    todos, done: todos.filter(item => item.status === 'completed').length,
    total: todos.length, complete: !facts?.omittedTodos,
    progress: facts?.progress ?? null, phase: facts?.phase || 'idle', result: facts?.result || '',
    activities: visibleActions(facts?.activities || [], facts?.progress?.seq),
  }
}
