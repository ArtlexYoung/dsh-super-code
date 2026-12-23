import { selectedQuoteText } from '../ui/quote.js'
import { isToolCancellation } from '../../src/task-feedback-outcome.ts'
import { localeCode, text, zh } from '../ui/locale.js'
import React, { useState, useMemo } from '../ui/react.js'
import { ActionButton, Glyph, icons } from '../ui/controls.js'

const normalizedRecords = new WeakMap()

function AgentMessage({ record, saved, t, source, toolName, hit, compact = false, fileMentions, replyActions = [] }) {
  const [emptySelection, setEmptySelection] = useState(false)
  const [revealed, setRevealed] = useState(() => saved.open.has(record.seq))
  const item = useMemo(() => record.entry ? presentDetail(normalizedRecords.get(record) || normalizeDetail(record.entry), t) : record, [record, t])
  const eventType = record.entry?.event?.type
  const kind = eventType === 'user/message' ? 'user' : eventType === 'assistant/message' ? 'agent'
    : ['user', 'agent', 'tool', 'context', 'error'].includes(item.kind) ? item.kind : 'context'
  const time = new Date(item.time).toLocaleTimeString(localeCode(t), { hour12: false })
  const label = React.createElement('div', { className: 'dsh-super-code-detail-entry-label' },
    React.createElement('span', null, compact && kind === 'user' ? text(t, 'workbench.question') : compact && kind === 'agent' && !record.entry?.event?.data?.interrupted ? text(t, 'workbench.reply') : item.label, toolName && !item.toolName ? ' · ' + toolName : ''), React.createElement('time', { dateTime: new Date(item.time).toISOString() }, time))
  const body = (!item.collapsed || item.format === 'markdown' || revealed || saved.open.has(item.seq)) && React.createElement(React.Fragment, null,
    !compact && item.format === 'code' && React.createElement(FailureLocation, { value: item.text, source, t }),
    React.createElement(DetailText, { text: item.text, format: item.format, fileMentions, t }),
    kind === 'agent' && replyActions.length > 0 && item.text.trim() && React.createElement('div', { className: 'sc-wb-reply-actions' }, replyActions.map(action => React.createElement(ActionButton, {
      key: action.id, type: 'button', className: 'sc-wb-reply-action', disabled: action.disabled, title: action.title,
      onPointerDown: event => event.preventDefault(),
      onClick: event => {
        const content = event.currentTarget.closest('.dsh-super-code-detail-message').querySelector('.dsh-super-code-detail-content')
        const selected = selectedQuoteText(content, item.text)
        setEmptySelection(!selected)
        if (selected) action.run({ seq: item.seq, text: selected })
      },
    }, action.label))),
    emptySelection && React.createElement('small', { role: 'alert' }, text(t, 'detail.selectText')))
  return React.createElement('article', { className: 'dsh-super-code-detail-entry ' + kind, 'data-event-type': eventType, 'data-message-seq': item.seq, tabIndex: -1 },
    React.createElement('span', { className: 'dsh-super-code-detail-avatar', 'aria-hidden': true }, React.createElement(Glyph, { type: kind })),
    React.createElement('div', { className: 'dsh-super-code-detail-message' },
      hit && React.createElement('div', { className: 'sc-detail-match' }, hit.before, React.createElement('mark', null, hit.match), hit.after),
      messageContent({ item, kind, compact, saved, label, body, t, setRevealed })))
}

