import React, { useEffect, useRef, useState } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

/** No model call on open. A lost receipt can only be inspected, never replayed. */
export function IndependentReview({ node, review, refresh, visible, t }) {
  const facts = node.projectionValues.superCodeFeedback
  const [expanded, setExpanded] = useState(false)
  const [status, setStatus] = useState({ state: 'idle' })
  const [scope, setScope] = useState('')
  const pending = useRef(false)
  const active = status.state === 'started' || status.state === 'starting'
  const submit = async (action, content) => {
    if (pending.current) return
    pending.current = true
    if (!active || action !== 'inspect') setStatus({ state: 'pending' })
    try {
      const result = await review(node.id, action, content)
      setStatus(active && action === 'inspect' && result.state === 'ready' ? { state: 'missing' } : result)
      if (!active && result.state === 'started') {
        try { await refresh(node.id) }
        catch { setStatus({ ...result, refreshFailed: true }) }
      }
    } catch { setStatus({ state: 'unknown' }) }
    finally { pending.current = false }
  }
  const toggle = () => {
    if (!expanded) {
      if (!scope) {
        const start = facts?.progress?.seq
        const files = (facts?.files || []).filter(file => file.seq >= start).map(file => file.path)
        const request = facts?.latestRequest || ''
        const initial = [request, ...files].filter(Boolean).join('\n')
        setScope(initial.length <= 2000 ? initial : '')
      }
      void submit('inspect')
    }
    setExpanded(!expanded)
  }
  useEffect(() => {
    if (!active || !expanded || !visible) return
    const timer = setTimeout(() => { void submit('inspect') }, 4000)
    return () => clearTimeout(timer)
  }, [active, expanded, status, visible])
  const label = text(t, 'review.title')
  return React.createElement('div', { className: 'sc-independent-review' },
    React.createElement(ActionButton, { type: 'button', 'aria-expanded': expanded, onClick: toggle }, label),
    expanded && React.createElement('div', null,
      React.createElement('p', { role: 'status' }, text(t, 'review.' + status.state)),
      status.refreshFailed && React.createElement('p', { role: 'alert' }, text(t, 'tree.loadError')),
      !active && status.state !== 'pending' && React.createElement('textarea', {
        value: scope, rows: 3, maxLength: 2000, 'aria-label': text(t, 'review.scope'),
        placeholder: text(t, 'review.scope'), onChange: event => setScope(event.target.value),
      }),
      status.state === 'ready' && React.createElement(ActionButton, {
        type: 'button', disabled: !scope.trim(), onClick: () => { void submit('start', scope.trim()) },
      }, text(t, 'review.start')),
      active && React.createElement(ActionButton, {
        type: 'button', onClick: () => { void submit('cancel', status.childId) },
      }, text(t, 'review.cancel')),
      !active && !['ready', 'pending'].includes(status.state) && React.createElement(ActionButton, {
        type: 'button', onClick: () => { void submit('inspect') },
      }, text(t, 'review.inspect'))))
}
