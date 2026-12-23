import { feedbackStatus } from './status.js'
import { agentSessionState, buildAgentView, visibleAgentRows } from './agents.js'
import React, { useRef, useState, useMemo, useLayoutEffect, useSyncExternalStore } from '../ui/react.js'
import { replyPreview, sessionProgress } from '../ui/session-progress.js'
import { activeTimeline } from './timeline.js'
import { sharedTasks, recordAssignments } from './team.js'
import { RequirementChecks, orderedChecks, checkTitle, hasDiagnostic, activityOutcome } from './requirement-checks.js'
import { FileEvidence } from './file-evidence.js'
import { Handoff, handoffText } from './handoff.js'
import { FailureDetails } from './failure-details.js'
import { actionLabel, localeCode, text } from '../ui/locale.js'
import { ActionButton, Glyph, IconRefreshOutline16 } from '../ui/controls.js'
import { AgentCatalogWatch, WorkspaceSectionToggle, useVisibleSessions } from './controls.js'

/** Join only the selected conversation's known descendants; never infer a plan. */
function taskFeedbackRows(view) {
  const { rows, more } = visibleAgentRows(view, () => true, view.nodes.size)
  const tasks = rows.map(row => {
    const node = view.nodes.get(row.id)
    const progress = sessionProgress(node.projectionValues || {})
    const timeline = row.id === view.root ? activeTimeline(node.projectionValues) : undefined
    // A single plan is visible at a time. Do not combine the host's weighted steps with Todo counts.
    return { ...row, node, owner: node.title || node.displayTitle || '', ...progress, timeline,
      ...(timeline ? { todos: [], total: 0, done: 0 } : {}) }
  })
  const files = new Map(), prefixes = new Map()
  // File identity remains independent of the virtual viewport.
  for (const node of view.nodes.values()) for (const file of node.projectionValues?.superCodeFeedback?.files || []) {
    const row = files.get(file.path) || { path: file.path, operations: new Set(), sources: [] }
    row.operations.add(file.operation); row.sources.push({ node, seq: file.seq, tool: file.tool })
    files.set(file.path, row)
  }
  return { tasks, more, shared: sharedTasks(view), files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)).map(file => ({ ...file, ...feedbackFileLabel(file, prefixes) })),
    partial: [...view.nodes.values()].some(node => !node.projectionValues?.superCodeFeedback || node.projectionValues.superCodeFeedback.omittedFiles) }
}
/** Presentation only: retain the full path while shortening workspace-owned labels. */
function feedbackFileLabel(file, prefixes) {
  const path = file.path.replace(/\\/g, '/')
  let relative = path
  for (const { node } of file.sources) {
    let prefix = prefixes.get(node)
    if (prefix === undefined) {
      const cwd = node.cwd || node.projectionValues?.workingDirectory || ''
      prefix = cwd ? cwd.replace(/\\/g, '/').replace(/\/$/, '') + '/' : ''
      prefixes.set(node, prefix)
    }
    if (prefix && path.startsWith(prefix)) { relative = path.slice(prefix.length); break }
  }
  const slash = relative.lastIndexOf('/')
  return { name: relative.slice(slash + 1) || relative, directory: slash < 0 ? '' : relative.slice(0, slash) }
}
function FeedbackMark({ tone, label }) {
  const path = { success: 'm3.5 8 3 3 6-6', warning: 'M8 2 14.5 14h-13L8 2Zm0 4v3.5m0 2.2v.1', returned: 'M13 4v5H3m3-3-3 3 3 3' }[tone]
  return React.createElement('span', { className: 'dsh-super-code-feedback-mark ' + tone, role: 'img', 'aria-label': label },
    path && React.createElement('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true },
      React.createElement('path', { d: path, strokeLinecap: 'round', strokeLinejoin: 'round' })),
    tone === 'error' && React.createElement('span', { 'aria-hidden': true }, '!'))
}
const outcomeLabels = {
  succeeded: 'feedback.toolSucceeded', failed: 'feedback.toolFailed', interrupted: 'feedback.toolInterrupted',
  nonzero: 'feedback.toolNonzero', returned: 'feedback.toolReturned',
}

/** Per-tool settled counts in first-use order. */
function feedbackToolSummary(activities = []) {
  const tools = new Map()
  for (const { tool, status } of activities) {
    const row = tools.get(tool) || { tool, succeeded: 0, failed: 0, running: false }
    if (status === 'running') row.running = true
    if (Object.hasOwn(outcomeLabels, status)) row[status] = (row[status] || 0) + 1
    tools.set(tool, row)
  }
  return [...tools.values()]
}
function FeedbackTools({ tools, t }) {
  return React.createElement('ul', { className: 'dsh-super-code-feedback-tools', 'aria-label': text(t, 'feedback.tools') },
    tools.map(row => {
      const statuses = []
      if (row.running) statuses.push(['running', text(t, 'feedback.todo.in_progress')])
      for (const [status, key] of Object.entries(outcomeLabels)) {
        if (row[status]) statuses.push([status, text(t, key, { count: row[status] })])
      }
      const label = [row.tool, ...statuses.map(([, value]) => value)].join(' · ')
      return React.createElement('li', { key: row.tool, title: label, 'aria-label': label },
        React.createElement('span', { 'aria-hidden': true }, row.tool),
        statuses.map(([status, value]) => React.createElement('small', { key: status, 'data-tone': status, 'aria-hidden': true }, value)))
    }))
}

// Group before prioritizing rows: an intervening error or write must break a run of reads.
function groupedActions(activities) {
  const actions = activities.map((activity, index) => ({ activity, index })).reverse()
  const groups = []
  for (let start = 0; start < actions.length; start++) {
    const latest = actions[start], { tool, status } = latest.activity
    if (latest.activity.check) continue
    let end = start + 1
    if (status === 'succeeded' && ['read', 'read_image', 'glob', 'grep'].includes(tool)) {
      while (actions[end]?.activity.tool === tool && actions[end].activity.status === status) end++
    }
    if (end - start < 3) { groups.push(latest); continue }
    groups.push({ ...latest, members: actions.slice(start, end) })
    start = end - 1
  }
  return groups
}