function messageContent({ item, kind, compact, saved, label, body, t, setRevealed }) {
  const question = compact && kind === 'user' && (item.text.length > 280 || item.text.split('\n').length > 6)
  if (!question && !item.collapsed) return React.createElement(React.Fragment, null, label, body)
  const preview = question ? item.text.replace(/\s+/g, ' ').trim() : ''
  return React.createElement('details', { className: question ? 'sc-wb-question' : undefined, open: saved.open.has(item.seq), onToggle: event => {
    if (event.target !== event.currentTarget) return
    if (event.currentTarget.open) { saved.open.add(item.seq); setRevealed(true) }
    else saved.open.delete(item.seq)
  } },
    React.createElement('summary', null, label,
      question && React.createElement(React.Fragment, null,
        React.createElement('span', { className: 'sc-wb-question-preview' }, preview.slice(0, 160), preview.length > 160 ? '…' : ''),
        React.createElement('span', { className: 'sc-wb-question-toggle' },
          React.createElement('span', { className: 'sc-wb-question-expand' }, text(t, 'workbench.expandQuestion')),
          React.createElement('span', { className: 'sc-wb-question-collapse' }, text(t, 'workbench.collapseQuestion')))),
      React.createElement(Glyph, { type: 'chevron' })), body)
}

function contentText(blocks, t) {
  return (blocks || []).map(block => {
    if (block.type === 'text' && typeof block.text === 'string') return block.text
    if (block.type === 'image') return text(t, 'image')
    return ''
  }).filter(Boolean).join('\n\n')
}

function detailRecord(entry, t = key => zh[key] || key) {
  const normalized = normalizeDetail(entry), item = presentDetail(normalized, t)
  normalizedRecords.set(item, normalized)
  return item
}

function presentDetail(record, t) {
  if (record.kind === 'skip') return record
  const { labelKey, textKey, content, ...item } = record
  return { ...item, label: text(t, labelKey) + (item.toolName ? ' · ' + item.toolName : ''),
    text: content === undefined ? textKey ? text(t, textKey) : item.text : contentText(content, t) }
}

function normalizeDetail(entry) {
  const event = entry.event, data = event?.data
  if (!data) return { kind: 'skip' }
  const base = { seq: event.seq, time: event.time, entry }
  if (event.type === 'user/message') {
    if (data.source?.kind !== 'user') return { kind: 'skip' }
    return { ...base, kind: 'message', format: 'text', labelKey: 'detail.task', content: data.content || [] }
  }
  if (event.type === 'assistant/message') return { ...base, kind: 'message', format: 'markdown', labelKey: data.interrupted ? 'detail.interrupted' : 'detail.agent', content: data.message?.content || [] }
  const nestedCall = event.type === 'tool/ptc-dispatch-start'
  if ((event.type === 'tool/call' || nestedCall) && typeof data.name === 'string' && data.name) {
    // Native arguments are raw JSON; PTC arguments are already decoded values.
    let value = !nestedCall && typeof data.arguments === 'string' ? data.arguments
      : JSON.stringify(data.arguments === undefined ? {} : data.arguments)
    try { value = JSON.stringify(JSON.parse(value), null, 2) } catch { /* Incomplete arguments remain readable. */ }
    return { ...base, kind: 'tool', format: 'json', collapsed: true, toolName: data.name,
      callId: nestedCall ? data.subCallId : data.callId, ...(nestedCall ? { parentCallId: data.parentCallId } : {}),
      labelKey: 'detail.toolCall', text: value }
  }
  if (event.type === 'tool/ptc-dispatch' && typeof data.name === 'string' && data.name) {
    const cancelled = data.isError && isToolCancellation(data.error?.code)
    return { ...base, kind: data.isError && !cancelled ? 'error' : 'tool', format: 'code', collapsed: true,
      callId: data.subCallId, parentCallId: data.parentCallId, toolName: data.name,
      labelKey: cancelled ? 'feedback.activity.interrupted' : data.isError ? 'detail.toolError' : 'detail.toolResult',
      content: data.content || [] }
  }
  if (event.type === 'tool/result') {
    const blocks = (data.message?.content || []).filter(block => block.type === 'tool-result')
    // Harness journals use both direct tool messages (v4) and nested results.
    const direct = data.message?.role === 'tool'
    if (!blocks.length && !direct) return { kind: 'skip' }
    const failed = direct ? data.message.isError : blocks.some(block => block.isError)
    const cancelled = failed && (direct || blocks.length === 1) && isToolCancellation(data.error?.code)
    return { ...base, kind: failed && !cancelled ? 'error' : 'tool', format: 'code', collapsed: true,
      callId: direct ? data.message.toolCallId : blocks[0]?.toolCallId,
      labelKey: cancelled ? 'feedback.activity.interrupted' : failed ? 'detail.toolError' : 'detail.toolResult',
      content: (direct ? data.message.content : blocks.flatMap(block => block.content || [])) || [] }
  }
  if (event.type === 'turn/end' && ['error', 'max-tokens'].includes(data.reason?.kind)) {
    const failure = data.reason.error
    // Match the host's AUTH handling: provider diagnostics can echo credentials.
    const textKey = data.reason.kind === 'max-tokens' ? 'detail.maxTokens' : failure?.code === 'AUTH' ? 'detail.authError'
      : typeof failure?.message === 'string' && failure.message ? undefined : 'detail.incomplete'
    return { ...base, kind: 'error', format: 'text', labelKey: 'detail.error', textKey, text: textKey ? undefined : failure.message }
  }
  if (event.type === 'turn/error') return { ...base, kind: 'error', format: 'text', labelKey: 'detail.error', textKey: data.message ? undefined : 'detail.incomplete', text: data.message }
  return { kind: 'skip' }
}

