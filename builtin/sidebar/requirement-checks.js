import React, { useState } from '../ui/react.js'
import { ActionButton } from '../ui/controls.js'
import { text } from '../ui/locale.js'

// Split only explicit top-level lists. Retain the full request for prose or code.
export function listedRequirements(request) {
  const input = request.trim()
  if (!input || input.length >= 4000 || input.includes('```')) return []
  const lines = input.split(/\r?\n/)
  if (lines.length < 2 || lines.length > 20) return [input]
  // Keep version numbers, negative amounts and command flags intact.
  const list = lines.map(line => /^(?:[-*]\s+|•|\d{1,2}(?:[)）、]|\.(?=\s|\p{Script=Han})))\s*(\S.*)$/u.exec(line)?.[1])
  return list.every(Boolean) ? list : [input]
}

export function checkLabel(check, file) {
  if (!check) return 'unlinked'
  if (check.status === 'running') return 'running'
  if (check.status === 'interrupted') return 'interrupted'
  if (check.status === 'failed' || check.status === 'nonzero' || check.counts?.failed > 0) return 'failed'
  if (check.status !== 'succeeded' || !Number.isSafeInteger(check.checkedAt)) return 'unknown'
  if (file && file.seq > check.checkedAt) return 'stale'
  if (file && file.seq >= check.seq) return 'overlap'
  return 'zero'
}

export function hasDiagnostic(activity) {
  return ['failed', 'nonzero', 'interrupted'].includes(activity.status) || activity.counts?.failed > 0
}

// Prefer unresolved checks. An older host may only supply a category and a display title.
export function orderedChecks(row) {
  const latestAttempts = new Map(), nextAttempt = new Map()
  const checks = [], completed = new Map(), names = new Set(), repeats = new Set()
  const numbered = !row.timeline && !row.total && !row.facts?.omittedActivities
  for (let index = row.activities.length - 1; index >= 0; index--) {
    const activity = row.activities[index]
    const { check, status, checkedAt } = activity
    if (!check) continue
    const running = status === 'running'
    const grouped = Number.isSafeInteger(activity.checkGroup)
    const group = grouped ? activity.checkGroup : check
    const retry = latestAttempts.get(group)
    const latest = !retry
    if (latest) latestAttempts.set(group, activity)
    const name = JSON.stringify([check, activity.description || ''])
    if (names.has(name)) repeats.add(name)
    names.add(name)
    const item = { activity, index, name, ordinal: numbered ? index + 1 : undefined,
      priority: running ? 0 : latest && hasDiagnostic(activity) ? 1 : latest ? 2 : hasDiagnostic(activity) ? 3 : 4 }
    if (grouped) {
      const next = nextAttempt.get(group)
      if (next && hasDiagnostic(next.activity) && next.activity.tool === activity.tool && next.activity.check === check
        && !running && Number.isSafeInteger(checkedAt) && checkedAt >= activity.seq && checkedAt < next.activity.seq) {
        next.previous = activity
      }
      nextAttempt.set(group, item)
    }
    if (grouped && hasDiagnostic(activity) && retry?.status === 'succeeded' && retry.exitCode === 0
      && retry.tool === activity.tool && retry.check === check && (!retry.counts || retry.counts.passed > 0 && !retry.counts.failed)
      && Number.isSafeInteger(checkedAt) && retry.seq > checkedAt && Number.isSafeInteger(retry.checkedAt)) {
      item.laterSuccess = true
      item.priority = 5
    }
    checks.push(item)
    if (!running && Number.isSafeInteger(checkedAt) && checkedAt > (completed.get(group)?.activity.checkedAt ?? -1)) completed.set(group, item)
  }
  for (const item of completed.values()) {
    const files = [...new Map(row.facts?.files?.filter(file => file.seq > item.activity.checkedAt).map(file => [file.path, file])).values()]
    if (files?.length) item.changed = files.slice(-3).map(file => file.path).join(' · ') + (files.length > 3 ? ' …' : '')
  }
  for (const item of checks) item.identify = !numbered && repeats.has(item.name) && Number.isSafeInteger(item.activity.seq)
  return checks.sort((a, b) => a.priority - b.priority)
}

