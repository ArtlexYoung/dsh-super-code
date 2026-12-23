import { agentDetailTarget, agentPath, detailSequence } from './address.js'
import { draftLocked, quotedDraft } from '../ui/quote.js'
import { toolOutcome } from '../../src/task-feedback-outcome.ts'
import { featureView } from '../ui/boundary.js'
import { localeCode, text, zh } from '../ui/locale.js'
import { AgentMessage, detailRecord } from './messages.js'
import { useDetailSearch } from './detail-search.js'
import React, { useMemo, useRef, useState, useSyncExternalStore, useLayoutEffect, useEffect } from '../ui/react.js'
import { TaskMemoryPanel, agentExecutionStatus, agentSessionState, buildAgentView } from './agents.js'
import { ActionButton, Glyph, IconRefreshOutline16 } from '../ui/controls.js'
import { MemoryActivity } from './memory.js'
import { FeedbackTools, feedbackToolSummary } from './feedback.js'
import { conversationQuestions, questionAtPosition, QuestionNavigation } from './questions.js'

// The host journal owns decoding, cursor validation and reconnects. This view
// keeps a bounded display window and never stages or sends to another session.
function createAgentInspector(createStream, address, readPage, initial, t = key => zh[key] || key) {
  let snapshot = { status: 'loading', items: [], hasMore: false, earlier: false, truncated: false, projections: {}, firstSeq: 0, cursor: -1, ...initial,
    conversationLoading: !initial || initial.status === 'loading', conversationError: initial?.conversationError || '' }
  let cursor = snapshot.cursor
  let disposed = false, paging = false, stream
  const listeners = new Set()
  const publish = patch => {
    if (disposed) return
    if (patch.cursor !== undefined) cursor = patch.cursor
    const next = { ...snapshot, cursor, ...patch }
    const status = next.conversationLoading ? 'loading' : paging ? 'paging'
      : next.conversationError === 'detail.loadError' || next.historyRetry ? 'error' : 'ready'
    snapshot = { ...next, status }
    listeners.forEach(listener => listener())
  }
  const itemsOf = entries => entries.map(entry => detailRecord(entry, t)).filter(item => item.kind !== 'skip' && (item.text || item.callId))
  stream = createStream(agentDetailTarget(address), {
    publish: change => {
      if (disposed) return
      if (change.type === 'replace') {
        const live = { conversationLoading: false, conversationError: '', projections: change.page.projections?.values || {} }
        if (snapshot.earlier) {
          publish(live)
          return
        }
        const fresh = itemsOf(change.entries)
        const sequences = new Set(fresh.map(item => item.seq))
        const overlaps = snapshot.items.some(item => sequences.has(item.seq))
        // A resumed tail page can start later than the user's reading window.
        // Immutable journal records can be merged without moving that window.
        const items = overlaps ? [...new Map([...snapshot.items, ...fresh].map(item => [item.seq, item])).values()].sort((a, b) => a.seq - b.seq) : fresh
        publish({ ...live, items: items.slice(-200), hasMore: (overlaps ? snapshot.hasMore : change.hasMore) || items.length > 200, earlier: false, truncated: items.length > 200,
          firstSeq: items.length > 200 ? items.at(-200).seq : overlaps ? snapshot.firstSeq : change.entries[0]?.event.seq ?? 0,
          cursor: change.entries.at(-1)?.event.seq ?? -1 })
      } else if (change.type === 'append' && !snapshot.earlier) {
        const item = detailRecord(change.entry, t)
        cursor = change.entry.event.seq
        if (item.kind !== 'skip' && (item.text || item.callId)) {
          const items = [...snapshot.items, item]
          publish({ items: items.slice(-200), cursor, truncated: snapshot.truncated || items.length > 200,
            firstSeq: items.length > 200 ? items.at(-200).seq : snapshot.firstSeq, hasMore: snapshot.hasMore || items.length > 200 })
        }
      }
    },
    carrierFailed: () => publish({ conversationError: 'detail.connection' }),
    failed: () => publish({ conversationLoading: false, conversationError: 'detail.loadError' }),
  })
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    start: () => { stream.open({ maxMessages: 40 }).catch(() => publish({ conversationLoading: false, conversationError: 'detail.loadError' })) },
    searchBefore: async (query, beforeSeq, signal, find) => {
      const throughSeq = cursor
      for (let page = 0; page < 8; page++) {
        const result = await readPage({ address: agentDetailTarget(address), throughSeq, beforeSeq, maxMessages: 40 }, signal)
        signal.throwIfAborted()
        if (!result.ok) throw new Error('History unavailable')
        const { records, hasMore } = result.value
        const first = records[0]?.event.seq
        const matches = find(itemsOf(records.filter(row => row.event.seq < beforeSeq)), query)
        const done = !hasMore || !(first < beforeSeq)
        if (matches.length || done) return { matches: matches.slice(-30), limited: matches.length > 30, cursor: first, done }
        beforeSeq = first
      }
      return { cursor: beforeSeq, done: false }
    },
    older: async seq => {
      if (disposed || paging || !snapshot.hasMore && !snapshot.historyRetry) return
      paging = true
      const boundary = snapshot.historyRetry || { throughSeq: cursor,
        beforeSeq: seq === undefined ? snapshot.firstSeq : Math.min(snapshot.firstSeq, seq + 1) }
      publish({ historyRetry: undefined })
      let page
      try {
        const result = await readPage({ address: agentDetailTarget(address), ...boundary, maxMessages: 40 }, stream.signal)
        if (!result.ok) throw new Error('History unavailable')
        const items = itemsOf(result.value.records), visible = items.slice(-200)
        page = { items: visible, earlier: true, cursor: boundary.throughSeq, truncated: items.length > 200,
          firstSeq: items.length > 200 ? visible[0].seq : result.value.records[0]?.event.seq ?? 0,
          hasMore: result.value.hasMore || items.length > 200 }
      } catch { page = { historyRetry: boundary } }
      paging = false
      publish(page)
    },
    dispose: () => { disposed = true; listeners.clear(); void stream.dispose() },
  }
}

