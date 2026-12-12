import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { SessionStore, SessionId } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { SystemPrompt, renderContextSections, renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import { createUserMessage, createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import harnessPlugin from '../src/index.js'
import agentPlugin from '../src/dsh/super-code.js'
import { MemoryLibraryReader } from '../src/dsh/memory-library.js'
import { PROJECT_RULES_TOPIC, projectRuleId } from '../src/core/project-rules.js'
import { foldMemoryUsage, memoryUsageProjection } from '../src/memory-usage-projection.js'
import type { SessionEvent, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { LongMemoryStore, longMemoryContext, projectMemoryContext, memoryWorkspace, memoryGlobalNamespace, memoryEntryToken, GLOBAL_PREFERENCES_TOPIC } from '../src/long-memory.js'
import type { LongMemoryTopic } from '../src/long-memory.js'
import type { TaskMemoryStore } from '../src/task-memory-store.js'
import { waitFor } from './wait-for.js'

async function fixture(existingRoot?: string) {
  const root = existingRoot ?? await mkdtemp(join(tmpdir(), 'super-code-memory-'))
  const workA = join(root, 'project-a'), workB = join(root, 'project-b')
  await mkdir(workA, { recursive: true }); await mkdir(workB, { recursive: true })
  const ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  assert.ok(ctx.get('storageDomain'), 'storage domain must be ready before the host plugin')
  new SessionStore(ctx); new SessionProjectionRegistry(ctx); new SystemPrompt(ctx, {}); new ToolRuntime(ctx)
  await ctx.plugin(harnessPlugin)
  await waitFor(() => !!ctx.get('superCodeLongMemory') && !!ctx.get('superCodeTaskMemory'))
  const store = ctx.get('superCodeLongMemory') as LongMemoryStore | undefined
  assert.ok(store, 'host plugin must publish the long-memory service')
  const close = async () => { await ctx.fiber.dispose() }
  const taskMemory = ctx.get('superCodeTaskMemory') as TaskMemoryStore
  return { ctx, store, taskMemory, root, workA, workB, close }
}

test('topic records are shared across sessions in one project and isolated from another', async t => {
  const f = await fixture(); t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const first = f.ctx.sessions.create(SessionId('first'), { meta: { cwd: f.workA } })
  const same = f.ctx.sessions.create(SessionId('same'), { meta: { cwd: f.workA } })
  const other = f.ctx.sessions.create(SessionId('other'), { meta: { cwd: f.workB } })
  const a = memoryWorkspace(first), b = memoryWorkspace(other)
  assert.equal(memoryWorkspace(same), a)
  assert.notEqual(a, b)
  const entry = { id: 'preserve-edits', kind: 'constraint' as const, summary: 'Preserve user edits',
    detail: 'Preserve fields changed by the user during preset upgrades.',
    source: { sessionId: first.id, eventSeq: 0, kind: 'user' as const, quote: 'Preserve user edits' } }
  const saved = await f.store.remember(a, 'preset-install', 0, [entry])
  assert.equal(saved.revision, 1)
  assert.equal(f.store.read(memoryWorkspace(same), 'preset-install').kind, 'found')
  assert.deepEqual(f.store.read(b, 'preset-install'), { kind: 'missing' })
  assert.deepEqual(f.store.topics(b), [])
  assert.match(longMemoryContext(saved), /historical/)
  await assert.rejects(f.store.remember(a, 'preset-install', 0, [entry]), /Stale/)
  assert.throws(() => f.store.remember(a, 'preset-install', 1, [{ ...entry, summary: 'x'.repeat(31) }]), /Summary exceeds/)
  assert.deepEqual(f.store.read(a, 'preset-install'), { kind: 'found', value: saved })
  assert.equal((await f.store.forget(a, 'preset-install', 1, entry.id)).entries.length, 0)
  await f.close()
  const reopened = await fixture(f.root)
  assert.deepEqual(reopened.store.read(a, 'preset-install'), { kind: 'found', value: { ...saved, revision: 2, entries: [] } })
  await reopened.close()
})

test('agent tool validates sources and injects only a bound topic into another session', async t => {
  const f = await fixture(); t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const stopFlush = f.ctx.on('session/flush', () => {})
  const makeAgent = async (id: string, cwd: string) => {
    const agent = {} as Agent
    const scope = createScope(f.ctx, agent)
    const fiber = scope.ctx.plugin(agentPlugin)
    await fiber.inertia
    const session = f.ctx.sessions.prepare(SessionId(id), { meta: { cwd } })
    const detach = f.ctx.sessions.enter(session)
    f.ctx.sessions.announce(session)
    Object.assign(agent, { id: session.id, session, ctx: scope.ctx })
    const user = (message: string) => session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: message }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const call = (name: string, args: object) => f.ctx.tools.execute({ name, arguments: args, agent,
      signal: new AbortController().signal, callId: ToolCallId(`${id}-${Math.random()}`) })
    return { agent, session, scope, detach, user, call }
  }
  const one = await makeAgent('one', f.workA)
  t.after(() => one.scope.dispose())
  assert.ok(!(await f.ctx.systemPrompt.assemble()).tools.some(tool => tool.name === 'super_code_memory'))
  const source = one.user('Preserve user edits during upgrades.')
  const created = await one.call('super_code_task', { action: 'create', record: {
    id: 'install', title: 'Install', team: 'develop', depth: 'complex', workspace: f.workA,
    sourceVersion: 'code-a', goal: 'Upgrade preset', source: { seq: source.seq, quote: 'Preserve user edits' },
    requirements: [], acceptance: ['Upgrade succeeds'], topic: 'preset-install',
    keyPoints: [{ kind: 'decision', summary: 'Keep edited fields' }],
  } })
  assert.equal(created.isError, false, JSON.stringify(created))
  const remember = (quote: string) => one.call('super_code_memory', { action: 'remember', record: { expectedRevision: 0,
    entries: [{ id: 'edits', kind: 'constraint', summary: 'Preserve user edits', detail: 'During preset upgrades.',
      source: { kind: 'user', eventSeq: source.seq, quote } }],
  } })
  assert.equal((await remember('invented')).isError, true)
  assert.equal((await remember('Preserve user edits')).isError, false)
  const liveSource = await one.call('super_code_memory', { action: 'read', id: 'edits' })
  assert.equal(JSON.parse(liveSource.value as string).sourceAvailability, 'available')
  const callId = ToolCallId('checked-upgrade')
  const toolCall = one.session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{"command":"npm test"}' })
  const toolResult = one.session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({
    callId, isError: false, content: [{ type: 'text', text: 'Tests passed' }],
  }) }, { surfaceOp: 'append' })
  const fact = await one.call('super_code_memory', { action: 'remember', record: { expectedRevision: 1, entries: [{
    id: 'current-fact', kind: 'fact', summary: 'Upgrade path checked', detail: 'The recorded npm test call returned Tests passed.',
    source: { kind: 'tool', callSeq: toolCall.seq, eventSeq: toolResult.seq }, sourceVersion: 'code-a',
  }] } })
  assert.equal(fact.isError, false, JSON.stringify(fact))
  assert.equal((await one.call('super_code_memory', { action: 'remember', record: { expectedRevision: 2, entries: [{
    id: 'stale-fact', kind: 'fact', summary: 'Old path works', detail: 'Stale source.',
    source: { kind: 'tool', callSeq: toolCall.seq, eventSeq: toolResult.seq }, sourceVersion: 'code-b',
  }] } })).isError, true)
  const liveToolSource = await one.call('super_code_memory', { action: 'read', id: 'current-fact' })
  assert.equal(JSON.parse(liveToolSource.value as string).sourceAvailability, 'available')
  stopFlush()
  const rejectedWithoutCheckpoint = await one.call('super_code_memory', { action: 'remember', record: { expectedRevision: 2,
    entries: [{ id: 'blocked', kind: 'constraint', summary: 'Blocked by flush', detail: 'Should not be stored.',
      source: { kind: 'user', eventSeq: source.seq, quote: 'Preserve user edits' } }] } })
  assert.equal(rejectedWithoutCheckpoint.isError, true)
  assert.equal((f.store.read(memoryWorkspace(one.session), 'preset-install') as { kind: 'found'; value: LongMemoryTopic }).value.revision, 2)
  const stopFailedFlush = f.ctx.on('session/flush', () => { throw new Error('disk unavailable') })
  const rejectedOnFailure = await one.call('super_code_memory', { action: 'forget', id: 'edits',
    record: { expectedRevision: 2, source: { seq: source.seq, quote: 'Preserve user edits' } } })
  assert.equal(rejectedOnFailure.isError, true)
  const afterFailure = f.store.read(memoryWorkspace(one.session), 'preset-install')
  assert.equal(afterFailure.kind, 'found')
  if (afterFailure.kind === 'found') assert.deepEqual(afterFailure.value.entries.map(entry => entry.id), ['edits', 'current-fact'])
  stopFailedFlush()
  f.ctx.on('session/flush', () => {})
  const two = await makeAgent('two', f.workA)
  t.after(() => two.scope.dispose())
  const otherSource = two.user('Continue preset install.')
  const createdTwo = await two.call('super_code_task', { action: 'create', record: {
    id: 'install-next', title: 'Install next', team: 'develop', depth: 'complex', workspace: f.workA,
    sourceVersion: 'code-b', goal: 'Continue upgrade', source: { seq: otherSource.seq, quote: 'Continue preset install' },
    requirements: [], acceptance: ['Continues'], topic: 'preset-install',
  } })
  assert.equal(createdTwo.isError, false, JSON.stringify(createdTwo))
  const context = renderContextSnapshot(await f.ctx.systemPrompt.assemble({ agent: two.agent, scope: scopeOf(two.scope.ctx) }))
  assert.match(context, /Preserve user edits/)
  assert.doesNotMatch(context, /Upgrade path checked/)
  assert.match(context, /staleFacts/)
  assert.doesNotMatch(context, /During preset upgrades/)
  const detail = await two.call('super_code_memory', { action: 'read', id: 'edits' })
  assert.equal(detail.isError, false, JSON.stringify(detail))
  assert.match(detail.value as string, /During preset upgrades/)
  assert.equal(JSON.parse(detail.value as string).sourceAvailability, 'available')
  const workspace = memoryWorkspace(one.session)
  const extra = Array.from({ length: 18 }, (_, index) => ({ id: `extra-${String(index).padStart(2, '0')}`,
    kind: 'constraint' as const, summary: `Extra ${index}`, detail: 'A stored detail.',
    source: { sessionId: one.session.id, eventSeq: source.seq, kind: 'user' as const, quote: 'Preserve user edits' } }))
  for (let offset = 0, revision = 2; offset < extra.length; offset += 8, revision++) {
    await f.store.remember(workspace, 'preset-install', revision, extra.slice(offset, offset + 8))
  }
  const overview = await two.call('super_code_memory', { action: 'read' })
  assert.equal(overview.isError, false, JSON.stringify(overview))
  const overviewValue = JSON.parse(overview.value as string) as { ids: string[]; entries: { id: string }[] }
  assert.equal(overviewValue.ids.length, 20)
  assert.equal(new Set(overviewValue.ids).size, 20)
  assert.equal(overviewValue.entries.length, 4)
  assert.ok(Buffer.byteLength(overview.value as string, 'utf8') <= 8192)
  const sample = extra[0]!
  for (let index = 0; index < 20; index++) {
    await f.store.remember(workspace, `other-${String(index).padStart(2, '0')}`, 0, [{ ...sample, id: `other-entry-${index}` }])
  }
  const firstTopics = await two.call('super_code_memory', { action: 'topics' })
  assert.equal(firstTopics.isError, false, JSON.stringify(firstTopics))
  const firstPage = JSON.parse(firstTopics.value as string) as { topics: { topic: string }[]; total: number; nextOffset: number }
  assert.equal(firstPage.topics.length, 20)
  assert.equal(firstPage.total, 21)
  assert.equal(firstPage.nextOffset, 20)
  const secondTopics = await two.call('super_code_memory', { action: 'topics', record: { offset: firstPage.nextOffset } })
  assert.equal(secondTopics.isError, false, JSON.stringify(secondTopics))
  const secondPage = JSON.parse(secondTopics.value as string) as { topics: { topic: string }[]; nextOffset?: number }
  assert.equal(secondPage.topics.length, 1)
  assert.equal(secondPage.nextOffset, undefined)
  assert.equal(new Set([...firstPage.topics, ...secondPage.topics].map(item => item.topic)).size, 21)
  assert.equal((await two.call('super_code_memory', { action: 'topics', record: { offset: -1 } })).isError, true)
  one.detach()
  const detached = await two.call('super_code_memory', { action: 'read', id: 'edits' })
  assert.equal(JSON.parse(detached.value as string).sourceAvailability, 'session-not-live')
  let failTaskFlush = false
  f.ctx.on('session/flush', () => { if (failTaskFlush) throw new Error('task checkpoint failed') })
  failTaskFlush = true
  const failedTaskUpdate = await two.call('super_code_task', { action: 'update', taskId: 'install-next', expectedRevision: 1,
    record: { next: 'Checkpoint pending' } })
  assert.equal(failedTaskUpdate.isError, true)
  const pendingContext = renderContextSnapshot(await f.ctx.systemPrompt.assemble({ agent: two.agent, scope: scopeOf(two.scope.ctx) }))
  assert.doesNotMatch(pendingContext, /Checkpoint pending|checkpoint is unconfirmed/)
  assert.match(pendingContext, /preset-install/)
  assert.equal(f.taskMemory.current(two.session).tasks['install-next']!.revision, 1)
  failTaskFlush = false
  assert.equal((await two.call('super_code_task', { action: 'read', taskId: 'install-next' })).isError, false)
})

