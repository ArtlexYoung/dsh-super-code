import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime, defineTool } from '@deepseek-ai/dsh-tools'
import { SessionStore, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { createUserMessage, createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { taskFeedbackProjection as projection, foldTaskFeedback as fold } from '../src/task-feedback-projection.js'
const initial = (inherited = 0, cwd = '/project') => projection.init({ cwd } as SessionHeader, inherited as SessionLogOffset)
const event = (seq: number, type: string, data: any): SessionEvent => ({ seq, time: seq * 1000, type, data }) as SessionEvent
const call = (seq: number, id: string, name: string, args: object | string) => event(seq, 'tool/call', { turn: 1, step: 1, callId: id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) })
const result = (seq: number, id: string, failed = false, modern = true, meta = {}) => event(seq, 'tool/result', { turn: 1, step: 1, meta,
  message: modern ? { role: 'tool', toolCallId: id, isError: failed, content: [{ type: 'text', text: 'result' }] }
    : { content: [{ type: 'tool-result', toolCallId: id, isError: failed, content: [{ type: 'text', text: 'result' }] }] } })

test('feedback reads user text and explicit goals/todos without creating a plan or altering events', () => {
  const e = event(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Implement the sidebar' }] })
  const original = structuredClone(e)
  let state = fold(initial(), e)
  assert.equal(state.request, 'Implement the sidebar')
  assert.deepEqual(state.todos, [])
  assert.deepEqual(state.goal, { kind: 'none' })
  state = fold(state, event(2, 'user/message', { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Not a user goal' }] }))
  assert.equal(state.request, 'Implement the sidebar')
  state = fold(state, event(3, 'goal/change', { goal: { objective: 'Explicit goal', phase: 'active' } }))
  assert.deepEqual(state.goal, { kind: 'recorded', text: 'Explicit goal', status: 'active' })
  state = fold(state, event(4, 'todo/write', { todos: [{ content: 'Verify', status: 'in_progress' }] }))
  assert.equal(state.todos[0]?.status, 'in_progress')
  state = fold(state, event(5, 'turn/end', { reason: { kind: 'completed' } }))
  assert.equal(state.phase, 'idle')
  assert.equal(state.todos[0]?.status, 'in_progress', 'an ended turn does not complete a task')
  state = fold(state, event(6, 'goal/change', { operation: 'clear' }))
  assert.deepEqual(state.goal, { kind: 'none' })
  assert.deepEqual(e, original)
})

test('unknown tools remain visible and unrelated events keep the same projection reference', () => {
  const state = initial()
  assert.equal(fold(state, event(0, 'future/optimization', { change: 'new optimization' })), state)
  assert.equal(fold(state, event(1, 'assistant/attempt', { stream: [] })), state)
  const next = fold(state, call(2, 'custom', 'new_agent_tool', { description: 'Run a new tool' }))
  assert.equal(next.activities[0]?.description, 'Run a new tool')
  assert.equal(next.activities[0]?.status, 'running')
  assert.equal(fold(next, result(3, 'custom')).activities[0]?.status, 'succeeded')
  assert.equal(next.files.length, 0)
})

test('earlier requests retain their explicit steps after the host clears the live checklist for a new turn', () => {
  let state = fold(initial(), event(1, 'turn/start', { turn: 1 }))
  state = fold(state, event(2, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Original task' }] }))
  state = fold(state, event(3, 'todo/write', { todos: [{ content: 'First step', status: 'in_progress' }] }))
  state = fold(state, event(4, 'turn/end', { reason: { kind: 'completed' } }))
  state = fold(state, event(5, 'turn/start', { turn: 2 }))
  assert.deepEqual(state.todos, [], 'live todos follow the host turn boundary')
  // Restoring a checkpoint between turn/start and user/message must retain the old plan.
  state = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  state = fold(state, event(6, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Follow-up task' }] }))
  assert.deepEqual(state.history, [{ seq: 2, request: 'Original task', todos: [{ content: 'First step', status: 'in_progress' }], omittedTodos: 0 }])
  state = fold(state, event(7, 'todo/write', { todos: [{ content: 'Next step', status: 'pending' }] }))
  const saved = structuredClone(state.history)
  state = fold(state, event(8, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Final request' }] }))
  assert.equal(state.request, 'Original task')
  assert.equal(state.latestRequest, 'Final request')
  assert.equal(state.history.length, 2)
  assert.deepEqual(state.history[0], saved[0], 'later plans must not rewrite an earlier request')
  assert.equal(state.history[1]?.request, 'Follow-up task')
  assert.equal(state.history[1]?.todos[0]?.content, 'Next step')
  assert.equal(state.history[0]?.todos[0]?.status, 'in_progress', 'ending a turn never invents task completion')
  const view = projection.wire.view(state)
  assert.equal('lastTodos' in view, false)
  assert.equal('requestSeq' in view, false)
  assert.doesNotThrow(() => projection.wire.viewSchema.parse(view))
  assert.ok(projection.stateVersion > 1, 'old cached projections must rebuild to recover historical requests')
})

test('historical requests are bounded, source-isolated and idempotent without losing duplicate user requests', () => {
  let state = initial(10)
  const user = (seq: number, source = 'user') => event(seq, 'user/message', { source: { kind: source }, content: [{ type: 'text', text: 'Same request' }] })
  state = fold(state, user(1))
  state = fold(state, user(10, 'plugin'))
  assert.deepEqual(state.history, [])
  assert.equal(state.latestRequest, '')
  for (let i = 0; i < 24; i++) {
    const e = user(11 + i * 3)
    state = fold(state, e)
    assert.equal(fold(state, e), state)
    state = fold(state, event(12 + i * 3, 'todo/write', { todos: Array.from({ length: 30 }, (_, n) => ({ content: `Step ${i}/${n}`, status: 'pending' })) }))
    state = fold(state, event(13 + i * 3, 'turn/start', { turn: i + 1 }))
  }
  assert.equal(state.history.length, 20)
  assert.equal(new Set(state.history.map(row => row.seq)).size, 20)
  assert.equal(state.omittedRequests, 3)
  assert.ok(state.history.reduce((sum, row) => sum + row.todos.length, 0) <= 200)
  assert.ok(state.history.some(row => row.omittedTodos > 0))
  assert.equal(state.history.at(-1)?.todos.length, 30, 'recent explicit plans take priority within the history budget')
  assert.doesNotThrow(() => projection.stateSchema.parse(state))
})

test('upgrading a v1 host checkpoint rebuilds intermediate requests and plans from the original journal', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const user = (seq: number, text: string) => event(seq, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
  const events = [event(0, 'turn/start', { turn: 1 }), user(1, 'First request'),
    event(2, 'todo/write', { todos: [{ content: 'First plan', status: 'pending' }] }), event(3, 'turn/end', { reason: { kind: 'completed' } }),
    event(4, 'turn/start', { turn: 2 }), user(5, 'Middle request'),
    event(6, 'todo/write', { todos: [{ content: 'Middle plan', status: 'completed' }] }), event(7, 'turn/end', { reason: { kind: 'completed' } }),
    event(8, 'turn/start', { turn: 3 }), user(9, 'Latest request')]
  const old = { superCodeFeedback: { ver: 1, seq: events.at(-1)!.seq, val: { request: 'First request', latestRequest: 'Latest request', todos: [] } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const restored = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  const facts = restored.snapshot.values.superCodeFeedback!
  assert.deepEqual(facts.history.map(row => row.request), ['First request', 'Middle request'])
  assert.equal(facts.history[0]?.todos[0]?.content, 'First plan')
  assert.equal(facts.history[1]?.todos[0]?.status, 'completed')
  assert.equal(facts.latestRequest, 'Latest request')
  assert.equal(restored.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
  assert.throws(() => ctx.sessionProjections.restore(old, events.slice(5), 5 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset), /re-read from seq 0/)
})

test('both published result layouts require matching successful completion for file attribution', () => {
  for (const modern of [true, false]) {
    const before = fold(initial(), call(1, 'edit', 'edit', { file_path: './src/app.ts' }))
    assert.equal(before.files.length, 0)
    assert.equal(fold(before, result(2, 'wrong', false, modern)).files.length, 0)
    assert.equal(fold(before, result(2, 'edit', true, modern)).files.length, 0)
    const after = fold(before, result(2, 'edit', false, modern))
    assert.equal(after.files[0]?.path, '/project/src/app.ts')
    assert.equal(after.activities[0]?.status, 'succeeded')
    assert.equal(fold(after, result(2, 'edit', false, modern)), after)
    assert.equal(fold(after, result(3, 'edit', false, modern)).files.length, 1)
  }
})

test('pending native calls match turn and step and parallel results may finish out of order', () => {
  let state = fold(initial(), call(1, 'a', 'write', { file_path: 'a.ts' }))
  state = fold(state, call(2, 'b', 'edit', { file_path: 'b.ts' }))
  assert.equal(fold(state, { ...result(3, 'a'), data: { ...result(3, 'a').data, step: 9 } } as SessionEvent), state)
  state = fold(state, result(4, 'b'))
  state = fold(state, result(5, 'a'))
  assert.deepEqual(state.files.map(file => file.path).sort(), ['/project/a.ts', '/project/b.ts'])
  assert.equal(state.pending.length, 0)
})

test('slow successful calls retain file evidence both in the live window and with a legacy evicted row', () => {
  for (const modern of [true, false]) for (const metadata of [true, false]) {
    let seq = 1
    let state = fold(initial(), call(seq++, 'slow', metadata ? 'future_editor' : 'edit', { file_path: 'slow.ts' }))
    state = fold(state, call(seq++, 'outer', 'run_code', {}))
    for (let i = 0; i < 81; i++) {
      const data = { subCallId: `read-${i}`, parentCallId: 'outer', rootCallId: 'outer', name: 'read', arguments: { file_path: `read-${i}.ts` } }
      state = fold(state, event(seq++, 'tool/ptc-dispatch-start', data))
      state = fold(state, event(seq++, 'tool/ptc-dispatch', { ...data, isError: false }))
    }
    assert.deepEqual(state.activities.filter(row => row.status === 'running').map(row => row.callId), ['slow', 'outer'])
    assert.equal(state.pending.length, 2)
    state = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
    const meta = metadata ? { diffs: [{ path: 'applied.ts', oldText: 'before', newText: 'after' }] } : {}
    const live = fold(state, result(seq, 'slow', false, modern, meta))
    assert.equal(live.activities.find(row => row.callId === 'slow')?.status, 'succeeded')
    // v12 dropped the oldest rows before the pending file facts expired.
    state = { ...state, activities: state.activities.filter(row => row.callId !== 'slow') }
    assert.equal(state.activities.some(row => row.callId === 'slow'), false)
    assert.deepEqual(fold(state, result(seq, 'slow', true, modern, meta)).files, [], 'failed calls never claim file changes')
    const completed = fold(state, result(seq++, 'slow', false, modern, meta))
    assert.deepEqual(live.files, completed.files)
    assert.deepEqual(completed.files, [{ path: metadata ? '/project/applied.ts' : '/project/slow.ts',
      operation: metadata ? 'patch' : 'edit', seq: seq - 1, tool: metadata ? 'future_editor' : 'edit', callId: 'slow' }])
    assert.equal(completed.pending.length, 1)
    assert.equal(fold(completed, result(seq++, 'outer', false, modern)).pending.length, 0)
    assert.deepEqual(completed.activities, state.activities, 'completion must not reinsert an evicted display activity')
  }
})

test('slow PTC completion consumes one pending call both in the live window and with a legacy evicted row', () => {
  const data = { subCallId: 'slow-ptc', parentCallId: 'outer', rootCallId: 'outer', name: 'str_replace_editor',
    arguments: { command: 'create', path: 'slow-ptc.ts' } }
  let seq = 1
  let state = fold(initial(), call(seq++, 'outer', 'run_code', {}))
  state = fold(state, event(seq++, 'tool/ptc-dispatch-start', data))
  for (let i = 0; i < 81; i++) {
    const read = { ...data, subCallId: `read-${i}`, name: 'read', arguments: {} }
    state = fold(state, event(seq++, 'tool/ptc-dispatch-start', read))
    state = fold(state, event(seq++, 'tool/ptc-dispatch', { ...read, isError: false }))
  }
  const live = fold(state, event(seq, 'tool/ptc-dispatch', { ...data, isError: false }))
  assert.equal(live.activities.filter(row => row.callId === data.subCallId).length, 1)
  assert.equal(live.activities.find(row => row.callId === data.subCallId)?.status, 'succeeded')
  state = { ...state, activities: state.activities.filter(row => row.callId !== data.subCallId) }
  assert.equal(state.activities.some(row => row.callId === data.subCallId), false)
  assert.equal(state.pending.length, 2)
  const completed = fold(state, event(seq++, 'tool/ptc-dispatch', { ...data, isError: false }))
  assert.deepEqual(live.files, completed.files)
  assert.deepEqual(live.pending, completed.pending)
  assert.deepEqual(completed.pending.map(row => row.callId), ['outer'], 'the final PTC event must consume the existing pending call exactly once')
  assert.equal(fold(completed, result(seq++, 'outer')).pending.length, 0)
  assert.equal(completed.files[0]?.path, '/project/slow-ptc.ts')
  assert.equal(completed.files[0]?.tool, 'str_replace_editor')
  assert.equal(completed.files.length, 1)
  assert.deepEqual(completed.activities, state.activities)
  assert.doesNotThrow(() => projection.stateSchema.parse(completed))
})

test('a v2 checkpoint rebuilds evicted file evidence and the current checkpoint retains pending tool identity', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = [event(0, 'turn/start', { turn: 1 }), call(1, 'slow', 'edit', { file_path: 'slow.ts' }), call(2, 'outer', 'run_code', {})]
  for (let i = 0; i < 81; i++) {
    const data = { subCallId: `read-${i}`, parentCallId: 'outer', rootCallId: 'outer', name: 'read', arguments: {} }
    events.push(event(events.length, 'tool/ptc-dispatch-start', data), event(events.length + 1, 'tool/ptc-dispatch', { ...data, isError: false }))
  }
  const before = events.reduce(fold, initial())
  const oldPending = before.pending.map(({ tool: _tool, ...pending }) => pending)
  const old = { superCodeFeedback: { ver: 2, seq: events.at(-1)!.seq, val: { ...before, pending: oldPending } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const restored = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.equal(restored.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
  const completion = result(events.length, 'slow')
  const cold = ctx.sessionProjections.restore(JSON.parse(JSON.stringify(restored.checkpoint)), [completion], completion.seq as SessionLogOffset,
    { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.equal(cold.snapshot.values.superCodeFeedback?.files[0]?.path, '/project/slow.ts')
  assert.equal(cold.snapshot.values.superCodeFeedback?.files[0]?.tool, 'edit')
})

test('PTC nested activity and file results work with and without dispatch-start and do not duplicate the outer call', () => {
  const data = { subCallId: 'nested', rootCallId: 'outer', parentCallId: 'outer', name: 'str_replace_editor', arguments: { command: 'create', path: 'hello.ts' } }
  let state = fold(initial(), call(1, 'outer', 'run_code', { description: 'Create file' }))
  state = fold(state, event(2, 'tool/ptc-dispatch-start', data))
  assert.equal(state.activities[1]?.parent, 'outer')
  assert.equal(state.files.length, 0)
  state = fold(state, event(3, 'tool/ptc-dispatch', { ...data, isError: false }))
  state = fold(state, result(4, 'outer'))
  assert.equal(state.files.length, 1)
  assert.equal(state.files[0]?.operation, 'create')
  assert.equal(state.activities.length, 2)
  assert.equal(state.pending.length, 0)
  const withoutStart = fold(initial(), event(1, 'tool/ptc-dispatch', { ...data, isError: false }))
  assert.equal(withoutStart.files.length, 1)
})

test('generic successful applied diff metadata supports new tools without name-specific code', () => {
  const state = fold(initial(), call(1, 'future', 'future_editor', {}))
  const meta = { diffs: [{ path: 'new-tool.ts', oldText: 'before', newText: 'after' }] }
  assert.equal(fold(state, result(2, 'future', false, true, meta)).files[0]?.path, '/project/new-tool.ts')
  assert.equal(fold(state, result(2, 'future', true, true, meta)).files.length, 0)
  for (const meta of [{ diffs: [{ path: 'a', oldText: 'same', newText: 'same' }] }, { diffs: 'invalid' }, { diffs: [{ path: 'a' }] }]) {
    assert.equal(fold(state, result(2, 'future', false, true, meta)).files.length, 0)
  }
})

test('published write and edit results distinguish no-op updates from file creation', () => {
  for (const modern of [false, true]) {
    const edit = fold(initial(), call(1, 'edit', 'edit', { file_path: 'same.ts' }))
    const unchanged = fold(edit, result(2, 'edit', false, modern, modern ? { path: '/project/same.ts', diffs: [] } : { diffs: [] }))
    assert.deepEqual(unchanged.files, [])
    assert.equal(unchanged.activities[0]?.status, 'succeeded')
    const write = fold(initial(), call(1, 'write', 'write', { file_path: 'alias.ts' }))
    const created = fold(write, result(2, 'write', false, modern, modern ? { operation: 'create', path: '/project/new.ts', diffs: [] } : { diffs: [] }))
    assert.deepEqual(created.files.map(file => file.path), [modern ? '/project/new.ts' : '/project/alias.ts'])
    if (modern) assert.deepEqual(fold(write, result(2, 'write', false, modern, { operation: 'update', path: '/project/alias.ts', diffs: [] })).files, [])
  }
})

test('native patch results include creations without claiming skipped operations or no-op updates', () => {
  const input = ['*** Begin Patch', '*** Update File: changed.ts', '@@', '-old', '+new',
    '*** Update File: same.ts', '@@', ' context', '*** Add File: new.ts', '+new',
    '*** Delete File: removed.ts', '*** End Patch'].join('\r\n')
  const state = fold(initial(), call(1, 'apply', 'apply_patch', { input }))
  const diffs = [{ path: '/project/changed.ts', oldText: 'old', newText: 'new' }]
  const paths = (stopped: boolean, failed = false) => fold(state, result(2, 'apply', failed, true, { diffs, stopped })).files.map(file => file.path).sort()
  assert.deepEqual(paths(false), ['/project/changed.ts', '/project/new.ts', '/project/removed.ts'])
  assert.deepEqual(paths(true), ['/project/changed.ts'])
  assert.deepEqual(paths(true, true), [])
  assert.deepEqual(fold(state, result(2, 'apply', false, true, { diffs: [], stopped: true })).files, [])
})

test('native empty-file creation, moves and newline-only hunks retain evidence through PTC', () => {
  for (const tool of ['edit', 'write', 'apply_patch']) {
    const input = ['*** Begin Patch', '*** Update File: old.ts', '*** Move to: moved.ts', '@@',
      ' same', '*** Add File: empty.ts', '*** End Patch'].join('\n')
    const data = { subCallId: 'inner', rootCallId: 'outer', parentCallId: 'outer', name: tool,
      arguments: tool === 'apply_patch' ? { input } : { file_path: 'moved.ts' }, isError: false,
      meta: { diffs: [{ path: '/project/moved.ts', oldText: 'same', newText: 'same' }], stopped: false } }
    const completed = fold(initial(), event(1, 'tool/ptc-dispatch', data))
    assert.deepEqual(completed.files.map(file => file.path).sort(), tool === 'apply_patch'
      ? ['/project/empty.ts', '/project/moved.ts', '/project/old.ts'] : ['/project/moved.ts'])
    assert.equal(completed.pending.length, 0)
    assert.equal(completed.activities[0]?.status, 'succeeded')
  }
})

test('a v5 checkpoint rebuilds false file changes and a current checkpoint keeps no-op completion', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = [call(0, 'edit', 'edit', { file_path: 'same.ts' }), result(1, 'edit', false, true, { diffs: [] }),
    call(2, 'create', 'write', { file_path: 'new.ts' })]
  const before = events.reduce(fold, initial())
  const old = { superCodeFeedback: { ver: 5, seq: 2, val: { ...before, files: [{ path: '/project/same.ts', operation: 'edit', seq: 1, tool: 'edit', callId: 'edit' }] } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const restored = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.deepEqual(restored.snapshot.values.superCodeFeedback?.files, [])
  assert.equal(restored.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
  const completion = result(3, 'create', false, true, { diffs: [], operation: 'create', path: '/project/new.ts' })
  const cold = ctx.sessionProjections.restore(JSON.parse(JSON.stringify(restored.checkpoint)), [completion], completion.seq as SessionLogOffset,
    { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.deepEqual(cold.snapshot.values.superCodeFeedback?.files.map(file => file.path), ['/project/new.ts'])
})

test('future todo fields and malformed optional blocks preserve usable facts and disclose partial progress', () => {
  let state = fold(initial(), event(1, 'user/message', { source: { kind: 'user' }, content: [null, 1,
    { type: 'text', text: 'Original request' }, { type: 'text', text: {} }, { type: 'future', data: {} }] }))
  assert.equal(state.request, 'Original request')
  state = fold(state, event(2, 'todo/write', { todos: [
    { content: 'Existing task', status: 'completed', futurePriority: 'high' },
    { content: 'Future task', status: 'future-state' }, null,
  ] }))
  assert.deepEqual(state.todos, [{ content: 'Existing task', status: 'completed' }])
  assert.equal(state.omittedTodos, 2)
  assert.equal(projection.stateSchema.safeParse(state).success, true)
})

test('read operations, shell prose and failed calls never invent changed files', () => {
  for (const [name, args] of [['read', { file_path: 'a' }], ['str_replace_editor', { command: 'view', path: 'a' }],
    ['bash', { command: "printf x > a.ts; echo 'edit b.ts'" }], ['run_code', { code: 'write("a")' }]] as const) {
    const state = fold(fold(initial(), call(1, 'read', name, args)), result(2, 'read'))
    assert.equal(state.files.length, 0)
  }
})

test('fork history is skipped, paths are normalized by workspace, and distinct sessions stay separate', () => {
  assert.deepEqual(fold(initial(10), call(1, 'old', 'write', { file_path: 'a' })), initial(10))
  const state = fold(fold(initial(10), call(10, 'own', 'write', { file_path: 'a' })), result(11, 'own'))
  assert.equal(state.files.length, 1)
  const windows = fold(fold(initial(0, 'C:\\project'), call(1, 'win', 'edit', { file_path: '.\\src\\a.ts' })), result(2, 'win'))
  assert.equal(windows.files[0]?.path, 'C:\\project\\src\\a.ts')
  assert.deepEqual(initial().files, [])
})

test('approvals use request identities and wait for all outstanding decisions; interruption is distinct from success', () => {
  let state = fold(initial(), event(1, 'turn/start', { turn: 1 }))
  state = fold(state, event(2, 'approval/asked', { id: 'a', callId: 'c' }))
  state = fold(state, event(3, 'approval/asked', { id: 'b', callId: 'c' }))
  state = fold(state, event(4, 'approval/decided', { id: 'a', outcome: 'allowed-once' }))
  assert.equal(state.phase, 'waiting')
  state = fold(state, event(5, 'approval/decided', { id: 'b', outcome: 'rejected' }))
  assert.equal(state.phase, 'running')
  state = fold(state, call(6, 'pending', 'bash', {}))
  state = fold(state, event(7, 'turn/end', { reason: { kind: 'aborted' } }))
  assert.equal(state.phase, 'interrupted')
  assert.equal(state.activities[0]?.status, 'interrupted')
  assert.equal(state.pending.length, 0)
})

test('the host crash-recovery end marker remains interrupted when rebuilding an old checkpoint', async t => {
  const events = [event(0, 'turn/start', { turn: 1 }),
    event(1, 'todo/write', { todos: [{ content: 'Pending work', status: 'in_progress' }] }),
    call(2, 'unfinished', 'edit', { file_path: 'unfinished.ts' }), event(3, 'turn/end', { turn: 1, reason: { kind: 'interrupted' } })]
  const state = events.reduce(fold, initial())
  assert.equal(state.phase, 'interrupted', 'an explicit host interruption must not be presented as idle')
  assert.equal(state.activities[0]?.status, 'interrupted')
  assert.equal(state.todos[0]?.status, 'in_progress', 'interruption never completes the plan')
  assert.deepEqual(state.files, [])
  assert.deepEqual(state.pending, [])
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const old = { superCodeFeedback: { ver: 3, seq: 3, val: { ...state, phase: 'idle' } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const rebuilt = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.equal(rebuilt.snapshot.values.superCodeFeedback?.phase, 'interrupted')
  assert.equal(rebuilt.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
})

for (const modern of [true, false]) {
  test(`output-token exhaustion remains an error without discarding task or file facts (${modern ? 'tool role' : 'nested result'})`, () => {
    let state = fold(initial(), event(0, 'turn/start', { turn: 1 }))
    state = fold(state, event(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Finish the implementation' }] }))
    state = fold(state, event(2, 'todo/write', { todos: [{ content: 'Verify implementation', status: 'in_progress' }] }))
    state = fold(state, call(3, 'saved', 'edit', { file_path: 'saved.ts' }))
    state = fold(state, result(4, 'saved', false, modern))
    state = fold(state, call(5, 'unfinished', 'edit', { file_path: 'unfinished.ts' }))
    const ended = event(6, 'turn/end', { turn: 1, reason: { kind: 'max-tokens' } })
    state = fold(state, ended)
    assert.equal(state.phase, 'error', 'a model output cutoff must not become an ordinary idle state')
    assert.equal(state.todos[0]?.status, 'in_progress')
    assert.deepEqual(state.files.map(file => file.path), ['/project/saved.ts'])
    assert.equal(state.activities.find(row => row.callId === 'unfinished')?.status, 'interrupted')
    assert.deepEqual(state.pending, [])
    assert.equal(fold(state, ended), state)
    assert.doesNotThrow(() => projection.stateSchema.parse(state))
    state = fold(state, event(7, 'turn/start', { turn: 2 }))
    assert.equal(state.phase, 'running', 'a later actual turn clears the previous error')
    state = fold(state, event(8, 'turn/end', { turn: 2, reason: { kind: 'completed' } }))
    assert.equal(state.phase, 'idle')
    assert.deepEqual(state.files.map(file => file.path), ['/project/saved.ts'])
  })
}

test('old idle checkpoints rebuild output-token exhaustion from the journal and current checkpoints retain it', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = [event(0, 'turn/start', { turn: 1 }),
    event(1, 'todo/write', { todos: [{ content: 'Unfinished verification', status: 'in_progress' }] }),
    event(2, 'turn/end', { turn: 1, reason: { kind: 'max-tokens' } })]
  const old = { superCodeFeedback: { ver: 4, seq: 2, val: { ...events.reduce(fold, initial()), phase: 'idle' } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const rebuilt = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.equal(rebuilt.snapshot.values.superCodeFeedback?.phase, 'error')
  assert.equal(rebuilt.snapshot.values.superCodeFeedback?.todos[0]?.status, 'in_progress')
  const checkpoint = JSON.parse(JSON.stringify(rebuilt.checkpoint))
  assert.equal(checkpoint.superCodeFeedback.ver, projection.stateVersion)
  const warm = ctx.sessionProjections.restore(checkpoint, [], 3 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.equal(warm.snapshot.values.superCodeFeedback?.phase, 'error')
})

test('malformed/future payloads degrade, bounded windows and checkpoints remain valid', () => {
  const initialState = initial()
  const unknownTodos = fold(initialState, event(1, 'todo/write', { todos: [{ text: 'unknown shape' }] }))
  assert.deepEqual(unknownTodos.todos, [])
  assert.equal(unknownTodos.omittedTodos, 1)
  let state = initial()
  for (let i = 0; i < 210; i++) {
    state = fold(state, call(i * 2, 'c' + i, 'write', { file_path: 'f' + i }))
    state = fold(state, result(i * 2 + 1, 'c' + i))
  }
  assert.equal(state.activities.length, 80)
  assert.equal(state.files.length, 160)
  assert.equal(state.omittedActivities, 130)
  assert.equal(state.omittedFiles, 50)
  state = fold(state, event(500, 'todo/write', { todos: Array.from({ length: 210 }, (_, i) => ({ content: '' + i, status: 'pending' })) }))
  assert.equal(state.todos.length, 200)
  assert.equal(state.omittedTodos, 10)
  assert.doesNotThrow(() => projection.stateSchema.parse(state))
  const view = projection.wire.view(state)
  assert.doesNotThrow(() => projection.wire.viewSchema.parse(view))
  assert.equal('pending' in view, false)
  assert.equal('cwd' in view, false)
  assert.deepEqual(projection.wire.view(JSON.parse(JSON.stringify(state))), view)
})

test('registering, reading and replaying feedback leaves model inputs, tools and execution unchanged', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SystemPrompt(ctx, {})
  new ToolRuntime(ctx)
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.systemPrompt.section({ name: 'fixture', order: 1, text: 'Existing instructions' })
  let executed = 0
  ctx.tools.register(defineTool({ name: 'observe_fixture', description: 'Existing tool', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() { executed++; return 'unchanged' },
  }))
  const session = ctx.sessions.create(SessionId('feedback-noninterference'), { meta: { cwd: '/project' } })
  session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Do the same work' }] }), { surfaceOp: 'append' })
  const agent = { session, ctx } as Agent
  const inputs = async () => ({ system: await ctx.systemPrompt.assemble({ agent, scope: agent }), messages: session.deriveMessages(), tools: ctx.tools.schemas(agent) })
  const before = await inputs(), journal = session.snapshotEvents(), cursor = session.seq
  ctx.sessionProjections.register(projection)
  const a = ctx.sessionProjections.snapshot(session).values.superCodeFeedback
  const b = ctx.sessionProjections.snapshot(session).values.superCodeFeedback
  assert.equal(a?.request, 'Do the same work')
  assert.deepEqual(a, b)
  assert.deepEqual(await inputs(), before)
  assert.deepEqual(session.snapshotEvents(), journal)
  assert.equal(session.seq, cursor)
  const value = await ctx.tools.execute({ agent, callId: ToolCallId('same-call'), name: 'observe_fixture', arguments: {}, signal: new AbortController().signal })
  assert.equal(value.isError, false)
  assert.equal(value.value, 'unchanged')
  assert.equal(executed, 1)
  assert.equal(session.seq, cursor, 'the UI projection writes no model messages or journal events')
  const resultEvent = session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId: ToolCallId('same-call'), content: [{ type: 'text', text: 'unchanged' }], isError: false }) }, { surfaceOp: 'append' })
  const messages = session.deriveMessages()
  ctx.sessionProjections.snapshot(session)
  assert.deepEqual(session.deriveMessages(), messages)
  assert.equal(session.seq, resultEvent.seq + 1)
})

test('check summaries report observed exit and counts for direct and nested calls without saving the command or output', () => {
  let state = fold(initial(), call(1, 'a', 'bash', { command: 'npm test -- private-argument' }))
  assert.equal(state.activities[0]?.check, 'tests')
  assert.equal(state.activities[0]?.status, 'running')
  state = fold(state, event(2, 'tool/result', { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'a',
    isError: false, content: [{ type: 'text', text: 'private-output\n# pass 8\n# fail 1\n[exit code: 1]' }] } }))
  state = fold(state, event(3, 'tool/ptc-dispatch', { parentCallId: 'outer', subCallId: 'inner', name: 'pwsh',
    arguments: { command: 'python -m pytest private-argument' }, isError: false, meta: { exitCode: 0 },
    content: [{ type: 'text', text: 'private-output\n=== 11 passed, 2 skipped in 0.95s ===' }] }))
  const view = projection.wire.view(state)
  assert.deepEqual(view.activities.map(({ status, counts }) => [status, counts]), [
    ['nonzero', { passed: 8, failed: 1 }], ['succeeded', { passed: 11, failed: 0 }],
  ])
  assert.doesNotMatch(JSON.stringify(state), /private-argument|private-output/)
  assert.ok(projection.stateSchema.safeParse(state).success)
  for (const [index, meta] of [{}, { timedOut: true }].entries()) {
    state = fold(state, event(4 + index, 'tool/ptc-dispatch', { parentCallId: 'outer', subCallId: 'other' + index,
      name: 'bash', arguments: { command: 'pytest' }, isError: false, meta,
      content: [{ type: 'text', text: '20 passed in 0.95s' }] }))
    assert.equal(state.activities.at(-1)?.counts, undefined)
    assert.equal(state.activities.at(-1)?.status, index ? 'interrupted' : 'returned')
  }
})
