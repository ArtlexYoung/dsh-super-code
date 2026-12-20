import React, { useState } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

export function FailureDetails({ activity, t }) {
  const [notice, setNotice] = useState('')
  const { tool, parent, status, exitCode, errorCode, seq } = activity
  const path = parent ? 'PTC' : tool === 'run_code' ? 'run_code' : text(t, 'failure.direct')
  // The copy action uses exactly the visible fields, never arguments, paths or tool output.
  const summary = ['#' + seq, tool, path, tool === 'remote_bash' && text(t, 'failure.remote'),
    errorCode || text(t, 'feedback.activity.' + status, { code: exitCode })].filter(Boolean).join(' · ')
  return React.createElement('details', { className: 'sc-check-requirements' },
    React.createElement('summary', null, text(t, 'failure.title')),
    React.createElement('p', null, summary),
    React.createElement(ActionButton, { type: 'button', onClick: async () => {
      try { await navigator.clipboard.writeText(summary); setNotice('failure.copied') }
      catch { setNotice('failure.manual') }
    } }, text(t, 'failure.copy')),
    notice && React.createElement('span', { role: 'status' }, text(t, notice)))
}
