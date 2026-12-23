import React, { useState } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'
import { draftLocked } from '../ui/quote.js'

function DiagnosticDraft({ useInput, inputActions, summary, t }) {
  const input = useInput(value => value)
  const [notice, setNotice] = useState('')
  if (!input || typeof input.draft !== 'string') return null
  const locked = draftLocked(input)
  const request = text(t, 'failure.request') + '\n' + summary
  const added = input.draft.includes(request)
  return React.createElement(React.Fragment, null,
    React.createElement(ActionButton, {
      type: 'button', disabled: locked || added,
      title: text(t, locked ? 'review.locked' : 'failure.draftHint'),
      onClick: () => {
        if (locked || added) return
        try {
          inputActions.setDraft(input.draft + (input.draft ? '\n\n' : '') + request)
          setNotice('')
        } catch { setNotice('review.quoteError') }
      },
    }, text(t, added ? 'failure.added' : 'failure.draft')),
    notice && React.createElement('span', { role: 'alert' }, text(t, notice)))
}

export function FailureDetails({ activity, t, actions, saved, recordKey, previous, openPrevious }) {
  const [notice, setNotice] = useState(''), [open, setOpen] = useState(() => saved?.openDiagnostics?.has(recordKey) || false)
  const { tool, parent, status, exitCode, errorCode, seq, counts } = activity
  const path = parent ? 'PTC' : tool === 'run_code' ? 'run_code' : text(t, 'failure.direct')
  // The copy action uses exactly the visible fields, never arguments, paths or tool output.
  const summary = [Number.isSafeInteger(seq) && '#' + seq, tool, path, tool === 'remote_bash' && text(t, 'failure.remote'),
    counts?.failed > 0 && text(t, 'feedback.testCounts', counts),
    errorCode || text(t, 'feedback.activity.' + status, { code: exitCode })].filter(Boolean).join(' · ')
  return React.createElement('details', { className: 'sc-failure-details', open, onToggle: event => {
    const expanded = event.currentTarget.open
    setOpen(expanded)
    if (!saved) return
    saved.openDiagnostics ??= new Set()
    if (expanded) saved.openDiagnostics.add(recordKey)
    else saved.openDiagnostics.delete(recordKey)
  } },
    React.createElement('summary', null, text(t, 'failure.title')),
    open && React.createElement('p', null, summary),
    open && previous && React.createElement(ActionButton, { type: 'button', onClick: async () => {
      setNotice('')
      if (saved) saved.returnRecord = recordKey
      try { await openPrevious() }
      catch {
        if (saved) delete saved.returnRecord
        setNotice('detail.noAccess')
      }
    } }, text(t, 'failure.previous', { seq: previous.seq }),
    ' · ', previous.counts ? text(t, 'feedback.testCounts', previous.counts)
      : previous.status === 'succeeded' ? text(t, 'feedback.exitZero') : text(t, 'feedback.activity.' + previous.status, { code: previous.exitCode })),
    open && React.createElement(ActionButton, { type: 'button', onClick: async () => {
      try { await navigator.clipboard.writeText(summary); setNotice('failure.copied') }
      catch { setNotice('failure.manual') }
    } }, text(t, 'failure.copy')),
    open && actions?.useInput && actions.inputActions?.setDraft &&
      React.createElement(DiagnosticDraft, { ...actions, summary, t }),
    open && notice && React.createElement('span', { role: 'status' }, text(t, notice)))
}
