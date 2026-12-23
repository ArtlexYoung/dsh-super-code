/** UI-only facts from the existing journal. Never emits messages or changes execution. */
import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'
import { z } from 'zod'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { recordedToolResult } from './dsh/adapters/host-messages.js'
import { checkKind, testCounts, isShellTool, toolOutcome, type ToolCompletion, type ToolOutcome } from './task-feedback-outcome.js'

const LIMIT = { activities: 80, files: 160, pending: 64, todos: 200, history: 20 }
const phaseSchema = z.enum(['idle', 'running', 'waiting', 'error', 'interrupted'])
const fileSchema = z.object({ path: z.string(), operation: z.enum(['write', 'edit', 'create', 'patch']),
  seq: z.number(), tool: z.string(), callId: z.string() }).strict()
const activitySchema = z.object({
  check: z.enum(['tests', 'types', 'lint', 'build', 'combined']).optional(),
  checkGroup: z.int().nonnegative().optional(),
  checkedAt: z.int().nonnegative().optional(),
  errorCode: z.string().optional(),
  counts: z.object({ passed: z.int().nonnegative(), failed: z.int().nonnegative() }).strict().optional(),
  turn: z.number().optional(), step: z.number().optional(), callId: z.string(), tool: z.string(), description: z.string(), described: z.literal(true).optional(), seq: z.number(),
  status: z.enum(['running', 'succeeded', 'failed', 'interrupted', 'nonzero', 'returned']), exitCode: z.int().optional(), parent: z.string() }).strict()
  .refine(row => row.status === 'nonzero' ? row.exitCode !== undefined && row.exitCode !== 0
    : row.exitCode === undefined || row.status === 'succeeded' && row.exitCode === 0)
const pendingSchema = z.object({ parent: z.string().optional(), callId: z.string(), tool: z.string(), turn: z.number(), step: z.number(), seq: z.number(),
  files: z.array(fileSchema.omit({ seq: true, tool: true, callId: true })),
}).strict()
const todoSchema = z.object({ content: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })
const historySchema = z.object({ seq: z.number(), request: z.string(), todos: z.array(todoSchema).max(LIMIT.todos), omittedTodos: z.number() }).strict()
const goalSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('recorded'), text: z.string(), status: z.string() }).strict()])
const progressSchema = z.object({ turn: z.number(), seq: z.number(), startedAt: z.number(), updatedAt: z.number(),
  message: z.object({ seq: z.number(), text: z.string() }).strict().nullable(),
}).strict()
const viewSchema = z.object({ result: z.string().optional(), progress: progressSchema.nullable(), request: z.string(), latestRequest: z.string(), phase: phaseSchema, goal: goalSchema,
  todos: z.array(todoSchema).max(LIMIT.todos), activities: z.array(activitySchema).max(LIMIT.activities),
  files: z.array(fileSchema).max(LIMIT.files), omittedActivities: z.number(), omittedFiles: z.number(), omittedTodos: z.number(),
  history: z.array(historySchema).max(LIMIT.history), omittedRequests: z.number(),
}).strict()
const stateSchema = viewSchema.extend({ inherited: z.number(), cursor: z.number(), cwd: z.string(),
  checkGroups: z.array(z.object({ digest: z.string(), seq: z.int().nonnegative() }).strict()).max(LIMIT.activities),
  pending: z.array(pendingSchema).max(LIMIT.pending), approvals: z.array(z.string()).max(LIMIT.pending),
  finalReply: z.string().optional(), requestSeq: z.number(), lastTodos: z.array(todoSchema).max(LIMIT.todos), lastOmittedTodos: z.number(),
}).strict()
interface FileFact { path: string; operation: 'write' | 'edit' | 'create' | 'patch'; seq: number; tool: string; callId: string }
interface Activity {
  check?: ReturnType<typeof checkKind>; counts?: ReturnType<typeof testCounts>; checkedAt?: number; errorCode?: string
  checkGroup?: number
  turn?: number; step?: number; callId: string; tool: string; description: string; described?: true; seq: number;
  status: 'running' | ToolOutcome['status']; exitCode?: number; parent: string }
