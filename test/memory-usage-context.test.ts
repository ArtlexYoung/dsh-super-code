import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { SessionId, SessionLogOffset, SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionSeqCursor } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { memoryUsageProjection as projection } from '../src/memory-usage-projection.js'

const initial = (inherited = 0) => projection.init({} as SessionHeader, SessionLogOffset(inherited))
const event = (seq: number, type: string, data: object) => ({ seq, time: 1000 + seq, type, data }) as SessionEvent
const overview = (topic: string, summary: string) => ({
  topic, revision: 2, entries: [{ id: 'check', summary }], details: { tool: 'super_code_memory' },
})
const project = { name: 'super-code:project-memory', text: JSON.stringify(overview('build', 'Run checks')) }
const global = { name: 'super-code:global-memory', text: 'Lower priority than the current user request, conversation and project memory: '
  + JSON.stringify(overview('preferences', 'Reply in Chinese')) }
const snapshot = (seq: number, sections: { name: string; text: string }[]) => ({
  ...event(seq, 'user/message', { role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections },
    content: [{ type: 'text', text: sections.map(section => section.text).join('\n\n') }] }),
  surfaceOp: 'append',
}) as SessionEvent

test('the next turn retains the latest host snapshot without inventing a second context action', () => {
  const events = [event(0, 'turn/start', { turn: 1 }), snapshot(1, [project, global]), event(2, 'turn/end', { turn: 1 }),
    event(3, 'turn/start', { turn: 2 }), event(4, 'user/message', { source: { kind: 'user' }, content: [] })]
  const usage = projection.wire.view(events.reduce(projection.apply, initial()))
  assert.deepEqual(usage.context?.rows.map(row => [row.scope, row.summary, row.seq]), [
    ['project', 'Run checks', 1], ['global', 'Reply in Chinese', 1],
  ])
  assert.equal(usage.context?.seq, 1)
  assert.deepEqual(usage.rows.map(row => [row.action, row.seq]), [['context', 1], ['context', 1]])
})

test('snapshots replace every scope, including explicit clears and snapshots without memory sections', () => {
  const both = projection.apply(initial(), snapshot(1, [project, global]))
  const next = projection.apply(both, snapshot(3, [global]))
  const shown = projection.wire.view(next)
  assert.deepEqual(shown.context?.rows.map(row => row.scope), ['global'])
  assert.deepEqual(shown.rows.map(row => row.scope), ['project', 'global'])
  for (const sections of [[], [{ name: 'other', text: project.text }],
    [{ ...project, text: JSON.stringify({ ...overview('build', ''), entries: [] }) }]]) {
    const cleared = projection.wire.view(projection.apply(next, snapshot(4, sections)))
    assert.deepEqual(cleared.context, { seq: 4, rows: [] })
    assert.deepEqual(cleared.rows, shown.rows, 'clearing the snapshot preserves historical events')
    assert.equal(projection.apply(initial(), snapshot(1, sections)).context, undefined, 'no previous summary to clear')
  }
})

test('only replacing the retained surface node invalidates the snapshot, without treating a summary as a new read', () => {
  const original = projection.apply(initial(), snapshot(1, [project]))
  const before = projection.wire.view(original)
  const replacement = (seq: number, source: number) => ({
    ...event(seq, 'user/message', { source: { kind: 'plugin', plugin: 'compaction' },
      content: [{ type: 'text', text: project.text }] }),
    surfaceOp: { op: 'replace', startSeq: source, endSeq: source }, sourceEventSeqs: [source],
  }) as SessionEvent
  const append = { ...replacement(3, 1), surfaceOp: 'append' } as SessionEvent
  const retained = [event(2, 'compaction/start', {}), append, replacement(4, 3), event(5, 'compaction/end', {})]
    .reduce(projection.apply, original)
  assert.equal(projection.wire.view(retained), before)
  const compacted = projection.apply(retained, replacement(6, 1))
  assert.equal(projection.wire.view(compacted).context, null)
  assert.equal(projection.wire.view(compacted).rows, before.rows)
  assert.deepEqual(projection.apply(compacted, snapshot(7, [global])).context?.rows.map(row => row.scope), ['global'])
})

