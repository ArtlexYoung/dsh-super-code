import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

// Keep the draft for one turn. The latest confirmed review belongs to this tab and parent.
function reviewState(saved, facts) {
  const seq = facts?.progress?.seq, request = facts?.latestRequest || ''
  if (saved.review?.seq === seq && saved.review?.request === request) return saved.review
  let snapshot = { status: { state: 'idle' }, childId: saved.lastReview?.childId }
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

// Compare complete lines only. Keep the user's spelling in the draft.
function reviewPaths(cwd) {
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(cwd || '')
  const slash = path => windows ? path.replaceAll('\\', '/') : path
  const normalize = path => windows ? path.toLowerCase() : path
  const prefix = cwd ? slash(cwd).replace(/\/$/, '') + '/' : ''
  const base = normalize(prefix)
  const relative = path => {
    const value = slash(path)
    if (base && normalize(value).startsWith(base)) return value.slice(prefix.length)
    return value.replace(/^\.\//, '')
  }
  const key = path => normalize(relative(path))
  return { prefix, relative, key, listed: scope => new Set(scope.split(/\r?\n/).map(key)) }
}

function reviewScope(request, files, draft, project) {
  let scope = draft?.scope ?? request
  const omitted = [], added = []
  const listed = project.listed(scope)
  for (const path of files) {
    const key = project.key(path)
    if (listed.has(key)) continue
    listed.add(key)
    if (draft) {
      if (!draft.paths.has(key)) { added.push(path); continue }
      if (scope.trim()) omitted.push(path)
      continue
    }
    const line = scope ? '\n' + path : path
    if (scope.length + line.length > scopeLimit) { omitted.push(path); continue }
    scope += line
  }
  return { scope, omitted, added }
}

// Use the parent's successful file records only. A review request is not evidence of a read.
function ReviewChanges({ receipt, facts, project, openComparison, t }) {
  const changed = new Map()
  for (const file of facts?.files || []) {
    if (file.seq <= receipt.seq || !Number.isSafeInteger(file.seq)) continue
    const key = project.key(file.path)
    if (!receipt.paths.has(key)) continue
    changed.set(key, project.relative(file.path))
  }
  if (!changed.size) return null
  return React.createElement('details', { className: 'sc-review-stale' },
    React.createElement('summary', null, text(t, 'review.changedAfterStart', { count: changed.size })),
    [...changed].map(([key, path]) => React.createElement('div', { key }, path, ' ',
      openComparison && !/^(?:[a-z]:|[\\/])/i.test(key) && key.split('/').every(part => part && part !== '.' && part !== '..') &&
        React.createElement(ActionButton, { type: 'button', title: text(t, 'feedback.compareHint'),
          'aria-label': text(t, 'feedback.compare') + ' ' + path, onClick: () => openComparison(path) }, text(t, 'feedback.diff')))))
}

function ReviewFiles({ node, reviewFiles, remote, scope, edit, t, project }) {
  const [open, setOpen] = useState(false), [paths, setPaths] = useState(null)
  const [filter, setFilter] = useState('')
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    reviewFiles(remote, node.id, signal).then(result => {
      if (!signal.aborted) setPaths(result)
    }).catch(() => { if (!signal.aborted) setPaths(false) })
    return () => controller.abort()
  }, [open, node.id, reviewFiles, remote])
  const listed = project.listed(scope)
  const query = filter.trim().toLowerCase()
  const matches = useMemo(() => query && paths ? paths.filter(item => item.path.toLowerCase().includes(query)) : paths, [paths, query])
  return React.createElement('details', { className: 'sc-review-files', onToggle: event => {
    setOpen(event.currentTarget.open)
    setPaths(null)
    setFilter('')
  } },
    React.createElement('summary', null, text(t, 'review.git')),
    open && !paths && React.createElement('p', { role: 'status' }, text(t, paths === false ? 'review.gitError' : 'review.gitLoading')),
    open && paths && React.createElement(React.Fragment, null,
      React.createElement('p', null, text(t, paths.length ? 'review.gitSaved' : 'review.gitEmpty')),
      paths.length > 12 && React.createElement('input', { type: 'search', value: filter, 'aria-label': text(t, 'review.gitFilter'),
        placeholder: text(t, 'review.gitFilter'), onChange: event => setFilter(event.target.value) }),
      matches.slice(0, 12).map(({ path, mixed, selected }) => {
        const full = project.prefix + path
        const included = listed.has(project.key(path))
        const next = scope + (scope && !scope.endsWith('\n') ? '\n' : '') + full
        const hint = included ? 'review.gitListed' : next.length > scopeLimit ? 'review.gitFull' : selected && !mixed ? 'review.gitSelected' : ''
        const hints = [hint, mixed && 'review.gitMixed'].filter(Boolean).map(key => text(t, key))
        return React.createElement(ActionButton, { key: path, type: 'button', disabled: Boolean(included) || next.length > scopeLimit,
          onClick: () => edit(next) }, path, hints.length > 0 && React.createElement('small', null, hints.join(' · ')))
      }),
      matches.length > 12 && React.createElement('p', null, text(t, 'review.gitMore', { count: matches.length - 12 })),
      paths.length > 0 && !matches.length && React.createElement('p', null, text(t, 'review.gitNoMatch'))))
}