export function checkTitle({ activity, ordinal, identify }, t) {
  const prefix = ordinal ? ordinal + '. ' : identify ? '#' + activity.seq + ' · ' : ''
  return prefix + text(t, 'feedback.check.' + activity.check) + (activity.description ? ' · ' + activity.description : '')
    + (activity.counts ? ' · ' + text(t, 'feedback.testCounts', activity.counts) : '')
}

export function activityOutcome(activity, t) {
  if (activity.check && activity.status === 'succeeded') return text(t, 'feedback.exitZero')
  return text(t, 'feedback.activity.' + activity.status, { code: activity.exitCode })
}

function association(label, value, choices, update, t) {
  return React.createElement('label', null, text(t, label),
    React.createElement('select', { value: value ?? '', onChange: event => update(event.target.value) },
      React.createElement('option', { value: '' }, text(t, 'verify.none')),
      choices.map(([id, name]) => React.createElement('option', { value: id, key: id }, name))))
}

export function RequirementChecks({ row, saved, t }) {
  const seq = row.progress.seq
  const [pinned, setPinned] = useState(() => saved.pinnedRequirements || [])
  const pin = items => { saved.pinnedRequirements = items; setPinned(items) }
  const [editing, setEditing] = useState(null)
  const [links, setLinks] = useState(() => saved.links?.seq === seq && saved.links.request === row.requirement ? saved.links.items : {})
  const lines = listedRequirements(row.requirement)
  if (lines.length < 2 && !pinned.length) return null
  const checks = orderedChecks(row).filter(item => Number.isSafeInteger(item.activity.seq))
  const files = (row.facts?.files || []).filter(file => file.seq >= seq)
  const change = (index, patch) => {
    const items = { ...links, [index]: { ...links[index], ...patch } }
    saved.links = { seq, request: row.requirement, items }
    setLinks(items)
  }
  const options = checks.map(item => [String(item.activity.seq), checkTitle(item, t) + ' · ' + activityOutcome(item.activity, t)])
  const paths = files.map(file => [file.path, file.path])
  return React.createElement('details', { className: 'sc-check-requirements' },
    React.createElement('summary', null, text(t, 'verify.title', { count: lines.length })),
    pinned.map(item => React.createElement('div', { key: item.key },
      React.createElement('strong', null, '#' + item.seq + ' · ' + item.line),
      React.createElement('small', null, [item.file, item.check, text(t, (row.facts?.files || []).some(file =>
        file.path === item.file && file.seq > item.fileSeq) ? 'verify.stale' : 'verify.pinned')].filter(Boolean).join(' · ')),
      React.createElement(ActionButton, { type: 'button', onClick: () => pin(pinned.filter(value => value !== item)) }, text(t, 'verify.unpin')))),
    lines.map((line, index) => {
      const link = links[index]
      const linked = checks.find(item => String(item.activity.seq) === link?.check)
      const check = linked?.activity
      const file = files.find(item => item.path === link?.file)
      const label = (link?.file && !file || link?.check && !check) ? 'missing' : checkLabel(check, file)
      return React.createElement('div', { key: index },
        React.createElement('strong', null, line),
        (files.length > 0 || checks.length > 0) && React.createElement(ActionButton, {
          type: 'button', 'aria-expanded': editing === index,
          onClick: () => setEditing(editing === index ? null : index),
        }, text(t, editing === index ? 'verify.close' : 'verify.link')),
        editing === index && React.createElement('p', null, text(t, 'verify.hint')),
        editing === index && React.createElement(ActionButton, { type: 'button', disabled: pinned.length >= 20, onClick: () => {
          const key = JSON.stringify([seq, row.requirement, index])
          pin([...pinned.filter(item => item.key !== key), { key, seq, line, file: file?.path, fileSeq: file?.seq,
            check: linked && '#' + check.seq + ' ' + checkTitle(linked, t) + ' · ' + activityOutcome(check, t) }])
        } }, text(t, 'verify.pin')),
        editing === index && files.length > 0 && association('verify.file', file?.path, paths, value => change(index, { file: value }), t),
        editing === index && checks.length > 0 && association('verify.check', check?.seq, options, value => change(index, { check: value }), t),
        (editing === index || link?.file || link?.check) && React.createElement('span', { role: 'status', 'data-verdict': label },
          editing !== index && [file?.path, linked && checkTitle(linked, t), ''].filter(value => value != null).join(' · '), text(t, 'verify.' + label)))
    }))
}