test('concurrent topic creation checks the latest revision and a failed write remains absent', async () => {
  const records = new Map<string, LongMemoryTopic>()
  let fail = true
  const table = { get: (key: string) => records.get(key), entries: () => records.entries(),
    put: async (key: string, value: LongMemoryTopic) => { if (fail) throw new Error('disk unavailable'); records.set(key, value) },
  } as KvTable<string, LongMemoryTopic>
  const store = new LongMemoryStore(table)
  const entry = { id: 'rule', kind: 'constraint' as const, summary: 'Keep edits', detail: 'Keep user edits.',
    source: { sessionId: 's', eventSeq: 0, kind: 'user' as const, quote: 'Keep edits' } }
  await assert.rejects(store.remember('a'.repeat(64), 'install', 0, [entry]), /disk unavailable/)
  assert.deepEqual(store.read('a'.repeat(64), 'install'), { kind: 'missing' })
  fail = false
  const results = await Promise.allSettled([
    store.remember('a'.repeat(64), 'install', 0, [entry]),
    store.remember('a'.repeat(64), 'install', 0, [{ ...entry, id: 'other' }]),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
  assert.equal(store.read('a'.repeat(64), 'install').kind, 'found')
})

test('concurrent writers cannot overfill the last active topic slot or reserve it after a failed write', async () => {
  const records = new Map<string, LongMemoryTopic>(), workspace = 'a'.repeat(64)
  let fail = false
  const store = new LongMemoryStore({ get: (key: string) => records.get(key), entries: () => records.entries(),
    put: async (key: string, value: LongMemoryTopic) => {
      await new Promise(resolve => setImmediate(resolve))
      if (fail) throw new Error('disk unavailable')
      records.set(key, value)
    } } as KvTable<string, LongMemoryTopic>)
  const entry = { id: 'rule', kind: 'constraint' as const, summary: 'Keep edits', detail: 'Keep user edits.',
    source: { sessionId: 's', eventSeq: 0, kind: 'user' as const, quote: 'Keep edits' } }
  for (let index = 0; index < 199; index++) await store.remember(workspace, `topic-${index}`, 0, [entry])
  const retired = await store.remember(workspace, 'retired', 0, [entry])
  await store.forget(workspace, 'retired', retired.revision, entry.id)
  fail = true
  await assert.rejects(store.remember(workspace, 'write-failure', 0, [entry]), /disk unavailable/)
  assert.equal(store.read(workspace, 'write-failure').kind, 'missing')
  fail = false
  const results = await Promise.all([
    store.edit(workspace, 'ui-new', entry.id, '', { kind: 'save', entry }),
    store.edit(workspace, 'retired', entry.id, '', { kind: 'save', entry }),
  ])
  assert.deepEqual(results.map(result => result.kind), ['saved', 'full'])
  await assert.rejects(store.remember(workspace, 'retired', 2, [entry]), /memory is full/)
  assert.equal(store.topics(workspace).filter(topic => topic.count > 0).length, 200)
  assert.equal((await store.edit(workspace, 'ui-new', entry.id, memoryEntryToken(entry), { kind: 'remove' })).kind, 'removed')
  assert.equal((await store.remember(workspace, 'retired', 2, [entry])).revision, 3)
})

test('released topic capacity and monotonic revisions survive a JSON storage restart', async t => {
  let f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const workspace = memoryWorkspace({ header: { cwd: f.workA } })
  const entry = { id: 'rule', kind: 'constraint' as const, summary: 'Keep edits', detail: 'Keep user edits.',
    source: { sessionId: 's', eventSeq: 0, kind: 'user' as const, quote: 'Keep edits' } }
  for (let index = 0; index < 200; index++) await f.store.remember(workspace, `topic-${index}`, 0, [entry])
  assert.equal((await f.store.edit(workspace, 'topic-0', entry.id, memoryEntryToken(entry), { kind: 'remove' })).kind, 'removed')
  const root = f.root; await f.close(); f = await fixture(root)
  assert.equal(f.store.topics(workspace).filter(topic => topic.count > 0).length, 199)
  assert.equal((await f.store.remember(workspace, 'replacement', 0, [entry])).revision, 1)
  await assert.rejects(f.store.remember(workspace, 'topic-0', 0, [entry]), /Stale topic/)
  await assert.rejects(f.store.remember(workspace, 'topic-0', 2, [entry]), /memory is full/)
  assert.equal((await f.store.edit(workspace, 'replacement', entry.id, memoryEntryToken(entry), { kind: 'remove' })).kind, 'removed')
  const restored = await f.store.remember(workspace, 'topic-0', 2, [entry])
  assert.equal(restored.revision, 3)
  await f.close(); f = await fixture(root)
  assert.deepEqual(f.store.read(workspace, 'topic-0'), { kind: 'found', value: restored })
})

test('global preferences cross projects, reject unsourced promotion and persist under host storage', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  f.ctx.on('session/flush', () => {})
  const makeAgent = async (id: string, cwd: string) => {
    const agent = {} as Agent
    const scope = createScope(f.ctx, agent)
    await scope.ctx.plugin(agentPlugin)
    const session = f.ctx.sessions.create(SessionId(id), { meta: { cwd } })
    Object.assign(agent, { id: session.id, session, ctx: scope.ctx })
    const call = (args: object) => f.ctx.tools.execute({ name: 'super_code_memory', arguments: args, agent,
      signal: new AbortController().signal, callId: ToolCallId(`${id}-${Math.random()}`) })
    t.after(() => scope.dispose())
    return { agent, session, scope, call }
  }
  const first = await makeAgent('global-first', f.workA)
  const source = first.session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'Across all projects, use concise Chinese replies.' }], source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const request = { action: 'remember', scope: 'global', record: { expectedRevision: 0, globalConfirmed: true,
    entries: [{ id: 'language', kind: 'constraint', summary: 'Use concise Chinese', detail: 'Use concise Chinese replies across all projects.',
      source: { kind: 'user', eventSeq: source.seq, quote: 'Across all projects, use concise Chinese replies.' } }],
  } }
  assert.equal((await first.call({ ...request, record: { ...request.record, globalConfirmed: false } })).isError, true)
  assert.equal((await first.call({ ...request, record: { ...request.record,
    entries: [{ ...request.record.entries[0], source: { kind: 'user', eventSeq: source.seq, quote: 'invented' } }] } })).isError, true)
  const versioned = await first.call({ ...request, record: { ...request.record,
    entries: [{ ...request.record.entries[0], sourceVersion: 'workspace-version' }] } })
  assert.equal(versioned.isError, true)
  assert.match(JSON.stringify(versioned.content), /omit sourceVersion/)
  assert.deepEqual(f.store.read(memoryGlobalNamespace(), GLOBAL_PREFERENCES_TOPIC), { kind: 'missing' })
  const help = await first.call({ action: 'help', forAction: 'remember' })
  assert.match(JSON.stringify(help.content), /omit sourceVersion/)
  assert.equal((await first.call(request)).isError, false)
  const global = f.store.read(memoryGlobalNamespace(), GLOBAL_PREFERENCES_TOPIC)
  assert.equal(global.kind, 'found')
  assert.deepEqual(f.store.topics(memoryWorkspace(first.session)), [])
  const second = await makeAgent('global-second', f.workB)
  const view = renderContextSnapshot(await f.ctx.systemPrompt.assemble({ agent: second.agent, scope: scopeOf(second.scope.ctx) }))
  assert.match(view, /Use concise Chinese/)
  assert.match(view, /Lower priority than the current user request/)
  assert.equal((await second.call({ action: 'read', scope: 'global', id: 'language' })).isError, false)
  assert.equal((await second.call({ action: 'read', id: 'language' })).isError, true)
  const directory = await readdir(join(f.root, 'storage'))
  assert.ok(directory.some(name => name.startsWith('super_code_memory')), 'memory belongs to host storage, not the plugin package')
  await f.close()
  const reopened = await fixture(f.root)
  assert.equal(reopened.store.read(memoryGlobalNamespace(), GLOBAL_PREFERENCES_TOPIC).kind, 'found')
  await reopened.close()
})