function actionPreview(activities, planned) {
  const running = [], issues = new Map(), recent = []
  for (const item of groupedActions(activities)) {
    const status = item.activity.status
    if (status === 'running') { running.push(item); continue }
    if (['failed', 'nonzero', 'interrupted'].includes(status) && !issues.has(status)) { issues.set(status, item); continue }
    recent.push(item)
  }
  // Reserve a place for the latest of each exceptional outcome, even with many parallel calls.
  const active = running.slice(0, 6 - issues.size)
  // A plan already describes the work. Keep at most one extra row for ordinary actions.
  const remaining = 6 - active.length - issues.size
  const previewLimit = recent[0]?.members || (!active.length && !issues.size) ? 1 : 0
  const available = planned ? Math.min(remaining, previewLimit) : remaining
  const earlier = [...running.slice(active.length), ...recent.slice(available)].flatMap(item => item.members || item)
  return { active, settled: [...issues.values(), ...recent.slice(0, available)], earlier }
}

function moreActionsLabel(earlier) {
  if (earlier.some(item => item.activity.status === 'running')) return 'feedback.moreRunning'
  if (earlier.some(item => item.activity.status === 'failed')) return 'feedback.earlierFailed'
  if (earlier.some(item => item.activity.status === 'nonzero')) return 'feedback.earlierNonzero'
  return 'feedback.moreActions'
}

function actionRows(row, add, disclosure) {
  const longList = row.todos.length > 5
  const steps = !row.timeline && !row.total
  const checks = orderedChecks(row)
  const { active, settled, earlier } = actionPreview(row.activities, !steps)
  const show = ({ activity, index, changed, identify, ordinal, laterSuccess, previous }) => add('activity', [row.id, 'activity', activity.seq ?? 'index-' + index], {
    activity, changed, identify, laterSuccess, previous, diagnostic: hasDiagnostic(activity),
    ordinal: ordinal ?? (steps && !row.facts?.omittedActivities ? index + 1 : undefined),
    focusable: Number.isSafeInteger(activity.seq) && !row.node.unavailable,
  }, row)
  if (checks.length) {
    add('activity-heading', [row.id, 'checks'], { label: 'feedback.checks' }, row)
    checks.slice(0, 3).forEach(show)
    const earlierChecks = checks.slice(3)
    const issues = earlierChecks.filter(item => !item.laterSuccess && hasDiagnostic(item.activity)).length
    const history = earlierChecks.filter(item => item.laterSuccess).length
    if (earlierChecks.length && disclosure('checks-more', issues ? 'feedback.moreCheckIssues' : 'feedback.moreChecks',
      row.progress?.seq ?? row.requirement, earlierChecks.length, { actions: earlierChecks, issues, history })) earlierChecks.forEach(show)
  }
  if (longList && active.length) {
    add('activity-heading', [row.id, 'running-heading'], { label: 'feedback.runningActions' }, row)
    active.forEach(show)
  }
  if (longList) checklistRows(row, add, disclosure)
  const recent = longList ? settled : [...active, ...settled]
  if (recent.length || (steps && earlier.length)) add('activity-heading', [row.id, 'activity-heading'],
    { label: steps ? 'feedback.workSteps' : 'feedback.recentActions' }, row)
  const version = row.progress?.seq ?? row.requirement
  for (const item of recent) {
    if (!item.members) { show(item); continue }
    const first = item.members.at(-1)
    const section = 'group-' + (first.activity.seq ?? 'index-' + first.index)
    if (disclosure(section, 'feedback.groupedActions', version, item.members.length,
      { tool: item.activity.tool, content: item.activity.description, actions: item.members })) item.members.forEach(show)
  }
  if (earlier.length && disclosure('actions', moreActionsLabel(earlier), version, earlier.length, { actions: earlier })) earlier.forEach(show)
}

function checklistRows(row, add, disclosure) {
  const steps = row.todos.map((todo, index) => ({ todo, index }))
  const show = ({ todo, index }) => add('step', [row.id, 'step', index], { todo }, row)
  if (steps.length <= 5) return steps.forEach(show)
  const current = steps.filter(item => item.todo.status === 'in_progress')
  const preview = [...current, ...steps.filter(item => item.todo.status === 'pending')].slice(0, 3)
  const open = disclosure('steps', 'feedback.moreSteps', row.progress?.seq ?? row.requirement, steps.length - preview.length,
    { heading: 'feedback.checklist', less: 'feedback.lessSteps' })
  const visible = open ? steps : preview
  visible.forEach(show)
}

function replyRows(row, add, expanded) {
  const preview = replyPreview(row.result)
  const key = [row.id, 'reply'], version = row.progress?.seq ?? row.result
  const open = expanded.get(JSON.stringify(key)) === version
  add('result', [row.id, 'result'], { content: open ? row.result : preview }, row)
  if (preview !== row.result) add('disclosure', key, { version, expanded: open, focusable: true,
    label: open ? 'feedback.lessReply' : 'feedback.moreReply' }, row)
}

