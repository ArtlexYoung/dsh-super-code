import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { taskFeedbackProjection as projection, foldTaskFeedback as fold } from '../src/task-feedback-projection.js'

const header = { cwd: '/project' } as SessionHeader
const initial = () => projection.init(header, 0 as SessionLogOffset)
const event = (seq: number, type: string, data: object) => ({ seq, time: seq, type, data }) as SessionEvent
const layouts = ['native', 'legacy', 'ptc', 'ptc-without-start'] as const
test('checking the same invocation ignores titles and argument order but isolates commands, directories, shells and turns', () => {
  const start = event(0, 'turn/start', { turn: 1 })
  const command = 'npm test -- export.test.ts'
  const args = { command, workdir: 'frontend', description: 'Run tests' }
  const call = (seq: number, input: object, name = 'bash') => event(seq, 'tool/call', {
    turn: 1, step: seq, callId: 'cmd-' + seq, name, arguments: JSON.stringify(input),
  })
  const state = [
    start, call(1, args), call(2, { ...args, command: 'npm test -- import.test.ts' }),
    call(3, { ...args, workdir: 'backend' }), call(4, args, 'pwsh'),
    call(5, { workdir: 'frontend', command, description: 'Check again' }),
    event(6, 'tool/ptc-dispatch', { parentCallId: 'outer', subCallId: 'child', name: 'bash',
      arguments: { command, workdir: 'frontend' }, isError: false, meta: { exitCode: 0 } }),
    event(7, 'turn/start', { turn: 2 }), call(8, args),
  ].reduce(fold, initial())
  const view = projection.wire.view(state)
  assert.deepEqual(view.activities.map(row => row.checkGroup), [1, 2, 3, 4, 1, 1, 8])
  assert.doesNotMatch(JSON.stringify(view), /checkGroups|digest|frontend|backend|npm test|\.test\.ts/)
  let many = state
  for (let seq = 9; seq < 120; seq++) many = fold(many, call(seq, { command: 'npm test -- file-' + seq }))
  assert.equal(many.checkGroups.length, 80)
  assert.ok(projection.stateSchema.safeParse(many).success)
  assert.ok(many.checkGroups.every(group => many.activities.some(row => row.checkGroup === group.seq)))
})

test('events preserve only known diagnostic codes and the end sequence of recognized checks', () => {
  const call = event(3, 'tool/call', { turn: 1, step: 1, name: 'bash', callId: 'check', arguments: '{"command":"npm run check:fast"}' })
  for (const code of ['UNKNOWN_TOOL', 'private/path', 'secret']) {
    const result = event(7, 'tool/result', { turn: 1, step: 1, error: { code },
      message: { role: 'tool', toolCallId: 'check', isError: true, content: [{ type: 'text', text: 'private' }] } })
    const state = [call, result].reduce(fold, initial())
    assert.equal(state.activities[0]?.checkedAt, 7)
    assert.equal(state.activities[0]?.errorCode, code === 'UNKNOWN_TOOL' ? code : undefined)
    assert.doesNotMatch(JSON.stringify(state.activities), /secret|private/)
  }
})
function eventsFor(layout: typeof layouts[number], name: string, output: string, meta: object = {}, isError = false) {
  const start = event(0, 'turn/start', { turn: 1 })
  const args = { command: 'private command', description: '检查目录' }
  const content = [{ type: 'text', text: output }]
  if (layout === 'native' || layout === 'legacy') {
    const result = { toolCallId: 'cmd', content, isError }
    const message = layout === 'native' ? { role: 'tool', ...result } : { content: [{ type: 'tool-result', ...result }] }
    return [start, event(1, 'tool/call', { turn: 1, step: 1, name, callId: 'cmd', arguments: JSON.stringify(args) }),
      event(2, 'tool/result', { turn: 1, step: 1, message, meta })]
  }
  const data = { subCallId: 'cmd', rootCallId: 'outer', parentCallId: 'outer', name, arguments: args }
  const done = event(2, 'tool/ptc-dispatch', { ...data, content, meta, isError })
  return layout === 'ptc' ? [start, event(1, 'tool/ptc-dispatch-start', data), done] : [start, done]
}