test('manual memory persists as current content and stays readable by Agents without a code version', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const session = f.ctx.sessions.create(SessionId('manual-source'), { meta: { cwd: f.workA } })
  const { MemoryLibraryReader } = await import('../src/dsh/memory-library.js')
  const library = new MemoryLibraryReader(f.ctx, f.store)
  const saved = await library.save(session.id, 'global', 'preferences', 'manual-language', JSON.stringify({
    expected: '', kind: 'constraint', summary: 'Manual Chinese preference', detail: 'Reply in Chinese.',
  }))
  assert.equal(saved.kind, 'saved')
  const agent = {} as Agent, scope = createScope(f.ctx, agent)
  await scope.ctx.plugin(agentPlugin)
  Object.assign(agent, { id: session.id, session, ctx: scope.ctx })
  const response = await f.ctx.tools.execute({ name: 'super_code_memory', arguments: { action: 'read', scope: 'global', id: 'manual-language' },
    agent, signal: new AbortController().signal, callId: ToolCallId('manual-read') })
  assert.equal(response.isError, false, JSON.stringify(response))
  assert.equal(JSON.parse(response.value as string).sourceAvailability, 'manual')
  const topic = f.store.read(memoryGlobalNamespace(), 'preferences')
  assert.equal(topic.kind, 'found')
  if (topic.kind !== 'found') throw new Error('manual topic missing')
  assert.match(longMemoryContext(topic.value, 2048, 'arbitrary-current-code'), /Manual Chinese preference/)
  assert.doesNotMatch(JSON.stringify(topic.value), /sourceVersion|eventSeq|callSeq/)
  await scope.dispose(); await f.close()
  const reopened = await fixture(f.root)
  const restored = reopened.store.read(memoryGlobalNamespace(), 'preferences')
  assert.equal(restored.kind, 'found')
  if (restored.kind !== 'found') throw new Error('manual topic missing after restart')
  assert.equal(restored.value.entries[0]?.detail, 'Reply in Chinese.')
  assert.equal(restored.value.entries[0]?.source.kind, 'manual')
  await reopened.close()
})