/** Keep request history outside the live checklist and the virtual window until opened. */
function feedbackListItems(model, root, partial, expanded = new Map()) {
  const items = []
  const add = (kind, key, data = {}, row) => items.push({ kind, key: JSON.stringify(key), row, ...data,
    signature: JSON.stringify([kind, data.content, data.ordinal, data.timeline, data.todo, data.shared, data.historical, data.tools, data.activity, data.changed, data.laterSuccess, data.identify, data.issues, data.history, data.label, data.count, data.expanded, data.tool, data.heading,
      data.previous, data.file && [data.file.name, data.file.directory, [...data.file.operations]], kind === 'task' &&
      [row.title, row.owner, row.done, row.total, row.complete, row.taskStatus, row.facts?.phase, row.node.running]]) })
  const primary = model.tasks.find(row => row.id === root)
  const finished = primary?.phase === 'idle' && primary.result ? primary : undefined
  const addFiles = () => {
    if (!root || !model.files.length) return
    const open = expanded.get(JSON.stringify(['files'])) === root
    add('files', ['files'], { count: model.files.length, version: root, expanded: open, focusable: true })
    if (!open) return
    const start = primary?.progress?.seq
    const current = [], other = []
    for (const file of model.files) {
      // Event numbers are local to a session. A child can have a higher number from an earlier turn.
      const owner = Number.isSafeInteger(start) && file.sources.find(source => source.node.id === root && source.seq >= start)
      if (owner) current.push({ ...file, sources: [owner, ...file.sources.filter(source => source !== owner)] })
      else other.push(file)
    }
    const show = file => add('file', ['file', file.path], { file, focusable: !file.sources[0].node.unavailable })
    add('note', ['filesHint'], { label: current.length ? 'feedback.turnFiles' : 'feedback.filesHint' })
    current.forEach(show)
    if (current.length && other.length) {
      const key = ['other-files']
      const expandedOther = expanded.get(JSON.stringify(key)) === start
      add('disclosure', key, { label: 'feedback.otherFiles', version: start, count: other.length, expanded: expandedOther, focusable: true })
      if (!expandedOther) return
    }
    other.forEach(show)
  }
  for (const row of model.tasks) {
    const facts = row.facts
    const disclosure = (section, label, version, count, { less, actions, ...data } = {}) => {
      const key = [row.id, section]
      const open = expanded.get(JSON.stringify(key)) === version
      if (!open && actions) data.hiddenActions = actions.map(item => item.activity.seq)
      add('disclosure', key, { ...data, label: open && less ? less : label, version, count, expanded: open, focusable: true }, row)
      return open
    }
    add('task', [row.id, 'task'], {}, row)
    const progress = row.phase !== 'idle' && row.progress?.message?.text
    if (progress && progress !== row.title && progress !== row.result &&
        !row.todos.some(step => step.content === progress) && !row.timeline?.tasks.some(step => step.title === progress)) {
      add('progress', [row.id, 'progress'], { content: progress }, row)
    }
    if (row.result) replyRows(row, add, expanded)
    if (row === finished) addFiles()
    if (row.timeline) {
      const { id, title, tasks } = row.timeline
      add('activity-heading', [row.id, 'timeline', id], { label: 'feedback.timeline', content: title }, row)
      const priority = tasks.filter(task => task.status === 'active' || task.status === 'blocked')
      const preview = tasks.length <= 5 ? tasks : [...priority, ...tasks.filter(task => task.status !== 'active' && task.status !== 'blocked')].slice(0, 4)
      const all = tasks.length > preview.length && disclosure('timeline-more', 'feedback.moreSteps', id, tasks.length - preview.length)
      for (const task of all ? tasks : preview) add('timeline', [row.id, 'timeline', id, task.id], { timeline: task }, row)
    }
    const board = row.id === root ? model.shared : undefined
    const next = !row.timeline && !row.total && !board?.tasks.length && row.next && ![row.title, row.goal, row.requirement, progress, row.result].includes(row.next)
    if (next) add('text', [row.id, 'next'], { label: 'feedback.next', content: replyPreview(row.next) }, row)
    const prioritize = row.todos.length > 5 || board?.tasks.length || row === finished
    if (prioritize) actionRows(row, add, disclosure)
    if (row.todos.length <= 5) checklistRows(row, add, disclosure)
    if (board?.unavailable) add('note', [root, 'shared-error'], { label: 'feedback.sharedError' }, row)
    if (board?.tasks.length) {
      const show = shared => add('shared', [root, 'shared', shared.id], { shared }, row)
      add('shared-heading', [root, 'shared-heading'], {}, row)
      board.tasks.slice(0, 3).forEach(show)
      if (board.tasks.length > 3 && disclosure('shared-more', 'feedback.moreShared', true)) board.tasks.slice(3).forEach(show)
    }
    if (!prioritize) actionRows(row, add, disclosure)
    if (row.activities.length && disclosure('tool-counts', 'feedback.tools', true)) {
      add('tools', [row.id, 'tools'], { tools: feedbackToolSummary(row.activities) }, row)
    }
    if (!row.timeline && !row.total && !row.activities.length && !next && !progress && !row.result && !board?.tasks.length && !board?.unavailable) add('note', [row.id, 'empty'], { label: facts ? 'feedback.noSteps' : 'feedback.loading' }, row)
    if (facts?.omittedActivities) add('note', [row.id, 'recent'], { label: 'feedback.recentOnly' }, row)
    if (row.goal && row.goal !== row.title && row.goal !== row.requirement) add('text', [row.id, 'goal'], { content: row.goal }, row)
    if (row.requirement && disclosure('latest', 'feedback.latest', row.progress?.seq ?? row.requirement)) {
      add('request', [row.id, 'request'], { content: row.requirement }, row)
    }
    add('open', [row.id, 'open'], { focusable: !row.node.unavailable }, row)
    if (!facts?.history?.length && !facts?.omittedRequests) continue
    if (!disclosure('earlier', 'feedback.previous', true)) continue
    for (const previous of [...(facts?.history || [])].reverse()) {
      add('request', [row.id, 'history', previous.seq], { content: previous.request, historical: true }, row)
      previous.todos.forEach((todo, index) => add('step', [row.id, 'history', previous.seq, index], { todo, historical: true }, row))
    }
    if (facts?.omittedRequests || facts?.history?.some(previous => previous.omittedTodos)) add('note', [row.id, 'historyPartial'], { label: 'feedback.historyPartial' }, row)
  }
  if (!finished) addFiles()
  if (partial) add('note', ['partial'], { label: 'feedback.partial' })
  return items
}

