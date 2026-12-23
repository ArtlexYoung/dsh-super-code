import { isProjectRule, projectRuleId, PROJECT_RULES_TOPIC } from '../../src/core/project-rules.ts'
import React, { useRef, useLayoutEffect, useMemo, useSyncExternalStore, useState, useEffect } from '../ui/react.js'
import { localeCode, text, zh } from '../ui/locale.js'
import { ActionButton, Glyph, IconRefreshOutline16, SelectControl } from '../ui/controls.js'
import { WorkspaceSectionToggle } from './controls.js'
import { previewProjectRules, suggestedRule } from './rule-preview.js'
import { appendQuote, draftLocked, selectedQuoteText } from '../ui/quote.js'

function MemoryActivity({ usage, openMemory, sessionId, t, heading, summaryRef, contextNote, notices }) {
  const rows = [...(usage?.rows || [])].reverse()
  const latest = rows[0]
  return React.createElement('details', { className: 'dsh-super-code-memory-activity' },
    React.createElement('summary', { ref: summaryRef }, heading || text(t, 'memory.agentUsage'),
      notices && ` · ${text(t, 'memory.automaticHint')}`,
      heading && latest && React.createElement('span', null, text(t, 'memory.' + latest.action), ' · ', latest.summary || latest.id),
      contextNote && latest?.action !== 'carried' && React.createElement('span', null, contextNote),
      !heading && rows.length ? ` · ${rows.length}` : ''),
    contextNote && React.createElement('p', { className: 'dsh-super-code-memory-muted' }, contextNote),
    notices && React.createElement('p', { className: 'dsh-super-code-memory-muted' }, notices),
    heading && React.createElement('p', { className: 'dsh-super-code-memory-muted' }, text(t, 'memory.usageHint')),
    !rows.length && React.createElement('p', null, text(t, 'memory.usageEmpty')),
    React.createElement('div', { className: 'dsh-super-code-memory-activity-list' }, rows.map(row =>
      React.createElement(ActionButton, { key: `${row.scope}/${row.topic}/${row.id}/${row.action}`, type: 'button',
        onClick: () => openMemory(sessionId, row), title: text(t, 'memory.open') },
      React.createElement('span', { className: 'dsh-super-code-memory-action', 'data-action': row.action },
        text(t, row.action === 'carried' ? 'memory.carriedLabel' : `memory.${row.action}`)),
      React.createElement('span', null, row.summary || row.id),
      React.createElement('small', null, `${text(t, `memory.${row.scope}`)} · ${row.topic}`)))),
    usage?.omitted > 0 && React.createElement('p', { className: 'dsh-super-code-memory-muted' }, text(t, 'memory.omitted')))
}

function memoryContextNote(context, carried, t) {
  if (context === null) return text(t, 'memory.contextUnknown')
  if (context?.rows.length === 0) return context.notices?.length ? '' : text(t, 'memory.cleared')
  return carried ? text(t, 'memory.carried') : ''
}

function LibraryActivity({ sessionId, useSessions, openMemory, summaryRef, noRules, t }) {
  const values = useSessions(state => state.projectionsBySession?.[sessionId]?.values ?? state.byId?.[sessionId]?.projectionValues)
  const usage = values?.superCodeMemoryUsage
  if (!usage) return null
  const start = values.superCodeFeedback?.progress?.seq
  // Old hosts without a turn boundary show history. Never infer retention from
  // history alone, since an intervening snapshot may have superseded every row.
  const context = start === undefined ? undefined : usage.context
  const rows = start === undefined ? usage.rows : usage.rows.filter(row =>
    row.seq >= start && (context === undefined || row.action !== 'context'))
  const carried = context?.seq < start
  if (context?.rows.length) {
    rows.push(...context.rows.map(row => carried ? { ...row, action: 'carried' } : row))
    rows.sort((a, b) => a.seq - b.seq)
  }
  const contextNote = memoryContextNote(context, carried, t)
  const notices = context?.notices?.length ? [...context.notices, 'readByTitle'].map(key =>
    React.createElement('span', { key }, text(t, 'memory.' + key), ' ')) : null
  if (!rows.length) return React.createElement('p', { className: 'dsh-super-code-memory-no-activity' },
    notices || React.createElement('span', null, contextNote || text(t, start === undefined ? 'memory.usageEmpty' : 'memory.turnEmpty')),
    !notices && noRules && React.createElement('span', null, text(t, 'memory.noRules')))
  return React.createElement(MemoryActivity, { sessionId, usage: { rows, omitted: usage.omitted }, openMemory, summaryRef, t, contextNote, notices,
    heading: text(t, start === undefined ? 'memory.sessionActivity' : 'memory.turnActivity') })
}

function memoryLibraryAddress(sessionId, row = {}) {
  const url = new URL(`dsh-resource://super-code-memory/${encodeURIComponent(sessionId)}`)
  for (const key of ['scope', 'topic', 'id']) if (row[key]) url.searchParams.set(key, row[key])
  return url.href
}

function memoryLibraryTarget(address, current) {
  try {
    const url = new URL(address)
    if (url.protocol === 'dsh-resource:' && url.host === 'super-code-memory') return {
      sessionId: decodeURIComponent(url.pathname.slice(1)) || current, scope: url.searchParams.get('scope') === 'global' ? 'global' : 'project',
      topic: url.searchParams.get('topic') || '', id: url.searchParams.get('id') || '',
    }
  } catch {}
  return { sessionId: current, scope: 'project', topic: '', id: '' }
}

