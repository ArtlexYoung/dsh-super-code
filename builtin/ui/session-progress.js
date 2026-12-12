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
    if (!action.described && ['bash', 'pwsh', 'remote_bash'].includes(action.tool)) return { ...action, description: '' }
    return action
  })
}

/** Keep late caveats visible, even when the reply is a long vertical list. */
export function replyPreview(result) {
  const compact = result.split('\n').length > 5 ? result.replace(/\s*\n\s*/g, ' ') : result
  const points = Array.from(compact)
  if (points.length <= 260) return compact
  return points.slice(0, 120).join('') + ' … ' + points.slice(-100).join('')
}

// An unfinished ledger entry survives a new request. Reuse it only for an explicit continuation.
const continuation = /^(?:(?:请)?继续(?:吧|执行|处理|上一个任务)?|continue|resume|keep going)[.!。！]?$/iu

/** Read the same public session facts for the sidebar and workflow. An explicit empty list clears native todos. */
export function sessionProgress(values) {
  const facts = values.superCodeFeedback
  const current = values.superCodeTasks?.current
  const previous = values.superCodeTasks?.previous
  const requirement = facts?.latestRequest || facts?.request || ''
  const retain = !previous || (!['completed', 'cancelled'].includes(current?.status) && continuation.test(requirement.trim()))
  const task = current?.kind === 'task' && retain ? current : undefined
  const recordedGoal = facts?.goal?.kind === 'recorded' ? facts.goal : undefined
  const goal = task?.goal || recordedGoal?.text || ''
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