/** Prefix heights allow binary-search windows without mounting offscreen rows. */
function feedbackListLayout(items, heights = new Map()) {
  const estimates = { task: 70, disclosure: 28, text: 48, request: 70, result: 56, step: 28, progress: 56, 'activity-heading': 24, activity: 28,
    'shared-heading': 24, timeline: 46, shared: 46, tools: 32, open: 34, files: 40, file: 30, note: 26 }
  const offsets = [0], byKey = new Map()
  items.forEach((item, index) => {
    const measured = heights.get(item.key)
    const height = measured?.signature === item.signature ? measured.height : estimates[item.kind]
    offsets.push(offsets[index] + Math.max(1, height)); byKey.set(item.key, index)
  })
  return { offsets, byKey, height: offsets.at(-1) }
}
function feedbackListIndex(layout, top) {
  let low = 0, high = layout.offsets.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (layout.offsets[middle + 1] <= top) low = middle + 1; else high = middle
  }
  return Math.min(low, Math.max(0, layout.offsets.length - 2))
}
function feedbackListWindow(layout, scrollTop, height) {
  const top = Math.max(0, Math.min(scrollTop, Math.max(0, layout.height - height)))
  return { top, start: feedbackListIndex(layout, Math.max(0, top - 240)),
    end: layout.height ? Math.min(layout.offsets.length - 1, feedbackListIndex(layout, top + height + 240) + 1) : 0 }
}
function feedbackListPosition(items, layout, scrollTop) {
  const index = feedbackListIndex(layout, scrollTop), item = items[index]
  if (item) return { key: item.key, offset: Math.max(0, scrollTop - layout.offsets[index]) }
}
/** Keep the same visible fact in place when earlier rows resize or arrive. */
function feedbackListAnchor(previous, next, scrollTop, height, position = previous && feedbackListPosition(previous.items, previous.layout, scrollTop)) {
  const { layout } = next, index = layout.byKey.get(position?.key)
  const top = index === undefined ? scrollTop : layout.offsets[index] + Math.min(position.offset, layout.offsets[index + 1] - layout.offsets[index] - 1)
  return Math.max(0, Math.min(top, Math.max(0, layout.height - height)))
}
function FeedbackDisclosure({ item, toggle, t }) {
  const label = text(t, item.label, { count: item.count, issues: item.issues, action: item.tool && actionLabel(t, item.tool) })
  const button = React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-feedback-disclosure',
    'data-activity-group': item.tool, 'aria-expanded': item.expanded, onClick: () => toggle(item) },
    React.createElement(Glyph, { type: 'chevron' }),
    item.tool && React.createElement(FeedbackMark, { tone: 'success', label: text(t, 'feedback.activity.succeeded') }),
    React.createElement('span', null, label, item.history > 0 && text(t, 'feedback.historicalChecks', { count: item.history })), !item.expanded && item.content && React.createElement('small', null, item.content))
  if (!item.heading) return button
  return React.createElement('div', { className: 'dsh-super-code-feedback-checklist' },
    React.createElement('h4', { className: 'dsh-super-code-feedback-activity-heading' }, text(t, item.heading)), button)
}

function AssignmentHistory({ task, actions, openDetail, t }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  return React.createElement('details', { className: 'sc-file-evidence', onToggle: event => setOpen(event.currentTarget.open) },
    React.createElement('summary', null, text(t, 'team.trace') + ' #' + task.id),
    open && React.createElement(React.Fragment, null,
      task.description && React.createElement('p', null, task.description),
      actions?.saved?.assignments?.get(task.id)?.map((event, i) => {
        const node = actions.nodes.get(event.id)
        const value = (event.owner || text(t, 'feedback.unassigned')) + ' · ' + text(t, event.blocked ? 'feedback.blocked' : 'feedback.todo.' + event.status)
        return node && !node.unavailable ? React.createElement(ActionButton, { type: 'button', key: i,
          onClick: async () => { try { await openDetail(node) } catch { setError(true) } } }, value) : React.createElement('p', { key: i }, value)
      }),
      error && React.createElement('small', { role: 'alert' }, text(t, 'feedback.openError')),
      task.result && React.createElement('p', null, task.result)))
}