/** A repeated explicit navigation reopens its entry; ordinary remounts retain reading state. */
function memoryLibraryNavigation(saved, tab, current) {
  const address = typeof tab.navigation?.params?.memory === 'string' ? tab.navigation.params.memory : tab.contentId
  const target = memoryLibraryTarget(address, current)
  const navigationKey = `${address}/${tab.navigation?.revision || 0}/${target.sessionId}`
  if (saved.navigationKey === navigationKey) return saved
  return { ...saved, navigationKey, sessionId: target.sessionId,
    ...(!target.id && saved.sessionId && saved.sessionId !== target.sessionId && saved.scope !== 'global'
      ? { selected: null, query: '', topicFilter: '', top: 0, detailTop: 0 } : {}), ...(target.id ? {
    scope: target.scope, selected: { topic: target.topic, id: target.id }, detailTop: 0,
    ...(saved.scope && saved.scope !== target.scope ? { topicFilter: '', top: 0 } : {}),
  } : {}) }
}

/** A fixed-height index keeps large libraries cheap; entry bodies load on click. */
function memoryLibraryWindow(items, query, top, height) {
  const search = query.trim().toLocaleLowerCase()
  const matches = items.filter(item => !search || `${item.topic} ${item.id} ${item.summary}`.toLocaleLowerCase().includes(search))
  const start = Math.min(Math.max(0, Math.floor(top / 76) - 3), Math.max(0, matches.length - 1))
  const end = Math.min(matches.length, start + Math.ceil(height / 76) + 7)
  return { rows: matches.slice(start, end), count: matches.length, before: start * 76, after: (matches.length - end) * 76 }
}

/** Drafts and in-flight operations survive the host unmounting a hidden tab. */
function createMemoryEditor(saved, api) {
  if (saved.editorStore) {
    saved.editorStore.bindApi(api)
    return saved.editorStore
  }
  let snapshot = { draft: null, confirmation: null, busy: false, error: '', notice: '', refresh: 0 }
  const listeners = new Set()
  const update = patch => { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener() }
  const run = async (method, target) => {
    if (snapshot.busy) return { kind: 'busy' }
    update({ busy: true, error: '', notice: '' })
    try {
      const response = method === 'save' ? await api.saveEntry(target.sessionId, target.scope, target.topic, target.id, JSON.stringify({
        ...(target.projectRule && (target.paused || target.resetPause) ? { paused: !!target.paused } : {}),
        ...(target.projectRule && (target.branch || target.resetBranch) ? { branch: target.branch || '' } : {}),
        expected: target.expected, kind: target.kind, summary: target.summary.trim(), detail: target.detail.trim(),
      })) : await api.deleteEntry(target.sessionId, target.scope, target.topic, target.id, target.expected)
      if (!response.ok) throw new Error('Remote unavailable')
      const result = response.value
      if (!['saved', 'removed'].includes(result.kind)) {
        update({ busy: false, error: { conflict: 'memory.conflict', missing: 'memory.missingEdit', full: 'memory.full' }[result.kind] || 'memory.writeError' })
        return result
      }
      saved.scope = target.scope
      saved.selected = result.kind === 'saved' ? { topic: target.topic, id: target.id } : null
      saved.detailTop = 0
      update({ draft: null, confirmation: null, busy: false, error: '', notice: result.kind === 'saved' ? 'memory.saved' : 'memory.deleted', refresh: snapshot.refresh + 1 })
      return result
    } catch {
      update({ busy: false, error: 'memory.writeError' })
      return { kind: 'error' }
    }
  }
  saved.editorStore = { getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    // The host may replace its Remote while the retained draft is still open.
    bindApi: value => { api = value },
    update, save() {
      const draft = snapshot.draft
      if (!draft.projectRule || draft.expected) return run('save', draft)
      return run('save', { ...draft, topic: PROJECT_RULES_TOPIC, id: projectRuleId(draft.id), kind: 'constraint' })
    }, remove: () => run('remove', snapshot.confirmation) }
  return saved.editorStore
}

function SimilarRule({ api, sessionId, id, title, t }) {
  const [reading, setReading] = useState(false)
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState(false)
  const read = async () => {
    if (reading || detail !== null) return
    setReading(true)
    setError(false)
    try {
      const result = await api.read(sessionId, 'project', PROJECT_RULES_TOPIC, id)
      const entry = result.ok && result.value.kind === 'found' && result.value.entry
      if (entry?.id === id && entry.topic === PROJECT_RULES_TOPIC && entry.summary === title) setDetail(entry.detail)
      else setError(true)
    } catch { setError(true) }
    finally { setReading(false) }
  }
  return React.createElement('details', { onToggle: event => { if (event.currentTarget.open) void read() } },
    React.createElement('summary', null, text(t, 'memory.similar', { title })),
    reading && React.createElement('div', { role: 'status' }, text(t, 'memory.loadingDetail')),
    error && React.createElement('div', { role: 'alert' }, text(t, 'memory.detailError'),
      React.createElement(ActionButton, { type: 'button', onClick: read }, text(t, 'memory.retryDetail'))),
    detail !== null && React.createElement('div', null, detail))
}

function RulePreview({ draft, list, api, t }) {
  if (draft.scope !== 'project') return null
  const hint = 'dsh-super-code-memory-rule-hint'
  if (!draft.projectRule) return React.createElement('p', { className: hint }, text(t, 'memory.noteScope'))
  if (!list.loaded || list.loading || list.error || list.items.some(item => item.topic === PROJECT_RULES_TOPIC && item.projectRule === undefined))
    return React.createElement('p', { className: hint }, text(t, 'memory.ruleHint'))
  const preview = previewProjectRules(list.items, draft, list.currentBranch)
  return React.createElement('div', { className: 'sc-rule-preview' },
    !draft.suggested && React.createElement('strong', null, text(t, 'memory.preview')),
    !draft.suggested && React.createElement('ul', null, preview.titles.map((title, index) =>
      React.createElement('li', { key: index }, title || text(t, 'memory.summaryLabel')))),
    preview.similar && React.createElement(SimilarRule, {
      key: JSON.stringify([draft.sessionId, preview.similarId, preview.similar]), api, sessionId: draft.sessionId,
      id: preview.similarId, title: preview.similar, t,
    }),
    preview.displaced && React.createElement('p', { role: 'status' }, text(t, 'memory.displaced', { title: preview.displaced })),
    preview.excluded && React.createElement('p', { role: 'status' }, text(t, 'memory.excluded')),
    React.createElement('small', null, text(t, draft.suggested ? 'memory.ruleDestination' : 'memory.ruleHint')))
}