interface TaskProgress { turn: number; seq: number; startedAt: number; updatedAt: number; message: { seq: number; text: string } | null }
export interface TaskFeedbackView {
  progress: TaskProgress | null
  result?: string
  request: string; latestRequest: string; phase: 'idle' | 'running' | 'waiting' | 'error' | 'interrupted'
  goal: { kind: 'none' } | { kind: 'recorded'; text: string; status: string }
  todos: { content: string; status: 'pending' | 'in_progress' | 'completed' }[]
  activities: Activity[]; files: FileFact[]; omittedActivities: number; omittedFiles: number; omittedTodos: number
  history: { seq: number; request: string; todos: TaskFeedbackView['todos']; omittedTodos: number }[]
  omittedRequests: number
}
export interface TaskFeedbackState extends TaskFeedbackView {
  inherited: number; cursor: number; cwd: string; approvals: string[]
  checkGroups: { digest: string; seq: number }[]
  finalReply?: string
  requestSeq: number; lastTodos: TaskFeedbackView['todos']; lastOmittedTodos: number
  pending: { parent?: string; callId: string; tool: string; turn: number; step: number; seq: number; files: { path: string; operation: FileFact['operation'] }[] }[]
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { superCodeFeedback: TaskFeedbackState }
  interface SessionProjectionMap { superCodeFeedback: TaskFeedbackView }
}

function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, any>
}
function parse(value: unknown): Record<string, any> {
  if (typeof value !== 'string') return object(value)
  // Avoid decoding unbounded tool arguments while folding old histories.
  if (value.length > 2_000_000) return {}
  try { return object(JSON.parse(value)) } catch { return {} }
}
function text(value: unknown, max = 1600): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed.length <= max) return trimmed
  const high = trimmed.charCodeAt(max - 1), low = trimmed.charCodeAt(max)
  // Keep the existing code-unit budget without splitting an emoji or extension Han character.
  if (high >= 0xD800 && high <= 0xDBFF && low >= 0xDC00 && low <= 0xDFFF) max--
  return trimmed.slice(0, max)
}
function filePath(path: unknown, cwd: string): string {
  if (typeof path !== 'string' || !path.trim() || path.length > 4096 || path.includes('\0')) return ''
  const paths = /^[a-z]:[\\/]|^\\\\/i.test(cwd || path) ? win32 : posix
  return paths.isAbsolute(path) ? paths.normalize(path) : cwd ? paths.resolve(cwd, path) : paths.normalize(path)
}

/** Only named filesystem tools are evidence; shell text is never treated as a file mutation. */
function fileCandidates(name: string, args: Record<string, any>, cwd: string): TaskFeedbackState['pending'][number]['files'] {
  const path = filePath(args.file_path ?? args.path, cwd)
  if (path && ['write', 'write_file'].includes(name)) return [{ path, operation: 'write' }]
  if (path && ['edit', 'edit_file'].includes(name)) return [{ path, operation: 'edit' }]
  if (path && name === 'str_replace_editor' && ['create', 'str_replace', 'insert'].includes(args.command)) {
    return [{ path, operation: args.command === 'create' ? 'create' : 'edit' }]
  }
  // No parsing of apply_patch inside arbitrary shell commands or program text.
  // Native patch diffs omit creates and unbounded deletions; no-op updates have no diff.
  if (name === 'apply_patch') {
    const native = typeof args.input === 'string', patch = native ? args.input : args.patch
    if (typeof patch !== 'string' || patch.length > 2_000_000) return []
    const markers = native
      ? /^\*\*\* (?:Add File: |Delete File: |Move to: |Update File: (?=[^\r\n]+\r?\n\*\*\* Move to: ))([^\r\n]+)/gm
      : /^\*\*\* (?:Add|Update|Delete) File: ([^\r\n]+)/gm
    const files: TaskFeedbackState['pending'][number]['files'] = []
    let scanned = 0
    for (const match of patch.matchAll(markers)) {
      if (scanned++ === LIMIT.files) break
      const path = filePath(native ? match[1]!.trimEnd() : match[1], cwd)
      if (path) files.push({ path, operation: 'patch' })
    }
    return files
  }
  return []
}
function activityLabel(name: string, args: Record<string, unknown>): Pick<Activity, 'description' | 'described' | 'check'> {
  const description = text(args.description, 240)
  if (isShellTool(name)) {
    const check = checkKind(args.command)
    const visible = description && description !== text(args.command, 240)
    return { description: visible ? description : '', ...(visible ? { described: true } : {}), ...(check ? { check } : {}) }
  }
  return { description: description || text(args.file_path ?? args.path, 240) || text(args.query, 240) || text(args.action, 240) }
}
// Match the recorded invocation, including workdir and flags. Only its first event number goes to the UI.
function checkDigest(tool: string, args: Record<string, unknown>): string | undefined {
  const options = Object.keys(args).filter(key => key !== 'description').sort()
  if (options.some(key => !['string', 'boolean', 'number'].includes(typeof args[key]))) return
  return createHash('sha256').update(JSON.stringify([tool, options.map(key => [key, args[key]])])).digest('hex')
}