async function directReader(f: Awaited<ReturnType<typeof fixture>>, id: string, cwd: string) {
  const agent = {} as Agent, scope = createScope(f.ctx, agent)
  await scope.ctx.plugin(agentPlugin).inertia
  const session = f.ctx.sessions.create(SessionId(id), { meta: { cwd } })
  Object.assign(agent, { id, session, ctx: scope.ctx })
  const user = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Keep the focused task.' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
  const call = (args: object, name = 'super_code_memory', signal = new AbortController().signal) => f.ctx.tools.execute({ name, arguments: args, agent, signal, callId: ToolCallId(`${id}-${Math.random()}`) })
  return { agent, scope, session, user, call }
}

test('普通对话只带入手动指定的同项目约定，记录来源且不更改任务焦点', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const library = new MemoryLibraryReader(f.ctx, f.store)
  const writer = await directReader(f, 'writer', f.workA), reader = await directReader(f, 'reader', f.workA)
  const other = await directReader(f, 'other', f.workB)
  t.after(async () => { await Promise.all([writer, reader, other].map(item => item.scope.dispose())) })
  const context = async (item = reader) => renderContextSections(await f.ctx.systemPrompt.assemble({
    agent: item.agent, scope: scopeOf(item.scope.ctx),
  })).find(section => section.name === 'super-code:project-memory')
  const note = async (id: string, summary: string, kind = 'constraint', topic = PROJECT_RULES_TOPIC) => {
    const result = await library.save(writer.session.id, 'project', topic, id, JSON.stringify({
      expected: '', kind, summary, detail: 'Only read this detail on request.',
    }))
    assert.equal(result.kind, 'saved')
  }
  await note('manual-rule-build', 'Ordinary historical note')
  await note(projectRuleId(randomUUID()), 'Do not assume old facts', 'fact')
  await note(projectRuleId(randomUUID()), 'Other topic', 'constraint', 'notes')
  const workspace = memoryWorkspace(writer.session)
  await f.store.remember(workspace, PROJECT_RULES_TOPIC, 2, [{
    id: projectRuleId(randomUUID()), kind: 'constraint', summary: 'Agent note', detail: 'Not manually selected.',
    source: { kind: 'user', sessionId: writer.session.id, eventSeq: writer.user.seq, quote: 'Keep the focused task.' },
  }])
  assert.equal(await context(), undefined)
  const rules = Array.from({ length: 5 }, () => projectRuleId(randomUUID()))
  for (const [index, id] of rules.entries()) await note(id, 'Rule ' + (index + 1))
  const listed = (await library.list(writer.session.id, 'project')).items
  assert.deepEqual(listed.filter(item => item.projectRule).map(item => item.id), rules)
  assert.equal(listed.find(item => item.id === 'manual-rule-build')?.projectRule, false)
  const before = reader.session.seq
  const section = await context()
  assert.ok(section)
  assert.equal(reader.session.seq, before)
  assert.deepEqual(f.taskMemory.current(reader.session).focus, { kind: 'none' })
  assert.equal(await context(other), undefined)
  const view = JSON.parse(section.text)
  assert.ok(Buffer.byteLength(section.text) <= 2048)
  assert.deepEqual(view.entries.map((row: { summary: string }) => row.summary), ['Rule 2', 'Rule 3', 'Rule 4', 'Rule 5'])
  assert.equal(view.omitted, 1)
  assert.doesNotMatch(section.text, /detail on request|Agent note|historical note|old facts|Other topic/)
  const usage = foldMemoryUsage(memoryUsageProjection.init(reader.session.header, 0 as SessionLogOffset), {
    type: 'user/message', seq: 5, time: 1, data: { source: { kind: 'runtime-context', form: 'snapshot', sections: [section] }, content: [] },
  } as SessionEvent)
  assert.deepEqual(usage.rows.map(row => [row.topic, row.action, row.summary]),
    [2, 3, 4, 5].map(i => [PROJECT_RULES_TOPIC, 'context', 'Rule ' + i]))
  const detail = await reader.call({ ...view.details, id: rules[4] })
  assert.equal(JSON.parse(detail.value as string).entry.detail, 'Only read this detail on request.')
  const entry = await library.read(writer.session.id, 'project', PROJECT_RULES_TOPIC, rules[4])
  assert.equal(entry.kind, 'found')
  if (entry.kind !== 'found') return
  await library.remove(writer.session.id, 'project', entry.entry.topic, entry.entry.id, entry.entry.token)
  assert.doesNotMatch((await context())!.text, /Rule 5/)
  f.ctx.on('session/flush', () => {})
  const created = await reader.call({ action: 'create', record: {
    id: 'focused', title: 'Focus', team: 'develop', depth: 'complex', workspace: f.workA, sourceVersion: 'code-a',
    goal: 'Keep the focused task', source: { seq: reader.user.seq, quote: 'Keep the focused task' },
    requirements: [], acceptance: ['Kept'], topic: 'notes',
  } }, 'super_code_task')
  assert.equal(created.isError, false)
  const focused = await context()
  assert.match(focused!.text, /Rule 4/)
  assert.doesNotMatch(focused!.text, /Other topic|Rule 5/, 'four user-selected rules fill all four slots')
  const old = await library.read(writer.session.id, 'project', PROJECT_RULES_TOPIC, rules[0]!)
  assert.equal(old.kind, 'found')
  if (old.kind !== 'found') return
  await library.remove(writer.session.id, 'project', PROJECT_RULES_TOPIC, old.entry.id, old.entry.token)
  const mixed = (await context())!
  assert.ok(Buffer.byteLength(mixed.text) <= 2048)
  assert.doesNotMatch(mixed.text, /Only read this detail|Agent note|Ordinary historical note|Rule 1|Rule 5/)
  const overview = JSON.parse(mixed.text)
  assert.equal(overview.taskTopic.details.topic, 'notes')
  assert.equal(overview.entries.length + overview.taskTopic.entries.length, 4)
  const used = foldMemoryUsage(memoryUsageProjection.init(reader.session.header, 0 as SessionLogOffset), {
    type: 'user/message', seq: 8, time: 1, data: { source: { kind: 'runtime-context', form: 'snapshot', sections: [mixed] }, content: [] },
  } as SessionEvent)
  assert.deepEqual(used.rows.map(row => [row.topic, row.summary]), [
    [PROJECT_RULES_TOPIC, 'Rule 2'], [PROJECT_RULES_TOPIC, 'Rule 3'], [PROJECT_RULES_TOPIC, 'Rule 4'], ['notes', 'Other topic'],
  ])
  const noteDetail = await reader.call({ ...overview.taskTopic.details, id: overview.taskTopic.entries[0].id })
  assert.equal(JSON.parse(noteDetail.value as string).entry.detail, 'Only read this detail on request.')
  const complete = await reader.call({ action: 'update', taskId: 'focused', expectedRevision: 1, record: { status: 'completed' } }, 'super_code_task')
  assert.equal(complete.isError, false, JSON.stringify(complete))
  const after = (await context())!
  assert.match(after.text, /Rule 2/)
  assert.doesNotMatch(after.text, /Other topic/)
  assert.equal(await context(other), undefined)
})