function MemoryEditor({ store, state, list, api, t }) {
  const draft = state.draft
  const validTopic = draft.projectRule || /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(draft.topic)
  const automatic = draft.suggested && draft.projectRule && !draft.customTitle
  const set = (key, value) => {
    const next = { ...draft, [key]: value }
    if (draft.suggested && key === 'summary') next.customTitle = true
    if (automatic && key === 'detail') next.summary = Array.from(value.trim()).slice(0, 30).join('')
    store.update({ draft: next, error: '' })
  }
  return React.createElement('form', { className: 'dsh-super-code-memory-editor', 'aria-label': text(t, draft.expected ? 'memory.edit' : 'memory.add'),
    onKeyDown: event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !state.busy) {
        event.stopPropagation()
        event.preventDefault()
        event.currentTarget.querySelector('[data-cancel]')?.focus()
      }
    },
    onSubmit: event => { event.preventDefault(); void store.save() } },
    React.createElement('div', { className: 'dsh-super-code-memory-editor-heading' },
      React.createElement('strong', null, text(t, draft.expected ? 'memory.edit' : 'memory.add')),
      React.createElement('small', null, text(t, `memory.${draft.scope}`))),
    draft.scope === 'project' && !draft.expected && React.createElement('label', { className: 'dsh-super-code-memory-rule' },
      React.createElement('input', { type: 'checkbox', checked: Boolean(draft.projectRule), disabled: state.busy,
        onChange: event => set('projectRule', event.target.checked) }), text(t, 'memory.asRule')),
    draft.projectRule && draft.expected && React.createElement('label', { className: 'dsh-super-code-memory-rule' },
      React.createElement('input', { type: 'checkbox', checked: !!draft.paused, disabled: state.busy,
        onChange: event => set('paused', event.target.checked) }), text(t, 'memory.pause')),
    draft.projectRule && (draft.branch || list.currentBranch) && React.createElement('label', { className: 'dsh-super-code-memory-rule' },
      React.createElement('input', { type: 'checkbox', checked: !!draft.branch, disabled: state.busy,
        onChange: event => set('branch', event.target.checked ? list.currentBranch : undefined) }), text(t, 'memory.branch') + ' ' + (draft.branch || list.currentBranch)),
    !draft.paused && React.createElement(RulePreview, { draft, list, api, t }),
    draft.copy && React.createElement('p', { className: 'dsh-super-code-memory-rule-hint' }, text(t, 'memory.copyHint')),
    !draft.projectRule && React.createElement('label', null, text(t, 'memory.topic'),
      React.createElement('input', { value: draft.topic, 'aria-label': text(t, 'memory.topic'), required: true, maxLength: 96,
        disabled: state.busy || Boolean(draft.expected) || draft.scope === 'global', onChange: event => set('topic', event.target.value) }),
      !draft.expected && draft.scope !== 'global' && React.createElement('small', null, text(t, 'memory.topicHint'))),
    !draft.projectRule && React.createElement(SelectControl, { label: text(t, 'memory.kind'), value: draft.kind, disabled: state.busy || draft.scope === 'global',
      choices: ['constraint', 'fact', 'experience'].map(kind => [kind, text(t, `memory.${kind}`)]), onChange: kind => set('kind', kind) }),
    automatic && Array.from(draft.detail.trim()).length <= 30
      ? React.createElement(ActionButton, { type: 'button', disabled: state.busy, onClick: () => set('customTitle', true) }, text(t, 'memory.editTitle'))
      : React.createElement('label', null, text(t, 'memory.summaryLabel'), React.createElement('small', null, `${Array.from(draft.summary).length}/30`),
      React.createElement('input', { value: draft.summary, 'aria-label': text(t, 'memory.summaryLabel'), required: true, disabled: state.busy, onChange: event => set('summary', event.target.value) })),
    React.createElement('label', null, text(t, 'memory.detailLabel'), React.createElement('small', null, `${draft.detail.length}/1000`),
      React.createElement('textarea', { value: draft.detail, 'aria-label': text(t, 'memory.detailLabel'), required: true, maxLength: 1000, rows: 5, disabled: state.busy, onChange: event => set('detail', event.target.value) })),
    state.error && React.createElement('p', { role: 'alert' }, text(t, state.error)),
    React.createElement('div', { className: 'dsh-super-code-memory-actions' },
      React.createElement(ActionButton, { type: 'button', 'data-cancel': '', disabled: state.busy, onClick: () => store.update({ draft: null, error: '' }) }, text(t, 'memory.cancel')),
      React.createElement(ActionButton, { type: 'submit', className: 'dsh-super-code-memory-primary', 'aria-busy': state.busy, disabled: state.busy || !validTopic || !draft.summary.trim() || Array.from(draft.summary.trim()).length > 30 || !draft.detail.trim() }, state.busy ? React.createElement('span', { className: 'sc-action-wait' }, text(t, 'memory.saving')) : text(t, 'memory.save'))))
}