function FeedbackRowContent({ item, root, openDetail, toggle, t, actions }) {
  const row = item.row
  if (item.kind === 'task') {
    const status = feedbackStatus({ ...row, root }, t)
    const progressLabel = text(t, row.complete ? 'feedback.progress' : 'feedback.progressPartial', { done: row.done, total: row.total })
    return React.createElement('div', { className: 'dsh-super-code-feedback-task-heading' },
      React.createElement('div', { className: 'dsh-super-code-feedback-heading' },
        React.createElement('h3', { title: row.title || undefined }, row.title || text(t, 'feedback.noGoal')),
        React.createElement('div', { className: 'dsh-super-code-feedback-meta' },
          React.createElement('small', null, row.owner || (row.id === root ? text(t, 'main.agent') : row.id)),
          React.createElement('span', { className: 'dsh-super-code-feedback-status', 'data-tone': status.tone }, status.label))),
      row.total > 0 && React.createElement('span', { className: 'dsh-super-code-feedback-count', 'aria-label': progressLabel, title: progressLabel }, `${row.done}/${row.total}${row.complete ? '' : '+'}`),
      row.total > 0 && row.complete && React.createElement('progress', { max: row.total, value: row.done, 'aria-label': text(t, 'feedback.steps') }))
  }
  if (item.kind === 'disclosure') return React.createElement(FeedbackDisclosure, { item, toggle, t })
  if (item.kind === 'step') return React.createElement('div', { className: 'dsh-super-code-feedback-step', 'data-step-state': item.todo.status, 'data-step-history': item.historical || undefined },
    React.createElement(FeedbackMark, { tone: item.todo.status === 'completed' ? 'success' : !item.historical && item.todo.status === 'in_progress' ? 'active' : 'pending',
      label: item.historical ? text(t, 'feedback.historicalStatus', { status: text(t, 'feedback.todo.' + item.todo.status) }) : text(t, 'feedback.todo.' + item.todo.status) }),
    React.createElement('span', null, item.todo.content))
  if (item.kind === 'progress') return React.createElement('p', { className: 'dsh-super-code-feedback-text' },
    React.createElement('small', null, text(t, 'feedback.currentProgress')), item.content)
  if (item.kind === 'shared-heading') return React.createElement('h4', { className: 'dsh-super-code-feedback-activity-heading' }, text(t, 'feedback.shared'))
  if (item.kind === 'shared') {
    const task = item.shared
    const owner = task.ownerId === root ? text(t, 'main.agent') : task.ownerName || task.ownerId || text(t, 'feedback.unassigned')
    const label = task.waitingFor?.length ? text(t, 'feedback.waitingFor', { tasks: task.waitingFor.join(' · ') })
      : text(t, task.blocked ? 'feedback.blocked' : 'feedback.todo.' + task.status)
    return React.createElement('div', { className: 'dsh-super-code-feedback-step dsh-super-code-shared', 'data-step-state': task.status },
      React.createElement(FeedbackMark, { tone: { completed: 'success', pending: 'pending', in_progress: 'active' }[task.status], label }),
      React.createElement('span', null, task.subject || task.id, React.createElement('small', null, owner, ' · ', label),
        React.createElement(AssignmentHistory, { task, actions, openDetail, t })))
  }
  if (item.kind === 'timeline') {
    const { title, status, parent, note } = item.timeline
    const label = text(t, 'feedback.timeline.' + status)
    const tone = { active: 'active', blocked: 'warning', done: 'success', pending: 'pending', paused: 'pending' }[status]
    return React.createElement('div', { className: 'dsh-super-code-feedback-step dsh-super-code-shared' },
      React.createElement(FeedbackMark, { tone, label }),
      React.createElement('span', null, parent ? parent + ' › ' + title : title,
        React.createElement('small', null, label, note && ' · ' + note)))
  }
  if (item.kind === 'activity-heading') return React.createElement('h4', { className: 'dsh-super-code-feedback-activity-heading' },
    text(t, item.label), item.content && ' · ' + item.content)
  if (item.kind === 'activity') return React.createElement(React.Fragment, null,
    React.createElement(FeedbackRecordButton, { item, openDetail, t, actions }),
    item.laterSuccess && React.createElement('small', { className: 'dsh-super-code-feedback-muted' }, text(t, 'feedback.laterSuccess')),
    item.changed && React.createElement('p', { className: 'dsh-super-code-feedback-muted' },
      text(t, 'feedback.afterCheck'), ' · ', item.changed, ' · ', text(t, 'feedback.recheck')),
    item.diagnostic && React.createElement(FailureDetails, { activity: item.activity, t, saved: actions?.saved, recordKey: item.key,
      previous: item.focusable && item.previous, openPrevious: () => openDetail(row.node, item.previous.checkedAt),
      actions: row.id === actions?.sessionId ? actions : undefined }))
  if (item.kind === 'tools') return React.createElement(FeedbackTools, { tools: item.tools, t })
  if (item.kind === 'open' || item.kind === 'file') return React.createElement(FeedbackRecordButton, { item, openDetail, t, actions })
  if (item.kind === 'files') return React.createElement('h3', { className: 'dsh-super-code-feedback-files-heading' },
    React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-feedback-disclosure',
      'aria-expanded': item.expanded, onClick: () => toggle(item) },
    React.createElement(Glyph, { type: 'chevron' }), text(t, 'feedback.files'), ' ', item.count))
  if (item.label === 'tree.empty') return React.createElement('p', { className: 'dsh-super-code-state', 'data-tone': 'empty' }, React.createElement(Glyph, { type: 'context' }), text(t, item.label))
  if (item.kind === 'result') return React.createElement('p', { className: 'dsh-super-code-feedback-text' },
    React.createElement('small', null, text(t, 'feedback.result')), item.content)
  if (item.kind === 'note') return React.createElement('p', { className: 'dsh-super-code-feedback-muted' }, text(t, item.label))
  return React.createElement('p', { className: 'dsh-super-code-feedback-text' },
    item.kind === 'text' && React.createElement('small', null, text(t, item.label || 'feedback.goal')),
    item.historical && React.createElement('small', null, text(t, 'feedback.previous')), item.content)
}

// Never guess a project path from a basename or another agent's working directory.
function projectChangePath(file, { cwd, sessionId }) {
  if (!cwd || !file.sources.some(source => source.node.id === sessionId)) return
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(cwd)
  const prefix = (windows ? cwd.replaceAll('\\', '/') : cwd).replace(/\/$/, '') + '/'
  const path = windows ? file.path.replaceAll('\\', '/') : file.path
  const absolute = /^(?:[a-z]:|\/)/i.test(path)
  const matches = windows ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix)
  if (absolute && !matches) return
  const relative = absolute ? path.slice(prefix.length) : path.replace(/^\.\//, '')
  if (!relative.split('/').some(part => !part || part === '.' || part === '..')) return relative
}