test('约定与任务分开记录同名条目，空主题、过期事实、过长的版本号都不能挤掉约定', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const session = f.ctx.sessions.create(SessionId('boundaries'), { meta: { cwd: f.workA } })
  const workspace = memoryWorkspace(session)
  const id = projectRuleId(randomUUID())
  const manual = { id, kind: 'constraint' as const, summary: '项目要求', detail: '不得自动带入的正文',
    source: { kind: 'manual' as const, sessionId: 'editor' } }
  await f.store.remember(workspace, PROJECT_RULES_TOPIC, 0, [manual])
  const task = { status: 'active' as const, topic: 'build', sourceVersion: 'current' }
  const read = (version = task.sourceVersion) => projectMemoryContext(f.store, workspace, { ...task, sourceVersion: version })
  const rulesOnly = read()
  assert.match(rulesOnly, /项目要求/)
  assert.doesNotMatch(rulesOnly, /taskTopic|不得自动带入的正文/)
  await f.store.remember(workspace, task.topic, 0, [{ ...manual, summary: '当前工作' }])
  const tool = { id: 'old', kind: 'fact' as const, summary: '旧版本事实', detail: '旧版本正文',
    sourceVersion: 'old', source: { kind: 'tool' as const, sessionId: 'tool', callSeq: 2, eventSeq: 3 } }
  await f.store.remember(workspace, task.topic, 1, [tool])
  const mixed = read()
  assert.doesNotMatch(mixed, /旧版本|正文/)
  const usage = foldMemoryUsage(memoryUsageProjection.init(session.header, 0 as SessionLogOffset), {
    type: 'user/message', seq: 3, time: 1, data: { source: { kind: 'runtime-context', form: 'snapshot',
      sections: [{ name: 'super-code:project-memory', text: mixed }] }, content: [] },
  } as SessionEvent)
  assert.deepEqual(usage.rows.map(row => [row.id, row.topic, row.revision, row.summary]),
    [[id, PROJECT_RULES_TOPIC, 1, '项目要求'], [id, task.topic, 2, '当前工作']])
  assert.equal(projectMemoryContext(f.store, workspace, { ...task, status: 'paused' }), rulesOnly)
  await f.store.forget(workspace, task.topic, 2, id)
  assert.equal(read(), rulesOnly)
  await f.store.forget(workspace, task.topic, 3, tool.id)
  assert.equal(read(), rulesOnly)
  const huge = '长'.repeat(2000)
  await f.store.remember(workspace, task.topic, 4, [{ ...tool, sourceVersion: huge }])
  assert.equal(read(huge), rulesOnly)
  assert.equal(projectMemoryContext(f.store, memoryWorkspace({ header: { cwd: f.workB } }), task), '')
})