function begin(state: TaskFeedbackState, data: Record<string, any>, seq: number, nested: boolean): TaskFeedbackState {
  const callId = text(nested ? data.subCallId : data.callId, 512), name = text(data.name, 120)
  const turn = data.turn ?? -1, step = data.step ?? -1
  const parent = nested ? text(data.parentCallId, 512) : undefined
  if (!callId || !name || state.pending.some(row => row.callId === callId && row.parent === parent
    && (nested || row.turn === turn && row.step === step))) return state
  // A nested start may have aged out of the smaller pending-file window.
  if (nested && state.activities.some(row => row.status === 'running' && row.turn === undefined
    && row.callId === callId && row.parent === parent)) return state
  const args = parse(data.arguments)
  const activity: Activity = { callId, tool: name, ...activityLabel(name, args), seq, status: 'running', parent: parent ?? '', ...(nested ? {} : { turn, step }) }
  let checkGroups = state.checkGroups
  const digest = activity.check && checkDigest(name, args)
  if (digest) {
    const group = checkGroups.find(item => item.digest === digest)
    activity.checkGroup = group?.seq ?? seq
    if (!group) checkGroups = [...checkGroups, { digest, seq }]
  }
  return { ...state, checkGroups, activities: [...state.activities, activity],
    pending: [...state.pending, { callId, tool: name, turn, step, seq, ...(nested ? { parent } : {}),
      files: fileCandidates(name, args, state.cwd) }] }
}
/** Apply both limits after a complete event, including legacy PTC results without a start. */
function limitCalls(state: TaskFeedbackState): TaskFeedbackState {
  if (state.pending.length > LIMIT.pending) state = { ...state, pending: state.pending.slice(-LIMIT.pending) }
  if (state.activities.length <= LIMIT.activities) return state
  const activities = [...state.activities]
  const start = state.progress?.seq
  // Keep the same three exceptional outcomes that the sidebar puts first.
  const issues = new Map<Activity['status'], Activity>()
  if (start !== undefined) for (const row of activities) {
    if (row.seq >= start && ['failed', 'nonzero', 'interrupted'].includes(row.status)) issues.set(row.status, row)
  }
  let index = activities.findIndex(row => row.status !== 'running' && issues.get(row.status) !== row)
  if (index < 0) index = activities.findIndex(row => row.status !== 'running')
  const [removed] = activities.splice(Math.max(0, index), 1)
  const omitted = start === undefined || removed!.seq >= start
  const group = removed!.checkGroup
  const checkGroups = group !== undefined && !activities.some(row => row.checkGroup === group)
    ? state.checkGroups.filter(item => item.seq !== group) : state.checkGroups
  return { ...state, checkGroups, activities, omittedActivities: state.omittedActivities + Number(omitted) }
}
/** New tools can expose applied diffs through the existing presentation metadata. */
function metadataFiles(meta: unknown, cwd: string, nativeHunks: boolean): TaskFeedbackState['pending'][number]['files'] {
  const diffs = object(meta).diffs
  if (!Array.isArray(diffs)) return []
  return diffs.slice(0, LIMIT.files).flatMap(value => {
    const diff = object(value), path = filePath(diff.path, cwd)
    const valid = (diff.oldText === null || typeof diff.oldText === 'string') && typeof diff.newText === 'string'
    // Native hunks may differ only in the final newline, which is absent from hunk text.
    return path && valid && (nativeHunks || diff.oldText !== diff.newText) ? [{ path, operation: 'patch' as const }] : []
  })
}
function completedFiles(call: TaskFeedbackState['pending'][number], meta: unknown, cwd: string): TaskFeedbackState['pending'][number]['files'] {
  const data = object(meta), applied = metadataFiles(data, cwd, ['write', 'edit', 'apply_patch'].includes(call.tool))
  if (call.tool === 'apply_patch' && typeof data.stopped === 'boolean') return data.stopped ? applied : [...call.files, ...applied]
  if (applied.length) return applied
  if (call.tool === 'write' && data.operation === 'create') {
    const path = filePath(data.path, cwd)
    if (path) return [{ path, operation: 'write' }]
  }
  // Legacy writes omit the operation, so an empty diff can still mean a new file.
  if (Array.isArray(data.diffs) && !data.diffs.length && (call.tool === 'edit' || call.tool === 'write' && data.operation === 'update')) return []
  return call.files
}
function finish(state: TaskFeedbackState, seq: number, result: ToolCompletion, parent?: string): TaskFeedbackState {
  const { callId, turn, step, meta } = result
  // Native and nested tools can share the same model-supplied ID. An absent
  // parent denotes a native call, even for older journals without turn data.
  const matches = (row: { turn?: number; step?: number }) =>
    (turn === undefined || row.turn === turn) && (step === undefined || row.step === step)
  const call = state.pending.find(row => row.callId === callId && row.parent === parent && matches(row))
  const activity = call ? undefined : state.activities.find(row => row.callId === callId && row.status === 'running'
    && (parent === undefined ? row.turn !== undefined && matches(row) : row.turn === undefined && row.parent === parent))
  const started = call ?? activity
  if (!started) return state
  const outcome = toolOutcome(started.tool, result)
  // Model IDs can repeat in later steps, and PTC IDs repeat with their parent.
  // The start event identifies this instance without changing public call IDs.
  const activities = state.activities.map(row => {
    if (row.seq !== started.seq) return row
    const counts = row.check === 'tests' && (outcome.status === 'succeeded' || outcome.status === 'nonzero')
      ? testCounts(result.output) : undefined
    const code = result.isError && typeof result.errorCode === 'string' &&
      ['UNKNOWN_TOOL', 'INVALID_ARGUMENTS', 'PERMISSION_DENIED', 'ABORTED', 'ABORTED_BEFORE_DISPATCH', 'TIMEOUT'].includes(result.errorCode)
      ? result.errorCode : undefined
    return { ...row, ...outcome, ...(code ? { errorCode: code } : {}), ...(row.check ? { checkedAt: seq } : {}), ...(counts ? { counts } : {}) }
  })
  const files = [...state.files]
  // Completion evidence outlives the bounded display window of recent activity.
  if (outcome.status === 'succeeded' && call) for (const file of completedFiles(call, meta, state.cwd)) {
    const index = files.findIndex(row => row.path === file.path)
    if (index >= 0) files.splice(index, 1)
    files.push({ ...file, seq, tool: call.tool, callId })
  }
  return { ...state, activities, pending: state.pending.filter(row => row !== call), files: files.slice(-LIMIT.files),
    omittedFiles: state.omittedFiles + Math.max(0, files.length - LIMIT.files) }
}

