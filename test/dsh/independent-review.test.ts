import assert from 'node:assert/strict'
import test from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { IndependentReviews } from '../../src/dsh/independent-review.js'
import type { ToolRuntimeStatus } from '../../src/dsh/tool-access.js'

function fixture() {
  let onCreated: (event: {agent: Agent}) => void
  let guard: (input: {agent: Agent; name: string}) => string | undefined
  const restrictions: string[][] = []
  const tools = {
    restrict: ({ allow }: {allow: string[]}) => restrictions.push(allow),
    get: (name: string) => ['read', 'subagent', 'grep', 'write'].includes(name) ? {} : undefined,
    guard: (check: typeof guard) => { guard = check },
  }
  const parent = { id: 'lead', status: 'idle', ctx: { tools } }
  const team = { enabled: true, isEnabled() { return this.enabled } }
  const provider = { continuable: true, inheritsParentContext: false, capabilities: { depthLimit: true } }
  const calls: { childId: string; prompt: {text: string}[]; delivery: string }[] = []
  const status: ToolRuntimeStatus = {
    sessionId: 'lead', profileId: 'test', desiredProfileId: 'test', state: 'applied', execution: 'ptc', delegation: 'registered',
  }
  const child = { id: '', ctx: { tools } } as unknown as Agent
  const settled = Promise.withResolvers<void>()
  let stopped = 0
  const host = {
    rootOf: () => parent, getProvider: () => provider,
    async startActivation(spec: (typeof calls)[number]) {
      calls.push(spec)
      Object.assign(child, { id: spec.childId })
      onCreated({ agent: child })
      return { childId: child.id, result: settled.promise, dispose: async () => { stopped++; settled.resolve() } }
    },
  }
  const context = {
    tools, agents: { get: (id: string) => id === 'lead' ? parent : undefined },
    get: (key: string) => key === 'agentTeams' ? team : key === 'subagents' ? host : undefined,
    effect() {}, on: (_event: string, callback: typeof onCreated) => { onCreated = callback },
  }
  const reviews = new IndependentReviews(context as unknown as Context, () => [status])
  return { reviews, parent, child, status, team, provider, restrictions, calls, stopped: () => stopped,
    guard: (name: string, agent = child) => guard({ name, agent }), host, settled }
}

test('independent review requires a live idle lead, team, approved tools and isolated local provider', async () => {
  const f = fixture()
  const request = () => f.reviews.action('lead', 'start', 'review file')
  assert.equal((await f.reviews.action('lead', 'inspect', '')).state, 'ready')
  assert.equal((await f.reviews.action('other', 'start', 'file')).state, 'unavailable')
  f.parent.status = 'running'
  assert.equal((await request()).state, 'busy')
  f.parent.status = 'idle'
  f.team.enabled = false
  assert.equal((await request()).state, 'unavailable')
  f.team.enabled = true
  for (const mode of ['remote', 'disabled', 'unavailable'] as const) {
    f.status.delegation = mode
    assert.equal((await request()).state, 'unavailable')
  }
  f.status.delegation = 'registered'
  f.provider.inheritsParentContext = true
  assert.equal((await request()).state, 'unavailable')
  assert.equal(f.calls.length, 0)
})

test('review uses one actual activation receipt, scopes tool restrictions, and cancels by exact child', async () => {
  const f = fixture()
  const start = f.reviews.action('lead', 'start', 'check a.ts')
  const duplicate = await f.reviews.action('lead', 'start', 'duplicate')
  assert.equal(duplicate.state, 'starting')
  const ack = await start
  assert.equal(ack.state, 'started')
  assert.equal(ack.created, true)
  const other = await f.reviews.action('lead', 'start', 'different scope')
  assert.equal(other.state, 'started')
  assert.equal(other.created, undefined)
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0]?.delivery, 'caller')
  assert.match(f.calls[0]!.prompt[0]!.text, /check a\.ts/)
  assert.deepEqual(f.restrictions, [['read', 'grep']])
  assert.equal(f.guard('read'), undefined)
  for (const tool of ['edit', 'bash', 'run_code', 'custom', 'subagent', 'cua_run_code']) assert.ok(f.guard(tool))
  assert.equal(f.reviews.allows(f.child, 'cua_run_code'), false)
  assert.equal(f.guard('edit', f.parent as unknown as Agent), undefined)
  assert.equal((await f.reviews.action('lead','cancel','unrelated')).state, 'missing')
  assert.equal(f.stopped(), 0)
  assert.equal((await f.reviews.action('lead','cancel',f.child.id)).state, 'cancelled')
  assert.equal(f.stopped(), 1)
  assert.equal((await f.reviews.action('lead','inspect','')).state, 'ready')
})

test('a missing child creation event cannot be reported as a read-only start', async () => {
  const f = fixture()
  f.host.startActivation = async spec => ({ childId: spec.childId as Agent['id'], result: f.settled.promise, dispose: async () => f.settled.resolve() })
  assert.equal((await f.reviews.action('lead','start','review file')).state, 'failed')
})

test('a staged review has no file or search tools, including later registrations', async () => {
  const f = fixture()
  assert.equal((await f.reviews.action('lead', 'staged', 'A -> B')).state, 'started')
  assert.deepEqual(f.restrictions, [[]])
  for (const name of ['read', 'grep', 'glob', 'write', 'custom']) assert.ok(f.guard(name))
  assert.match(f.calls[0]!.prompt[0]!.text, /only the supplied HEAD to index/)
  f.settled.resolve()
})