test('explicit topic reads are independent, isolated and keep continuation bound to the requested topic', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const a = await directReader(f, 'direct-a', f.workA), b = await directReader(f, 'direct-b', f.workB)
  const workspace = memoryWorkspace(a.session)
  await f.store.remember(workspace, 'build', 0, [{ id: 'build-fact', kind: 'fact', summary: 'Historical build fact', detail: 'Observed on another revision.', sourceVersion: 'code-b', source: { kind: 'tool', sessionId: 'past', callSeq: 0, eventSeq: 1 } }])
  const before = a.session.seq
  const first = await a.call({ action: 'read', topic: 'build' })
  assert.equal(first.isError, false, JSON.stringify(first))
  const overview = JSON.parse(first.value as string)
  assert.equal(overview.entries[0].id, 'build-fact')
  assert.match(overview.basis, /historical/)
  assert.equal(a.session.seq, before)
  assert.deepEqual(f.taskMemory.current(a.session).focus, { kind: 'none' })
  const detail = await a.call({ ...overview.details, id: 'build-fact' })
  assert.equal(detail.isError, false, JSON.stringify(detail))
  assert.equal(JSON.parse(detail.value as string).entry.sourceVersion, 'code-b')
  assert.equal(JSON.parse((await b.call({ action: 'read', topic: 'build' })).value as string).entries.length, 0)
  assert.equal(JSON.parse((await a.call({ action: 'read', topic: 'missing' })).value as string).revision, 0)
  assert.equal((await a.call({ action: 'read', topic: 'build', id: 'missing' })).isError, true)
  let flushes = 0
  f.ctx.on('session/flush', () => { flushes++; throw new Error('pending task') })
  const created = await a.call({ action: 'create', record: {
    id: 'focused', title: 'Focused', team: 'develop', depth: 'complex', workspace: f.workA, sourceVersion: 'code-a',
    goal: 'Keep the focused task', source: { seq: a.user.seq, quote: 'Keep the focused task' }, requirements: [], acceptance: ['Kept'], topic: 'focused-topic',
  } }, 'super_code_task')
  assert.equal(created.isError, true)
  const again = await a.call({ action: 'read', topic: 'build' })
  assert.equal(again.isError, false)
  assert.equal(JSON.parse(again.value as string).entries[0].id, 'build-fact')
  assert.equal(flushes, 1, 'independent topic read must not checkpoint unrelated task state')
  assert.deepEqual(f.taskMemory.current(a.session).focus, { kind: 'none' }, 'A source checkpoint failure must not create a task')
  for (const args of [
    { action: 'read', topic: '' }, { action: 'read', topic: '../build' }, { action: 'read', scope: 'global', topic: 'build' },
    { action: 'read', topic: 'build', record: {} }, { action: 'topics', topic: 'build' },
    { action: 'remember', topic: 'build', record: {} }, { action: 'forget', topic: 'build', id: 'build-fact', record: {} },
    { action: 'remember', record: { expectedRevision: 0, entries: [] } },
  ]) assert.equal((await a.call(args)).isError, true, JSON.stringify(args))
  const abort = new AbortController(); abort.abort()
  assert.equal((await a.call({ action: 'read', topic: 'build' }, 'super_code_memory', abort.signal)).isError, true)
  assert.equal(flushes, 1)
  assert.equal((f.store.read(workspace, 'build') as { value: LongMemoryTopic }).value.revision, 1)
  await a.scope.dispose(); await b.scope.dispose()
})