for (const layout of layouts) {
  test(`${layout} records shell exit codes without inferring a failed task or retaining private output`, () => {
    for (const tool of ['bash', 'pwsh']) {
      const events = eventsFor(layout, tool, 'private output\r\n[exit code: 7]')
      const original = structuredClone(events)
      const state = events.reduce(fold, initial())
      assert.equal(state.activities.length, 1)
      assert.equal(state.activities[0]?.status, 'nonzero')
      assert.equal(state.activities[0]?.exitCode, 7)
      assert.equal(state.activities[0]?.description, '检查目录')
      assert.equal(state.phase, 'running')
      assert.equal(fold(state, event(3, 'turn/end', { reason: { kind: 'completed' } })).phase, 'idle')
      assert.deepEqual(state.files, [])
      assert.deepEqual(state.pending, [])
      assert.doesNotMatch(JSON.stringify(state), /private|exit code:/)
      assert.deepEqual(events, original)
      assert.equal(fold(state, events.at(-1)!), state)
      assert.deepEqual(projection.wire.viewSchema.parse(projection.wire.view(state)), projection.wire.view(state))
    }
  })

  test(`${layout} gives tool errors, interruptions and structured shell results precedence over output`, () => {
    for (const tool of ['bash', 'pwsh', 'remote_bash']) {
      const outcome = (meta: object, isError = false) =>
        eventsFor(layout, tool, 'output\n[exit code: 5]', meta, isError).reduce(fold, initial()).activities[0]!
      assert.equal(outcome({ exitCode: 0 }).status, 'succeeded')
      assert.equal(outcome({ exitCode: 0 }).exitCode, 0)
      assert.equal(outcome({ exitCode: 17 }).status, 'nonzero')
      assert.equal(outcome({ exitCode: 17 }).exitCode, 17)
      assert.equal(outcome({ exitCode: 0 }, true).status, 'failed')
      assert.equal(outcome({ exitCode: 5 }, true).exitCode, undefined)
      for (const interruption of [{ timedOut: true }, { aborted: true }, { cancelled: true }, { signal: 'SIGTERM' }, { stopped: true }]) {
        assert.equal(outcome({ ...interruption, exitCode: 0 }).status, 'interrupted')
      }
    }
  })
}

test('only the official last shell marker counts, never arbitrary output or a marker in a non-shell tool', () => {
  const outcome = (output: string, meta: object = {}, tool = 'bash') =>
    eventsFor('native', tool, output, meta).reduce(fold, initial()).activities[0]!
  for (const output of ['', '(no output)', 'passed', 'exit code: 1', '[exit code: 7]', 'text [exit code: 9]',
    'x\n[exit code: 9]\nmore output', 'x\n[exit code: 9]\n', 'x\n[exit code: -1]', 'x\n[exit code: 1.2]',
    'x\n[exit code: 9007199254740993]', '{"exitCode":5}', 'x\n[timed out after 1ms]\nmore']) {
    assert.equal(outcome(output).status, 'returned', output)
    assert.equal(outcome(output).exitCode, undefined)
  }
  for (const exitCode of ['5', null, 1.1, Number.MAX_SAFE_INTEGER + 1]) assert.equal(outcome('', { exitCode }).status, 'returned')
  for (const marker of ['[killed by signal: SIGTERM]', '[timed out after 20ms]', '[timed out after 20ms]\n[exit code: 143]'])
    assert.equal(outcome('partial\n' + marker).status, 'interrupted')
  assert.equal(outcome('output\n[exit code: 2]\n[exit code: 9]').exitCode, 9)
  assert.equal(outcome('partial\n[exit code: 1]', {}, 'remote_bash').status, 'returned')
  for (const tool of ['read', 'run_code', 'future_tool']) {
    assert.equal(outcome('partial\n[exit code: 1]', { exitCode: 1 }, tool).status, 'succeeded')
    assert.equal(outcome('partial\n[exit code: 1]', { exitCode: 1 }, tool).exitCode, undefined)
  }
})

test('the journal distinguishes a cancelled native call from an ordinary tool error', () => {
  for (const tool of ['bash', 'write']) for (const code of ['ABORTED', 'ABORTED_BEFORE_DISPATCH', 'OTHER']) {
    const events = eventsFor('native', tool, 'error\n[exit code: 7]', {}, true)
    const result = events.pop()!
    const state = fold(events.reduce(fold, initial()), event(2, 'tool/result', { ...result.data, error: { name: 'AbortError', code } }))
    assert.equal(state.activities[0]?.status, code === 'OTHER' ? 'failed' : 'interrupted')
    assert.equal(state.activities[0]?.exitCode, undefined)
    assert.deepEqual(state.files, [])
  }
})

test('v12 feedback replays the original journal and a new checkpoint preserves the exact shell outcome', t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  ctx.sessionProjections.register(projection)
  const events = eventsFor('ptc', 'bash', 'output\n[exit code: 9]')
  const old = { superCodeFeedback: { ver: 12, seq: 2, val: { ...events.reduce(fold, initial()),
    activities: [{ callId: 'cmd', parent: 'outer', tool: 'bash', seq: 1, description: '', status: 'succeeded' }] } } }
  assert.equal(ctx.sessionProjections.restoreFloor(old), 0)
  const replay = ctx.sessionProjections.restore(old, events, 0 as SessionLogOffset, header, 0 as SessionLogOffset)
  assert.equal(replay.checkpoint.superCodeFeedback?.ver, projection.stateVersion)
  const cold = ctx.sessionProjections.restore(JSON.parse(JSON.stringify(replay.checkpoint)), [], 3 as SessionLogOffset, header, 0 as SessionLogOffset)
  assert.equal(cold.snapshot.values.superCodeFeedback?.activities[0]?.status, 'nonzero')
  assert.equal(cold.snapshot.values.superCodeFeedback?.activities[0]?.exitCode, 9)
})
