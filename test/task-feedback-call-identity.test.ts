import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { taskFeedbackProjection as projection, foldTaskFeedback as fold } from '../src/task-feedback-projection.js'

const initial = () => projection.init({ cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
const event = (seq: number, type: string, data: object): SessionEvent => ({ seq, time: seq, type, data }) as SessionEvent
const call = (seq: number, turn: number, step: number, name = 'write') => event(seq, 'tool/call', {
  turn, step, callId: 'reused', name, arguments: JSON.stringify({ file_path: `file-${turn}-${step}.ts` }),
})
const result = (seq: number, turn: number, step: number, modern = true, failed = false) => event(seq, 'tool/result', {
  turn, step, message: modern ? { role: 'tool', toolCallId: 'reused', isError: failed, content: [] }
    : { content: [{ type: 'tool-result', toolCallId: 'reused', isError: failed, content: [] }] },
})

test('tool IDs reused across steps and turns retain each successful file change in both journal layouts', () => {
  for (const modern of [false, true]) {
    let state = initial(), seq = 0
    for (const [turn, step] of [[1, 1], [1, 2], [2, 1]]) {
      state = fold(state, call(seq++, turn!, step!))
      state = fold(state, result(seq++, turn!, step!, modern))
    }
    assert.deepEqual(state.files.map(file => file.path), ['/project/file-1-1.ts', '/project/file-1-2.ts', '/project/file-2-1.ts'])
    assert.deepEqual(state.activities.map(row => row.status), ['succeeded', 'succeeded', 'succeeded'])
    assert.deepEqual(state.pending, [])
  }
})

test('PTC parent and sub-call IDs can repeat without rewriting earlier outcomes', () => {
  for (const withStart of [false, true]) {
    let state = initial(), seq = 0
    for (const turn of [1, 2]) {
      state = fold(state, call(seq++, turn, 1, 'run_code'))
      const nested = { rootCallId: 'reused', parentCallId: 'reused', subCallId: 'reused:ptc:1', name: 'write',
        arguments: { file_path: `nested-${turn}.ts` } }
      if (withStart) state = fold(state, event(seq++, 'tool/ptc-dispatch-start', nested))
      state = fold(state, event(seq++, 'tool/ptc-dispatch', { ...nested, isError: turn === 2 }))
      state = fold(state, result(seq++, turn, 1, true, turn === 2))
    }
    assert.deepEqual(state.files.map(file => file.path), ['/project/nested-1.ts'])
    assert.deepEqual(state.activities.map(row => row.status), ['succeeded', 'succeeded', 'failed', 'failed'])
    assert.equal(state.activities[1]?.parent, 'reused')
    assert.deepEqual(state.pending, [])
  }
})

test('a result cannot settle a reused tool ID from another step', () => {
  let state = fold(initial(), call(0, 1, 1))
  state = fold(state, result(1, 1, 1))
  state = fold(state, call(2, 1, 2))
  const wrong = fold(state, result(3, 1, 1, true, true))
  assert.equal(wrong, state)
  const settled = fold(wrong, result(4, 1, 2))
  assert.deepEqual(settled.activities.map(row => row.status), ['succeeded', 'succeeded'])
  assert.equal(settled.files.length, 2)
})

test('completion status survives the bounded pending-file window without inventing file evidence', () => {
  let state = initial()
  for (let i = 0; i < 65; i++) state = fold(state, event(i, 'tool/call', {
    turn: 1, step: 1, callId: 'parallel-' + i, name: 'write', arguments: '{"file_path":"a.ts"}',
  }))
  assert.equal(state.pending.length, 64)
  state = fold(state, event(65, 'tool/result', { turn: 1, step: 1,
    message: { role: 'tool', toolCallId: 'parallel-0', content: [], isError: false } }))
  assert.equal(state.activities[0]?.status, 'succeeded')
  assert.deepEqual(state.files, [])
})

test('the 80 activity slots retain live native and nested calls before the most recent settled calls', () => {
  const slow = { parentCallId: 'outer', rootCallId: 'outer', subCallId: 'slow', name: 'bash', arguments: {} }
  let state = fold(initial(), call(0, 1, 1, 'run_code'))
  state = fold(state, event(1, 'tool/ptc-dispatch-start', slow))
  for (let i = 0; i < 100; i++) state = fold(state, event(i + 2, 'tool/ptc-dispatch', {
    ...slow, subCallId: 'read-' + i, name: 'read', isError: false, content: [],
  }))
  assert.equal(state.activities.length, 80)
  assert.deepEqual(state.activities.slice(0, 3).map(row => row.callId), ['reused', 'slow', 'read-22'])
  assert.equal(state.activities.at(-1)?.callId, 'read-99')
  assert.equal(state.omittedActivities, 22)
  assert.deepEqual(state.activities.filter(row => row.status === 'running').map(row => row.seq), [0, 1])
  const checkpoint = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  const done = fold(checkpoint, event(102, 'tool/ptc-dispatch', { ...slow, isError: false, content: [{ type: 'text', text: 'partial\n[exit code: 8]' }] }))
  assert.equal(done.activities[1]?.status, 'nonzero')
  assert.equal(done.activities[1]?.exitCode, 8)
  assert.equal(done.activities[1]?.seq, 1)
  assert.equal(done.omittedActivities, 22)
  const next = fold(done, event(103, 'tool/ptc-dispatch-start', { ...slow, subCallId: 'next' }))
  assert.equal(next.activities[0]?.callId, 'reused')
  assert.equal(next.activities.some(row => row.callId === 'slow'), false)
  assert.equal(next.omittedActivities, 23)
})

test('more live calls than the pending and activity limits stay bounded and settle a PTC start only once', () => {
  const data = (i: number) => ({ parentCallId: 'outer', rootCallId: 'outer', subCallId: 'cmd-' + i, name: 'bash', arguments: {} })
  let state = initial()
  for (let i = 0; i < 81; i++) state = fold(state, event(i, 'tool/ptc-dispatch-start', data(i)))
  assert.equal(state.activities.length, 80)
  assert.equal(state.omittedActivities, 1)
  assert.equal(state.pending.length, 64)
  assert.equal(state.activities[0]?.seq, 1)
  const done = fold(state, event(81, 'tool/ptc-dispatch', { ...data(1), content: [], isError: false, meta: { exitCode: 4 } }))
  assert.equal(done.activities[0]?.seq, 1)
  assert.equal(done.activities[0]?.status, 'nonzero')
  assert.equal(done.activities[0]?.exitCode, 4)
  assert.equal(done.omittedActivities, 1)
  assert.deepEqual(done.pending, state.pending)
  assert.doesNotThrow(() => projection.stateSchema.parse(done))
})

test('old cached feedback rebuilds reused IDs and current pending identity survives a checkpoint', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = [call(0, 1, 1), result(1, 1, 1), call(2, 1, 2)]
  const old = { superCodeFeedback: { ver: 6, seq: 2, val: {} } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const restored = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  const cold = ctx.sessionProjections.restore(JSON.parse(JSON.stringify(restored.checkpoint)), [result(3, 1, 2)],
    3 as SessionLogOffset, { cwd: '/project' } as SessionHeader, 0 as SessionLogOffset)
  assert.deepEqual(cold.snapshot.values.superCodeFeedback?.files.map(file => file.path), ['/project/file-1-1.ts', '/project/file-1-2.ts'])
  assert.equal(cold.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
})

test('同名原生调用与不同父调用的 PTC 结果各自结算，取消保留为中断', () => {
  for (const code of ['ABORTED', 'ABORTED_BEFORE_DISPATCH']) {
    let state = fold(initial(), call(0, 1, 1))
    const nested = { parentCallId: 'a', subCallId: 'reused', name: 'read', arguments: {} }
    state = fold(state, event(1, 'tool/ptc-dispatch-start', nested))
    state = fold(state, event(2, 'tool/ptc-dispatch-start', { ...nested, parentCallId: 'b' }))
    state = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
    state = fold(state, event(3, 'tool/ptc-dispatch', { ...nested, parentCallId: 'b', isError: true, error: { code } }))
    assert.deepEqual(state.activities.map(row => row.status), ['running', 'running', 'interrupted'])
    state = fold(state, event(4, 'tool/ptc-dispatch', { ...nested, isError: true }))
    state = fold(state, result(5, 1, 1))
    assert.deepEqual(state.activities.map(row => row.status), ['succeeded', 'failed', 'interrupted'])
    assert.deepEqual(state.files.map(file => file.path), ['/project/file-1-1.ts'])
    assert.deepEqual(state.pending, [])
  }
})

test('超过 80 项的本轮保留运行中调用和每类最近的异常，下一轮省略数从零开始', () => {
  let state = fold(initial(), event(0, 'turn/start', { turn: 1 }))
  state = fold(state, call(1, 1, 1))
  for (let i = 2; i <= 105; i++) {
    const issue = i < 8 ? i % 3 : -1
    state = fold(state, event(i, 'tool/ptc-dispatch', { parentCallId: 'parent', subCallId: 'nested-' + i,
      name: issue === 0 ? 'bash' : 'read', isError: issue > 0, meta: { exitCode: 7 },
      error: issue === 1 ? { code: 'ABORTED' } : undefined }))
  }
  assert.deepEqual(state.activities.slice(0, 4).map(row => [row.seq, row.status]),
    [[1, 'running'], [5, 'failed'], [6, 'nonzero'], [7, 'interrupted']])
  assert.equal(state.omittedActivities, 25)
  state = fold(state, result(106, 1, 1))
  state = fold(state, event(107, 'turn/start', { turn: 2 }))
  state = fold(state, call(108, 2, 1))
  assert.equal(state.omittedActivities, 0)
  assert.equal(state.files.length, 1)
  assert.equal(state.activities.length, 80)
})