test('context continuation links preserve global scope and project topic without a focused task', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const reader = await directReader(f, 'context-reader', f.workA)
  t.after(() => reader.scope.dispose())
  const entry = { id: 'constraint', kind: 'constraint' as const, summary: 'Historical preference', detail: 'Stored fixture.', source: { sessionId: reader.session.id, kind: 'manual' as const } }
  const global = await f.store.remember(memoryGlobalNamespace(), GLOBAL_PREFERENCES_TOPIC, 0, [entry])
  const project = await f.store.remember(memoryWorkspace(reader.session), 'build', 0, [entry])
  for (const [topic, scope] of [[global, 'global'], [project, 'project']] as const) {
    const view = JSON.parse(longMemoryContext(topic))
    assert.equal(view.details.scope, scope)
    assert.equal(view.details.topic, scope === 'project' ? 'build' : undefined)
    const result = await reader.call({ ...view.details, id: 'constraint' })
    assert.equal(result.isError, false, JSON.stringify(result))
    assert.equal(JSON.parse(result.value as string).scope, scope)
    assert.equal(JSON.parse(result.value as string).topic, topic.topic)
  }
  assert.deepEqual(f.taskMemory.current(reader.session).focus, { kind: 'none' })
})

test('topic capacity uses current records after a public read changes their contents', async t => {
  const f = await fixture()
  t.after(async () => { await f.close(); await rm(f.root, { recursive: true, force: true }) })
  const workspace = memoryGlobalNamespace()
  const entry = { id: 'constraint', kind: 'constraint' as const, summary: '保留修改', detail: '当前内容决定主题容量。',
    source: { sessionId: 'capacity-reader', kind: 'manual' as const } }
  for (let index = 0; index < 200; index++) await f.store.remember(workspace, `topic-${index}`, 0, [entry])
  await assert.rejects(f.store.remember(workspace, 'new-topic', 0, [entry]), /Workspace memory is full/)
  const found = f.store.read(workspace, 'topic-0')
  assert.equal(found.kind, 'found')
  if (found.kind !== 'found') throw new Error('Expected stored topic')
  found.value.entries.length = 0
  assert.equal((await f.store.edit(workspace, 'new-topic', entry.id, '', { kind: 'save', entry })).kind, 'saved')
  assert.equal((await f.store.edit(workspace, 'topic-0', entry.id, '', { kind: 'save', entry })).kind, 'full')
  found.value.workspace = '0'.repeat(64)
  await assert.rejects(f.store.remember(workspace, 'another-topic', 0, [entry]), /Workspace memory is full/)
  const second = f.store.read(workspace, 'topic-1')
  if (second.kind !== 'found') throw new Error('Expected stored topic')
  second.value.workspace = '0'.repeat(64)
  assert.equal((await f.store.remember(workspace, 'another-topic', 0, [entry])).revision, 1)
})