function MemoryDeleteConfirmation({ store, state, t }) {
  const dialog = useRef(null), target = state.confirmation
  useLayoutEffect(() => {
    dialog.current.showModal()
    return () => { if (dialog.current?.open) dialog.current.close() }
  }, [])
  const cancel = () => { if (!store.getSnapshot().busy) store.update({ confirmation: null, error: '' }) }
  return React.createElement('dialog', { ref: dialog, className: 'dsh-super-code-confirm', 'aria-label': text(t, 'memory.deleteTitle'),
    onCancel: event => { event.preventDefault(); cancel() }, onKeyDown: event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() }
    } },
    React.createElement('h3', null, text(t, 'memory.deleteTitle')),
    React.createElement('p', null, text(t, 'memory.deleteHint', { summary: target.summary })),
    state.error && React.createElement('p', { role: 'alert' }, text(t, state.error)),
    React.createElement('div', { className: 'dsh-super-code-confirm-actions' },
      React.createElement(ActionButton, { type: 'button', disabled: state.busy, onClick: cancel }, text(t, 'memory.cancel')),
      React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-memory-danger', 'aria-busy': state.busy, disabled: state.busy, onClick: () => { void store.remove() } }, state.busy ? React.createElement('span', { className: 'sc-action-wait' }, text(t, 'memory.deleting')) : text(t, 'memory.delete'))))
}

const emptyMemoryList = { key: '', items: [], loaded: false, loading: true, error: false, manualRefresh: false }

function RuleSuggestion({ useSessions, sessionId, saved, editor, items, t }) {
  const request = useSessions(state => (state.projectionsBySession?.[sessionId]?.values
    ?? state.byId?.[sessionId]?.projectionValues)?.superCodeFeedback?.latestRequest)
  const [ignored, setIgnored] = useState(saved.ignoredRule)
  const detail = suggestedRule(request)
  const summary = Array.from(detail).slice(0, 30).join('')
  if (!detail || (ignored?.sessionId === sessionId && ignored.detail === detail)
    || items.some(item => item.projectRule && item.summary === summary)) return null
  return React.createElement('div', { className: 'sc-rule-suggestion' },
    React.createElement('p', { title: detail }, detail),
    React.createElement(ActionButton, { type: 'button', onClick: () => editor.update({ error: '', notice: '', draft: {
      sessionId, scope: 'project', projectRule: true, topic: 'notes', id: window.crypto.randomUUID(),
      expected: '', kind: 'constraint', summary, detail, suggested: true,
    } }) }, text(t, 'memory.suggest')),
    React.createElement(ActionButton, { type: 'button', onClick: () => {
      saved.ignoredRule = { sessionId, detail }; setIgnored(saved.ignoredRule)
    } }, text(t, 'memory.dismiss')))
}

function MemoryEvidence({ useSessions, sessionId, scope, entry, projectRule, openDetail, t }) {
  const [error, setError] = useState(false)
  const values = useSessions(state => state.projectionsBySession?.[sessionId]?.values ?? state.byId?.[sessionId]?.projectionValues)
  const origin = useSessions(state => state.byId?.[entry.source.sessionId])
  const context = Number.isSafeInteger(values?.superCodeFeedback?.progress?.seq) && values.superCodeMemoryUsage?.context
  const included = context?.rows?.find(row => row.scope === scope && row.topic === entry.topic && row.id === entry.id)
  const reason = () => {
    if (!context) return
    if (included) return included.summary && included.summary !== entry.summary ? 'memory.changedSummary' : 'memory.inContext'
    if (scope === 'global' && context.notices?.includes('globalLimit')) return 'memory.globalLimit'
    if (projectRule && context.notices?.includes('olderRules')) return 'memory.olderRules'
    if (scope === 'project' && !projectRule && context.notices?.includes('rulesFull')) return 'memory.rulesFull'
    if (scope === 'project' && !projectRule && context.notices?.includes('taskVersion') && entry.sourceVersion) return 'memory.checkVersion'
    if (scope === 'project' && !projectRule && context.notices?.includes('taskBytes')) return 'memory.taskBytes'
    if (scope === 'project' && !projectRule && context.notices?.includes('taskLimit')) return 'memory.taskLimit'
    return 'memory.notInContext'
  }
  const note = reason()
  const { sessionId: sourceId, eventSeq } = entry.source
  return React.createElement(React.Fragment, null,
    note && React.createElement('p', { className: 'dsh-super-code-memory-rule-hint' }, text(t, note, { summary: included?.summary })),
    entry.sourceVersion && React.createElement('small', null, text(t, 'memory.version'), ' · ', entry.sourceVersion),
    openDetail && sourceId && Number.isSafeInteger(eventSeq) && eventSeq >= 0 &&
      React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', onClick: async () => {
        try { await openDetail(origin || { id: sourceId }, eventSeq); setError(false) }
        catch { setError(true) }
      } }, text(t, 'memory.viewSource')),
    error && React.createElement('p', { role: 'alert' }, text(t, 'detail.noAccess')))
}

function MemoryQuote({ content, entry, useInput = () => undefined, inputActions, t }) {
  const input = useInput(value => value)
  const [notice, setNotice] = useState('')
  const writable = typeof input?.draft === 'string' && typeof inputActions?.setDraft === 'function' && !draftLocked(input)
  const quote = async () => {
    const original = entry.summary === entry.detail ? entry.summary : entry.summary + '\n' + entry.detail
    const value = selectedQuoteText(content.current, original)
    if (!value) { setNotice('memory.quoteEmpty'); return }
    if (!writable) {
      try { await navigator.clipboard.writeText(value); setNotice('failure.copied') }
      catch { setNotice('memory.copyFailed') }
      return
    }
    const draft = appendQuote(input.draft, text(t, 'memory.quoteSource'), value)
    if (!draft) { setNotice('memory.quoteTooLong'); return }
    try { inputActions.setDraft(draft); setNotice('review.quoted') }
    catch { setNotice('review.quoteError') }
  }
  return React.createElement(React.Fragment, null,
    React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button',
      title: text(t, writable ? 'memory.quoteHint' : 'memory.copyHintOnly'),
      onPointerDown: event => event.preventDefault(), onClick: quote,
    }, text(t, writable ? 'review.quote' : 'memory.copy')),
    notice && React.createElement('p', { role: 'status', className: 'sc-action-result' }, text(t, notice)))
}

