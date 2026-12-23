import React, { useState } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'
import { orderedChecks, activityOutcome, listedRequirements } from './requirement-checks.js'

export function handoffText(row, model, t) {
  const lines = []
  const add = (key, values) => {
    const list = values.filter(Boolean)
    if (list.length) lines.push(text(t, key), ...list.map(item => '- ' + item))
  }
  add('handoff.verify', [...new Set([row.goal, ...listedRequirements(row.requirement)])])
  add('handoff.todo', [...(row.timeline?.tasks || row.todos).filter(step => !['completed', 'done'].includes(step.status)).map(step => step.content || step.title),
    ...model.shared.tasks.filter(task => task.status !== 'completed').map(task => task.subject)])
  const seq = row.progress?.seq
  add('feedback.files', (row.facts?.files || []).filter(file => file.seq >= seq).map(file => file.path))
  const checks = orderedChecks(row).filter(item => item.priority < 3).map(({ activity, changed }) =>
    '#' + activity.seq + ' ' + text(t, 'feedback.check.' + activity.check) + ' · ' + activityOutcome(activity, t)
      + (activity.counts ? ' · ' + text(t, 'feedback.testCounts', activity.counts) : '')
      + (changed ? ' · ' + text(t, 'verify.stale') : ''))
  add('handoff.checks', checks)
  add('feedback.activity.running', [...model.tasks.filter(task => task.node.running).map(task => task.owner || task.id),
    ...row.activities.filter(activity => activity.status === 'running' && !activity.check).map(activity => activity.tool + ' #' + activity.seq)])
  add('feedback.next', [row.next])
  if (model.partial || row.facts?.omittedActivities || !row.complete) lines.push(text(t, 'handoff.partial'))
  return lines.join('\n')
}

export function Handoff({ draft, setDraft, t }) {
  const [notice, setNotice] = useState('')
  return React.createElement('div', { className: 'sc-check-requirements sc-handoff' },
    React.createElement('textarea', { rows: 7, value: draft, 'aria-label': text(t, 'handoff.open'),
      onChange: event => { setDraft(event.target.value); setNotice('') } }),
    React.createElement(ActionButton, { type: 'button', disabled: !draft.trim(), onClick: async () => {
      try { await navigator.clipboard.writeText(draft); setNotice('failure.copied') }
      catch { setNotice('handoff.copyError') }
    } }, text(t, 'detail.copy')),
    React.createElement(ActionButton, { type: 'button', onClick: () => setDraft(null) }, text(t, 'handoff.close')),
    notice && React.createElement('small', { role: 'status' }, text(t, notice)))
}