function FeedbackRecordButton({ item, openDetail, t, actions }) {
  const [failed, setFailed] = useState(false)
  const [sourceFailed, setSourceFailed] = useState(false)
  const file = item.file
  const comparison = file && actions?.openComparison && projectChangePath(file, actions)
  const owner = comparison && file.sources.find(source => source.node.id === actions.sessionId)
  const label = text(t, failed ? 'feedback.retryOpen' : file ? 'feedback.openFileRecord' : 'feedback.open')
  const open = async () => {
    try {
      const seq = item.diagnostic && Number.isSafeInteger(item.activity.checkedAt) ? item.activity.checkedAt : item.activity?.seq
      if (actions?.saved) actions.saved.returnRecord = item.key
      await openDetail(file ? file.sources[0].node : item.row.node, seq ?? file?.sources[0].seq)
      setFailed(false)
    } catch {
      if (actions?.saved) delete actions.saved.returnRecord
      setFailed(true)
    }
  }
  if (item.activity) {
    const { status, tool, description, check, counts } = item.activity
    const tone = item.laterSuccess ? 'idle' : counts?.failed > 0 ? 'error' : { running: 'active', succeeded: 'success', failed: 'error', interrupted: 'pending', nonzero: 'warning', returned: 'returned' }[status]
    const outcome = activityOutcome(item.activity, t)
    const shell = description && (tool === 'bash' ? 'Bash' : tool === 'pwsh' ? 'PowerShell' : '')
    return React.createElement(item.focusable ? ActionButton : 'div', {
      className: 'dsh-super-code-feedback-step dsh-super-code-feedback-activity', 'data-activity-state': item.laterSuccess ? 'history' : status,
      ...(item.focusable ? { type: 'button', onClick: open, title: label } : {}),
    }, React.createElement(FeedbackMark, { tone, label: outcome }),
    React.createElement('span', { title: tool }, check ? checkTitle(item, t)
      : (item.ordinal ? item.ordinal + '. ' : '') + (shell || actionLabel(t, tool)) + (description ? ' · ' + description : '')),
    React.createElement('small', { 'aria-hidden': !failed }, failed ? label : outcome))
  }
  return React.createElement(React.Fragment, null,
    React.createElement(ActionButton, { type: 'button', className: file ? 'dsh-super-code-feedback-file' : 'dsh-super-code-feedback-open',
      title: file ? file.path : label, 'aria-label': file ? `${label} ${file.path}` : label, disabled: !item.focusable,
      'data-retry': failed || undefined, onClick: open },
      file ? React.createElement(React.Fragment, null,
        React.createElement(Glyph, { type: 'code' }), React.createElement('strong', null, file.name),
        file.directory && React.createElement('small', null, file.directory),
        React.createElement('span', { className: 'dsh-super-code-feedback-file-operation' }, failed ? text(t, 'feedback.retryFile')
          : [...file.operations].map(operation => text(t, 'feedback.file.' + operation)).join(' · ')))
        : React.createElement(React.Fragment, null, label, React.createElement(Glyph, { type: 'arrow' }))),
    comparison && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-feedback-disclosure',
      onClick: () => actions.openComparison(comparison), 'aria-label': text(t, 'feedback.compare') + ' ' + comparison,
      title: text(t, 'feedback.compareHint') }, text(t, 'feedback.diff')),
    actions?.openSource && Number.isSafeInteger(owner?.seq) && React.createElement(ActionButton, {
      type: 'button', className: 'dsh-super-code-feedback-disclosure', 'aria-label': text(t, 'feedback.openSource') + ' ' + comparison,
      onClick: () => {
        try { setSourceFailed(!actions.openSource(actions.sessionId, { file: comparison, changeSeq: owner.seq })) }
        catch { setSourceFailed(true) }
      },
    }, text(t, 'feedback.source')),
    file && React.createElement(FileEvidence, { file, actions, openDetail, t }),
    sourceFailed && React.createElement('p', { className: 'dsh-super-code-state sc-action-result', role: 'alert' }, text(t, 'feedback.sourceUnavailable')),
    failed && React.createElement('p', { className: 'dsh-super-code-state sc-action-result', 'data-tone': 'error', role: 'alert' }, text(t, 'feedback.openError')))
}

// A focused running action may settle into a collapsed group while the user is reading it.
function collapsedActionOwner(items, key) {
  const [id, kind, seq] = JSON.parse(key)
  if (kind !== 'activity') return
  return items.find(item => item.row?.id === id && item.hiddenActions?.includes(seq))?.key
}

