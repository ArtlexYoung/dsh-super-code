import React, { useEffect, useState, useSyncExternalStore } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

// Retain only the latest turn. A response after navigation belongs to its original store.
function reviewState(saved, facts) {
  const seq = facts?.progress?.seq, request = facts?.latestRequest || ''
  if (saved.review?.seq === seq && saved.review?.request === request) return saved.review
  let snapshot = { status: { state: 'idle' } }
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

const scopeLimit = 2000

function reviewScope(request, files, draft) {
  if (draft) {
    const listed = new Set(draft.scope.split(/\r?\n/))
    const missing = files.filter(path => !listed.has(path))
    const added = missing.filter(path => !draft.paths.has(path))
    return { scope: draft.scope, omitted: draft.scope.trim() ? missing.filter(path => draft.paths.has(path)) : [], added }
  }
  let scope = request
  const omitted = []
  const listed = new Set(request.split(/\r?\n/))
  for (const path of files) {
    if (listed.has(path)) continue
    const line = scope ? '\n' + path : path
    if (scope.length + line.length > scopeLimit) { omitted.push(path); continue }
    scope += line
  }
  return { scope, omitted, added: [] }
}

/** No model call on open. A lost receipt can only be inspected, never replayed. */
export function IndependentReview({ node, saved, nodes, openDetail, review, refresh, visible, t }) {
  const facts = node.projectionValues.superCodeFeedback
  const store = reviewState(saved, facts)
  const { draft, status, childId, pending } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const files = (facts?.files || []).filter(file => file.seq >= store.seq).map(file => file.path).reverse()
  const { scope, omitted, added } = reviewScope(store.request, files, draft)
  const tooLong = scope.length > scopeLimit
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
      !active && status.state !== 'pending' && React.createElement(React.Fragment, null,
        React.createElement('textarea', {
          value: scope, rows: 3, 'aria-label': text(t, 'review.scope'), 'aria-invalid': tooLong,
          placeholder: text(t, 'review.scope'),
          onChange: event => store.update({ draft: { scope: event.target.value, paths: draft?.paths ?? new Set(files) } }),
        }),
        tooLong && React.createElement('p', { role: 'alert' }, text(t, 'review.tooLong', { limit: scopeLimit })),
        [omitted, added].map((paths, index) => paths.length > 0 && React.createElement('details', { key: index },
          React.createElement('summary', null, text(t, index ? 'review.added' : 'review.omitted', { count: paths.length })),
          paths.map(path => React.createElement('div', { key: path }, path))))),
      status.state === 'ready' && React.createElement(ActionButton, {
        type: 'button', disabled: pending || tooLong || !scope.trim(), onClick: () => { void submit('start', scope.trim()) },
      }, text(t, 'review.start')),
      active && React.createElement(ActionButton, {
        type: 'button', disabled: pending, onClick: () => { void submit('cancel', status.childId) },
      }, text(t, 'review.cancel')),
      !active && !['ready', 'pending'].includes(status.state) && React.createElement(ActionButton, {
        type: 'button', onClick: () => { void submit('inspect') },
      }, text(t, 'review.inspect'))))
}