/** A new user request archives the preceding facts, even after turn/start reset the live todos. */
function archiveRequest(state: TaskFeedbackState): Pick<TaskFeedbackView, 'history' | 'omittedRequests'> {
  if (state.requestSeq < 0) return { history: state.history, omittedRequests: state.omittedRequests }
  const all = [...state.history, { seq: state.requestSeq, request: state.latestRequest,
    todos: state.lastTodos, omittedTodos: state.lastOmittedTodos }]
  const history = all.slice(-LIMIT.history)
  // The history has one shared checklist budget, rather than 200 steps per request.
  let remaining = LIMIT.todos
  for (let i = history.length - 1; i >= 0; i--) {
    const row = history[i]!, kept = Math.min(remaining, row.todos.length)
    if (kept < row.todos.length) history[i] = { ...row, todos: row.todos.slice(0, kept), omittedTodos: row.omittedTodos + row.todos.length - kept }
    remaining -= kept
  }
  return { history, omittedRequests: state.omittedRequests + all.length - history.length }
}

// Closing qualifications often follow a blank line. Keep both ends without splitting a surrogate pair.
function replySummary(value: string): string {
  const reply = value.trim()
  if (reply.length <= 1600) return reply
  const start = reply.length - 796
  const tail = reply.charCodeAt(start) >= 0xDC00 && reply.charCodeAt(start) <= 0xDFFF ? start + 1 : start
  return text(reply, 800) + '\n…\n' + reply.slice(tail)
}