// 只归并展示；调用身份包含步骤及 PTC 父调用，返回记录仍完整保留。
function workbenchConversationRows(records) {
  const rows = [], calls = new Map(), roots = new Map()
  for (const record of records) {
    const event = record.entry?.event, data = event?.data
    if (!['tool/call', 'tool/result', 'tool/ptc-dispatch-start', 'tool/ptc-dispatch'].includes(event?.type)) {
      rows.push({ kind: 'message', key: record.seq, record }); continue
    }
    let group = rows.at(-1)
    if (group?.kind !== 'tools') { group = { kind: 'tools', key: `tools:${record.seq}`, items: [], calls: [] }; rows.push(group) }
    group.items.push(record)
    // PTC 没有轮次和步骤字段，根调用的记录序号能区分重复使用的父子调用 ID。
    if (event.type === 'tool/call') roots.set(data.callId, record.seq)
    const root = roots.get(data.rootCallId ?? data.parentCallId) ?? data.rootCallId
    const track = (callId, result, envelope = data) => {
      const key = JSON.stringify([data.turn, data.step, root, data.parentCallId, callId ?? record.seq])
      const previous = calls.get(key)
      const tool = previous?.tool ?? data.name
      const call = previous ?? { tool: tool || 'tool', status: 'running' }
      if (!previous) { calls.set(key, call); group.calls.push(call) }
      if (!result || call.status !== 'running') return
      // 历史页可能从结果开始，缺少工具名时不能根据输出推断命令状态。
      if (!tool && !result.isError) { call.status = 'returned'; return }
      const last = event.type === 'tool/result' ? result.content?.findLast(block => block.type === 'text') : result.content?.at(-1)
      call.status = toolOutcome(call.tool, { callId, isError: result.isError === true, errorCode: envelope.error?.code,
        meta: envelope.meta ?? {}, output: last?.type === 'text' ? last.text : undefined }).status
    }
    if (event.type === 'tool/call') { track(data.callId); continue }
    if (event.type === 'tool/ptc-dispatch-start') { track(data.subCallId); continue }
    if (event.type === 'tool/ptc-dispatch') { track(data.subCallId, data); continue }
    const results = data.message?.role === 'tool' ? [data.message] : (data.message?.content || []).filter(block => block.type === 'tool-result')
    // 批量返回时，不能把事件上的退出码或取消原因套用到每个工具。
    for (const result of results) track(result.toolCallId, result, results.length === 1 ? data : result)
  }
  return rows.map(row => row.kind === 'tools' ? { kind: row.kind, key: row.key, items: row.items, tools: feedbackToolSummary(row.calls) } : row)
}