function FeedbackVirtualList({ items, root, saved, openDetail, toggle, t, watchCatalog, actions, label = 'feedback.title' }) {
  const viewport = useRef(null), list = useRef(null), pendingFocus = useRef(null)
  const language = localeCode(t)
  const [scroll, setScroll] = useState({ top: saved.feedbackTop || 0, height: 640, width: saved.feedbackWidth || 0 })
  const measurements = useRef(saved.feedbackHeights || new Map())
  const [heightRevision, setHeightRevision] = useState(0)
  const [focused, setFocused] = useState('')
  const layout = useMemo(() => feedbackListLayout(items, measurements.current), [items, heightRevision])
  const range = feedbackListWindow(layout, scroll.top, scroll.height)
  const indices = Array.from({ length: range.end - range.start }, (_, index) => range.start + index)
  const redirect = focused && !layout.byKey.has(focused) && collapsedActionOwner(items, focused)
  const focusIndex = layout.byKey.get(redirect || focused)
  if (focusIndex !== undefined && !indices.includes(focusIndex)) indices.push(focusIndex)
  indices.sort((a, b) => a - b)
  const renderKey = indices.join(',')
  const watched = new Set(root && watchCatalog ? [root] : [])
  for (const index of indices) if (watchCatalog && items[index].row) watched.add(items[index].row.id)
  useLayoutEffect(() => {
    const element = viewport.current
    const measure = () => {
      const width = element.clientWidth
      if (width !== saved.feedbackWidth || language !== saved.feedbackLanguage) {
        saved.feedbackWidth = width; saved.feedbackLanguage = language
        saved.feedbackHeights = new Map(); measurements.current = saved.feedbackHeights; setHeightRevision(value => value + 1)
      }
      setScroll(value => value.top === element.scrollTop && value.height === element.clientHeight && value.width === width
        ? value : { top: element.scrollTop, height: element.clientHeight, width })
    }
    element.scrollTop = saved.feedbackTop || 0; measure()
    const observer = new ResizeObserver(measure); observer.observe(element)
    return () => observer.disconnect()
  }, [saved, language])
  useLayoutEffect(() => {
    const element = viewport.current
    const top = feedbackListAnchor(null, { layout }, saved.feedbackTop ?? 0, element.clientHeight, saved.feedbackPosition)
    element.scrollTop = top; saved.feedbackTop = element.scrollTop
    // Reconnect may briefly remove historical rows. Keep the reader's position until they return or the reader scrolls.
    saved.feedbackPosition ??= feedbackListPosition(items, layout, element.scrollTop)
    setScroll(value => value.top === element.scrollTop ? value : { ...value, top: element.scrollTop })
    if (saved.openDiagnostics) for (const key of saved.openDiagnostics) {
      if (!layout.byKey.has(key) && !collapsedActionOwner(items, key)) saved.openDiagnostics.delete(key)
    }
    // Retain only current identities; long-running sessions must not leak measurements.
    for (const key of measurements.current.keys()) if (!layout.byKey.has(key)) measurements.current.delete(key)
    saved.feedbackHeights = measurements.current
  }, [items, layout, saved])
  useLayoutEffect(() => {
    const rows = [...list.current.children]
    let active = true
    const measure = () => {
      if (!active) return
      const current = measurements.current
      let next = current
      for (const element of rows) {
        // Transforms and scrollTop use layout pixels, including when the host zooms the pane.
        const key = element.dataset.feedbackKey, item = items[layout.byKey.get(key)], height = element.offsetHeight
        if (!item || height <= 0 || current.get(key)?.signature === item.signature && Math.abs(current.get(key).height - height) < .5) continue
        if (next === current) next = new Map(current)
        next.set(key, { signature: item.signature, height })
      }
      if (next === current) return
      measurements.current = next; saved.feedbackHeights = next
      setHeightRevision(value => value + 1)
    }
    measure()
    const observer = new ResizeObserver(measure); rows.forEach(element => observer.observe(element))
    return () => { active = false; observer.disconnect() }
  }, [items, renderKey, scroll.width, language, saved])
  useLayoutEffect(() => {
    const returning = actions?.visible && saved.returnRecord
    const target = redirect || pendingFocus.current?.key || returning
    if (!target) return
    const element = [...list.current.children].find(row => row.dataset.feedbackKey === target)
    const controls = element && [...element.querySelectorAll('button:enabled,summary')].filter(node => node.getClientRects().length)
    const button = !redirect && pendingFocus.current?.backwards ? controls?.at(-1) : controls?.[0]
    if (button) { button.focus({ preventScroll: !redirect }); pendingFocus.current = null; delete saved.returnRecord }
  }, [renderKey, items, layout, focused, redirect, actions?.visible])
  const updateScrollPosition = element => {
    const top = element.scrollTop
    if (saved.feedbackTop === top) return
    saved.feedbackTop = top
    saved.feedbackPosition = feedbackListPosition(items, layout, top)
    setScroll(value => ({ ...value, top }))
  }
  const tab = event => {
    if (event.key !== 'Tab') return
    const current = layout.byKey.get(focused)
    if (current === undefined) return
    const row = event.target.closest('[data-feedback-key]')
    if (!row) return
    const controls = [...row.querySelectorAll('button:enabled,summary')].filter(node => node.getClientRects().length)
    if (event.target !== (event.shiftKey ? controls[0] : controls.at(-1))) return
    const direction = event.shiftKey ? -1 : 1
    for (let index = current + direction; index >= 0 && index < items.length; index += direction) {
      if (!items[index].focusable && !items[index].diagnostic) continue
      event.preventDefault(); pendingFocus.current = { key: items[index].key, backwards: event.shiftKey }; setFocused(items[index].key)
      const top = Math.max(0, Math.min(layout.offsets[index], Math.max(0, layout.height - viewport.current.clientHeight)))
      viewport.current.scrollTop = top
      updateScrollPosition(viewport.current)
      return
    }
  }
  return React.createElement('div', { ref: viewport, className: 'dsh-super-code-feedback-scroll', tabIndex: 0, 'aria-label': text(t, label), onKeyDown: tab,
    onScroll: event => updateScrollPosition(event.currentTarget),
    onFocusCapture: event => setFocused(event.target.closest('[data-feedback-key]')?.dataset.feedbackKey || ''),
    onBlurCapture: event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused('') } },
    [...watched].map(id => React.createElement(AgentCatalogWatch, { key: id, id, watchCatalog })),
    React.createElement('ol', { ref: list, className: 'dsh-super-code-feedback-list', 'aria-label': text(t, label), style: { height: layout.height }, 'data-feedback-total': items.length },
      indices.map(index => {
        const item = items[index], row = item.row, header = item.kind === 'task'
        const indent = row ? Math.min(Math.max(0, row.level - 1), 4) * 16 + (header ? 0 : 14) : 0
        return React.createElement('li', { key: item.key, 'data-feedback-key': item.key, 'data-feedback-kind': item.kind,
          'data-feedback-agent': row?.id, 'data-feedback-depth': row?.level, 'data-feedback-live': row ? row.node.running === true || row.facts?.phase === 'running' : undefined,
          'aria-posinset': index + 1, 'aria-setsize': items.length,
          style: { transform: `translateY(${layout.offsets[index]}px)`, paddingLeft: indent, '--sc-feedback-indent': indent + 'px' } }, React.createElement(FeedbackRowContent, { item, root, openDetail, toggle, t, actions }))
      })))
}
function TaskFeedback({ useSessions, useSessionStatus, sessionId, useInput, inputActions, openComparison, openSource, readTurn, useTabInfo, treeStates, openDetail, refresh, watchCatalog, onToggle, t }) {
  const { tab } = useTabInfo()
  const visible = tab.visible !== false
  const { catalog, statuses } = useVisibleSessions(useSessions, useSessionStatus, sessionId, visible)
  const state = useMemo(() => agentSessionState(catalog, sessionId, statuses), [catalog, sessionId, statuses])
  const view = useMemo(() => buildAgentView(state), [state.byId, state.subagentsByParent, state.current, state.currentAddress])
  const saved = useMemo(() => {
    let value = treeStates.get(tab.signal)
    if (!value || value.root !== view.root) { value = { root: view.root, limit: 200, focused: state.current, expanded: new Set(), collapsed: new Set() }; treeStates.set(tab.signal, value) }
    return value
  }, [treeStates, tab.signal, view.root])
  const catalogs = state.subagentsByParent
  saved.assignments ??= new Map()
  useLayoutEffect(() => { if (visible) recordAssignments(saved.assignments, sharedTasks(view).tasks) }, [saved, visible, view])
  const node = view.nodes.get(sessionId)
  const actions = { saved, visible, sessionId, nodes: view.nodes, readTurn, useInput, inputActions, openComparison, openSource, cwd: node?.cwd || node?.projectionValues?.workingDirectory }
  return React.createElement(TaskFeedbackBody, { key: view.root, view, catalogs, saved, openDetail, refresh, watchCatalog: visible ? watchCatalog : undefined, onToggle, t, actions })
}
function createTaskRefresh() {
  let snapshot = { status: 'idle', failed: [] }
  const listeners = new Set()
  const publish = value => { snapshot = value; for (const listener of listeners) listener() }
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    async run(ids, refresh) {
      if (!ids.length || snapshot.status === 'pending') return
      publish({ status: 'pending', failed: [] })
      const failed = []
      for (let start = 0; start < ids.length; start += 20) {
        const batch = ids.slice(start, start + 20)
        const results = await Promise.allSettled(batch.map(async id => refresh(id)))
        results.forEach((result, index) => {
          if (result.status === 'rejected') failed.push(batch[index])
        })
      }
      publish({ status: failed.length ? 'error' : 'ready', failed })
    },
  }
}

