import React, { useState } from '../ui/react.js'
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

function association(label, value, choices, update, t) {
  return React.createElement('label', null, text(t, label),
    React.createElement('select', { value: value ?? '', onChange: event => update(event.target.value) },
      React.createElement('option', { value: '' }, text(t, 'verify.none')),
      choices.map(([id, name]) => React.createElement('option', { value: id, key: id }, name))))
}

export function RequirementChecks({ row, saved, t }) {
  const seq = row.progress.seq
  const [expanded, setExpanded] = useState(false)
  const [links, setLinks] = useState(() => saved.links?.seq === seq && saved.links.request === row.requirement ? saved.links.items : {})
  const lines = listedRequirements(row.requirement)
  const checks = row.activities.filter(action => action.check && Number.isSafeInteger(action.seq))
  if (!lines.length || (!checks.length && lines.length === 1)) return null
  const files = (row.facts?.files || []).filter(file => file.seq >= seq)
  const change = (index, patch) => {
    const items = { ...links, [index]: { ...links[index], ...patch } }
    saved.links = { seq, request: row.requirement, items }
    setLinks(items)
  }
  const options = checks.map(action => [String(action.seq), '#' + action.seq + ' · ' + text(t, 'feedback.check.' + action.check)
    + (action.description ? ' · ' + action.description : '')])
  const paths = files.map(file => [file.path, file.path])
  return React.createElement('details', { className: 'sc-check-requirements', onToggle: event => setExpanded(event.currentTarget.open) },
    React.createElement('summary', null, text(t, 'verify.title', { count: lines.length })),
    React.createElement('p', null, text(t, 'verify.hint')),
    expanded && lines.map((line, index) => {
      const link = links[index]
      const check = checks.find(item => String(item.seq) === link?.check)
      const file = files.find(item => item.path === link?.file)
      const label = (link?.file && !file || link?.check && !check) ? 'missing' : checkLabel(check, file)
      return React.createElement('div', { key: index },
        React.createElement('strong', null, line),
        files.length > 0 && association('verify.file', file?.path, paths, value => change(index, { file: value }), t),
        checks.length > 0 && association('verify.check', check?.seq, options, value => change(index, { check: value }), t),
        React.createElement('span', { role: 'status', 'data-verdict': label }, text(t, 'verify.' + label)))
    }))
}
