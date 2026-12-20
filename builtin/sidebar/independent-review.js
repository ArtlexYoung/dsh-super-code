import React, { useEffect, useState, useSyncExternalStore } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

// Retain only the latest turn. A response after navigation belongs to its original store.
function reviewState(saved, facts) {
  const seq = facts?.progress?.seq, request = facts?.latestRequest || ''
  if (saved.review?.seq === seq && saved.review?.request === request) return saved.review
  const files = (facts?.files || []).filter(file => file.seq >= seq).map(file => file.path)
  const initial = [request, ...files].filter(Boolean).join('\n')
  let snapshot = { scope: initial.length <= 2000 ? initial : '', status: { state: 'idle' } }
  const listeners = new Set()
  saved.review = {
    seq, request,
    get: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    update(patch) {
      snapshot = { ...snapshot, ...patch }
      for (const listener of listeners) listener()
    },
  }
  return saved.review
}

/** No model call on open. A lost receipt can only be inspected, never replayed. */
export function IndependentReview({ node, saved, nodes, openDetail, review, refresh, visible, t }) {
  const store = reviewState(saved, node.projectionValues.superCodeFeedback)
  const { scope, status, childId, pending } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const [expanded, setExpanded] = useState(false)
  const [openError, setOpenError] = useState(false)
  const active = status.state === 'started' || status.state === 'starting'
  const child = nodes.get(childId)
  const record = child && !child.unavailable && child.parentId === node.id ? child : undefined
  const result = !active && !record?.running && record?.projectionValues?.superCodeFeedback?.result?.trim()
  const submit = async (action, content) => {
    if (store.get().pending) return
    store.update({ pending: true, status: active && action === 'inspect' ? status : { state: 'pending' } })
    try {
      const next = await review(node.id, action, content)
      const ended = active && action === 'inspect' && next.state === 'ready'
      store.update({ status: ended && !record ? { state: 'missing' } : next,
        childId: next.childId || (action === 'start' ? undefined : childId) })
      if ((!active && next.state === 'started') || ended || (childId && !record && action === 'inspect')) {
        try { await refresh(node.id) }
        catch { store.update({ status: { ...store.get().status, refreshFailed: true } }) }
      }
    } catch { store.update({ status: { state: 'unknown' } }) }
    finally { store.update({ pending: false }) }
  }
  const toggle = () => {
    if (!expanded) void submit('inspect')
    setExpanded(!expanded)
  }
  useEffect(() => {
    if (!active || !expanded || !visible || pending) return
    const timer = setTimeout(() => { void submit('inspect') }, 4000)
    return () => clearTimeout(timer)
  }, [active, expanded, status, visible, pending])
  const label = text(t, 'review.title')
  return React.createElement('div', { className: 'sc-independent-review' },
    React.createElement(ActionButton, { type: 'button', 'aria-expanded': expanded, onClick: toggle }, label),
    expanded && React.createElement('div', null,
      React.createElement('p', { role: 'status' }, text(t, 'review.' + status.state)),
      record && React.createElement(ActionButton, { type: 'button', onClick: async () => {
        setOpenError(false)
        try { await openDetail(record) } catch { setOpenError(true) }
      } }, text(t, result ? 'review.result' : 'review.record')),
      openError && React.createElement('p', { role: 'alert' }, text(t, 'detail.noAccess')),
      status.refreshFailed && React.createElement('p', { role: 'alert' }, text(t, 'tree.loadError')),
      !active && status.state !== 'pending' && React.createElement('textarea', {
        value: scope, rows: 3, maxLength: 2000, 'aria-label': text(t, 'review.scope'),
        placeholder: text(t, 'review.scope'), onChange: event => store.update({ scope: event.target.value }),
      }),
      status.state === 'ready' && React.createElement(ActionButton, {
        type: 'button', disabled: pending || !scope.trim(), onClick: () => { void submit('start', scope.trim()) },
      }, text(t, 'review.start')),
      active && React.createElement(ActionButton, {
        type: 'button', disabled: pending, onClick: () => { void submit('cancel', status.childId) },
      }, text(t, 'review.cancel')),
      !active && !['ready', 'pending'].includes(status.state) && React.createElement(ActionButton, {
        type: 'button', onClick: () => { void submit('inspect') },
      }, text(t, 'review.inspect'))))
}