function assistantReply(state: TaskFeedbackState, event: SessionEvent): TaskFeedbackState {
  const data = object(event.data), progress = state.progress
  if (!progress || progress.turn !== data.turn || !['running', 'waiting'].includes(state.phase)) return state
  const blocks: unknown[] = Array.isArray(data.message?.content) ? data.message.content : []
  const publicBlocks = blocks.map(object)
  const visible = publicBlocks.filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n').trim()
  const usesTool = publicBlocks.some(block => ['tool-call', 'tool_use'].includes(block.type))
  if (!visible && !(usesTool && state.finalReply)) return state
  const next = { ...state }
  // A fenced answer belongs in the completed result, never in the progress sentence.
  const summary = text(visible.split(/\n\s*\n/, 1)[0], 320)
  if (summary && !summary.startsWith('```') && !summary.startsWith('~~~'))
    next.progress = { ...progress, message: { seq: event.seq, text: summary } }
  if (usesTool) delete next.finalReply
  else next.finalReply = replySummary(visible)
  return next
}

/** Pure, bounded and idempotent for repeated event delivery. Fork history is not attributed to a child. */
export function foldTaskFeedback(state: TaskFeedbackState, event: SessionEvent): TaskFeedbackState {
  if (event.seq < state.inherited || event.seq <= state.cursor) return state
  const data = object(event.data), type: string = event.type
  let next: TaskFeedbackState = state
  if (type === 'user/message' && data.source?.kind === 'user') {
    const request = text((Array.isArray(data.content) ? data.content : []).map(object)
      .filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n'), 4000)
    if (request) {
      next = { ...next, ...archiveRequest(state), request: state.request || request, latestRequest: request,
        requestSeq: event.seq, lastTodos: [], lastOmittedTodos: 0 }
      if (state.goal.kind === 'recorded' && ['complete', 'completed', 'cancelled'].includes(state.goal.status))
        next.goal = { kind: 'none' }
      delete next.result
      delete next.finalReply
    }
  }
  if (type === 'goal/change') {
    if (data.operation === 'clear') next = { ...next, goal: { kind: 'none' } }
    else if (text(data.goal?.objective)) {
      const phase = text(data.goal.phase, 40)
      next = { ...next, goal: { kind: 'recorded', text: text(data.goal.objective, 4000), status: phase === 'complete' ? 'completed' : phase } }
    }
  }
  if (type === 'todo/write' && Array.isArray(data.todos)) {
    const todos = data.todos.slice(0, LIMIT.todos).flatMap((item: unknown) => {
      const parsed = todoSchema.safeParse(item)
      return parsed.success ? [{ ...parsed.data, content: text(parsed.data.content, 800) }] : []
    })
    next = { ...next, todos, omittedTodos: data.todos.length - todos.length,
      lastTodos: todos, lastOmittedTodos: data.todos.length - todos.length }
  }
  if (type === 'turn/start') {
    next = { ...next, progress: { turn: data.turn, seq: event.seq, startedAt: event.time, updatedAt: event.time, message: null }, phase: 'running', todos: [], omittedTodos: 0, omittedActivities: 0, approvals: [],
      pending: [], checkGroups: [], activities: state.activities.map(row => row.status === 'running' ? { ...row, status: 'interrupted' } : row) }
    delete next.result
    delete next.finalReply
  }
  if (type === 'turn/end') {
    next = { ...next, ...(data.reason?.kind === 'completed' && next.finalReply ? { result: next.finalReply } : {}), phase: ['error', 'max-tokens'].includes(data.reason?.kind) ? 'error' : ['aborted', 'interrupted'].includes(data.reason?.kind) ? 'interrupted' : 'idle',
      pending: [], approvals: [], activities: state.activities.map(row => row.status === 'running' ? { ...row, status: 'interrupted' } : row) }
    delete next.finalReply
  }
  if (type === 'approval/asked' && typeof data.id === 'string') next = { ...next, phase: 'waiting', approvals: [...new Set([...state.approvals, data.id])].slice(-LIMIT.pending) }
  if (type === 'approval/decided' && state.approvals.includes(data.id)) {
    const approvals = state.approvals.filter(id => id !== data.id)
    next = { ...next, approvals, phase: approvals.length ? 'waiting' : state.phase === 'waiting' ? 'running' : state.phase }
  }
  if (type === 'tool/call' || type === 'tool/ptc-dispatch-start') {
    next = { ...limitCalls(begin(next, data, event.seq, type === 'tool/ptc-dispatch-start')) }
    delete next.finalReply
  }
  if (type === 'tool/result') {
    const result = recordedToolResult(data.message)
    if (result.kind === 'record') next = finish(next, event.seq, { callId: result.callId, isError: result.isError,
      turn: data.turn, step: data.step, errorCode: data.error?.code, meta: object(data.meta), output: result.texts.at(-1) })
  }
  if (type === 'tool/ptc-dispatch' && typeof data.subCallId === 'string' && typeof data.isError === 'boolean') {
    const last = Array.isArray(data.content) ? data.content.at(-1) : undefined
    next = limitCalls(finish(begin(next, data, event.seq, true), event.seq, { callId: data.subCallId, isError: data.isError,
      errorCode: data.error?.code, meta: object(data.meta), output: last?.type === 'text' ? last.text : undefined }, text(data.parentCallId, 512)))
    if (next !== state) delete next.finalReply
  }
  if (type === 'assistant/message') next = assistantReply(next, event)
  const visibleChange = type === 'assistant/message' ? next.progress !== state.progress : next !== state
  if (visibleChange && next.progress && (['running', 'waiting'].includes(next.phase) || type === 'turn/end')) next = { ...next, progress: { ...next.progress, updatedAt: event.time } }
  return next === state ? state : { ...next, cursor: event.seq }
}

export const taskFeedbackProjection: ProjectionDefinition<'superCodeFeedback', TaskFeedbackState> & {
  wire: NonNullable<ProjectionDefinition<'superCodeFeedback', TaskFeedbackState>['wire']>
} = {
  // Rebuild command groups from journal events when loading older checkpoints.
  key: 'superCodeFeedback', stateVersion: 17, stateSchema,
  init: (header, inherited) => ({ progress: null, request: '', latestRequest: '', goal: { kind: 'none' }, phase: 'idle', todos: [], activities: [], files: [],
    omittedActivities: 0, omittedFiles: 0, omittedTodos: 0, pending: [], approvals: [], history: [], omittedRequests: 0,
    requestSeq: -1, lastTodos: [], lastOmittedTodos: 0, checkGroups: [], inherited, cursor: -1, cwd: header.cwd ?? '' }),
  apply: foldTaskFeedback,
  wire: { viewSchema, view: state => {
    const { inherited: _inherited, cursor: _cursor, cwd: _cwd, pending: _pending, approvals: _approvals, checkGroups: _checkGroups,
      finalReply: _finalReply, requestSeq: _requestSeq, lastTodos: _lastTodos, lastOmittedTodos: _lastOmittedTodos, ...view } = state
    return view
  } },
}