function useParentQuote(target, sessionId, useInput, inputActions, t) {
  const input = useInput(value => value)
  const [notice, setNotice] = useState(null)
  const child = target.childSessionId
  if (!input || !inputActions?.setDraft || !child || target.parentSessionId !== sessionId) return {}
  const locked = draftLocked(input)
  const quote = {
    id: 'quote', label: text(t, 'review.quote'), disabled: locked,
    title: text(t, locked ? 'review.locked' : 'review.hint'),
    run: reply => {
      if (locked) return
      const draft = quotedDraft(input.draft, '', child, text(t, 'review.source'), reply)
      if (!draft) { setNotice({ child, key: 'review.long' }); return }
      try { inputActions.setDraft(draft); setNotice({ child, key: 'review.quoted' }) }
      catch { setNotice({ child, key: 'review.quoteError' }) }
    },
  }
  return { quote, quoteNotice: notice?.child === child && notice.key }
}

const noWorkbench = () => undefined
const noSubscription = () => () => {}

function AgentDetail({ workbenchState, useInput = () => undefined, inputActions, useTabInfo, useSessions, useSessionStatus, sessionId, createInspector, detailStates, openMemory, compact = false, historyTarget, fileMentions, replyActions, t = key => zh[key] || key }) {
  const { tab } = useTabInfo()
  const catalog = useSessions(s => s)
  const statuses = useSessionStatus ? useSessionStatus(s => s) : undefined
  const target = agentDetailTarget(tab.contentId), id = target.childSessionId || target.sessionId
  const { quote, quoteNotice } = useParentQuote(target, sessionId, useInput, inputActions, t)
  const selected = id || sessionId
  const state = useMemo(() => agentSessionState(catalog, selected, statuses), [catalog, selected, statuses])
  const saved = useMemo(() => {
    if (!detailStates.has(tab.signal)) detailStates.set(tab.signal, { top: 0, following: true, open: new Set(), snapshot: undefined })
    return detailStates.get(tab.signal)
  }, [detailStates, tab.signal])
  const log = useRef(null), scrollFrame = useRef(0)
  const restored = useRef(false)
  const requested = compact ? undefined : detailSequence(tab.contentId)
  const [missing, setMissing] = useState(false)
  const previous = useRef(saved.snapshot)
  const [unread, setUnread] = useState(saved.unread || false)
  const markUnread = value => { saved.unread = value; setUnread(value) }
  const [revision, setRevision] = useState(0)
  const [away, setAway] = useState(!saved.following), [question, setQuestion] = useState('')
  const inspector = useMemo(() => createInspector(tab.contentId, saved.snapshot), [createInspector, tab.contentId, tab.visible, revision])
  const snapshot = useSyncExternalStore(inspector.subscribe, inspector.getSnapshot, inspector.getSnapshot)
  const loading = snapshot.status === 'loading', readingHistory = snapshot.status === 'paging'
  const historyFailed = Boolean(snapshot.historyRetry)
  const conversationFailed = snapshot.conversationError === 'detail.loadError'
  const rows = useMemo(() => compact ? workbenchConversationRows(snapshot.items) : snapshot.items.map(record => ({ kind: 'message', key: record.seq, record })), [snapshot.items, compact])
  const questions = useMemo(() => conversationQuestions(snapshot.items), [snapshot.items])
  const jump = (seq, questionSeq) => {
    const element = log.current, target = element?.querySelector(`[data-message-seq="${seq}"]`)
    if (!target) return
    const folded = target.querySelector(compact ? '.sc-wb-question' : 'details')
    if (folded) { saved.open.add(seq); folded.open = true }
    saved.following = false
    element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - 8
    saved.navigation = { seq, question: questionSeq }
    target.focus({ preventScroll: true }); trackPosition()
  }
  function trackPosition(updateQuestion = true) {
    const element = log.current
    if (!element) return
    saved.top = element.scrollTop
    saved.following = !snapshot.earlier && element.scrollHeight - element.clientHeight - element.scrollTop < 32
    if (saved.following) markUnread(false)
    if (compact) {
      setAway(!saved.following)
      if (updateQuestion) setQuestion(String(questionAtPosition(element, questions, saved.navigation) ?? ''))
    }
  }
  function handleScroll() {
    trackPosition(false)
    if (compact && !scrollFrame.current) scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0
      if (log.current) setQuestion(String(questionAtPosition(log.current, questions, saved.navigation) ?? ''))
    })
  }
  const latest = () => {
    if (loading) return
    saved.snapshot = undefined; saved.following = true; saved.top = 0
    saved.requested = requested; setMissing(false)
    saved.navigation = undefined
    restored.current = false; previous.current = undefined; markUnread(false)
    setRevision(value => value + 1)
  }
  const refreshConversation = () => {
    if (loading) return
    saved.snapshot = { ...snapshot, status: 'loading', conversationError: '' }
    setRevision(value => value + 1)
  }
  useLayoutEffect(() => {
    const element = log.current
    if (!element || !tab.visible || snapshot.status === 'loading') return
    if (!restored.current) {
      element.scrollTop = saved.following && !snapshot.earlier ? element.scrollHeight : saved.top
      restored.current = true
    } else if (snapshot.items !== previous.current?.items) {
      if (snapshot.earlier && snapshot.firstSeq !== previous.current?.firstSeq) {
        element.scrollTop = 0; saved.following = false
      } else if (saved.following && !snapshot.earlier) element.scrollTop = element.scrollHeight
      else if (snapshot.items.at(-1)?.seq > (previous.current?.items.at(-1)?.seq ?? -1)) markUnread(true)
    }
    saved.top = element.scrollTop; saved.snapshot = snapshot; previous.current = snapshot
    const visible = new Set(snapshot.items.map(item => item.seq))
    for (const row of rows) visible.add(row.key)
    for (const key of saved.open) if (key !== 'usage' && !visible.has(key)) saved.open.delete(key)
    if (compact) trackPosition()
    if (requested !== undefined && saved.requested !== requested && snapshot.historyRetry) {
      saved.following = false
      saved.top = element.scrollTop = 0
    }
    if (requested !== undefined && saved.requested !== requested && snapshot.status === 'ready') {
      if (visible.has(requested)) {
        jump(requested)
        saved.requested = requested
      } else if (!snapshot.earlier && snapshot.hasMore && requested < snapshot.firstSeq) {
        void inspector.older(requested)
      } else {
        saved.requested = requested
        saved.following = false
        saved.top = element.scrollTop = 0
        setMissing(true)
      }
    }
    return () => { cancelAnimationFrame(scrollFrame.current); scrollFrame.current = 0 }
  }, [snapshot, saved, compact, rows, tab.visible, requested, inspector])
  useEffect(() => {
    if (tab.visible) inspector.start()
    return () => inspector.dispose()
  }, [inspector, tab.visible])
  const view = useMemo(() => buildAgentView(state), [state.byId, state.subagentsByParent, state.current, state.currentAddress]), node = view.nodes.get(id)
  const path = agentPath(view, id)
  const projections = { ...snapshot.projections, ...state.byId[id]?.projectionValues }
  const totals = projections.superAgentUsage?.totals || projections.tokenUsage
  const input = totals ? (totals.uncachedInputTokens || 0) + (totals.cacheReadTokens || 0) + (totals.cacheWriteTokens || 0) : 0
  const format = value => value === undefined ? text(t, 'detail.unavailable') : value.toLocaleString(localeCode(t))
  const tasks = projections.superCodeTasks
  const workspace = !compact && sessionId === id ? workbenchState : undefined
  const workbench = useSyncExternalStore(workspace?.subscribe ?? noSubscription, workspace?.snapshot ?? noWorkbench, noWorkbench)
  const openSource = workbench?.ui?.openSource
  const source = useMemo(() => node?.cwd && openSource
    ? { cwd: node.cwd, open: target => openSource(id, target) } : undefined, [id, node?.cwd, openSource])
  const search = useDetailSearch(snapshot.items, log, saved, t, inspector, snapshot)
  const toolNames = new Map()
  const renderMessage = record => {
    const data = record.entry?.event?.data
    const key = JSON.stringify([data?.turn, data?.step, record.parentCallId, record.callId])
    if (record.toolName && record.callId) toolNames.set(key, record.toolName)
    return React.createElement(AgentMessage, { key: record.seq, record, saved, t, compact, source,
      hit: search.hit?.seq === record.seq ? search.hit : undefined,
      replyActions: !compact && quote && record.entry?.event?.type === 'assistant/message' ? [quote] : replyActions, fileMentions: fileMentions?.get(record.seq), toolName: toolNames.get(key) })
  }
  const task = tasks?.current?.kind === 'task' ? tasks.current : undefined
  const title = node?.title || node?.displayTitle || text(t, 'detail.title')
  const metrics = [
    [text(t, 'detail.input'), totals ? input : undefined], [text(t, 'detail.output'), totals?.outputTokens],
    [text(t, 'detail.cacheRead'), totals?.cacheReadTokens], [text(t, 'detail.cacheWrite'), totals?.cacheWriteTokens],
  ]
  return React.createElement('section', { className: 'dsh-super-code-detail', 'data-agent-detail': id, onKeyDown: compact ? undefined : search.onKeyDown },
    quoteNotice && React.createElement('div', { role: 'status', className: 'sc-action-result' }, text(t, quoteNotice)),
    React.createElement('header', { className: 'dsh-super-code-detail-header' },
      path.length > 1 && React.createElement('nav', { 'aria-label': text(t, 'detail.path'), title: path.map(part => part.title).join(' / ') },
        path.slice(0, -1).map((part, index) => React.createElement('span', { key: part.id }, index > 0 ? ' / ' : '', part.title))),
      React.createElement('div', { className: 'dsh-super-code-detail-heading' },
        React.createElement('h2', { title }, title),
        React.createElement('span', { className: 'dsh-super-code-detail-status', 'data-tone': agentExecutionStatus(node, id === view.root, t).tone }, agentExecutionStatus(node, id === view.root, t).label),
        !compact && search.trigger,
        React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-icon-button', title: text(t, 'detail.refresh'), 'aria-label': text(t, 'detail.refresh'), 'aria-busy': loading, 'aria-disabled': loading, 'data-action-refresh': '', onClick: refreshConversation }, React.createElement(IconRefreshOutline16))),
      React.createElement('details', { className: 'dsh-super-code-usage-details', open: saved.open.has('usage'), onToggle: event => {
        if (event.target !== event.currentTarget) return
        if (event.currentTarget.open) saved.open.add('usage'); else saved.open.delete('usage')
      } },
        React.createElement('summary', null,
          React.createElement('span', { className: 'dsh-super-code-detail-summary' },
            React.createElement('span', { title: text(t, 'detail.total') }, React.createElement('span', null, 'Token'), React.createElement('strong', null, format(totals ? input + (totals.outputTokens || 0) : undefined))),
            React.createElement('span', { title: text(t, 'detail.hitRate') }, React.createElement('span', null, text(t, 'detail.cache')), React.createElement('strong', null, totals ? (input ? Math.round((totals.cacheReadTokens || 0) / input * 100) : 0) + '%' : text(t, 'detail.unavailable')))),
          React.createElement('span', { className: 'dsh-super-code-detail-info-toggle' }, text(t, 'detail.info'), React.createElement(Glyph, { type: 'chevron' }))),
        React.createElement('div', { className: 'dsh-super-code-detail-info' },
          React.createElement('dl', { className: 'dsh-super-code-detail-metrics' }, metrics.map(([label, value]) => React.createElement('div', { key: label }, React.createElement('dt', null, label), React.createElement('dd', null, format(value))))),
          id !== view.root && task?.goal && task.goal !== title && React.createElement('p', { className: 'dsh-super-code-detail-task' }, task.goal),
          id === view.root && React.createElement(TaskMemoryPanel, { state: tasks, t }),
          featureView(MemoryActivity, { usage: projections.superCodeMemoryUsage, sessionId: id, openMemory, t })))),
    !compact && search.bar,
    compact && React.createElement(QuestionNavigation, { questions, selected: question, jump, t, target: historyTarget,
      label: historyTarget ? text(t, 'workbench.conversationHistory') : undefined }),
    React.createElement('div', { ref: log, className: 'dsh-super-code-detail-log', 'aria-label': text(t, 'tree.title'), tabIndex: -1, onScroll: handleScroll },
      snapshot.conversationError && React.createElement('p', { role: 'alert' }, text(t, snapshot.conversationError)),
      historyFailed && React.createElement('p', { role: 'alert' }, text(t, 'detail.historyError')),
      missing && React.createElement('p', { role: 'status' }, text(t, 'detail.noRecord')),
      React.createElement('div', { role: 'status', className: loading ? 'dsh-super-code-detail-read-state' : 'sc-action-announcement' },
        loading ? React.createElement('span', { className: tab.visible ? 'sc-action-wait' : undefined }, text(t, 'detail.reading'))
          : readingHistory ? text(t, 'detail.readingHistory') : ''),
      conversationFailed && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-detail-retry sc-action-result', onClick: () => { log.current?.focus({ preventScroll: true }); refreshConversation() } }, text(t, 'detail.retryConversation')),
      (snapshot.hasMore || historyFailed || readingHistory) && React.createElement(ActionButton, {
        type: 'button', className: historyFailed ? 'dsh-super-code-detail-retry' : undefined,
        'aria-busy': readingHistory, 'aria-disabled': loading || readingHistory,
        onClick: () => { if (!loading && !readingHistory) void inspector.older() },
      }, readingHistory ? React.createElement('span', { className: tab.visible ? 'sc-action-wait' : undefined }, text(t, 'detail.read'))
        : text(t, historyFailed ? 'detail.retryHistory' : 'detail.older')),
      (snapshot.earlier || snapshot.truncated) && React.createElement(ActionButton, { type: 'button', onClick: latest }, text(t, 'detail.latest')),
      snapshot.status === 'ready' && !snapshot.items.length && React.createElement('p', null, text(t, 'detail.empty')),
      rows.map(row => row.kind === 'message' ? renderMessage(row.record) : React.createElement('details', { key: row.key, className: 'sc-wb-tool-group', open: saved.open.has(row.key), onToggle: event => {
        if (event.target !== event.currentTarget) return
        if (event.currentTarget.open) saved.open.add(row.key); else saved.open.delete(row.key)
      } }, React.createElement('summary', null, React.createElement(Glyph, { type: 'chevron' }),
        row.tools.length ? React.createElement(FeedbackTools, { tools: row.tools, t, inline: true }) : text(t, 'detail.toolResult')),
        React.createElement('div', null, row.items.map(renderMessage))))),
    (unread || compact && (away || snapshot.earlier)) && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-new-content', onClick: () => {
      if (compact && snapshot.earlier) { latest(); return }
      saved.following = true; log.current.scrollTop = log.current.scrollHeight; markUnread(false); setAway(false)
    } }, text(t, unread ? 'detail.new' : 'workbench.bottom')))
}

export { AgentDetail, createAgentInspector, workbenchConversationRows }
