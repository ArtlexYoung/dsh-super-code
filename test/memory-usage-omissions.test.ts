import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, SessionSeq, SessionStore } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { PROJECT_RULES_TOPIC, projectRuleId } from '../src/core/project-rules.js'
import { LongMemoryStore, longMemoryContext, memoryGlobalNamespace, projectMemoryContext } from '../src/long-memory.js'
import type { LongMemoryEntry, LongMemoryTopic } from '../src/long-memory.js'
import { memoryUsageProjection as projection } from '../src/memory-usage-projection.js'

const workspace = 'a'.repeat(64)
const task = { status: 'active' as const, topic: 'build', sourceVersion: 'current' }
const note = (id: string): LongMemoryEntry => ({ id, kind: 'constraint', summary: 'Note ' + id.slice(0, 5),
  detail: 'private detail', source: { kind: 'manual', sessionId: 'editor' } })
const rule = (n: number): LongMemoryEntry => ({
  ...note(projectRuleId('00000000-0000-4000-8000-' + String(n).padStart(12, '0'))), summary: 'Rule ' + n,
})
const fact = (id: string, sourceVersion: string): LongMemoryEntry => ({
  ...note(id), kind: 'fact', sourceVersion, source: { kind: 'tool', sessionId: 'other', callSeq: 1, eventSeq: 2 },
})
function memoryStore() {
  const records = new Map<string, LongMemoryTopic>()
  return new LongMemoryStore({ get: key => records.get(key), entries: () => records.entries(),
    async put(key, value) { assert.ok(!('corrupt' in value)); records.set(key, value) } })
}
const initial = () => projection.init({} as SessionHeader, SessionLogOffset(0))
const project = (text: string) => ({ name: 'super-code:project-memory', text })
const snapshot = (seq: number, ...sections: { name: string; text: string }[]): SessionEvent => ({
  type: 'user/message', seq: SessionSeq(seq), time: seq, surfaceOp: 'append',
  data: createUserMessage({ source: { kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt', form: 'snapshot', sections },
    content: [{ type: 'text', text: sections.map(section => section.text).join('\n') }] }),
})
const usage = (text: string) => projection.wire.view(projection.apply(initial(), snapshot(1, project(text))))

test('four selected rules fill the project slots, while a fifth also displaces an older rule', async () => {
  const store = memoryStore()
  await store.remember(workspace, task.topic, 0, [note('other')])
  await store.remember(workspace, PROJECT_RULES_TOPIC, 0, [1, 2, 3, 4].map(rule))
  const full = projectMemoryContext(store, workspace, task)
  assert.equal(full, projectMemoryContext(store, workspace), 'the snapshot cannot establish whether task notes exist')
  assert.deepEqual(usage(full).context?.notices, ['rulesFull'])
  await store.remember(workspace, PROJECT_RULES_TOPIC, 1, [rule(5)])
  const view = usage(projectMemoryContext(store, workspace, task))
  assert.deepEqual(view.context?.notices, ['olderRules', 'rulesFull'])
  assert.deepEqual(view.rows.map(row => row.summary), ['Rule 2', 'Rule 3', 'Rule 4', 'Rule 5'])
  assert.doesNotMatch(JSON.stringify(view), /Rule 1|other|private detail/)
})

test('nested task summaries report their remaining slots and exclude only confirmed version mismatches', async () => {
  const store = memoryStore()
  await store.remember(workspace, PROJECT_RULES_TOPIC, 0, [rule(1)])
  await store.remember(workspace, task.topic, 0, [fact('stale', 'old'), ...['first', 'two', 'three', 'four'].map(note)])
  const view = usage(projectMemoryContext(store, workspace, task))
  assert.deepEqual(view.context?.notices, ['taskLimit', 'taskVersion'])
  assert.deepEqual(view.rows.map(row => row.summary), ['Rule 1', 'Note two', 'Note three', 'Note four'])
  assert.doesNotMatch(JSON.stringify(view), /stale|first|private detail/)
})

test('all excluded entries leave a reason, never a fictitious action, even across checkpoints and clears', async t => {
  const version = '长'.repeat(1000)
  const text = longMemoryContext({ workspace, topic: task.topic, revision: 1,
    entries: [fact('large', version), fact('stale', 'old')] }, 2048, version)
  const ctx = new Context()
  new SessionStore(ctx)
  const registry = new SessionProjectionRegistry(ctx)
  t.after(() => ctx.fiber.dispose())
  registry.register(projection)
  const { header } = ctx.sessions.create(SessionId('memory-omissions'))
  const zero = SessionLogOffset(0)
  const old = { superCodeMemoryUsage: { ver: 5, seq: SessionSeq(1), val: initial() } }
  assert.equal(registry.restoreFloor(old), 0)
  const replay = registry.restore(old, [snapshot(0), snapshot(1, project(text))], zero, header, zero)
  const cold = registry.restore(JSON.parse(JSON.stringify(replay.checkpoint)), [], SessionLogOffset(2), header, zero)
  const view = cold.snapshot.values.superCodeMemoryUsage
  assert.deepEqual(view, { rows: [], omitted: 0, context: { seq: 1, rows: [], notices: ['taskBytes', 'taskVersion'] } })
  assert.deepEqual(projection.wire.viewSchema.parse(view), view)
  const state = projection.stateSchema.parse(cold.checkpoint.superCodeMemoryUsage?.val)
  assert.equal(projection.apply(state, snapshot(2, project('unrecognized'))).context, null)
  assert.deepEqual(projection.apply(state, snapshot(2)).context, { seq: 2, rows: [] })
})

test('an absent task section with one rule cannot distinguish missing, outdated and oversized records', async () => {
  const store = memoryStore()
  await store.remember(workspace, PROJECT_RULES_TOPIC, 0, [rule(1)])
  const noTask = projectMemoryContext(store, workspace)
  const version = '长'.repeat(1000)
  await store.remember(workspace, task.topic, 0, [fact('large', version)])
  for (const sourceVersion of ['old', version]) {
    const text = projectMemoryContext(store, workspace, { ...task, sourceVersion })
    assert.equal(text, noTask)
    assert.equal(usage(text).context?.notices, undefined)
  }
  await store.remember(workspace, task.topic, 1, [note('small')])
  const mixed = usage(projectMemoryContext(store, workspace, { ...task, sourceVersion: version }))
  assert.deepEqual(mixed.context?.notices, ['taskBytes'])
  assert.deepEqual(mixed.context?.rows.map(row => row.summary), ['Rule 1', 'Note small'])
})

test('global preferences have independent entry and byte limits without duplicate or residual notices', () => {
  const text = longMemoryContext({ workspace: memoryGlobalNamespace(), topic: 'preferences', revision: 1,
    entries: Array.from({ length: 5 }, (_, index) => ({ ...note(String(index).padStart(96, 'x')), summary: '😀'.repeat(30) })) }, 1024)
  const section = { name: 'super-code:global-memory', text }
  const first = projection.apply(initial(), snapshot(1, section, section))
  assert.deepEqual(first.context?.notices, ['globalLimit', 'globalBytes'])
  assert.ok(first.rows.every(row => row.scope === 'global'))
  const next = projection.apply(first, snapshot(2, project(longMemoryContext({
    workspace, topic: task.topic, revision: 1, entries: [note('one')],
  }))))
  assert.equal(next.context?.notices, undefined)
  assert.deepEqual(next.context?.rows.map(row => row.scope), ['project'])
})

test('old topics and inconsistent optional metadata preserve known titles without inventing a cause', () => {
  const text = longMemoryContext({ workspace, topic: PROJECT_RULES_TOPIC, revision: 1,
    entries: ['manual-rule-build', 'two', 'three', 'four', 'five'].map(note) })
  const old = JSON.parse(text)
  for (const payload of [old, { ...old, topic: 'build', omitted: undefined, staleFacts: undefined },
    { ...old, topic: 'build', omitted: -1 }, { ...old, topic: 'build', omitted: '3' },
    { ...old, topic: 'build', omitted: 17 }, { ...old, topic: 'build', staleFacts: 20 }]) {
    const view = usage(JSON.stringify(payload))
    assert.equal(view.context?.notices, undefined)
    assert.equal(view.rows.length, 4)
  }
})

test('a duplicate rule and a nested preference cannot establish project limits or reveal unrelated titles', () => {
  const rules = longMemoryContext({ workspace, topic: PROJECT_RULES_TOPIC, revision: 1, entries: [rule(1)] })
  const global = longMemoryContext({ workspace: memoryGlobalNamespace(), topic: 'preferences', revision: 1,
    entries: ['first', 'two', 'three', 'four', 'five'].map(note) }, 1024)
  for (const extra of [{ entries: Array(4).fill(rule(1)) }, { taskTopic: JSON.parse(global) }]) {
    const view = usage(JSON.stringify({ ...JSON.parse(rules), ...extra }))
    assert.deepEqual(view.context?.rows.map(row => row.summary), ['Rule 1'])
    assert.equal(view.context?.notices, undefined)
  }
})