// Only show project-local locations from an explicit failure, never execute text from the log.
function failureLocation(value, cwd) {
  const excerpt = value.slice(-64000).replace(/\x1b\[[0-9;]*m/g, '')
  const failure = /^(?:[ \t]*(?:FAIL\b|FAILED\b|ERROR\b|AssertionError\b|Traceback \(|[✖×❌])|.*?(?::\d+:\d+|\(\d+,\d+\))[ \t:]+error\b)/im.exec(excerpt)
  if (!failure) return
  const root = cwd ? cwd.replaceAll('\\', '/').replace(/\/$/, '') + '/' : ''
  const windows = /^[a-z]:\/|^\/\//i.test(root)
  const lines = excerpt.slice(failure.index, failure.index + 4000).split(/\n[ \t]*\n|\n[ \t]*(?:FAIL(?:ED)?\b|[✖×❌])/i, 1)[0]
  const locations = /(?:^|[\s("'=])(?:file:\/\/)?((?:[A-Za-z]:)?[^\s"'():<>]+?\.[a-z0-9]{1,12})(?::|", line |[(])(\d{1,8})(?=[:,)\s]|$)/gim
  const result = { message: lines.trim().split('\n', 1)[0].slice(0, 150), excerpt: lines.trim() }
  for (const match of lines.matchAll(locations)) {
    let file = match[1].replaceAll('\\', '/')
    const line = Number(match[2])
    if (!cwd || !line) continue
    if (windows && /^\/[a-z]:\//i.test(file)) file = file.slice(1)
    if ((windows ? file.toLowerCase().startsWith(root.toLowerCase()) : file.startsWith(root))) file = file.slice(root.length)
    file = file.replace(/^\.\//, '')
    if (!file || /[:\x00-\x1f]|(?:^|\/)(?:\.{1,2}|node_modules|\.git|)(?:\/|$)/.test(file)) continue
    return { ...result, file, line }
  }
  return result
}

// Return argv only. Never pass text from a log to a shell.
export function retryArguments(excerpt) {
  const relative = file => file && !/^[-/]/.test(file) && !file.split('/').some(part => !part || part === '..' || part === '.') && /^[\p{L}\p{N}_./ -]+$/u.test(file)
  const pytest = /^FAILED\s+(.+?\.py)((?:::[\p{L}\p{N}_]+)+(?:\[[^\r\n\x00-\x1f\]]+\])?)(?: - |$)/u.exec(excerpt.split('\n')[0].trim())
  if (pytest && relative(pytest[1])) return ['pytest', pytest[1] + pytest[2]]
  const jest = /^FAIL\s+([^\n]+?\.[cm]?[jt]sx?)[ \t]*$/m.exec(excerpt)
  const names = [...excerpt.matchAll(/^[ \t]*●[ \t]+(.+)$/gm)]
  if (!relative(jest?.[1]) || names.length !== 1 || /[\x00-\x1f]/.test(names[0][1])) return
  const name = names[0][1].trim().split(' › ').join(' ')
  if (name && name !== 'Test suite failed to run') return ['jest', '--runTestsByPath', jest[1], '--testNamePattern', '^' + name.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&') + '$']
}

function failureGroups(value, cwd) {
  const log = value.slice(-64000).replace(/\x1b\[[0-9;]*m/g, '')
  const starts = /^(?:[ \t]*(?:FAIL(?:ED)?\b|ERROR\b|AssertionError\b|Traceback \(|[✖×❌])|[^\n]*?(?::\d+:\d+|\(\d+,\d+\))[ \t:]+error\b)/gim
  const seen = new Set(), rows = []
  let from, partial = value.length > 64000
  function append(to) {
    if (from === undefined) return
    const where = failureLocation(log.slice(from, to), cwd)
    if (!where) return
    where.retry = retryArguments(log.slice(from, to))
    const key = JSON.stringify([where.message, where.file, where.line])
    if (!seen.has(key)) { seen.add(key); rows.push({ ...where, key }) }
  }
  for (const match of log.matchAll(starts)) {
    append(match.index)
    if (rows.length >= 30) return { rows, partial: true }
    from = match.index
  }
  append(log.length)
  return { rows, partial }
}

function FailureLocation({ value, source, t }) {
  const { rows, partial } = useMemo(() => failureGroups(value, source?.cwd), [value, source?.cwd])
  if (!rows.length) return null
  return React.createElement(React.Fragment, null,
    rows.map(where => React.createElement(FailureRow, { key: where.key, where, source, t, show: rows.length > 1 || value.length > 12000 })),
    partial && React.createElement('small', null, text(t, 'failure.partial')))
}

function FailureRow({ where, source, t, show }) {
  const [error, setError] = useState(false)
  if (!where.file && !show && !where.retry) return null
  return React.createElement('div', { className: 'sc-failure-location' },
    show && (where.message === where.excerpt ? React.createElement('span', null, where.message)
      : React.createElement('details', null, React.createElement('summary', null, where.message),
        React.createElement('pre', { className: 'dsh-super-code-detail-plain' }, where.excerpt))),
    where.retry && React.createElement('details', null, React.createElement('summary', null, text(t, 'failure.rerun')),
      React.createElement('pre', null, JSON.stringify(where.retry, null, 2))),
    where.file && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', onClick: () => {
      try { setError(!source.open({ file: where.file, line: where.line - 1 })) }
      catch { setError(true) }
    } }, where.file + ':' + where.line),
    error && React.createElement('span', { role: 'alert' }, text(t, 'feedback.openError')))
}

function DetailText({ text: value, format = 'text', fileMentions, t = key => zh[key] || key }) {
  const [full, setFull] = useState(false)
  const copyLabel = text(t, 'detail.copy'), copiedLabel = text(t, 'detail.copied'), footnotes = text(t, 'detail.footnotes')
  const labels = useMemo(() => ({ code: { copyLabel, copiedLabel }, footnotes }), [copyLabel, copiedLabel, footnotes])
  const content = full ? value : value.slice(0, 12000)
  return React.createElement(React.Fragment, null,
    React.createElement('div', { className: 'dsh-super-code-detail-content' },
      format === 'markdown' ? React.createElement(icons.MarkdownText, { text: content, labels, fileMentions })
        : format === 'json' || format === 'code' ? React.createElement(icons.CodeBlock, { code: content,
          lang: format === 'json' ? 'json' : 'text', copyLabel, copiedLabel })
        : React.createElement('pre', { className: 'dsh-super-code-detail-plain' }, content)),
    !full && value.length > 12000 && React.createElement(ActionButton, { type: 'button', onClick: () => setFull(true) }, text(t, 'detail.open')))
}

const MessageRow = React.memo?.(AgentMessage) ?? AgentMessage

export { MessageRow as AgentMessage, detailRecord }