/** No model call on open. A lost receipt can only be inspected, never replayed. */
export function IndependentReview({ node, saved, nodes, openDetail, review, reviewFiles, reviewBuffers, workbenchRemote, openComparison, refresh, visible, t }) {
  const facts = node.projectionValues.superCodeFeedback
  const store = reviewState(saved, facts)
  const { draft, status, childId, pending } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const files = (facts?.files || []).filter(file => file.seq >= store.seq).map(file => file.path).reverse()
  const cwd = node.cwd || node.projectionValues.workingDirectory
  const project = reviewPaths(cwd)
  const { scope, omitted, added } = reviewScope(store.request, files, draft, project)
  const tooLong = scope.length > scopeLimit
  const edit = scope => store.update({ draft: { scope, paths: draft?.paths ?? new Set(files.map(project.key)) } })
  const [expanded, setExpanded] = useState(false)
  const [dirty, setDirty] = useState()
  useEffect(() => {
    if (expanded && cwd && reviewBuffers) return reviewBuffers(cwd, setDirty)
    setDirty(undefined)
  }, [expanded, cwd, reviewBuffers])
  const affected = paths => {
    const listed = project.listed(scope.trim())
    return paths?.filter(path => listed.has(project.key(path)))
  }
  const unsaved = affected(dirty)
  const [openError, setOpenError] = useState(false)
  const active = status.state === 'started' || status.state === 'starting'
  const child = nodes.get(childId)
  const record = child && !child.unavailable && child.parentId === node.id ? child : undefined
  const result = !active && !record?.running && record?.projectionValues?.superCodeFeedback?.result?.trim()
  const submit = async (action, content) => {
    if (store.get().pending) return
    if (action === 'start' && cwd && reviewBuffers) {
      const fresh = reviewBuffers(cwd)
      if (JSON.stringify(affected(fresh)) !== JSON.stringify(unsaved)) { setDirty(fresh); return }
    }
    const start = action === 'start' && {
      cwd, paths: project.listed(content),
      seq: Math.max(store.seq || 0, ...(facts?.files || []).map(file => file.seq).filter(Number.isSafeInteger)),
    }
    store.update({ pending: true, status: active && action === 'inspect' ? status : { state: 'pending' } })
    try {
      const next = await review(node.id, action, content)
      // A concurrent request can return the ID of an existing review with a different scope.
      if (action === 'staged' && next.created) { delete saved.lastReview; store.update({ staged: null }) }
      if (start && next.created && next.childId && saved.review === store) {
        saved.lastReview = { ...start, childId: next.childId }
      }
      const ended = active && action === 'inspect' && next.state === 'ready'
      store.update({ status: ended && !record ? { state: 'missing' } : next,
        childId: next.childId || childId })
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
  const reading = useRef(null)
  useEffect(() => () => reading.current?.abort(), [store, visible, expanded, cwd])
  const staged = store.get().staged
  const stagedRequest = store.get().stagedRequest ?? store.request.slice(0, scopeLimit)
  const snapshot = async confirm => {
    if (store.get().pending) return
    const controller = new AbortController()
    reading.current = controller
    store.update({ pending: true })
    try {
      const fresh = await reviewFiles(workbenchRemote, node.id, controller.signal, true)
      if (controller.signal.aborted || saved.review !== store) return
      if (!fresh?.version) throw new Error('No snapshot')
      if (confirm && staged?.content && JSON.stringify(staged) === JSON.stringify(fresh)) {
        reading.current = null
        store.update({ pending: false })
        return submit('staged', stagedRequest.trim() + '\nHEAD → index (' + fresh.omitted.length + ' omitted)\n' + fresh.content)
      }
      store.update({ staged: fresh, changed: confirm })
    } catch { if (!controller.signal.aborted) store.update({ staged: false }) }
    finally {
      if (reading.current === controller) { reading.current = null; store.update({ pending: false }) }
    }
  }
  const label = text(t, 'review.title')
  return React.createElement('div', { className: 'sc-independent-review' },
    React.createElement(ActionButton, { type: 'button', 'aria-expanded': expanded, onClick: toggle }, label),
    expanded && React.createElement('div', null,
      React.createElement('p', { role: 'status' }, text(t, 'review.' + status.state)),
      record && React.createElement(ActionButton, { type: 'button', onClick: async () => {
        setOpenError(false)
        try { await openDetail(record) } catch { setOpenError(true) }
      } }, text(t, result ? 'review.result' : 'review.record')),
      record && saved.lastReview?.childId === record.id && saved.lastReview.cwd === cwd &&
        React.createElement(ReviewChanges, { key: record.id, receipt: saved.lastReview, facts, project, openComparison, t }),
      openError && React.createElement('p', { role: 'alert' }, text(t, 'detail.noAccess')),
      status.refreshFailed && React.createElement('p', { role: 'alert' }, text(t, 'tree.loadError')),
      !staged && !active && status.state !== 'pending' && React.createElement(React.Fragment, null,
        React.createElement('textarea', {
          value: scope, rows: 3, 'aria-label': text(t, 'review.scope'), 'aria-invalid': tooLong,
          placeholder: text(t, 'review.scope'),
          onChange: event => edit(event.target.value),
        }),
        reviewFiles && workbenchRemote && React.createElement(ReviewFiles, { node, reviewFiles, remote: workbenchRemote, scope, edit, t, project }),
        reviewBuffers && (!unsaved || unsaved.length > 0) && React.createElement('p', { role: 'status' },
          unsaved ? text(t, 'review.unsaved') + ' ' + unsaved.join(' · ') : text(t, 'review.unverified')),
        tooLong && React.createElement('p', { role: 'alert' }, text(t, 'review.tooLong', { limit: scopeLimit })),
        [omitted, added].map((paths, index) => paths.length > 0 && React.createElement('details', { key: index },
          React.createElement('summary', null, text(t, index ? 'review.added' : 'review.omitted', { count: paths.length })),
          paths.map(path => React.createElement('div', { key: path }, path))))),
      status.state === 'ready' && reviewFiles && workbenchRemote && React.createElement('div', null,
        React.createElement(ActionButton, { type: 'button', disabled: pending, onClick: () => staged ? store.update({ staged: null }) : void snapshot(false) },
          text(t, staged ? 'review.back' : 'review.preview')),
        staged === false && React.createElement('p', { role: 'alert' }, text(t, 'review.gitError')),
        staged && React.createElement(React.Fragment, null,
          store.get().changed && React.createElement('p', { role: 'alert' }, text(t, 'review.staleIndex')),
          React.createElement('textarea', { rows: 3, 'aria-label': text(t, 'review.scope'), value: stagedRequest, maxLength: scopeLimit,
            disabled: pending, onChange: event => store.update({ stagedRequest: event.target.value }) }),
          React.createElement('p', null, text(t, staged.content ? 'review.isolated' : 'review.emptyIndex')),
          staged.omitted.length > 0 && React.createElement('details', null,
            React.createElement('summary', null, text(t, 'review.omitted', { count: staged.omitted.length })),
            React.createElement('pre', null, staged.omitted.join('\n'))),
          React.createElement('pre', null, staged.content),
          staged.content && React.createElement(ActionButton, { type: 'button', disabled: pending || stagedRequest.length > scopeLimit, onClick: () => void snapshot(true) }, text(t, 'review.onlyIndex')))),
      status.state === 'ready' && !staged && React.createElement(ActionButton, {
        type: 'button', disabled: pending || tooLong || !scope.trim(), onClick: () => { void submit('start', scope.trim()) },
      }, text(t, unsaved?.length ? 'review.disk' : 'review.start')),
      active && React.createElement(ActionButton, {
        type: 'button', disabled: pending, onClick: () => { void submit('cancel', status.childId) },
      }, text(t, 'review.cancel')),
      !active && !['ready', 'pending'].includes(status.state) && React.createElement(ActionButton, {
        type: 'button', onClick: () => { void submit('inspect') },
      }, text(t, 'review.inspect'))))
}
