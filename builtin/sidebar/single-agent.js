import React, { useState } from '../ui/react.js'
import { actionLabel, text } from '../ui/locale.js'
import { sessionProgress } from '../ui/session-progress.js'
import { ActionButton, Glyph, IconRefreshOutline16 } from '../ui/controls.js'
import { WorkspaceSectionToggle } from './controls.js'
import { feedbackStatus } from './status.js'
import { TeamMode } from './team.js'

/** Only a loaded, empty child catalog establishes that the main agent is working alone. */
export function SingleAgent({ node, openDetail, refresh, onToggle, t }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const current = sessionProgress(node.projectionValues || {})
  const status = feedbackStatus({ ...current, node, id: node.id, root: node.id }, t)
  const step = current.todos.find(item => item.status === 'in_progress')
  const action = current.activities.findLast(item => item.status === 'running') || current.activities.at(-1)
  const message = current.result || (current.phase !== 'idle' && current.progress?.message?.text) || step?.content
  const reload = async () => {
    setBusy(true); setError('')
    try { await refresh(node.id) }
    catch { setError('tree.loadError') }
    finally { setBusy(false) }
  }
  const open = async () => {
    setError('')
    try { await openDetail(node) }
    catch { setError('detail.noAccess') }
  }
  return React.createElement('section', { className: 'dsh-super-code-tree', 'data-super-agent-tree': true },
    React.createElement('header', { className: 'dsh-super-code-tree-header' },
      React.createElement('div', { className: 'dsh-super-code-tree-heading' },
        onToggle ? React.createElement(WorkspaceSectionToggle, { section: 'tree', expanded: true, onToggle, t })
          : React.createElement('div', { className: 'dsh-super-code-title-line' }, React.createElement(Glyph, { type: 'branch' }), React.createElement('strong', null, text(t, 'tree.title'))),
        React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-icon-button', disabled: busy, 'aria-busy': busy,
          'data-action-refresh': '', onClick: reload, 'aria-label': text(t, 'tree.refresh') }, React.createElement(IconRefreshOutline16)))),
    React.createElement('div', { className: 'dsh-super-code-single-agent' },
      React.createElement('div', { className: 'dsh-super-code-title-line' }, React.createElement(Glyph, { type: 'agent' }),
        React.createElement('strong', null, text(t, 'main.agent')),
        React.createElement('span', { className: 'dsh-super-code-feedback-status', 'data-tone': status.tone }, status.label)),
      React.createElement('h3', null, current.title || node.title || node.displayTitle || text(t, 'feedback.noGoal')),
      message && React.createElement('p', null, message),
      action && React.createElement('p', { className: 'dsh-super-code-single-action', 'data-state': action.status },
        React.createElement('span', null, actionLabel(t, action.tool), action.description && ' · ' + action.description),
        React.createElement('small', null, text(t, 'feedback.activity.' + action.status))),
      React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-feedback-open', disabled: node.unavailable, onClick: open },
        text(t, 'feedback.open'), React.createElement(Glyph, { type: 'arrow' })),
      error && React.createElement('p', { className: 'dsh-super-code-tree-error', role: 'alert' }, text(t, error)),
      React.createElement('p', { className: 'dsh-super-code-single-hint' },
        React.createElement(TeamMode, { node, t }),
        text(t, node.projectionValues?.agentTeam?.enabled === true ? 'tree.teamHint' : 'tree.singleHint'))))
}
