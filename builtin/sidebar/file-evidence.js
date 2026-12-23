import React, { useEffect, useState } from '../ui/react.js'
import { recordedToolResult } from '../../src/dsh/adapters/host-messages.ts'
import { text } from '../ui/locale.js'
import { ActionButton } from '../ui/controls.js'

function localPath(path, cwd) {
  const windows = /^(?:[a-z]:|\\\\)/i.test(cwd)
  const normalize = value => windows ? value.replaceAll('\\', '/').toLowerCase() : value
  const value = normalize(path), root = normalize(cwd).replace(/\/$/, '') + '/'
  if (value.startsWith(root)) return value.slice(root.length)
  if (!/^(?:[a-z]:|\/)/i.test(value)) return value.replace(/^\.\//, '')
}

// Retain individual tool deltas. Never reconstruct missing edits from the current disk.
export async function readTurnEdits(read, sessionId, cwd, path, start, seq, signal) {
  let beforeSeq = seq + 1, length = 0, partial = false
  const groups = [], target = localPath(path, cwd)
  if (!target) return { groups, partial: true }
  for (let page = 0; page < 5; page++) {
    const result = await read({ address: { kind: 'session', sessionId }, throughSeq: seq, beforeSeq, maxMessages: 40 }, signal)
    if (!result.ok) throw new Error('Unavailable')
    const records = result.value.records
    for (const { event } of [...records].reverse()) {
      if (event.seq < start || event.seq >= beforeSeq || !['tool/result', 'tool/ptc-dispatch'].includes(event.type)) continue
      const diffs = event.data?.meta?.diffs
      if (!Array.isArray(diffs)) continue
      if (event.type === 'tool/result') {
        const result = recordedToolResult(event.data.message)
        if (result.kind !== 'record' || result.isError) continue
      }
      if (event.type === 'tool/ptc-dispatch' && event.data.isError !== false) continue
      const parts = []
      for (const diff of diffs) {
        if (typeof diff?.path !== 'string' || localPath(diff.path, cwd) !== target) continue
        if (diff.oldText !== null && typeof diff.oldText !== 'string' || typeof diff.newText !== 'string') { partial = true; continue }
        length += (diff.oldText?.length || 0) + diff.newText.length
        if (length > 64000) { partial = true; break }
        if (diff.oldText === diff.newText) { partial = true; continue }
        const before = diff.oldText === null ? '' : '- ' + diff.oldText.replaceAll('\n', '\n- ') + '\n'
        parts.push(before + '+ ' + diff.newText.replaceAll('\n', '\n+ '))
      }
      if (parts.length) groups.unshift('#' + event.seq + '\n' + parts.join('\n'))
    }
    const first = records[0]?.event.seq
    if (!result.value.hasMore || first <= start) return { groups, partial }
    if (!(first < beforeSeq) || length > 64000) break
    beforeSeq = first
    signal.throwIfAborted()
  }
  return { groups, partial: true }
}

function RecordedChanges({ actions, owner, path, start, seq, t }) {
  const [open, setOpen] = useState(false), [result, setResult] = useState(null)
  const { sessionId, cwd, readTurn } = actions
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setResult(null)
    readTurnEdits(readTurn, sessionId, cwd, path, start, seq, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult(value)
    }).catch(() => { if (!controller.signal.aborted) setResult(false) })
    return () => controller.abort()
  }, [sessionId, cwd, readTurn, path, start, seq, open])
  return React.createElement('details', { className: 'sc-file-evidence', onToggle: event => setOpen(event.currentTarget.open) },
    React.createElement('summary', null, text(t, 'turn.open'), owner && ' · ' + owner),
    open && React.createElement('small', null, text(t, result === null ? 'turn.wait' : !result?.groups.length ? 'turn.missing' : result.partial ? 'turn.partial' : 'turn.hint')),
    open && result?.groups?.map((item, i) => React.createElement('pre', { key: i }, item)))
}

export function turnWriters(file, actions) {
  const root = actions?.nodes?.get(actions.sessionId)
  const progress = root?.projectionValues?.superCodeFeedback?.progress
  if (!progress || !actions.cwd || !localPath(file.path, actions.cwd)) return []
  return file.sources.filter(({ node, seq }) => {
    if (node === root) return seq >= progress.seq
    const child = node.projectionValues?.superCodeFeedback?.progress
    return (node.cwd || node.projectionValues?.workingDirectory) === actions.cwd && seq >= child?.seq
      && child.startedAt >= progress.startedAt && (root.running || child.startedAt <= progress.updatedAt)
  })
}

export function FileEvidence({ file, actions, openDetail, t }) {
  const [error, setError] = useState(false)
  const writers = turnWriters(file, actions)
  if (!writers.length) return null
  return React.createElement(React.Fragment, null,
    writers.length > 1 && React.createElement('details', { className: 'sc-file-evidence' },
      React.createElement('summary', null, text(t, 'turn.joint')),
      writers.map(({ node, seq }) => React.createElement(ActionButton, { type: 'button', key: node.id, onClick: async () => {
        try { await openDetail(node, seq); setError(false) } catch { setError(true) }
      } }, (node.title || node.displayTitle || node.id) + ' #' + seq)),
      error && React.createElement('small', null, text(t, 'feedback.openError'))),
    actions.readTurn && writers.map(({ node, seq }) => React.createElement(RecordedChanges, {
      key: node.id + ':' + seq, actions: { ...actions, sessionId: node.id }, path: file.path,
      owner: node.id !== actions.sessionId && (node.title || node.displayTitle || node.id),
      start: node.projectionValues.superCodeFeedback.progress.seq, seq, t })))
}