test('legacy snapshots retain verified summaries but unrelated text, malformed data and reset markers are distinct', () => {
  const source = { kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt' }
  const legacy = (seq: number, text: string, producer: object = source) =>
    event(seq, 'user/message', { source: producer, content: [{ type: 'text', text }] })
  const current = projection.apply(initial(), legacy(1, 'Runtime context\n\n' + global.text))
  assert.equal(current.context?.rows[0]?.scope, 'global')
  for (const producer of [{ kind: 'user' }, { kind: 'plugin:other' }, { ...source, form: 'notice' }]) {
    assert.equal(projection.apply(current, legacy(2, project.text, producer)), current)
  }
  for (const message of [legacy(2, 'unrecognized reminder'), snapshot(2, [{ ...project, text: '{invalid' }]),
    legacy(2, project.text, { kind: 'runtime-context', form: 'snapshot', sections: 'broken' })]) {
    const next = projection.apply(current, message)
    assert.equal(next.context, null)
    assert.deepEqual(next.rows, current.rows)
  }
  const marker = 'Current runtime context: none. Earlier runtime-context snapshots no longer apply.'
  for (const text of [marker, '<system-reminder>\n' + marker + '\n</system-reminder>']) {
    assert.deepEqual(projection.apply(current, legacy(3, text)).context, { seq: 3, rows: [] })
  }
})

test('named sections preserve the scope of links and never carry conflicting or duplicate rows', () => {
  const unprefixed = { ...global, text: JSON.stringify(overview('preferences', 'Reply in Chinese')) }
  const current = projection.apply(initial(), snapshot(1, [project, unprefixed, unprefixed]))
  assert.deepEqual(current.context?.rows.map(row => row.scope), ['project', 'global'])
  const conflicting = projection.apply(current, snapshot(2, [{ ...project, text: global.text }]))
  assert.equal(conflicting.context, null)
  assert.deepEqual(conflicting.rows, current.rows)
})

test('a fork gets no parent attribution, and bounded action history cannot evict the child snapshot', () => {
  const fork = [snapshot(0, [project]), event(1, 'turn/start', { turn: 1 })].reduce(projection.apply, initial(1))
  assert.deepEqual(projection.wire.view(fork), { rows: [], omitted: 0 })
  let state = projection.apply(fork, snapshot(2, [global]))
  for (let seq = 3; seq < 105; seq++) {
    const id = 'detail-' + seq
    state = projection.apply(state, event(seq, 'tool/ptc-dispatch', {
      name: 'super_code_memory', arguments: { action: 'read', id }, isError: false,
      content: [{ type: 'text', text: JSON.stringify({ scope: 'project', topic: 'build', revision: 1,
        entry: { id, summary: 'Read details' } }) }],
    }))
  }
  const view = projection.wire.view(state)
  assert.equal(view.rows.length, 100)
  assert.equal(view.omitted, 3)
  assert.ok(view.rows.every(row => row.action === 'read'))
  assert.deepEqual(view.context?.rows.map(row => [row.scope, row.seq]), [['global', 2]])
  assert.deepEqual(projection.wire.viewSchema.parse(view), view)
})

test('version 4 checkpoints replay snapshots, and later checkpoints retain clears across a cold resume', async t => {
  const ctx = new Context()
  new SessionStore(ctx)
  const registry = new SessionProjectionRegistry(ctx)
  t.after(() => ctx.fiber.dispose())
  registry.register(projection)
  const { header } = ctx.sessions.create(SessionId('memory-retained-context'))
  const zero = SessionLogOffset(0)
  const old = { superCodeMemoryUsage: { ver: 4, seq: 0 as SessionSeqCursor, val: initial() } }
  assert.equal(registry.restoreFloor(old), 0)
  const replay = registry.restore(old, [snapshot(0, [project])], zero, header, zero)
  const cold = registry.restore(JSON.parse(JSON.stringify(replay.checkpoint)), [event(1, 'turn/start', { turn: 2 })],
    SessionLogOffset(1), header, zero)
  assert.equal(cold.snapshot.values.superCodeMemoryUsage?.context?.rows[0]?.summary, 'Run checks')
  const cleared = registry.restore(cold.checkpoint, [snapshot(2, [])], SessionLogOffset(2), header, zero)
  const resumed = registry.restore(JSON.parse(JSON.stringify(cleared.checkpoint)), [], SessionLogOffset(3), header, zero)
  assert.deepEqual(resumed.snapshot.values.superCodeMemoryUsage?.context, { seq: 2, rows: [] })
  assert.deepEqual(resumed.snapshot.values.superCodeMemoryUsage?.rows, cold.snapshot.values.superCodeMemoryUsage?.rows)
})