function MemoryLibrary({ openDetail, useTabInfo, useSessions, sessionId: scopeSessionId, api, memoryStates, onToggle, useInput, inputActions, t = key => zh[key] || key }) {
  const { tab } = useTabInfo(), current = useSessions(state => scopeSessionId || state.current)
  const address = typeof tab.navigation?.params?.memory === 'string' ? tab.navigation.params.memory : tab.contentId
  const target = memoryLibraryTarget(address, current)
  const saved = useMemo(() => {
    const value = memoryStates.get(tab.signal) || {}
    const editing = value.editorStore?.getSnapshot()
    if (!editing?.draft && !editing?.confirmation && !editing?.busy) Object.assign(value, memoryLibraryNavigation(value, tab, current))
    memoryStates.set(tab.signal, value)
    return value
  }, [memoryStates, tab.signal])
  const editor = useMemo(() => createMemoryEditor(saved, api), [saved, api])
  const editing = useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot)
  const [scope, setScope] = useState(saved.scope || target.scope)
  const [query, setQuery] = useState(saved.query || '')
  const [topicFilter, setTopicFilter] = useState(saved.topicFilter || '')
  const [selected, setSelected] = useState(saved.selected || null)
  const [state, setState] = useState(emptyMemoryList)
  const [detail, setDetail] = useState(null), [revision, setRevision] = useState(0)
  const [detailRetry, setDetailRetry] = useState(0)
  const requestedRefresh = useRef(null)
  // Keep only the last successful detail. A list revision is required for reuse.
  const recent = useRef(null)
  const [viewport, setViewport] = useState({ top: saved.top || 0, height: 600 })
  const content = useRef(null)
  const list = useRef(null), detailBody = useRef(null), sessionId = editing.draft?.sessionId || editing.confirmation?.sessionId || target.sessionId
  const activitySummary = useRef(null), searchInput = useRef(null), backButton = useRef(null), returnFocus = useRef(null), handledWrite = useRef(editing.refresh)
  const key = `${sessionId}/${scope}`, selectionKey = selected ? `${key}/${selected.topic}/${selected.id}` : ''
  const visibleState = state.key === key ? state : emptyMemoryList
  useLayoutEffect(() => {
    if (editing.draft || editing.confirmation || editing.busy) return
    const next = memoryLibraryNavigation(saved, tab, current)
    if (next === saved) return
    Object.assign(saved, next)
    setScope(saved.scope || target.scope); setSelected(saved.selected || null)
    setQuery(saved.query || '')
    setTopicFilter(saved.topicFilter || '')
    setViewport(value => ({ ...value, top: saved.top || 0 }))
    if (detailBody.current) detailBody.current.scrollTop = 0
  }, [saved, address, current, tab.navigation?.revision, editing.draft, editing.confirmation, editing.busy])
  useLayoutEffect(() => {
    if (!editing.refresh) return
    if (editing.refresh !== handledWrite.current) {
      recent.current = null
      handledWrite.current = editing.refresh
      returnFocus.current = { fromSearch: true, afterWrite: saved.selected }
    }
    setScope(saved.scope); setSelected(saved.selected); setRevision(value => value + 1)
    setDetailRetry(value => value + 1)
  }, [editing.refresh])
  useEffect(() => {
    if (!tab.visible || !sessionId) { recent.current = null; return }
    let cancelled = false
    const manualRefresh = requestedRefresh.current?.key === key && requestedRefresh.current.revision === revision
    setState(previous => ({ ...(previous.key === key ? previous : emptyMemoryList), key, loading: true, error: false, manualRefresh }))
    const finish = (items, currentBranch) => {
      if (cancelled) return
      if (manualRefresh) requestedRefresh.current = null
      setState(previous => items
        ? { key, items, currentBranch, loaded: true, loading: false, error: false, manualRefresh }
        : { ...previous, loading: false, error: true })
    }
    api.list(sessionId, scope).then(result => finish(result.ok ? result.value.items : null, result.ok ? result.value.currentBranch : undefined), () => finish(null))
    return () => { cancelled = true }
  }, [api, tab.visible, sessionId, scope, revision])
  useEffect(() => {
    if (!tab.visible || !sessionId || !selected) return
    let cancelled = false
    const row = visibleState.items.find(item => item.id === selected.id && item.topic === selected.topic)
    const cached = recent.current
    if (!visibleState.loading && !visibleState.error && cached?.key === selectionKey && cached.api === api &&
      Number.isSafeInteger(row?.revision) && cached.entry.revision === row.revision && cached.entry.summary === row.summary) {
      setDetail(cached)
      return
    }
    setDetail(null)
    api.read(sessionId, scope, selected.topic, selected.id).then(result => {
      if (cancelled) return
      const next = { key: selectionKey, ...(result.ok ? result.value : { kind: 'error' }) }
      recent.current = next.kind === 'found' ? { ...next, api } : null
      setDetail(next)
    }).catch(() => { if (!cancelled) setDetail({ key: selectionKey, kind: 'error' }) })
    return () => { cancelled = true }
  }, [api, tab.visible, sessionId, scope, selectionKey, detailRetry])
  useLayoutEffect(() => {
    const element = list.current
    if (!element || !visibleState.loaded) return
    element.scrollTop = saved.top || 0
    const resize = () => setViewport({ top: element.scrollTop, height: element.clientHeight || 600 })
    resize()
    const observer = new ResizeObserver(resize); observer.observe(element)
    return () => observer.disconnect()
  }, [selected, key, tab.visible, Boolean(editing.draft), visibleState.loaded, visibleState.items])
  useLayoutEffect(() => {
    if (detailBody.current) detailBody.current.scrollTop = saved.detailTop || 0
  }, [selectionKey, detail?.key, tab.visible, Boolean(editing.draft)])
  const resetScroll = () => { saved.top = 0; if (list.current) list.current.scrollTop = 0; setViewport(value => ({ ...value, top: 0 })) }
  const choose = value => {
    saved.detailTop = 0
    if (detailBody.current) detailBody.current.scrollTop = 0
    setDetail(null)
    if (visibleState.manualRefresh && !visibleState.loading && !visibleState.error) {
      setState(previous => ({ ...previous, manualRefresh: false }))
    }
    saved.selected = value
    setSelected(value)
  }
  const refresh = (includeDetail = false) => {
    if (visibleState.loading) return
    editor.update({ error: '', notice: '' })
    recent.current = null
    if (includeDetail && selected) {
      setDetail(null)
      setDetailRetry(value => value + 1)
    }
    requestedRefresh.current = { key, revision: revision + 1 }
    setRevision(revision + 1)
  }
  const changeTopic = value => { saved.topicFilter = value; setTopicFilter(value); resetScroll() }
  const changeQuery = value => { saved.query = value; setQuery(value); resetScroll() }
  const openResult = (item, fromSearch = false) => {
    returnFocus.current = { id: item.id, topic: item.topic, fromSearch }
    choose({ topic: item.topic, id: item.id })
  }
  const openActivity = (_, row) => {
    if (scope !== row.scope) {
      saved.scope = row.scope
      setScope(row.scope)
      changeTopic('')
    }
    returnFocus.current = { fromActivity: true }
    choose({ topic: row.topic, id: row.id })
  }
  useLayoutEffect(() => {
    const origin = returnFocus.current
    if (!origin) return
    if ('afterWrite' in origin && selected !== origin.afterWrite) return
    if (selected) {
      backButton.current?.focus({ preventScroll: true })
      if ('afterWrite' in origin) returnFocus.current = { fromSearch: true }
      return
    }
    const row = !origin.fromActivity && !origin.fromSearch && list.current?.querySelector(`[data-entry-id="${CSS.escape(origin.id)}"][data-topic="${CSS.escape(origin.topic)}"]`)
    const target = (origin.fromActivity && activitySummary.current) || row || searchInput.current
    target?.focus({ preventScroll: true })
    returnFocus.current = null
  }, [selectionKey, editing.refresh])
  const topics = useMemo(() => {
    const counts = new Map()
    for (const item of visibleState.items) counts.set(item.topic, (counts.get(item.topic) || 0) + 1)
    return [...counts].map(([topic, count]) => ({ topic, count })).sort((a, b) => a.topic.localeCompare(b.topic, localeCode(t)))
  }, [visibleState.items, t])
  const topicChoices = [{ topic: '', count: visibleState.items.length }, ...topics]
  const topicItems = useMemo(() => topicFilter ? visibleState.items.filter(item => item.topic === topicFilter) : visibleState.items, [visibleState.items, topicFilter])
  const page = useMemo(() => memoryLibraryWindow(topicItems, query, viewport.top, viewport.height), [topicItems, query, viewport])
  const currentDetail = detail?.key === selectionKey ? detail : null
  const entry = currentDetail?.kind === 'found' ? currentDetail.entry : null
  const projectRule = scope === 'project' && entry?.topic === PROJECT_RULES_TOPIC && isProjectRule(entry)
  const loadingEntry = selected && !currentDetail && visibleState.items.find(item => item.id === selected.id && item.topic === selected.topic)
  const listRetry = visibleState.error && React.createElement('div', { className: 'dsh-super-code-memory-read-state sc-action-result' },
    React.createElement('p', { role: 'alert' }, text(t, visibleState.loaded ? 'memory.refreshError' : 'memory.error')),
    React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', onClick: () => {
      (selected ? backButton : searchInput).current?.focus({ preventScroll: true })
      refresh()
    } }, text(t, 'memory.retryList')))
  const related = entry ? visibleState.items.filter(item => item.topic === entry.topic && item.id !== entry.id).slice(0, 5) : []
  return React.createElement('section', { className: 'dsh-super-code-memory', 'aria-label': text(t, 'memory.title') },
    React.createElement('header', null,
      React.createElement('div', { className: 'dsh-super-code-memory-heading' },
        onToggle ? React.createElement(WorkspaceSectionToggle, { section: 'memory', expanded: true, onToggle, t })
          : React.createElement('div', { className: 'dsh-super-code-title-line' }, React.createElement(Glyph, { type: 'memory' }), React.createElement('h2', null, text(t, 'memory.title'))),
        React.createElement('div', { className: 'dsh-super-code-memory-header-actions' },
          React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', 'aria-label': text(t, 'memory.add'), disabled: !sessionId || editing.busy || Boolean(editing.draft), onClick: () => editor.update({ error: '', notice: '', draft: {
            sessionId, scope, topic: scope === 'global' ? 'preferences' : topicFilter || 'notes', id: window.crypto.randomUUID(), expected: '', kind: 'constraint', summary: '', detail: '',
          } }) }, `+ ${text(t, 'memory.add')}`),
          React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-icon-button', title: text(t, 'memory.refresh'), 'aria-label': text(t, 'memory.refresh'), 'aria-busy': Boolean(sessionId && visibleState.loading), 'data-action-refresh': '', 'aria-disabled': visibleState.loading, disabled: !sessionId || editing.busy || Boolean(editing.draft), onClick: () => refresh(true) }, React.createElement(IconRefreshOutline16)))),
      React.createElement('div', { className: 'dsh-super-code-memory-result', role: 'status' }, editing.busy || editing.draft || editing.confirmation ? null : editing.notice && React.createElement('span', { className: 'sc-action-result' }, text(t, editing.notice))),
      React.createElement('div', { role: 'status', className: 'dsh-super-code-memory-read-state' },
        sessionId && visibleState.manualRefresh && !visibleState.error && (visibleState.loading
          ? React.createElement('span', { className: tab.visible ? 'sc-action-wait' : undefined }, text(t, 'memory.refreshing'))
          : React.createElement('span', { className: 'sc-action-result' }, text(t, 'memory.refreshed')))),
      selected && !editing.draft && listRetry),
    sessionId && !selected && !editing.draft && scope === 'project' && visibleState.loaded && !visibleState.error &&
      React.createElement(RuleSuggestion, { key: sessionId, sessionId, useSessions, saved, editor, items: visibleState.items, t }),
    sessionId && !selected && !editing.draft && React.createElement(LibraryActivity, { key: sessionId, sessionId, useSessions, openMemory: openActivity, summaryRef: activitySummary, t,
      noRules: scope === 'project' && visibleState.loaded && !visibleState.error && visibleState.items.length > 0
        && !visibleState.items.some(item => item.projectRule || item.topic === PROJECT_RULES_TOPIC && item.projectRule === undefined) }),
    React.createElement('div', { className: 'dsh-super-code-memory-filters' },
      React.createElement('div', { className: 'dsh-super-code-memory-scopes', role: 'group', 'aria-label': text(t, 'memory.title') },
        ['project', 'global'].map(value => React.createElement(ActionButton, { key: value, type: 'button', 'aria-pressed': scope === value, disabled: editing.busy || Boolean(editing.draft), onClick: () => {
          saved.scope = value; setScope(value); changeTopic(''); choose(null)
        } }, text(t, `memory.${value}`)))),
      !selected && !editing.draft && React.createElement('div', { className: 'dsh-super-code-memory-search' }, React.createElement(Glyph, { type: 'search' }),
        React.createElement('input', { ref: searchInput, type: 'search', 'aria-label': text(t, 'memory.search'), placeholder: text(t, 'memory.search'), value: query, onChange: event => changeQuery(event.target.value), onKeyDown: event => {
          if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
          if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); changeQuery('') }
          if (event.key === 'Enter' && query.trim() && visibleState.loaded && page.count === 1) { event.preventDefault(); openResult(page.rows[0], true) }
        } }))),
    !sessionId ? React.createElement('p', { className: 'dsh-super-code-memory-empty' }, text(t, 'memory.selectSession')) : editing.draft ? React.createElement(MemoryEditor, { store: editor, state: editing, list: visibleState, api, t }) : selected
      ? React.createElement('div', { ref: detailBody, onKeyDown: event => {
        if (event.key === 'Escape' && !editing.confirmation && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); choose(null) }
      }, className: 'dsh-super-code-memory-body', onScroll: event => { saved.detailTop = event.currentTarget.scrollTop } },
        React.createElement('div', { className: 'dsh-super-code-memory-actions' },
          React.createElement(ActionButton, { ref: backButton, type: 'button', className: 'dsh-super-code-view-button', onClick: () => choose(null) }, `← ${text(t, 'memory.back')}`),
          entry && React.createElement(React.Fragment, null,
            React.createElement(ActionButton, { type: 'button', onClick: () => editor.update({ error: '', notice: '', draft: { sessionId, scope, projectRule, paused: entry.paused, branch: entry.branch, resetPause: entry.paused, resetBranch: !!entry.branch, topic: entry.topic, id: entry.id, expected: entry.token, kind: entry.kind, summary: entry.summary, detail: entry.detail } }) }, text(t, 'memory.edit')),
            React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-memory-danger', onClick: () => editor.update({ error: '', notice: '', confirmation: { sessionId, scope, topic: entry.topic, id: entry.id, expected: entry.token, summary: entry.summary } }) }, text(t, 'memory.delete')))),
        React.createElement('div', { role: 'status', className: 'dsh-super-code-memory-read-state' },
          !currentDetail && React.createElement('span', { className: tab.visible ? 'sc-action-wait' : undefined },
            loadingEntry ? text(t, 'memory.loadingEntry', { summary: loadingEntry.summary }) : text(t, 'memory.loadingDetail'))),
        currentDetail?.kind === 'error' && React.createElement('div', { className: 'dsh-super-code-memory-read-state sc-action-result' },
          React.createElement('p', { role: 'alert' }, text(t, 'memory.detailError')),
          React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', onClick: () => {
            backButton.current?.focus({ preventScroll: true })
            setDetail(null)
            setDetailRetry(value => value + 1)
          } }, text(t, 'memory.retryDetail'))),
        currentDetail?.kind === 'missing' && React.createElement('p', null, text(t, 'memory.missing')),
        entry && React.createElement('article', { className: 'sc-action-result', 'data-kind': entry.kind },
          React.createElement('div', { className: 'dsh-super-code-memory-detail-meta' },
            React.createElement('span', null, React.createElement(Glyph, { type: 'folder' }), entry.topic),
            React.createElement('span', null, text(t, projectRule ? 'memory.rule' : `memory.${entry.kind}`))),
          projectRule && React.createElement('p', { className: 'dsh-super-code-memory-rule-hint' },
            text(t, entry.paused ? 'memory.paused' : 'memory.ruleHint'), entry.branch && ' · ' + text(t, 'memory.branch') + ' ' + entry.branch),
          React.createElement('div', { ref: content },
            React.createElement('h3', null, entry.summary),
            React.createElement('p', { className: 'dsh-super-code-memory-detail' }, entry.detail)),
          React.createElement(MemoryQuote, { key: 'quote/' + selectionKey, content, entry, t, useInput,
            inputActions: sessionId === current && !editing.confirmation && !editing.busy ? inputActions : undefined }),
          scope === 'project' && !projectRule && React.createElement(ActionButton, {
            type: 'button', className: 'dsh-super-code-view-button', onClick: () => editor.update({ error: '', notice: '', draft: {
              sessionId, scope, projectRule: true, copy: true, topic: entry.topic, id: window.crypto.randomUUID(), expected: '',
              kind: 'constraint', summary: entry.summary, detail: entry.detail,
            } }),
          }, text(t, 'memory.copyRule')),
          React.createElement('dl', null, React.createElement('dt', null, text(t, 'memory.source')),
            React.createElement('dd', null, `${text(t, `memory.${entry.source.kind}`)}${entry.source.eventSeq === undefined ? '' : ` · #${entry.source.eventSeq}`}`, React.createElement('br'), entry.source.sessionId)),
          React.createElement(MemoryEvidence, { key: selectionKey, useSessions, sessionId, scope, entry, projectRule, openDetail, t }),
          related.length > 0 && React.createElement('section', { className: 'dsh-super-code-memory-related' },
            React.createElement('h4', null, text(t, 'memory.related')),
            related.map(item => React.createElement(ActionButton, { key: item.id, type: 'button', onClick: () => choose({ topic: item.topic, id: item.id }) },
              React.createElement(Glyph, { type: 'memory' }), React.createElement('span', null, item.summary), React.createElement(Glyph, { type: 'arrow' }))))))
      : React.createElement('div', { className: 'dsh-super-code-memory-workspace' },
        (topics.length > 0 || Boolean(topicFilter)) && React.createElement('nav', { className: 'dsh-super-code-memory-topic-index', 'aria-label': text(t, 'memory.topics') },
          React.createElement('div', { className: 'dsh-super-code-memory-topic-label' }, text(t, 'memory.topics'), React.createElement('span', null, topics.length)),
          React.createElement('select', { className: 'dsh-super-code-memory-topic-select', value: topicFilter, 'aria-label': text(t, 'memory.topics'), onChange: event => changeTopic(event.target.value) },
            topicChoices.map(({ topic, count }) => React.createElement('option', { key: topic, value: topic }, `${topic || text(t, 'memory.allTopics')} (${count})`))),
          React.createElement('div', { className: 'dsh-super-code-memory-topic-options' },
            topicChoices.map(({ topic, count }) => React.createElement(ActionButton, { key: topic, type: 'button', title: topic || text(t, 'memory.allTopics'), 'data-topic': topic, 'aria-pressed': topicFilter === topic, onClick: () => changeTopic(topic) },
              React.createElement(Glyph, { type: topic ? 'folder' : 'memory' }), React.createElement('span', null, topic || text(t, 'memory.allTopics')), React.createElement('small', null, count))))),
        React.createElement('div', { className: 'dsh-super-code-memory-results' },
          !visibleState.manualRefresh && React.createElement('div', { role: 'status', className: 'dsh-super-code-memory-read-state' },
            visibleState.loading && !visibleState.loaded && React.createElement('span', { className: tab.visible ? 'sc-action-wait' : undefined }, text(t, 'memory.loading'))),
          listRetry,
          visibleState.items.length > 0 && React.createElement('div', { className: 'dsh-super-code-memory-list-heading' }, React.createElement('strong', null, topicFilter || text(t, 'memory.allTopics')), React.createElement('small', null, text(t, 'memory.count', { count: page.count }))),
          React.createElement('div', { ref: list, className: 'dsh-super-code-memory-list', role: 'list', 'aria-busy': visibleState.loading, onScroll: event => { saved.top = event.currentTarget.scrollTop; setViewport(value => ({ ...value, top: saved.top })) } },
            !visibleState.error && !visibleState.loading && !page.count && React.createElement('p', { className: 'dsh-super-code-memory-empty' }, text(t, query || topicFilter ? 'memory.noMatches' : scope === 'global' ? 'memory.globalEmpty' : 'memory.empty'),
              (query || topicFilter) && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-memory-reset', onClick: () => { changeTopic(''); changeQuery(''); searchInput.current?.focus() } }, text(t, 'memory.clearFilters'))),
            React.createElement('div', { 'aria-hidden': true, style: { height: page.before } }),
            page.rows.map(item => React.createElement('div', { role: 'listitem', key: `${item.topic}/${item.id}` },
              React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-memory-row', 'data-entry-id': item.id, 'data-topic': item.topic, 'data-kind': item.kind, onClick: () => openResult(item) },
                React.createElement('strong', null, item.summary),
                React.createElement('span', { className: 'dsh-super-code-memory-row-heading' }, React.createElement(Glyph, { type: 'folder' }), React.createElement('span', { className: 'dsh-super-code-memory-row-topic' }, item.topic),
                  React.createElement('span', { className: 'dsh-super-code-memory-row-kind' }, text(t, item.projectRule ? 'memory.rule' : `memory.${item.kind}`)))))),
            React.createElement('div', { 'aria-hidden': true, style: { height: page.after } })))),
    editing.confirmation && React.createElement(MemoryDeleteConfirmation, { store: editor, state: editing, t }))
}

export { MemoryActivity, MemoryLibrary, createMemoryEditor, memoryLibraryAddress, memoryLibraryNavigation, memoryLibraryTarget, memoryLibraryWindow }
