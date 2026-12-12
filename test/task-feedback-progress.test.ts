import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { taskFeedbackProjection as projection, foldTaskFeedback as fold } from '../src/task-feedback-projection.js'

const header = { cwd: '/demo' } as SessionHeader
const initial = (inherited = 0) => projection.init(header, inherited as SessionLogOffset)
const event = (seq: number, type: string, data: unknown): SessionEvent => ({ seq, time: seq * 1000, type, data }) as SessionEvent
const start = (seq: number, turn = 1) => event(seq, 'turn/start', { turn })
const message = (seq: number, content: unknown[], turn = 1) => event(seq, 'assistant/message', { turn, step: 1, message: { role: 'assistant', content } })

test('only a real turn starts progress; only public model text becomes its bounded summary', () => {
  let state = fold(initial(), event(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '/implement draft' }] }))
  assert.equal(state.progress, null)
  state = fold(state, start(2))
  assert.deepEqual(state.progress, { turn: 1, seq: 2, startedAt: 2000, updatedAt: 2000, message: null })
  const hidden = message(3, [{ type: 'reasoning', text: 'private reasoning' }, { type: 'tool-call', arguments: 'private payload' }])
  assert.equal(fold(state, hidden), state)
  state = fold(state, message(4, [{ type: 'text', text: '已复现问题，正在检查保存函数。\n\n详细内容不挤进进度栏。' }]))
  assert.deepEqual(state.progress?.message, { seq: 4, text: '已复现问题，正在检查保存函数。' })
  assert.equal(state.progress?.updatedAt, 4000)
  assert.equal(fold(state, message(5, [{ type: 'text', text: 'Other turn' }], 0)), state)
  assert.equal(fold(state, message(6, [{ type: 'text', text: '```json\n{"x":1}\n```' }])), state)
  state = fold(state, message(7, [{ type: 'text', text: '长'.repeat(319) + '😀尾部' }]))
  assert.equal(state.progress?.message?.text, '长'.repeat(319), 'bounded summary preserves Unicode')
  assert.doesNotThrow(() => projection.stateSchema.parse(state))
})

test('tool activity and approvals update real timestamps; terminal elapsed time stays frozen', () => {
  let state = fold(initial(), start(1))
  state = fold(state, event(2, 'tool/call', { turn: 1, step: 1, callId: 'call', name: 'bash', arguments: '{"description":"执行回归测试"}' }))
  assert.equal(state.progress?.updatedAt, 2000)
  state = fold(state, event(3, 'approval/asked', { id: 'approval' }))
  assert.equal(state.phase, 'waiting')
  state = fold(state, event(4, 'approval/decided', { id: 'approval' }))
  assert.equal(state.phase, 'running')
  for (const [reason, phase] of [['completed', 'idle'], ['error', 'error'], ['aborted', 'interrupted']] as const) {
    const ended = fold(state, event(5, 'turn/end', { turn: 1, reason: { kind: reason } }))
    assert.equal(ended.phase, phase)
    assert.equal(ended.progress?.updatedAt, 5000)
    const later = fold(ended, event(6, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'Follow-up draft' }] }))
    assert.equal(later.progress?.updatedAt, 5000)
    assert.equal(fold(ended, message(7, [{ type: 'text', text: 'Late output' }])), ended)
    assert.equal(fold(ended, event(5, 'turn/end', { reason: { kind: reason } })), ended, 'replay is idempotent')
  }
})

test('only the closing public reply of a completed turn becomes its result', () => {
  let state = fold(initial(), start(1))
  state = fold(state, message(2, [{ type: 'text', text: '正在检查文件。' }]))
  state = fold(state, event(3, 'tool/call', { turn: 1, step: 1, callId: 'read-one', name: 'read', arguments: '{"path":"a.txt"}' }))
  const end = (reason: string) => event(5, 'turn/end', { turn: 1, reason: { kind: reason } })
  assert.equal(fold(state, end('completed')).result, undefined)
  state = fold(state, message(4, [{ type: 'text', text: '文件检查完成。第二句补充说明。' }]))
  assert.equal(fold(state, end('completed')).result, '文件检查完成。第二句补充说明。')
  assert.equal(fold(state, end('aborted')).result, undefined)
})

test('new turns and fork boundaries cannot reuse a previous progress sentence', () => {
  let state = fold(initial(), start(1))
  state = fold(state, message(2, [{ type: 'text', text: 'Old update' }]))
  state = fold(state, start(3, 2))
  assert.equal(state.progress?.message, null)
  assert.equal(state.progress?.startedAt, 3000)
  assert.equal(state.progress?.seq, 3)
  assert.equal(fold(initial(10), message(9, [{ type: 'text', text: 'Parent text' }])).progress, null)
})

test('v8 checkpoints rebuild progress from the original journal and survive a cold restore', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = [start(0), message(1, [{ type: 'text', text: '已定位调用方，接下来修改。' }]), event(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } })]
  const old = { superCodeFeedback: { ver: 8, seq: 2, val: {} } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const restored = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, header, 0 as SessionLogOffset)
  assert.equal(restored.snapshot.values.superCodeFeedback?.progress?.message?.text, '已定位调用方，接下来修改。')
  assert.equal(restored.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
  const cold = ctx.sessionProjections.restore(restored.checkpoint, [], 3 as SessionLogOffset, header, 0 as SessionLogOffset)
  assert.deepEqual(cold.snapshot.values.superCodeFeedback?.progress, restored.snapshot.values.superCodeFeedback?.progress)
})

test('the final reply includes later paragraphs and preserves the ending of long public replies', () => {
  const finish = (value: string) => {
    const state = fold(fold(initial(), start(1)), message(2, [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: value }]))
    return projection.wire.view(fold(state, event(3, 'turn/end', { reason: { kind: 'completed' } })))
  }
  const reply = '代码已修改。\n\n但测试没有通过，暂时不能发布。'
  assert.equal(finish(reply).result, reply)
  const long = finish('开始检查。' + '😀'.repeat(1400) + '\n\n验证失败。').result!
  assert.ok(long.length <= 1600 && long.isWellFormed())
  assert.match(long, /^开始检查。.*….*验证失败。$/s)
  assert.doesNotMatch(long, /hidden/)
})

test('a new request ends the previous goal display without forgetting a goal updated in this turn', () => {
  const request = event(3, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '检查设置' }] })
  const goal = (seq: number) => event(seq, 'goal/change', { goal: { objective: '导出 CSV', phase: 'completed' } })
  const before = fold(fold(initial(), start(1)), goal(2))
  const next = fold(before, request)
  assert.deepEqual(next.goal, { kind: 'none' })
  assert.equal(fold(next, goal(4)).goal.kind, 'recorded')
})
