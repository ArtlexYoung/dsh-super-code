import { delegationTools } from '../../src/dsh/delegation-tools.ts'
import React, { useEffect, useState } from '../ui/react.js'
import { actionLabel, text } from '../ui/locale.js'
import { replyPreview, sessionProgress } from '../ui/session-progress.js'
import { ActionButton, Glyph, IconRefreshOutline16 } from '../ui/controls.js'
import { WorkspaceSectionToggle } from './controls.js'
import { feedbackStatus } from './status.js'
import { TeamMode } from './team.js'

// A shared board and a tool that can start an agent are separate host capabilities.
function useDelegation(node, visible, read, watch, revision) {
  const [capability, setCapability] = useState()
  const enabled = node.projectionValues?.agentTeam?.enabled
  useEffect(() => {
    if (!visible || !enabled || !read) { setCapability(undefined); return }
    let generation = 0
    const refresh = async () => {
      const request = ++generation
      setCapability(undefined)
      try {
        const value = await read(node.id)
        if (request === generation) setCapability(value)
      } catch { /* A disconnected tool service cannot establish session capabilities. */ }
    }
    const release = watch?.(refresh)
    void refresh()
    return () => { generation++; release?.() }
  }, [visible, enabled, read, watch, node.id, node.running, revision])
  return capability
}

function latestAction(actions) {
  return actions.findLast(item => item.status === 'running') || actions.at(-1)
}

// An older journal without a turn boundary cannot establish when a call occurred.
function singleAgentActions({ activities, progress }) {
  const action = latestAction(activities.filter(item => !delegationTools.includes(item.tool)))
  if (!Number.isSafeInteger(progress?.seq) || progress.seq < 0) return { action }
  const attempt = latestAction(activities.filter(item => delegationTools.includes(item.tool)
    && Number.isSafeInteger(item.seq) && item.seq > progress.seq))
  return { action, attempt }
}

/** The child catalog is loaded and empty. A tool result alone cannot confirm a child. */
export function SingleAgent({ node, openDetail, refresh, onToggle, t, visible, readDelegation, watchDelegation }) {
  const [revision, setRevision] = useState(0)
  const [details, setDetails] = useState(false)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const current = sessionProgress(node.projectionValues || {})
  const { action, attempt } = singleAgentActions(current)
  const outcome = attempt?.status === 'succeeded' ? 'returned' : attempt?.status
  const delegation = useDelegation(node, visible && details && !attempt, readDelegation, watchDelegation, revision)
  const hint = ['remote', 'disabled', 'unavailable', 'registered'].includes(delegation) ? 'tree.delegate.' + delegation : 'tree.teamHint'
  const status = feedbackStatus({ ...current, node, id: node.id, root: node.id }, t)
  const step = current.todos.find(item => item.status === 'in_progress')
  const message = replyPreview(current.result) || (current.phase !== 'idle' && current.progress?.message?.text) || step?.content
  const reload = async () => {
    setBusy(true); setError('')
    try { await refresh(node.id) }
    catch { setError('tree.loadError') }
    finally { setBusy(false); setRevision(value => value + 1) }
  }
  const open = async seq => {
    setError('')
    try { await openDetail(node, seq) }
    catch { setError('detail.noAccess') }
  }
  const recordButton = (label, seq) => React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-feedback-open',
    disabled: node.unavailable, onClick: () => open(seq) }, text(t, label), React.createElement(Glyph, { type: 'arrow' }))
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
      message && message !== current.title && React.createElement('p', null, message),
      action && (action.status !== 'succeeded' || !message) && React.createElement('p', { className: 'dsh-super-code-single-action', 'data-state': action.status },
        React.createElement('span', null, actionLabel(t, action.tool), action.description && ' · ' + action.description),
        React.createElement('small', null, text(t, 'feedback.activity.' + action.status, { code: action.exitCode }))),
      recordButton('feedback.open'),
      React.createElement('div', { className: 'dsh-super-code-single-hint', 'data-delegation-state': outcome },
        React.createElement(TeamMode, { node, t }),
        attempt ? React.createElement(React.Fragment, null,
          attempt.description && React.createElement('strong', null, attempt.description),
          React.createElement('span', { className: 'dsh-super-code-feedback-status', role: 'status',
            'data-tone': outcome === 'failed' ? 'error' : outcome === 'running' ? 'active' : 'idle' }, text(t, 'tree.delegate.' + outcome)),
          recordButton('tree.delegate.open', attempt.seq))
          : React.createElement('details', { open: details, onToggle: event => setDetails(event.currentTarget.open) },
            React.createElement('summary', null, text(t, 'tree.details')),
            React.createElement('p', null, text(t, node.projectionValues?.agentTeam?.enabled === true ? hint : 'tree.singleHint')))),
      error && React.createElement('p', { className: 'dsh-super-code-tree-error', role: 'alert' }, text(t, error))))
}