function TaskFeedbackBody({ view, catalogs, saved, openDetail, refresh, watchCatalog, onToggle, t, actions }) {
  // The host unmounts this page when switching tabs. Keep the current refresh with its task list.
  const refreshState = useMemo(() => saved.taskRefresh ||= createTaskRefresh(), [saved])
  const operation = useSyncExternalStore(refreshState.subscribe, refreshState.getSnapshot, refreshState.getSnapshot)
  const refreshButton = useRef(null)
  const [handoff, setHandoff] = useState(null)
  const busy = operation.status === 'pending'
  const model = useMemo(() => taskFeedbackRows(view), [view])
  const lead = model.tasks[0]?.id === view.root && model.tasks[0]
  const draftKey = lead && JSON.stringify([lead.id, lead.progress?.seq, lead.requirement])
  const partial = model.partial || [...view.nodes.keys()].some(id => catalogs?.[id]?.state === 'error')
  const [expanded, setExpanded] = useState(() => saved.feedbackExpanded || new Map())
  const toggle = item => {
    const next = new Map(expanded)
    if (item.expanded) next.delete(item.key)
    else next.set(item.key, item.version)
    saved.feedbackExpanded = next
    setExpanded(next)
  }
  const items = useMemo(() => {
    const rows = feedbackListItems(model, view.root, partial, expanded)
    if (!view.root) rows.unshift({ kind: 'note', key: 'empty', label: 'tree.empty', signature: 'empty' })
    return rows
  }, [model, view.root, partial, expanded])
  const reload = (retry = false) => refreshState.run(retry ? operation.failed : [...view.nodes.keys()], refresh)
  return React.createElement('section', { className: 'dsh-super-code-feedback', 'data-task-feedback': true },
    React.createElement('header', null,
      onToggle ? React.createElement(WorkspaceSectionToggle, { section: 'tasks', expanded: true, onToggle, t })
        : React.createElement('div', { className: 'dsh-super-code-title-line' }, React.createElement(Glyph, { type: 'context' }), React.createElement('h2', null, text(t, 'feedback.title'))),
      lead?.requirement && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button',
        onClick: () => setHandoff(handoff?.key === draftKey ? null : { key: draftKey, value: handoffText(lead, model, t) }) }, text(t, 'handoff.open')),
      React.createElement(ActionButton, { ref: refreshButton, type: 'button', className: 'dsh-super-code-icon-button', title: text(t, 'feedback.refresh'), 'aria-label': text(t, 'feedback.refresh'),
        disabled: !view.root, 'aria-busy': busy, 'aria-disabled': busy, 'data-action-refresh': '', onClick: () => void reload() }, React.createElement(IconRefreshOutline16))),
    React.createElement('div', { className: 'dsh-super-code-feedback-refresh', role: 'status' },
      busy ? React.createElement('span', { className: 'sc-action-wait' }, text(t, 'feedback.refreshing'))
        : operation.status === 'ready' && React.createElement('span', { className: 'sc-action-result' }, text(t, 'feedback.refreshed'))),
    operation.status === 'error' && React.createElement('div', { className: 'dsh-super-code-feedback-refresh sc-action-result' },
      React.createElement('span', { role: 'alert' }, text(t, 'feedback.refreshError', { count: operation.failed.length })),
      React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', onClick: () => {
        refreshButton.current?.focus({ preventScroll: true })
        void reload(true)
      } }, text(t, 'feedback.retryRefresh'))),
    handoff && handoff.key === draftKey && React.createElement(Handoff, { draft: handoff.value,
      setDraft: value => setHandoff(value === null ? null : { key: draftKey, value }), t }),
    model.tasks[0]?.id === view.root && model.tasks[0]?.progress && model.tasks[0].requirement &&
      React.createElement(RequirementChecks, { key: JSON.stringify([model.tasks[0].progress.seq, model.tasks[0].requirement]), row: model.tasks[0], saved, t }),
    React.createElement(FeedbackVirtualList, { items, root: view.root, saved, openDetail, toggle, t, watchCatalog, actions }))
}

export { FeedbackTools, feedbackToolSummary, TaskFeedback, feedbackListAnchor, feedbackListIndex, feedbackListItems, feedbackListLayout, feedbackListWindow, feedbackStatus, taskFeedbackRows }
