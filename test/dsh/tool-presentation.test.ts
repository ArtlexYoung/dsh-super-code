import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import SystemPrompt, { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import { createScope, scopeTarget, scopeOf, bindScopeParent } from '@deepseek-ai/dsh-scope'
import { SessionStore, SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as presentation from '../../src/dsh/tool-presentation.js'
import superCode from '../../src/dsh/super-code.js'
import { SUPER_CODE_INSTRUCTIONS } from '../../src/core/teams.js'
import { installTaskMemory } from '../task-memory-fixture.js'
import { installToolRuntime, selectToolPresentation } from '../../src/dsh/tool-access.js'
import { ToolSelections } from '../../src/dsh/tool-runtime.js'
import { builtinToolProfiles, toolGroups } from '../../src/dsh/tool-profiles.js'

interface CapturedExecutor {
  describe(tools: { name: string }[]): { schemas: { name: string }[] }
  sections: { text(tools: { name: string }[]): string }[]
  execute(input: object): Promise<{ provider: string; input: object }>
}

async function fixture(t: test.TestContext, existing = false, modern = false, broken?: 'native' | 'ptc') {
  const ctx = new Context(), root = await mkdtemp(join(tmpdir(), 'super-code-remote-'))
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(SystemPrompt); await ctx.plugin(Tools)
  new SessionStore(ctx); await ctx.plugin(Projections)
  await installTaskMemory(ctx)
  // 运行真实旧版工具注册表；宿主展示插件的唯一行为是 presentAs。
  const directory = join(root, 'node_modules/@deepseek-ai/dsh-agent-tool-presentation')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
  await writeFile(join(directory, 'index.js'), 'export const inject = ["tools"]; export function apply(ctx, config) { ctx.tools.presentAs(config.mode) }')
  let executor: CapturedExecutor
  const scopedExecutors = new Map<object | undefined, CapturedExecutor>()
  if (modern) {
    Object.defineProperty(ctx.get('tools'), 'setExecutor', { configurable: true,
      value: function (this: { ctx: Context }, value: CapturedExecutor) {
        const scope = scopeOf(this.ctx)
        scopedExecutors.set(scope, value)
        if (scope === scopeOf(preset.ctx)) executor = value
        return () => { scopedExecutors.delete(scope) }
      } })
    for (const [suffix, constructor] of [['native', 'NativeToolExecutor'], ['ptc', 'PtcExecutor']]) {
      const directory = join(root, 'node_modules/@deepseek-ai/dsh-tool-executor-' + suffix)
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
      await writeFile(join(directory, 'index.js'), `export class ${constructor} {
        constructor() { if (${JSON.stringify(broken === suffix)}) throw new Error('Fixture executor initialization failed') }
        sections = ${suffix === 'ptc' ? '[{ name: "tools:sdk", order: 10, text: tools => tools.map(t => t.name).join(",") }]' : '[]'};
        describe(tools) { return { schemas: ${suffix === 'ptc' ? '[{ name: "run_code" }]' : 'tools'} } }
        async execute(input) { return { provider: ${JSON.stringify(suffix)}, input } }
      }`)
    }
  }
  ctx.provide('profileContext', { installAnchor: join(root, 'package.json') })
  ctx.provide('codeRuntime', { language: 'typescript' })
  const agents: Agent[] = []
  let initiator: Agent | undefined
  ctx.provide('agents', { list: () => agents, currentInitiator: () => initiator })
  const preset = createScope(ctx, {})
  await preset.ctx.plugin(superCode)
  let localCalls = 0, remoteCalls = 0, disconnected = false, denied = false
  for (const name of ['bash', 'subagent', 'subagent_fork', 'terminal', 'job_list', 'read_file', 'workflow', 'write', 'edit', 'apply_patch', 'str_replace_editor']) {
    preset.ctx.get('tools')!.register(defineTool({ name, description: name, parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async () => { if (name === 'bash') localCalls++; return name },
    }))
  }
  preset.ctx.get('systemPrompt')!.section({ name: 'tool:bash', order: 50, text: 'Local Bash guidance' })
  preset.ctx.get('systemPrompt')!.section({ name: 'super-code:windows-shell', order: 94, text: 'Windows local environment' })
  preset.ctx.get('systemPrompt')!.section({ name: 'tool:write', order: 95, text: 'Native write guidance' })
  preset.ctx.get('systemPrompt')!.section({ name: 'tool:edit', order: 96, text: 'Native edit guidance' })
  preset.ctx.get('systemPrompt')!.section({ name: 'tool:apply_patch', order: 97, text: 'Native patch guidance' })
  preset.ctx.get('systemPrompt')!.section({ name: 'tool:workflow', order: 98, text: 'Local workflow guidance' })
  const make = (id: string, context = preset.ctx, cwd?: string) => {
    const agent = { id, session: ctx.get('sessions')!.create(SessionId(id), cwd === undefined ? {} : { meta: { cwd } }) } as Agent
    const scope = createScope(context, agent)
    bindScopeParent(agent, scopeOf(context))
    Object.assign(agent, { ctx: scope.ctx }); agents.push(agent)
    return agent
  }
  const bind = (agent: Agent) => agent.ctx.get('tools')!.register(defineTool({
    name: 'remote_bash', description: 'Remote Bash', parameters: { wait: { type: 'boolean' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async (args, exec) => {
      remoteCalls++
      if (args.wait) await new Promise<void>(resolve => exec.signal.addEventListener('abort', () => resolve(), { once: true }))
      return 'remote result'
    },
  }))
  const initial = existing ? make('existing') : undefined
  if (initial) bind(initial)
  const mounted = preset.ctx.plugin(presentation)
  await mounted
  const names = async (agent: Agent) => (await ctx.get('systemPrompt')!.assemble({ agent, scope: agent })).tools.map(tool => tool.name)
  const call = (agent: Agent, name: string, args = {}, signal = new AbortController().signal) => ctx.get('tools')!.execute({
    agent, name, arguments: args, callId: ToolCallId(crypto.randomUUID()), signal,
  })
  const guard = (agent: Agent) => agent.ctx.get('tools')!.guard(exec => {
    if (disconnected) return 'remote disconnected'
    if (denied && exec.name === 'remote_bash') return 'approval rejected'
    if (['run_code', 'bash', 'subagent'].includes(exec.name)) return 'use remote_bash'
  })
  const withInitiator = <T>(agent: Agent, read: () => T): T => {
    initiator = agent
    try { return read() }
    finally { initiator = undefined }
  }
  return { ctx, preset, initial, make, bind, names, call, guard, mounted, scopedExecutors,
    executor: (agent?: Agent): CapturedExecutor => !agent ? executor : {
      ...executor,
      describe: tools => withInitiator(agent, () => executor.describe(tools)),
      sections: executor.sections.map(section => ({ text: tools => withInitiator(agent, () => section.text(tools)) })),
    },
    counts: () => ({ local: localCalls, remote: remoteCalls }),
    disconnect: (value: boolean) => { disconnected = value }, deny: (value: boolean) => { denied = value } }
}

test('persona follows native, program and remote tools without replacing another persona', async t => {
  const f = await fixture(t), agent = f.make('persona')
  const persona = async () => (await f.ctx.get('systemPrompt')!.assemble({ agent, scope: agent })).sections
    .find(section => section.name === PERSONA_PREFIX_SECTION)!.text
  assert.equal(await persona(), SUPER_CODE_INSTRUCTIONS)
  const unbind = f.bind(agent)
  const remote = await persona()
  assert.doesNotMatch(remote, /run_code|scripts with write|Delegate only|timeoutMs/)
  assert.match(remote, /super_code_task/)
  unbind()
  assert.equal(await persona(), SUPER_CODE_INSTRUCTIONS)
  selectToolPresentation(f.preset.ctx, agent, 'native')
  const native = await persona()
  assert.doesNotMatch(native, /run_code/)
  assert.match(native, /Delegate only/)
  assert.match(native, /scripts with write/)
  agent.ctx.get('systemPrompt')!.section({ name: PERSONA_PREFIX_SECTION, order: 1, text: 'Custom persona' })
  assert.equal(await persona(), 'Custom persona')
})

test('a disabled remote command is not recommended when an old local write is rejected', async t => {
  const f = await fixture(t), agent = f.make('remote-limited')
  const profile = { ...builtinToolProfiles[0]!, disabledExternalTools: ['remote_bash'] }
  const runtime = new ToolSelections(() => profile, () => {})
  installToolRuntime(f.preset.ctx, runtime)
  runtime.add(agent)
  f.bind(agent)
  const denied = await f.call(agent, 'write')
  assert.equal(denied.isError, true)
  assert.doesNotMatch(JSON.stringify(denied), /Use remote_bash/)
  assert.deepEqual(f.counts(), { local: 0, remote: 0 })
})

test('per-step declarations control the persona when the host assembles tools separately', async t => {
  const f = await fixture(t, false, true), agent = f.make('persona-step')
  const persona = async (names: string[]) => {
    const input = { sections: [{ name: PERSONA_PREFIX_SECTION, text: SUPER_CODE_INSTRUCTIONS }], contexts: [], variables: {} }
    const context = { agent, scope: agent, toolStep: { agent, declarations: names.map(name => ({ name })) } }
    const result = await f.ctx.waterfall(scopeTarget(agent, agent), 'system-prompt/assemble', input as never, context, async () => input as never)
    return result.sections[0]!.text
  }
  assert.equal(await persona(['run_code']), SUPER_CODE_INSTRUCTIONS)
  assert.doesNotMatch(await persona([]), /super_code_method|super_code_task|run_code|scripts with write|Delegate only/)
  const fork = await persona(['subagent_fork', 'super_code_task'])
  assert.match(fork, /Delegate only/)
  assert.match(fork, /super_code_task/)
  assert.doesNotMatch(fork, /super_code_method|run_code|scripts with write/)
})

test('团队模式只引导具备委派能力的主 Agent 分工，不改独立会话和子 Agent 策略', async t => {
  const f = await fixture(t, false, true), lead = f.make('team-lead'), member = f.make('team-member')
  f.ctx.provide('subagents', { rootOf: () => lead })
  const persona = async (agent: Agent, names: string[], policy = 'Agent Teams is available in this session.') => {
    const input = { sections: [{ name: PERSONA_PREFIX_SECTION, text: SUPER_CODE_INSTRUCTIONS },
      { name: 'team:policy', text: policy }], contexts: [], variables: {} }
    const context = { agent, scope: agent, toolStep: { agent, declarations: names.map(name => ({ name })) } }
    const result = await f.ctx.waterfall(scopeTarget(agent, agent), 'system-prompt/assemble', input as never, context, async () => input as never)
    assert.equal(result.sections[1]!.text, policy)
    return result.sections[0]!.text
  }
  const tools = ['subagent', 'team_task_create']
  const enabled = await persona(lead, tools)
  assert.match(enabled, /parallel work/)
  assert.match(enabled, /user.*solo/)
  assert.match(enabled, /simple or dependent/)
  assert.doesNotMatch(await persona(lead, tools, ''), /parallel work/)
  assert.doesNotMatch(await persona(lead, ['subagent']), /parallel work/)
  assert.doesNotMatch(await persona(lead, ['team_task_create']), /parallel work/)
  assert.doesNotMatch(await persona(member, tools), /parallel work/)
  f.bind(lead)
  assert.doesNotMatch(await persona(lead, tools), /parallel work/)
})

test('late remote tool registration switches only that session and removal restores local PTC', async t => {
  const f = await fixture(t), local = f.make('local'), remote = f.make('remote')
  assert.deepEqual(await f.names(local), ['run_code'])
  assert.deepEqual(await f.names(remote), ['run_code'])
  const unbind = f.bind(remote)
  assert.ok((await f.names(remote)).includes('remote_bash'))
  for (const name of ['run_code', 'bash', 'terminal', 'subagent', 'subagent_fork', 'job_list']) assert.ok(!(await f.names(remote)).includes(name), name)
  assert.ok((await f.names(remote)).includes('read_file'))
  assert.deepEqual(await f.names(local), ['run_code'])
  remote.ctx.get('systemPrompt')!.section({ name: 'tools:sdk', order: 99, text: 'Host SDK guidance' })
  remote.ctx.get('systemPrompt')!.section({ name: 'tools:ptc-only', order: 100, text: 'Host PTC guidance' })
  const assembly = await f.ctx.get('systemPrompt')!.assemble({ agent: remote, scope: remote })
  assert.ok(assembly.sections.some(section => section.text.includes('lightweight remote project')))
  assert.ok(!assembly.sections.some(section => /Local Bash guidance|Windows local environment/.test(section.text)))
  assert.ok(!assembly.sections.some(section => section.name === 'tools:sdk' || section.name === 'tools:ptc-only'))
  unbind()
  assert.deepEqual(await f.names(remote), ['run_code'])
  f.bind(remote)
  assert.ok((await f.names(remote)).includes('remote_bash'))
})

test('Windows long working directories use native tools without changing other sessions or guards', async t => {
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  const f = await fixture(t)
  for (const length of [258, 259, 260, 303, 510]) {
    const agent = f.make('path-' + length, f.preset.ctx, '/' + 'd'.repeat(length - 1))
    await f.ctx.serial(scopeTarget(agent, agent), 'agent/created', { agent, source: 'fresh' as never })
    if (length < 259) assert.deepEqual(await f.names(agent), ['run_code'])
    else {
      assert.ok((await f.names(agent)).includes('read_file'))
      assert.ok(!(await f.names(agent)).includes('run_code'))
      agent.ctx.get('tools')!.guard(exec => exec.name === 'read_file' ? 'read denied' : undefined)
      assert.equal((await f.call(agent, 'read_file')).isError, true)
      assert.equal((await f.call(agent, 'super_code_task', { action: 'list' })).isError, false)
    }
  }
  const other = f.make('other-preset', f.ctx, '/' + 'd'.repeat(300))
  await f.ctx.serial(scopeTarget(other, other), 'agent/created', { agent: other, source: 'fresh' as never })
  assert.ok((await f.names(other)).every(name => name !== 'run_code'))
  Object.defineProperty(process, 'platform', { value: 'linux' })
  const linux = f.make('linux', f.preset.ctx, '/' + 'd'.repeat(300))
  await f.ctx.serial(scopeTarget(linux, linux), 'agent/created', { agent: linux, source: 'fresh' as never })
  assert.deepEqual(await f.names(linux), ['run_code'])
})

test('lightweight remote file changes use remote commands on every platform while local file tools remain available', async t => {
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  for (const modern of [false, true]) for (const operatingSystem of ['linux', 'darwin', 'win32']) {
    Object.defineProperty(process, 'platform', { value: operatingSystem })
    const f = await fixture(t, false, modern), remote = f.make('remote-write-' + modern)
    const local = f.make('local-write-' + modern, f.preset.ctx, '/' + 'd'.repeat(258))
    await f.ctx.serial(scopeTarget(local, local), 'agent/created', { agent: local, source: 'fresh' as never })
    selectToolPresentation(f.preset.ctx, local, 'native')
    const unbind = f.bind(remote)
    f.guard(remote)
    const assembly = await f.ctx.get('systemPrompt')!.assemble({ agent: remote, scope: remote })
    const fileChanges = [...toolGroups.find(group => group.id === 'files')!.tools.filter(name => !['read', 'read_image'].includes(name)), 'str_replace_editor']
    const definitions = ['read_file', ...fileChanges, 'workflow', 'remote_bash'].map(name => ({ name }))
    const names = modern ? f.executor().describe(definitions).schemas.map(tool => tool.name) : assembly.tools.map(tool => tool.name)
    assert.ok(names.includes('read_file'))
    assert.ok(names.includes('remote_bash'))
    assert.ok(!assembly.sections.some(section => /Native (write|edit|patch) guidance|Local workflow guidance/.test(section.text)))
    assert.ok(assembly.sections.some(section => /file changes.*remote_bash/i.test(section.text)))
    assert.ok(assembly.sections.some(section => /gio trash|trash-put/.test(section.text)))
    for (const name of [...fileChanges, 'workflow']) {
      assert.ok(!names.includes(name), name)
      const denied = await f.call(remote, name)
      assert.equal(denied.isError, true, '旧对话的原生写入调用也必须拒绝')
      assert.match(JSON.stringify(denied), /remote_bash/)
      const localResult = await f.call(local, name)
      assert.equal(localResult.isError, false, `${operatingSystem} ${name}: ${JSON.stringify(localResult)}`)
    }
    assert.equal((await f.call(remote, 'read_file')).isError, false)
    assert.equal((await f.call(remote, 'remote_bash')).isError, false)
    f.deny(true)
    assert.equal((await f.call(remote, 'remote_bash')).isError, true)
    assert.deepEqual(f.counts(), { local: 0, remote: 1 })
    f.deny(false)
    f.disconnect(true)
    assert.equal((await f.call(remote, 'remote_bash')).isError, true)
    assert.deepEqual(f.counts(), { local: 0, remote: 1 })
    f.disconnect(false)
    unbind()
    assert.deepEqual(modern ? f.executor().describe(definitions.filter(tool => tool.name !== 'remote_bash')).schemas.map(tool => tool.name) : await f.names(remote), ['run_code'])
    for (const name of [...fileChanges, 'workflow']) assert.ok(f.ctx.get('tools')!.get(name, remote))
  }
})

test('scoped host executors select native for Windows long cwd and still filter remote tools', async t => {
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  const f = await fixture(t, false, true)
  const short = f.make('short-cwd', f.preset.ctx, '/short')
  const long = f.make('long-cwd', f.preset.ctx, '/' + 'd'.repeat(258))
  await f.ctx.serial(scopeTarget(long, long), 'agent/created', { agent: long, source: 'fresh' as never })
  assert.deepEqual(f.executor(short).describe([{ name: 'read_file' }]).schemas.map(x => x.name), ['run_code'])
  assert.deepEqual(f.executor(long).describe([{ name: 'read_file' }]).schemas.map(x => x.name), ['read_file'])
  f.bind(long)
  assert.deepEqual(f.executor(long).describe([{ name: 'read_file' }, { name: 'remote_bash' }, { name: 'bash' }]).schemas.map(x => x.name), ['read_file', 'remote_bash'])
  const input = { agent: long, calls: [], signal: new AbortController().signal }
  const result = await f.executor(long).execute(input)
  assert.equal(result.provider, 'native')
  assert.equal(result.input, input)
})

test('separate host executors keep programs and native batches unchanged and select from visible tools', async t => {
  const f = await fixture(t, false, true), local = f.make('local-modern'), remote = f.make('remote-modern')
  f.bind(remote)
  const executor = f.executor(), definitions = [{ name: 'remote_bash' }, { name: 'bash' }, { name: 'read_file' }]
  assert.deepEqual(executor.describe(definitions).schemas.map((tool: { name: string }) => tool.name), ['remote_bash', 'read_file'])
  assert.deepEqual(executor.describe(definitions.slice(1)).schemas.map((tool: { name: string }) => tool.name), ['run_code'])
  assert.equal(executor.sections[0].text(definitions), '')
  assert.match(executor.sections[0].text(definitions.slice(1)), /read_file/)
  for (const [agent, provider] of [[local, 'ptc'], [remote, 'native']] as const) {
    const input = { agent, calls: [{ name: provider === 'ptc' ? 'run_code' : 'remote_bash', arguments: '{"command":"literal"}' }], signal: new AbortController().signal }
    const result = await executor.execute(input)
    assert.equal(result.provider, provider)
    assert.equal(result.input, input, '参数、取消信号及宿主返回值不经转译')
  }
  // rc.3 的展示事件只包含文本，工具声明由执行器持有。
  const textOnly = { sections: [], contexts: [], variables: {} }
  const result = await f.ctx.waterfall(scopeTarget(remote, remote), 'system-prompt/assemble', textOnly as never,
    { agent: remote, scope: remote }, async () => textOnly as never)
  assert.equal('tools' in result, false)
})
test('modern per-agent native schemas and PTC SDK omit excluded external tools without affecting another preset', async t => {
  const f = await fixture(t, false, true), agent = f.make('external-modern'), other = f.make('unrelated-modern', f.ctx)
  let profile = { ...structuredClone(builtinToolProfiles.find(profile => profile.id === 'builtin:standard')!), disabledExternalTools: ['external_tool'] }
  const runtime = new ToolSelections(() => profile, (current, selected) => selectToolPresentation(f.preset.ctx, current, selected.execution))
  installToolRuntime(f.preset.ctx, runtime); runtime.add(agent)
  const definitions = ['external_tool', 'allowed_external', 'read'].map(name => ({ name, description: name, parameters: {},
    output: { schema: { type: 'string' } } }))
  assert.equal(f.scopedExecutors.has(agent), false, 'the executor must follow the preset when an empty session is rebound')
  assert.deepEqual(f.executor(agent).describe(definitions).schemas.map(tool => tool.name), ['allowed_external', 'read'])
  assert.equal(runtime.allows(other, 'external_tool'), true)
  profile = { ...profile, execution: 'ptc' }
  const ptcAgent = f.make('external-modern-ptc'); runtime.add(ptcAgent)
  assert.equal(f.executor(ptcAgent).sections[0].text(definitions), 'allowed_external,read')
  assert.deepEqual(f.executor(ptcAgent).describe(definitions).schemas.map(tool => tool.name), ['run_code'])
})

test('existing remote sessions are selected at mount and another preset remains native', async t => {
  const f = await fixture(t, true)
  assert.ok((await f.names(f.initial!)).includes('remote_bash'))
  const other = f.make('standard', f.ctx)
  f.bind(other)
  assert.deepEqual(await f.names(other), ['remote_bash'])
  const agent = f.make('created')
  f.bind(agent)
  await f.ctx.serial(scopeTarget(agent, agent), 'agent/created', { agent, source: 'fresh' as never })
  assert.ok((await f.names(agent)).includes('remote_bash'))
})

test('legacy pre-step refreshes the current session without reading the global roster', async t => {
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  const f = await fixture(t), agent = f.make('long-step', f.preset.ctx, '/' + 'd'.repeat(258))
  const other = f.make('other-step')
  assert.deepEqual(await f.names(agent), ['run_code'])
  const roster = f.ctx.get('agents')!, list = roster.list
  let rosterReads = 0
  roster.list = () => { rosterReads++; return list() }
  const result = await f.ctx.waterfall(scopeTarget(agent, agent), 'agent/pre-step', {
    agent, messages: [], turn: 1, step: 1, signal: new AbortController().signal,
  } as never, async () => ({ kind: 'enter' as const, messages: [] }))
  assert.equal(result.kind, 'enter')
  assert.ok((await f.names(agent)).includes('read_file'))
  assert.ok(!(await f.names(agent)).includes('run_code'))
  assert.deepEqual(await f.names(other), ['run_code'])
  assert.equal(rosterReads, 0, '单会话事件不应遍历其他会话')
})

test('native remote execution retains guards, disconnection and task/memory tools', async t => {
  const f = await fixture(t), agent = f.make('guarded')
  f.bind(agent); f.guard(agent)
  assert.equal((await f.call(agent, 'remote_bash')).isError, false)
  assert.equal((await f.call(agent, 'super_code_task', { action: 'list' })).isError, false)
  assert.equal((await f.call(agent, 'super_code_memory', { action: 'help', forAction: 'read' })).isError, false)
  assert.equal((await f.call(agent, 'bash')).isError, true)
  f.deny(true)
  assert.equal((await f.call(agent, 'remote_bash')).isError, true)
  f.deny(false); f.disconnect(true)
  assert.equal((await f.call(agent, 'remote_bash')).isError, true)
  assert.equal((await f.call(agent, 'read_file')).isError, true)
  assert.ok((await f.names(agent)).includes('remote_bash'), '断连不能恢复本机执行')
  assert.deepEqual(f.counts(), { local: 0, remote: 1 })
  f.disconnect(false)
  assert.equal((await f.call(agent, 'remote_bash')).isError, false)
})

test('cancellation reaches the remote body and unloading releases native overrides', async t => {
  const f = await fixture(t), agent = f.make('cancel')
  f.bind(agent); f.guard(agent)
  const abort = new AbortController()
  const pending = f.call(agent, 'remote_bash', { wait: true }, abort.signal)
  let completed = false
  pending.then(() => { completed = true }, () => { completed = true })
  const deadline = Date.now() + 5000
  try {
    while (!f.counts().remote) {
      assert.ok(!completed, 'Remote call ended before entering the cancellable body')
      assert.ok(Date.now() < deadline, 'Remote call did not enter the cancellable body within 5 seconds')
      await new Promise(resolve => setImmediate(resolve))
    }
  } finally { abort.abort() }
  assert.equal((await pending).isError, true)
  assert.deepEqual(f.counts(), { local: 0, remote: 1 })
  await f.mounted.dispose()
  assert.ok(!(await f.ctx.get('systemPrompt')!.assemble({ agent, scope: agent })).sections.some(section => section.name === 'super-code:remote-tools'))
  assert.ok((await f.names(agent)).includes('remote_bash'))
  assert.ok((await f.names(agent)).includes('bash'), '卸载恢复宿主默认展示')
})

test('PTC initialization failure selects native before execution and keeps scoped guards', async t => {
  const f = await fixture(t, false, true, 'ptc'), agent = f.make('ptc-unavailable')
  assert.ok(f.executor().describe([{ name: 'read_file' }]).schemas.some(row => row.name === 'read_file'))
  assert.equal((await f.executor().execute({ agent })).provider, 'native')
  f.bind(agent); f.guard(agent); f.deny(true)
  assert.equal((await f.call(agent, 'remote_bash')).isError, true)
  assert.deepEqual(f.counts(), { local: 0, remote: 0 })
})

test('native initialization failure leaves remote execution disabled without falling back locally', async t => {
  const f = await fixture(t, false, true, 'native'), agent = f.make('native-unavailable')
  f.bind(agent)
  assert.equal((await f.call(agent, 'remote_bash')).isError, true)
  assert.equal((await f.call(agent, 'write')).isError, true)
  assert.deepEqual(f.counts(), { local: 0, remote: 0 })
  assert.ok(f.ctx.get('superCodeTaskMemory'))
})
