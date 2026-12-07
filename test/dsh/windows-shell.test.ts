import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope, scopeTarget, scopeParentOf, scopeOf, bindScopeParent } from '@deepseek-ai/dsh-scope'
import { installToolRuntime } from '../../src/dsh/tool-access.js'
import type { ToolRuntime } from '../../src/dsh/tool-access.js'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { applyBudgetSettings } from '../../src/dsh/budget-settings.js'
import * as shell from '../../src/dsh/windows-shell.js'
import { applyOfficialWindowsShell } from '../../src/dsh/official-windows-shell.js'

test('Windows confinement refuses Bash before execution and accepts only the host-approved invocation mode', () => {
  class Provider {
    readonly config = {}
    readonly sandboxMode = 'workspace-write'
    resolve(spec: { command: string; sandboxPolicy?: { mode: string } }) { return spec }
    argv(spec: { command: string }) { return ['original-pwsh', spec.command] }
  }
  const runtime = { root: 'C:\\Runtime', bin: 'C:\\Runtime\\usr\\bin', bash: 'C:\\Runtime\\usr\\bin\\bash.exe', version: 'test', arch: 'x64' }
  let reads = 0
  const Bundled = shell.bundledBashProvider(Provider, () => { reads++; return runtime })
  const provider = new Bundled(new Context(), {}), command = 'printf x >> "审批 文件.txt"'
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    for (const mode of ['read-only', 'workspace-write']) {
      assert.throws(() => provider.resolve({ command, sandboxPolicy: { mode } }), /SUPER_CODE_BASH_SANDBOX.*not executed.*exact same command.*sandbox_permissions="danger-full-access"/)
    }
    assert.equal(reads, 0, 'refusal never resolves the executable or its environment')
    const approved = provider.resolve({ command, sandboxPolicy: { mode: 'danger-full-access' } })
    assert.equal(approved.sandboxPolicy?.mode, 'danger-full-access')
    assert.deepEqual(provider.argv(approved), [runtime.bash, '--noprofile', '--norc', '-c', command])
    assert.throws(() => provider.resolve({ command }), /SUPER_CODE_BASH_SANDBOX/, 'an approved invocation does not grant the next one')
    assert.deepEqual(new Provider().argv({ command }), ['original-pwsh', command])
  } finally { Object.defineProperty(process, 'platform', { value: platform }) }
})

/** Fake host executors avoid platform binaries; the real scope, tool and prompt engines run. */
async function fixture(t: test.TestContext, options: { platform?: NodeJS.Platform; customProvider?: boolean; preparationGate?: Promise<void>; startup?: () => Promise<void>; profileContext?: boolean; official?: string; brokenTool?: boolean; sharedGeneration?: boolean; modernOwnership?: boolean; gitRuntime?: boolean; bashResults?: Record<string, object>; ptcCommand?: string; terminalVersion?: string } = {}) {
  const ctx = new Context(), root = await mkdtemp(join(tmpdir(), 'super-code-shell-test-'))
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const require = createRequire(import.meta.url)
  const url = (name: string) => pathToFileURL(require.resolve(name)).href
  const module = async (name: string, source: string) => {
    const directory = join(root, 'node_modules', name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
    await writeFile(join(directory, 'index.js'), source)
    return pathToFileURL(join(directory, 'index.js')).href
  }
  const base = await module('@deepseek-ai/dsh-pwsh-local', `
    export default class Provider {
      constructor(ctx, config) { this.config = config; ctx.provide('shell', this) }
      resolve(spec) { return { workdir: 'host-default', ...spec } }
      argv(spec) { return ['host-pwsh', spec.command] }
    }`)
  await module('@deepseek-ai/dsh-scope', `export * from ${JSON.stringify(url('@deepseek-ai/dsh-scope'))}`)
  if (options.terminalVersion) {
    const terminal = join(root, 'node_modules/@deepseek-ai/dsh-terminal-bash')
    await mkdir(terminal, { recursive: true })
    await writeFile(join(terminal, 'package.json'), JSON.stringify({ version: options.terminalVersion }))
  }
  for (const name of ['bash', 'pwsh']) await module('@deepseek-ai/dsh-tool-' + name, `
    import { defineTool } from ${JSON.stringify(url('@deepseek-ai/dsh-tools'))}
    export const inject = ['tools', 'systemPrompt', 'shell']
    const bashResults = ${JSON.stringify(name === 'bash' ? options.bashResults ?? {} : {})}
    export function apply(ctx) {
      if (${options.brokenTool && name === 'bash' ? 'true' : 'false'}) throw new Error('Fixture Bash tool registration failed')
      ctx.systemPrompt.section({ name: 'tool:${name}', order: 10, text: '${name} host instructions' })
      ctx.tools.register(defineTool({ name: '${name}', description: 'Fixture executor without subprocesses',
        parameters: { command: { type: 'string', required: true } },
        output: { schema: { oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] },
          render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : value.stderr?.text ?? '' }] },
        async execute(args) {
          const argv = ctx.shell.argv(ctx.shell.resolve(args));
          return Object.hasOwn(bashResults, args.command) ? bashResults[args.command] : argv.join('|')
        }
      }))
    }`)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools, { mode: options.ptcCommand ? 'ptc' : 'native' })
  if (options.ptcCommand) {
    const command = options.ptcCommand
    type Run = Context['codeRuntime']['run']
    const run: Run = async request => {
      const value = await request.bindings[0]!.functions.bash!({ command })
      return { logs: [], value }
    }
    ctx.provide('codeRuntime', { language: 'typescript', isolation: 'fixture', run } as Context['codeRuntime'])
  }
  const { default: Provider } = await import(base)
  if (options.customProvider) ctx.provide('shell', { config: {}, resolve: (request: unknown) => request,
    argv: (spec: { command: string }) => ['custom-shell', spec.command] })
  else new Provider(ctx, {})
  const policy = { windowsBash: true, windowsBashForOfficialPresets: false }
  applyBudgetSettings(ctx, policy)
  let preparations = 0, broken = false
  const started = Promise.withResolvers<void>()
  ctx.provide('superCodeShell', {
    ensureStarted: options.startup ?? (async () => {}),
    status: () => ({ platform: 'win32', state: 'pending' as const }),
    prepare: async () => {
      preparations++
      started.resolve()
      await options.preparationGate
      if (broken) throw new Error('Fixture payload unavailable')
      return { root, bin: root, bash: 'verified-bash.exe', version: 'fixture', arch: 'x64', ...options.gitRuntime ? { source: 'git' as const } : {} }
    },
  })
  if (options.profileContext === false) ctx.baseUrl = pathToFileURL(root + '/').href
  else ctx.provide('profileContext', { installAnchor: join(root, 'package.json') })
  const generation = {}, preset = createScope(ctx, generation)
  const pwshUrl = pathToFileURL(join(root, 'node_modules/@deepseek-ai/dsh-tool-pwsh/index.js')).href
  let stopOfficial = async () => {}, stopShell = async () => {}
  const ids = new WeakMap<object, string>([[generation, options.official ?? 'super-code']])
  const creators = new Map<Agent, Agent | undefined>()
  const active = new WeakSet<Agent>()
  const writable = new Set<Session>()
  if (options.terminalVersion) ctx.provide('sandboxPolicy', { resolve({ session }: { session: Session }) {
    return { mode: writable.has(session) ? 'workspace-write' : 'read-only' }
  } } as unknown as Context['sandboxPolicy'])
  if (options.official) {
    ctx.provide('agentPresets', { serviceFor: (_agent: Agent, name: string) => name === 'terminals' ? {} : undefined, composedPreset(context: Context) {
      const key = scopeParentOf(scopeOf(context)!)
      return key && ids.get(key)
    } })
  }
  if (options.modernOwnership) {
    ctx.provide('agents', { list: () => [...creators.keys()] })
    ctx.provide('subagents', { rootOf(agent: Agent) {
      if (!creators.has(agent) || (creators.get(agent) && !active.has(agent))) {
        throw Object.assign(new Error('agent has no active runtime owner'), { code: 'UNAUTHORIZED' })
      }
      let root = agent
      for (let parent = creators.get(root); parent; parent = creators.get(root)) root = parent
      return root
    }, namesOf(agent: Agent) {
      const root = this.rootOf(agent), parent = creators.get(agent)
      return root === agent ? { self: 'lead' } : { self: agent.id, parent: parent === root ? 'lead' : parent!.id }
    } })
  } else if (options.official || options.sharedGeneration) ctx.provide('agents', { list: () => [...creators.keys()], isOwnedBy: (id: string, parent: Agent) =>
    [...creators].some(([agent, creator]) => agent.id === id && creator === parent) })
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: options.platform ?? 'win32' })
  try {
    if (options.official) {
      await preset.ctx.plugin(await import(pwshUrl))
      const feature = ctx.plugin({ apply: applyOfficialWindowsShell })
      const owner = await feature
      stopOfficial = async () => { await feature.dispose() }
      // The wrapper can finish before its injected plugin's dynamic imports.
      for (const runtime of ctx.registry.values()) {
        for (const child of runtime.fibers) if (child.parent.fiber === owner) await child.await()
      }
    } else {
      const feature = preset.ctx.plugin(shell)
      await feature
      stopShell = async () => { await feature.dispose() }
    }
  }
  finally { Object.defineProperty(process, 'platform', { value: platform }) }
  const make = (id: string, parent?: Agent, deny?: string[]) => {
    const agent = { id, session: Session.create(SessionId(id)) } as unknown as Agent
    const scope = createScope(parent?.ctx ?? preset.ctx, agent)
    const binding = bindScopeParent(agent, options.official || options.sharedGeneration ? generation : parent ?? generation)
    Object.assign(agent, { ctx: scope.ctx })
    creators.set(agent, parent)
    scope.ctx.effect(() => () => { creators.delete(agent) })
    if (deny) scope.ctx.get('tools')!.restrict({ deny })
    return { agent, scope, binding,
      async ready() {
        const platform = process.platform
        Object.defineProperty(process, 'platform', { value: options.platform ?? 'win32' })
        try { await ctx.serial(scopeTarget(agent, agent), 'agent/created', { agent, source: 'fresh' as never }) }
        finally { Object.defineProperty(process, 'platform', { value: platform }) }
      },
      step: () => ctx.waterfall(scopeTarget(agent, agent), 'agent/pre-step', {
        agent, messages: [], turn: 1, step: 1, signal: new AbortController().signal,
      } as any, async () => ({ kind: 'enter' as const, messages: [] })),
    }
  }
  const names = (agent: Agent) => ctx.systemPrompt.assemble({ agent, scope: agent }).then(value => value.tools.map(tool => tool.name))
  const prompt = (agent: Agent) => ctx.systemPrompt.assemble({ agent, scope: agent }).then(value => value.sections.map(section => section.text).join('\n'))
  const call = (agent: Agent, name: string, args = { command: 'literal command' } as Record<string, string>, signal = new AbortController().signal) => ctx.tools.execute({ name, arguments: args,
    callId: ToolCallId('shell-fixture-' + crypto.randomUUID()), agent, signal })
  const anotherPreset = async (id: string) => {
    const key = {}, next = createScope(ctx, key)
    ids.set(key, id)
    await next.ctx.plugin(await import(pwshUrl))
    return key
  }
  return { ctx, preset, policy, make, names, prompt, call, generation, anotherPreset, stopOfficial, stopShell, started: started.promise,
    allowWorkspaceWrite: (agent: Agent) => writable.add(agent.session),
    activate: (agent: Agent) => { active.add(agent) },
    preparations: () => preparations, broken(value: boolean) { broken = value } }
}

test('Bundled Bash prevents dispatch on a failed or cancelled startup check and allows a later command', async t => {
  let attempts = 0
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const f = await fixture(t, { async startup() {
    attempts++
    if (attempts === 1) throw new Error('Bundled Bash startup check timed out. The command was not executed.')
    if (attempts === 2) { entered.resolve(); await release.promise }
  } })
  const local = f.make('startup-gate')
  await local.ready()
  assert.equal(attempts, 0, 'creating the conversation does not launch probes')
  const refused = await f.call(local.agent, 'bash')
  assert.equal(refused.isError, true)
  assert.match(JSON.stringify(refused.content), /command was not executed/)
  const controller = new AbortController()
  const pending = f.call(local.agent, 'bash', undefined, controller.signal)
  await entered.promise
  controller.abort()
  release.resolve()
  assert.equal((await pending).isError, true)
  const success = await f.call(local.agent, 'bash')
  assert.equal(success.value, 'verified-bash.exe|--noprofile|--norc|-c|literal command')
  assert.equal(attempts, 3)
})

test('Cancelling one Bundled Bash call stops waiting while another call still waits for startup', { timeout: 3500 }, async t => {
  const firstEntered = Promise.withResolvers<void>(), secondEntered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let waiters = 0
  const f = await fixture(t, { startup() {
    const entered = [firstEntered, secondEntered][waiters++]
    entered?.resolve()
    return release.promise
  } })
  const cancelled = f.make('cancelled-startup'), continuing = f.make('continuing-startup')
  await cancelled.ready()
  await continuing.ready()
  const controller = new AbortController()
  const first = f.call(cancelled.agent, 'bash', { command: 'must not run' }, controller.signal)
  let secondSettled = false
  try {
    await firstEntered.promise
    const second = f.call(continuing.agent, 'bash', { command: 'continue after startup' }).finally(() => { secondSettled = true })
    await secondEntered.promise
    controller.abort()
    const result = await Promise.race([first, delay(250, null)])
    assert.ok(result, 'the cancelled call must return before the shared startup check is released')
    assert.equal(result.isError, true)
    assert.equal(secondSettled, false)
    release.resolve()
    assert.equal((await second).value, 'verified-bash.exe|--noprofile|--norc|-c|continue after startup')
  } finally { release.resolve() }
})

test('Windows tool profiles can switch to the persistent shell and restore the original standard choice', async t => {
  const f = await fixture(t)
  let shell = 'standard'
  installToolRuntime(f.preset.ctx, { profile: () => ({ shell }) } as ToolRuntime)
  const item = f.make('profile-shell-switch')
  await item.ready()
  assert.deepEqual(await f.names(item.agent), ['bash'])
  shell = 'persistent'; await item.step()
  assert.deepEqual(await f.names(item.agent), ['pwsh'])
  shell = 'standard'; await item.step()
  assert.deepEqual(await f.names(item.agent), ['bash'])
})

test('Windows idle profile selection updates shell restrictions before the next tool set is captured', async t => {
  const f = await fixture(t)
  let selected = 'standard'
  installToolRuntime(f.preset.ctx, { profile: () => ({ shell: selected }) } as ToolRuntime)
  const item = f.make('profile-before-resolve')
  await item.ready()
  shell.selectWindowsShell(f.preset.ctx, item.agent, 'persistent'); selected = 'persistent'
  assert.deepEqual(await f.names(item.agent), ['pwsh'], 'the host resolves tools before agent/pre-step')
  assert.equal((await f.call(item.agent, 'pwsh')).isError, false)
  await item.step()
  shell.selectWindowsShell(f.preset.ctx, item.agent, 'standard'); selected = 'standard'
  assert.deepEqual(await f.names(item.agent), ['bash'])
  assert.equal((await f.call(item.agent, 'bash')).isError, false)
})

test('Windows Bash explains BusyBox file support and process limits while keeping native tools available', async t => {
  for (const options of [{}, { official: 'standard' }]) {
    const f = await fixture(t, options)
    f.policy.windowsBashForOfficialPresets = true
    const local = f.make('long-path-local')
    await local.ready()
    const text = await f.prompt(local.agent)
    assert.match(text, /BusyBox file commands support long absolute and relative file paths/)
    assert.match(text, /does not remove Windows limits on process working directories or guarantee every applet/)
    assert.match(text, /cd inside the shell command runs too late/)
    assert.match(text, /native file tools.*read.*write.*edit/)
    assert.match(text, /glob and grep.*long project workdir.*helper process/)
    assert.match(text, /short workdir/)
    assert.match(text, /working_directory.*before calling the external tool/)
    assert.match(text, /not.*automatically retry.*write/)
    assert.equal((await f.call(local.agent, 'bash')).isError, false)
    f.policy.windowsBash = false
    const disabled = f.make('long-path-disabled')
    await disabled.ready()
    assert.doesNotMatch(await f.prompt(disabled.agent), /BusyBox file commands support/)
  }
})

test('Windows BusyBox recovery distinguishes read failures from partial writes and permission denial', async t => {
  for (const options of [{}, { official: 'standard' }]) {
    const f = await fixture(t, options)
    f.policy.windowsBashForOfficialPresets = true
    const local = f.make('busybox-error-recovery')
    await local.ready()
    const text = await f.prompt(local.agent)
    assert.match(text, /After a BusyBox path-related error.*read-only operation.*native file tool/)
    assert.match(text, /No such file or directory.*alone does not prove.*long-path/)
    assert.match(text, /permission denial.*normal permission checks.*do not bypass/)
    assert.match(text, /write, delete, redirect.*inspect.*read-only tools/)
    assert.match(text, /redirection can truncate.*before.*fails/)
    assert.match(text, /Do not automatically replay.*compound command/)
    assert.match(text, /cannot determine.*already changed.*report/)
    assert.equal((await f.call(local.agent, 'bash')).isError, false)
    f.policy.windowsBash = false
    const disabled = f.make('busybox-error-recovery-disabled')
    await disabled.ready()
    assert.doesNotMatch(await f.prompt(disabled.agent), /After a BusyBox path-related error/)
  }
  const f = await fixture(t, { platform: 'linux' })
  const local = f.make('busybox-error-recovery-linux')
  await local.ready()
  assert.doesNotMatch(await f.prompt(local.agent), /After a BusyBox path-related error/)
})

const longDirectory = Array.from({ length: 6 }, () => `深 测试 ${'x'.repeat(54)}`).join('/')
const longCdError = `test: cd: line 0: can't cd to ${longDirectory}: No such file or directory`
const foreground = { kind: 'foreground', exitCode: 2, cwd: 'D:\\workspace', signal: null, timedOut: false, aborted: false,
  stdout: { text: '', truncated: false }, stderr: { text: longCdError, truncated: false } }

test('Windows bundled Bash attaches scoped path recovery to failed native results', async t => {
  const cases = {
    longDirectory: foreground,
    explicitLongPath: { ...foreground, stderr: { text: '/usr/bin/cat: File name too long' } },
    shortMissingFile: { ...foreground, stderr: { text: 'cat: missing.txt: No such file or directory' } },
    shortMissingDirectory: { ...foreground, stderr: { text: "test: cd: line 0: can't cd to missing: No such file or directory" } },
    permissionDenied: { ...foreground, stderr: { text: longCdError + '\ncat: Permission denied' } },
    sandboxDenied: { ...foreground, sandbox: { denied: true } },
    sandboxFailed: { ...foreground, sandbox: { runnerFailed: true } },
    remoteDisconnected: { ...foreground, stderr: { text: longCdError + '\nremote connection closed' } },
    interrupted: { ...foreground, signal: 'SIGTERM' },
    cancelled: { ...foreground, aborted: true },
    timedOut: { ...foreground, timedOut: true },
    stopped: { ...foreground, stopped: 'idle' },
    success: { ...foreground, exitCode: 0 },
    background: { ...foreground, kind: 'background' },
    stdoutAlone: { ...foreground, stdout: foreground.stderr, stderr: { text: '' } },
  }
  for (const options of [{}, { official: 'standard' }]) {
    const f = await fixture(t, { ...options, bashResults: cases })
    f.policy.windowsBashForOfficialPresets = true
    const local = f.make('native-path-recovery')
    await local.ready()
    for (const [command, expected] of Object.entries(cases)) {
      const result = await f.call(local.agent, 'bash', { command })
      assert.equal(result.isError, false, command)
      assert.deepEqual(result.value, expected, command)
      assert.deepEqual(result.content, [{ type: 'text', text: expected.stderr.text }], command)
      if (command === 'longDirectory' || command === 'explicitLongPath') {
        assert.equal(result.additionalContexts?.length, 1, command)
        const block = result.additionalContexts?.[0]?.content[0]
        assert.equal(block?.type, 'text', command)
        assert.match(block.text, /native read.*same intended path.*inspect.*native write or edit.*Do not replay/i)
        assert.match(block.text, /native read separately on the source and on the destination.*even if.*empty/i)
        assert.match(block.text, /Do not replay.*or use Bash to inspect, stage, or write/i)
      } else assert.equal(result.additionalContexts, undefined, command)
    }
  }
})

test('Windows bundled Bash reports sharing conflicts without replacing the tool result', async t => {
  const cases = {
    lockedApplet: { ...foreground, exitCode: 1, stderr: { text: '/usr/bin/cat: Device or resource busy\r\n' } },
    maskedPipelineFailure: { ...foreground, exitCode: 0, stderr: { text: '/usr/bin/cat: Device or resource busy\r\n' } },
    startupStatus: { ...foreground, exitCode: 3221225539, stderr: { text: '' } },
    signedStartupStatus: { ...foreground, exitCode: -1073741757, stderr: { text: '' } },
    busyUserFile: { ...foreground, exitCode: 1, stderr: { text: 'cat: project/input.txt: Device or resource busy' } },
    denied: { ...foreground, exitCode: 3221225539, stderr: { text: '' }, sandbox: { denied: true } },
    cancelled: { ...foreground, exitCode: 0, aborted: true, stderr: { text: '/usr/bin/cat: Device or resource busy' } },
    ordinarySuccessfulCommand: { ...foreground, exitCode: 0, stderr: { text: 'cat: input.txt: Device or resource busy' } },
    successfulWithPathError: { ...foreground, exitCode: 0 },
  }
  const withRecovery = ['lockedApplet', 'maskedPipelineFailure', 'startupStatus', 'signedStartupStatus']
  const f = await fixture(t, { bashResults: cases })
  const local = f.make('sharing-recovery')
  await local.ready()
  for (const [command, expected] of Object.entries(cases)) {
    const result = await f.call(local.agent, 'bash', { command })
    assert.deepEqual(result.value, expected, command)
    assert.deepEqual(result.content, [{ type: 'text', text: expected.stderr.text }], command)
    if (!withRecovery.includes(command)) {
      assert.equal(result.additionalContexts, undefined, command)
      continue
    }
    assert.equal(result.additionalContexts?.length, 1, command)
    const block = result.additionalContexts?.[0]?.content[0]
    assert.equal(block?.type, 'text')
    assert.match(block.text, /temporarily in use.*inspect the affected paths.*Never replay a compound command or a command with side effects.*retry a separately verified read-only step once/i)
  }
})

test('Windows path recovery wraps a downstream policy that accepts without invoking next', async t => {
  const f = await fixture(t, { bashResults: { fail: foreground } })
  f.ctx.on('tools/post-execute', async () => ({ kind: 'accept' as const }))
  const local = f.make('windows-recovery-policy'); await local.ready()
  const result = await f.call(local.agent, 'bash', { command: 'fail' })
  assert.equal(result.isError, false)
  assert.equal(result.additionalContexts?.length, 1)
})

test('Windows bundled Bash forwards nested PTC path recovery on the run_code result', async t => {
  const f = await fixture(t, { ptcCommand: 'fail', bashResults: { fail: foreground } })
  const local = f.make('ptc-path-recovery')
  await local.ready()
  const result = await f.call(local.agent, 'run_code', { code: 'return await sdk.bash({ command: "fail" })', description: 'Reproduce the path error' })
  assert.equal(result.isError, false, JSON.stringify(result))
  assert.equal(result.additionalContexts?.length, 1)
  assert.deepEqual(result.additionalContexts?.[0]?.source, { kind: 'dsh-super-code/windows-shell' })
  const block = result.additionalContexts?.[0]?.content[0]
  assert.equal(block?.type, 'text')
  assert.match(block.text, /Do not replay the original command/)
})

test('Windows path recovery does not affect Linux, Git Bash, or a remote tool scope', async t => {
  for (const options of [{ platform: 'linux' as const }, { gitRuntime: true }, { remote: true }]) {
    const f = await fixture(t, { ...options, bashResults: { fail: foreground } })
    const local = f.make('no-path-recovery')
    await local.ready()
    if ('remote' in options) local.scope.ctx.get('tools')!.register(defineTool({ name: 'remote_bash', description: 'Remote shell', parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: async () => '' }))
    const result = await f.call(local.agent, 'bash', { command: 'fail' })
    assert.equal(result.isError, false)
    assert.equal(result.additionalContexts, undefined)
  }
})

test('rc.2 ownership keeps root and child shells usable without the removed agent registry API', async t => {
  for (const options of [{}, { customProvider: true }, { official: 'standard' }]) {
    const f = await fixture(t, { ...options, sharedGeneration: true, modernOwnership: true })
    f.policy.windowsBash = false
    const parent = f.make('modern-root')
    await parent.ready()
    assert.equal((await f.call(parent.agent, 'pwsh')).isError, false)
    f.policy.windowsBash = true
    f.policy.windowsBashForOfficialPresets = true
    const child = f.make('modern-child', parent.agent)
    f.activate(child.agent)
    await child.ready()
    await child.step()
    assert.deepEqual(await f.names(child.agent), ['pwsh'])
    assert.equal((await f.call(child.agent, 'pwsh')).isError, false)
  }
})

test('lightweight remote sessions do not prepare or validate a local Windows Bash provider', async t => {
  for (const customProvider of [false, true]) {
    const f = await fixture(t, { customProvider, sharedGeneration: true, modernOwnership: true })
    const remote = f.make('windows-remote')
    remote.scope.ctx.get('tools')!.register(defineTool({ name: 'remote_bash', description: 'Remote', parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async () => 'remote',
    }))
    await remote.ready(); await remote.step()
    assert.equal(f.preparations(), 0)
    assert.doesNotMatch(await f.prompt(remote.agent), /Windows with GNU Bash|BusyBox file commands support/)
  }
})

test('rc.2 child publication selects the inherited shell before first-step tool admission', async t => {
  for (const options of [{}, { customProvider: true }, { official: 'standard' }]) {
    const f = await fixture(t, { ...options, sharedGeneration: true, modernOwnership: true })
    f.policy.windowsBash = false
    const parent = f.make('modern-pending-root')
    await parent.ready()
    f.policy.windowsBash = true
    f.policy.windowsBashForOfficialPresets = true
    const child = f.make('modern-pending-child', parent.agent)
    await child.ready()
    f.activate(child.agent)
    f.ctx.emit(scopeTarget(parent.agent, parent.agent), 'subagent/start' as never, { id: child.agent.id, local: true } as never)
    assert.deepEqual(await f.names(child.agent), ['pwsh'], 'the first tool snapshot must inherit the parent shell before pre-step')
    await child.step()
    assert.deepEqual(await f.names(child.agent), ['pwsh'])
    assert.equal((await f.call(child.agent, 'pwsh')).isError, false)
  }
})

test('rc.2 enabled roots pass their shell choice to nested children while preserving capability restrictions', async t => {
  for (const options of [{}, { official: 'standard' }]) {
    const f = await fixture(t, { ...options, sharedGeneration: true, modernOwnership: true })
    f.policy.windowsBashForOfficialPresets = true
    const parent = f.make('modern-enabled-root')
    await parent.ready()
    f.policy.windowsBash = false
    f.policy.windowsBashForOfficialPresets = false
    const child = f.make('modern-enabled-child', parent.agent)
    await child.ready()
    f.activate(child.agent)
    await child.step()
    const grandchild = f.make('modern-enabled-grandchild', child.agent, ['bash'])
    await grandchild.ready()
    f.activate(grandchild.agent)
    await grandchild.step()
    assert.deepEqual(await f.names(child.agent), ['bash'])
    assert.equal((await f.call(child.agent, 'bash')).isError, false)
    assert.deepEqual(await f.names(grandchild.agent), [])
    for (const name of ['bash', 'pwsh']) assert.equal((await f.call(grandchild.agent, name)).isError, true)
  }
})

test('ownership lookup defers only its pending creation state and never hides other failures', async t => {
  const f = await fixture(t, { sharedGeneration: true, modernOwnership: true })
  const service = f.ctx.get('subagents') as unknown as { rootOf(agent: Agent): Agent }
  const pending = Object.assign(new Error('ownership still pending'), { code: 'UNAUTHORIZED' })
  service.rootOf = () => { throw pending }
  const child = f.make('still-pending')
  await child.ready()
  await assert.rejects(child.step(), error => error instanceof Error && error.cause === pending)
  const failure = Object.assign(new Error('ownership storage failed'), { code: 'EIO' })
  service.rootOf = () => { throw failure }
  const broken = f.make('lookup-failed')
  await assert.rejects(broken.ready(), error => error === failure)
  await assert.rejects(broken.step(), error => error === failure)
  // 相同错误码来自初始化流程时，也不能被归属检查的暂缓逻辑吞掉。
  service.rootOf = agent => agent
  f.ctx.superCodeShell.prepare = async () => { throw pending }
  const brokenRuntime = f.make('runtime-unauthorized')
  await assert.rejects(brokenRuntime.ready(), error => error === pending)
})

test('rc.2 descendants inherit their direct creator when its preset generation differs from the tree root', async t => {
  const f = await fixture(t, { official: 'standard', modernOwnership: true })
  const root = f.make('different-preset-root')
  await root.ready()
  const generation = await f.anotherPreset('cordis')
  assert.equal(f.ctx.tools.get('bash', generation), undefined, 'the alternate preset starts without Bash')
  f.policy.windowsBashForOfficialPresets = true
  const parent = f.make('different-preset-parent', root.agent)
  parent.binding.rebind(generation)
  await parent.ready()
  f.activate(parent.agent)
  f.ctx.emit(scopeTarget(root.agent, root.agent), 'subagent/start' as never, { id: parent.agent.id, local: true } as never)
  assert.ok(f.ctx.tools.get('bash', parent.agent), 'Bash must be registered before the first step captures tools')
  assert.equal(f.ctx.tools.get('pwsh', parent.agent), undefined)
  await parent.step()
  f.policy.windowsBashForOfficialPresets = false
  const child = f.make('different-preset-child', parent.agent)
  child.binding.rebind(generation)
  await child.ready()
  f.activate(child.agent)
  f.ctx.emit(scopeTarget(root.agent, root.agent), 'subagent/start' as never, { id: child.agent.id, local: true } as never)
  assert.ok(f.ctx.tools.get('bash', child.agent), 'the first step must inherit from the direct creator')
  assert.equal(f.ctx.tools.get('pwsh', child.agent), undefined)
  await child.step()
  assert.deepEqual(await f.names(root.agent), ['pwsh'])
  assert.deepEqual(await f.names(parent.agent), ['bash'])
  assert.deepEqual(await f.names(child.agent), ['bash'])
})

test('pending parent preparation is shared by duplicate events and children without changing their capability filters', async t => {
  const gate = Promise.withResolvers<void>(), f = await fixture(t, { preparationGate: gate.promise })
  const parent = f.make('pending-parent'), parentReady = parent.ready()
  await f.started
  f.policy.windowsBash = false
  const child = f.make('pending-child', parent.agent), denied = f.make('pending-denied', parent.agent, ['bash'])
  const waiting = [parentReady, parent.ready(), parent.step(), child.ready(), child.step(), denied.ready()]
  let completed = 0
  for (const promise of waiting) void promise.then(() => { completed++ })
  try {
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(f.preparations(), 1)
    assert.equal(completed, 0, 'all lifecycle events must wait for the same preparation')
    assert.equal((await f.call(child.agent, 'bash')).isError, true, 'no executable is available while preparation is pending')
    assert.equal((await f.call(child.agent, 'pwsh')).isError, true)
  } finally { gate.resolve() }
  await Promise.all(waiting)
  assert.equal(f.preparations(), 1)
  assert.deepEqual((await f.names(child.agent)).filter(name => ['bash', 'pwsh'].includes(name)), ['bash'])
  assert.equal((await f.call(child.agent, 'bash')).isError, false)
  assert.equal((await f.call(denied.agent, 'bash')).isError, true)
  const next = f.make('new-disabled-root')
  await next.ready()
  assert.equal((await f.call(next.agent, 'pwsh')).isError, false)
  assert.equal(f.preparations(), 1)
})

test('official presets opt in independently, freeze each conversation and preserve child capability restrictions', async t => {
  for (const official of ['standard', 'ptc', 'cordis']) {
    const f = await fixture(t, { official }), first = f.make(official + '-default')
    await first.ready()
    assert.equal(f.preparations(), 0)
    assert.deepEqual(await f.names(first.agent), ['pwsh'])
    f.policy.windowsBashForOfficialPresets = true
    const enabled = f.make(official + '-on')
    await enabled.ready()
    assert.deepEqual(await f.names(enabled.agent), ['bash'])
    assert.match(JSON.stringify(await f.call(enabled.agent, 'bash')), /verified-bash.exe/)
    assert.match(await f.prompt(enabled.agent), /Windows with GNU Bash/)
    assert.doesNotMatch(await f.prompt(enabled.agent), /pwsh host instructions/)
    assert.deepEqual(await f.names(first.agent), ['pwsh'])
    f.policy.windowsBashForOfficialPresets = false
    const child = f.make(official + '-child', enabled.agent, ['bash'])
    await child.ready()
    assert.deepEqual(await f.names(child.agent), [])
    assert.equal((await f.call(child.agent, 'bash')).isError, true)
    assert.equal((await f.call(child.agent, 'pwsh')).isError, true)
    const host = f.make(official + '-off')
    await host.ready()
    assert.deepEqual(await f.names(host.agent), ['pwsh'])
    assert.doesNotMatch(await f.prompt(host.agent), /Windows with GNU Bash|bash host instructions/)
    assert.equal(f.ctx.tools.get('bash'), undefined)
    await enabled.scope.dispose()
    assert.deepEqual(await f.names(host.agent), ['pwsh'], 'a sibling survives another Agent closing')
    f.policy.windowsBashForOfficialPresets = true; f.policy.windowsBash = false
    const masterOff = f.make(official + '-master-off')
    await masterOff.ready()
    assert.deepEqual(await f.names(masterOff.agent), ['pwsh'])
  }
})

test('affected Windows terminal releases block only local read-only persistent PowerShell and releases the guard on unload', async t => {
  const fixtureOptions = { official: 'minimal', terminalVersion: '0.2.3-alpha.2' }
  const f = await fixture(t, fixtureOptions)
  const minimal = f.make('minimal-read-only')
  assert.equal((await f.call(minimal.agent, 'pwsh')).isError, true)
  const writable = f.make('minimal-workspace-write')
  f.allowWorkspaceWrite(writable.agent)
  assert.equal((await f.call(writable.agent, 'pwsh')).isError, false)

  const standard = f.make('standard-read-only')
  standard.binding.rebind(await f.anotherPreset('standard'))
  assert.equal((await f.call(standard.agent, 'pwsh')).isError, false)

  let shellMode = 'persistent'
  const managed = f.make('managed-shell-read-only')
  managed.binding.rebind(await f.anotherPreset('super-code'))
  installToolRuntime(managed.scope.ctx, { profile: () => ({ shell: shellMode }) } as ToolRuntime)
  assert.equal((await f.call(managed.agent, 'pwsh')).isError, true)
  shellMode = 'standard'
  assert.equal((await f.call(managed.agent, 'pwsh')).isError, false)

  await f.stopOfficial()
  assert.equal((await f.call(minimal.agent, 'pwsh')).isError, false)
  for (const terminalVersion of ['0.2.3-alpha.3', '0.2.3-alpha.4']) {
    const affected = await fixture(t, { ...fixtureOptions, terminalVersion })
    const result = await affected.call(affected.make(terminalVersion + '-read-only').agent, 'pwsh')
    assert.equal(result.isError, true)
    assert.match(JSON.stringify(result), /SUPER_CODE_READ_ONLY_PERSISTENT_PWSH_UNSUPPORTED/)
  }
  const otherRelease = await fixture(t, { ...fixtureOptions, terminalVersion: '0.2.3-alpha.5' })
  assert.equal((await otherRelease.call(otherRelease.make('other-release').agent, 'pwsh')).isError, false)
  const otherPlatform = await fixture(t, { ...fixtureOptions, platform: 'linux' })
  assert.equal((await otherPlatform.call(otherPlatform.make('other-platform').agent, 'pwsh')).isError, false)
})

test('official shell excludes custom, Minimal and non-Windows and restores filters on blank preset changes', async t => {
  for (const official of ['minimal', 'custom']) {
    const f = await fixture(t, { official }); f.policy.windowsBashForOfficialPresets = true
    const item = f.make(official)
    await item.ready()
    assert.deepEqual(await f.names(item.agent), ['pwsh'])
    assert.equal(f.preparations(), 0)
    assert.equal(f.ctx.tools.get('bash', f.generation), undefined)
  }
  for (const platform of ['darwin', 'linux'] as const) {
    const f = await fixture(t, { official: 'standard', platform }); f.policy.windowsBashForOfficialPresets = true
    await f.make(platform).ready()
    assert.equal(f.preparations(), 0)
    assert.equal(f.ctx.tools.get('bash', f.generation), undefined)
  }
  const f = await fixture(t, { official: 'standard' }); f.policy.windowsBashForOfficialPresets = true
  const item = f.make('blank-switch')
  await item.ready()
  const other = await f.anotherPreset('custom')
  item.binding.rebind(other)
  f.ctx.emit('agent-preset/selected', item.agent.id, 'custom')
  assert.ok(f.ctx.tools.get('pwsh', item.agent), 'the old deny-pwsh restriction is removed before the first step')
  item.binding.rebind(f.generation)
  f.ctx.emit('agent-preset/selected', item.agent.id, 'standard')
  await item.step()
  assert.deepEqual(await f.names(item.agent), ['bash'])

  const disabled = await fixture(t, { official: 'standard' })
  const direct = disabled.make('direct-standard')
  await direct.ready()
  const switched = disabled.make('switch-to-standard')
  switched.binding.rebind(await disabled.anotherPreset('custom'))
  await switched.ready()
  assert.ok(disabled.ctx.tools.get('bash', disabled.generation), 'the Standard generation already contains Bash')
  switched.binding.rebind(disabled.generation)
  disabled.ctx.emit('agent-preset/selected', switched.agent.id, 'standard')
  assert.equal(disabled.ctx.tools.get('bash', switched.agent), undefined, 'already mounted Bash is hidden before the first step')
  assert.deepEqual(await disabled.names(switched.agent), ['pwsh'])
  assert.deepEqual(await disabled.names(direct.agent), ['pwsh'])
})

test('official generation teardown, simultaneous creation and failed runtime recovery remain isolated', async t => {
  const gate = Promise.withResolvers<void>(), f = await fixture(t, { official: 'standard', preparationGate: gate.promise })
  f.policy.windowsBashForOfficialPresets = true
  const first = f.make('official-pending'), second = f.make('official-pending-sibling')
  const pending = [first.ready(), second.ready()]
  await f.started
  assert.equal((await f.call(first.agent, 'pwsh')).isError, true)
  gate.resolve(); await Promise.all(pending)
  await first.scope.dispose()
  assert.equal((await f.call(second.agent, 'bash')).isError, false)
  await second.scope.dispose()
  const fresh = f.make('official-after-last-disposal')
  await fresh.ready()
  assert.equal((await f.call(fresh.agent, 'bash')).isError, false)
  f.broken(true)
  const failed = f.make('official-failed')
  await failed.ready()
  f.broken(false)
  const recovered = f.make('official-recovered')
  await recovered.ready()
  assert.equal((await f.call(recovered.agent, 'bash')).isError, false)
  assert.equal((await f.call(failed.agent, 'bash')).isError, true)
  assert.equal((await f.call(failed.agent, 'pwsh')).isError, true)
  await failed.step()
  const failedChild = f.make('official-failed-child', failed.agent)
  await failedChild.ready()
  assert.equal((await f.call(failedChild.agent, 'bash')).isError, true)
})

test('official shell handles unsupported providers, pending disposal and plugin unload without leaving filters', async t => {
  const unsupported = await fixture(t, { official: 'standard', customProvider: true })
  const off = unsupported.make('custom-provider-off')
  await off.ready()
  assert.deepEqual(await unsupported.names(off.agent), ['pwsh'])
  unsupported.policy.windowsBashForOfficialPresets = true
  const on = unsupported.make('custom-provider-on')
  await on.ready()
  assert.equal((await unsupported.call(on.agent, 'pwsh')).isError, true)
  await unsupported.stopOfficial()
  assert.equal((await unsupported.call(on.agent, 'pwsh')).isError, false)

  const gate = Promise.withResolvers<void>(), f = await fixture(t, { official: 'standard', preparationGate: gate.promise })
  f.policy.windowsBashForOfficialPresets = true
  const item = f.make('dispose-during-prepare'), pending = item.ready()
  await f.started
  await item.scope.dispose()
  gate.resolve(); await pending
  const next = f.make('after-pending-disposal')
  await next.ready()
  assert.deepEqual(await f.names(next.agent), ['bash'])
  await f.stopOfficial()
  assert.deepEqual(await f.names(next.agent), ['pwsh'])
  assert.doesNotMatch(await f.prompt(next.agent), /Windows with GNU Bash/)
})

test('a broken optional Bash tool does not break an official Agent while its scope is off', async t => {
  const f = await fixture(t, { official: 'standard', brokenTool: true })
  const original = f.make('broken-tool-off')
  await original.ready()
  assert.equal((await f.call(original.agent, 'pwsh')).isError, false)
  f.policy.windowsBashForOfficialPresets = true
  const enabled = f.make('broken-tool-on')
  await enabled.ready()
  assert.equal((await f.call(enabled.agent, 'pwsh')).isError, true)
})

test('Super Code shell unload releases only its own restrictions before the live Agent uses the official shell', async t => {
  for (const customProvider of [false, true]) {
    const f = await fixture(t, { customProvider }), item = f.make('super-code-unload'), restricted = f.make('user-denied-pwsh', undefined, ['pwsh'])
    if (customProvider) {
      await item.ready()
      await restricted.ready()
    } else { await item.ready(); await restricted.ready() }
    const official = await f.anotherPreset('standard')
    item.binding.rebind(official); restricted.binding.rebind(official)
    await f.stopShell()
    assert.equal((await f.call(item.agent, 'pwsh')).isError, false)
    assert.equal((await f.call(restricted.agent, 'pwsh')).isError, true, 'the host/user restriction is preserved')
    assert.doesNotMatch(await f.prompt(item.agent), /Windows with GNU Bash/)
  }
})

test('unloading a Super Code shell during failed preparation leaves no new restrictions on the surviving Agent', async t => {
  const gate = Promise.withResolvers<void>(), f = await fixture(t, { preparationGate: gate.promise })
  const item = f.make('unload-during-preparation'), pending = item.ready()
  await f.started
  const official = await f.anotherPreset('standard')
  item.binding.rebind(official)
  await f.stopShell()
  f.broken(true); gate.resolve()
  await pending
  assert.equal((await f.call(item.agent, 'pwsh')).isError, false)
})

test('Super Code children sharing a preset generation retain their live creator shell choice', async t => {
  for (const customProvider of [false, true]) {
    const f = await fixture(t, { sharedGeneration: true, customProvider })
    f.policy.windowsBash = false
    const parent = f.make('shared-disabled-parent')
    await parent.ready()
    f.policy.windowsBash = true
    const child = f.make('shared-child', parent.agent)
    await child.ready()
    assert.deepEqual(await f.names(child.agent), ['pwsh'])
    assert.equal((await f.call(child.agent, 'pwsh')).isError, false)
    if (customProvider) {
      const failed = f.make('shared-unsupported-on')
      await failed.ready()
      f.policy.windowsBash = false
      const failedChild = f.make('shared-unsupported-child', failed.agent)
      await failedChild.ready()
      assert.equal((await f.call(failedChild.agent, 'pwsh')).isError, true)
    }
  }
  const f = await fixture(t, { sharedGeneration: true })
  const parent = f.make('shared-enabled-parent')
  await parent.ready();f.policy.windowsBash = false
  const child = f.make('shared-enabled-child', parent.agent)
  await child.ready()
  assert.deepEqual(await f.names(child.agent), ['bash'])
})

test('a child waiting for failed parent preparation stays blocked after a sibling recovers', async t => {
  const gate = Promise.withResolvers<void>(), f = await fixture(t, { preparationGate: gate.promise })
  f.broken(true)
  const parent = f.make('failing-pending-parent'), parentReady = parent.ready()
  await f.started
  const child = f.make('failing-pending-child', parent.agent), childReady = child.ready()
  const failures = [parentReady, childReady]
  gate.resolve()
  await Promise.all(failures)
  f.broken(false)
  const recovered = f.make('sibling-after-pending-failure')
  await recovered.ready()
  assert.equal((await f.call(recovered.agent, 'bash')).isError, false)
  for (const agent of [parent, child]) {
    for (const name of ['bash', 'pwsh']) assert.equal((await f.call(agent.agent, name)).isError, true)
    await agent.step()
  }
  assert.equal(f.preparations(), 2, 'failed conversations do not retry implicitly')
})

test('runtime service shares preparation, exposes detached status and retries after a filesystem failure', async t => {
  const ctx = new Context(), root = await mkdtemp(join(tmpdir(), 'super-code-shell-service-'))
  const previous = process.env.LOCALAPPDATA
  t.after(async () => {
    if (previous === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = previous
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const blocked = join(root, 'not-a-directory')
  await writeFile(blocked, 'fixture')
  process.env.LOCALAPPDATA = blocked
  shell.applyWindowsShell(ctx)
  const service = ctx.superCodeShell, first = service.prepare(), shared = service.prepare()
  assert.equal(first, shared)
  assert.equal(service.status().state, 'pending')
  await assert.rejects(first, (error: NodeJS.ErrnoException) => ['ENOTDIR', 'ENOENT', 'EEXIST'].includes(error.code ?? ''))
  assert.equal(service.status().state, 'error')
  process.env.LOCALAPPDATA = join(root, '中文 目录')
  const retry = service.prepare()
  assert.notEqual(retry, first)
  assert.equal(service.prepare(), retry)
  assert.equal(service.status().state, 'pending')
  const runtime = await retry, snapshot = service.status()
  assert.equal(snapshot.state, 'ready')
  assert.equal(snapshot.version, runtime.version)
  assert.equal(service.status().error, undefined)
  Object.assign(snapshot, { state: 'error', version: 'mutated' })
  assert.equal(service.status().state, 'ready')
  assert.equal(service.status().version, runtime.version)
  assert.equal(service.prepare(), retry)
  assert.ok(runtime.root.startsWith(process.env.LOCALAPPDATA))
})

test('root restrictions, child restrictions and conversation shell choice remain independent', async t => {
  const f = await fixture(t)
  assert.equal(f.preparations(), 0, 'mounting a preset does not unpack the runtime')
  const first = f.make('first'), restricted = f.make('restricted-root', undefined, ['bash'])
  await first.ready(); await restricted.ready()
  assert.deepEqual((await f.names(first.agent)).filter(name => ['bash', 'pwsh'].includes(name)), ['bash'])
  assert.ok(!(await f.names(restricted.agent)).includes('bash'))
  assert.equal((await f.call(restricted.agent, 'bash')).isError, true)
  assert.match(JSON.stringify(await f.call(first.agent, 'bash')), /verified-bash\.exe/)
  assert.doesNotMatch(await f.prompt(first.agent), /pwsh host instructions/)
  f.policy.windowsBash = false
  const second = f.make('second'), child = f.make('child', first.agent), deniedChild = f.make('denied-child', first.agent, ['bash'])
  await second.ready(); await child.ready(); await deniedChild.ready()
  assert.ok((await f.names(second.agent)).includes('pwsh'))
  assert.ok(!(await f.names(second.agent)).includes('bash'))
  assert.match(JSON.stringify(await f.call(second.agent, 'pwsh')), /host-pwsh/)
  assert.doesNotMatch(await f.prompt(second.agent), /Windows with GNU Bash|bash host instructions/)
  assert.ok((await f.names(child.agent)).includes('bash'))
  assert.match(await f.prompt(child.agent), /Windows with GNU Bash/)
  assert.ok(!(await f.names(deniedChild.agent)).includes('bash'))
  assert.equal(f.ctx.tools.get('bash'), undefined, 'no tool is registered globally')
  assert.equal(f.ctx.shell.argv({ command: 'original' } as never)[0], 'host-pwsh')
  await first.scope.dispose()
  assert.ok((await f.names(second.agent)).includes('pwsh'), 'disposing one conversation preserves sibling tools')
})

test('preparation failure runs no tool, allows a disabled conversation and can retry for a new one', async t => {
  const f = await fixture(t)
  f.broken(true)
  const failed = f.make('failed')
  await failed.ready()
  assert.equal((await f.call(failed.agent, 'bash')).isError, true)
  assert.equal((await f.call(failed.agent, 'pwsh')).isError, true, 'failed preparation must not expose the other shell')
  f.policy.windowsBash = false
  const disabled = f.make('disabled')
  await disabled.ready()
  assert.equal(f.preparations(), 1)
  assert.equal((await f.call(disabled.agent, 'pwsh')).isError, false)
  f.policy.windowsBash = true; f.broken(false)
  const recovered = f.make('recovered')
  await recovered.ready()
  assert.equal((await f.call(recovered.agent, 'bash')).isError, false)
  assert.equal((await f.call(failed.agent, 'bash')).isError, true, 'a sibling recovery must not activate the failed Agent')
  assert.equal(f.preparations(), 2)
})

test('non-Windows hosts keep their existing Bash tool without preparing a runtime', async t => {
  for (const platform of ['darwin', 'linux'] as const) {
    const f = await fixture(t, { platform }), first = f.make(platform)
    await first.ready()
    assert.deepEqual((await f.names(first.agent)).filter(name => ['bash', 'pwsh'].includes(name)), ['bash'])
    assert.equal((await f.call(first.agent, 'bash')).isError, false)
    assert.doesNotMatch(await f.prompt(first.agent), /Windows with GNU Bash/)
    assert.equal(f.preparations(), 0)
    assert.equal(f.ctx.shell.argv({ command: 'unchanged' } as never)[0], 'host-pwsh')
  }
})

test('unsupported providers fail explicitly when enabled and preserve a disabled parent choice for children', async t => {
  const f = await fixture(t, { customProvider: true }), failed = f.make('unsupported-enabled')
  await failed.ready()
  assert.equal((await f.call(failed.agent, 'pwsh')).isError, true)
  f.policy.windowsBash = false
  const host = f.make('unsupported-disabled')
  await host.ready()
  assert.deepEqual((await f.names(host.agent)).filter(name => ['bash', 'pwsh'].includes(name)), ['pwsh'])
  assert.equal((await f.call(host.agent, 'pwsh')).isError, false)
  f.policy.windowsBash = true
  const child = f.make('unsupported-child', host.agent)
  await child.ready()
  assert.equal((await f.call(child.agent, 'pwsh')).isError, false)
  const next = f.make('unsupported-next')
  await next.ready()
  assert.equal(f.preparations(), 0)
})

test('an unsupported Windows shell registers its command restriction once across continued steps', async t => {
  const restriction = t.mock.method(Tools.prototype, 'restrict')
  const f = await fixture(t, { customProvider: true }), agent = f.make('unsupported-continued')
  f.ctx.tools.register(defineTool({ name: 'pwsh', description: 'Host shell retained after unloading', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => 'host-shell',
  }))
  await agent.ready()
  assert.equal(restriction.mock.callCount(), 1)
  for (let step = 0; step < 30; step++) assert.equal((await agent.step()).kind, 'enter')
  assert.equal(restriction.mock.callCount(), 1, 'continued non-command steps must not accumulate identical restrictions')
  assert.equal((await f.call(agent.agent, 'pwsh')).isError, true)
  await f.stopShell()
  assert.equal((await f.call(agent.agent, 'pwsh')).isError, false, 'unloading releases the owned restriction')
})

test('an unsupported Windows shell never caches a failed permission restriction as prepared', async t => {
  const denied = Object.assign(new Error('Permission policy unavailable'), { code: 'UNAUTHORIZED' })
  const restriction = t.mock.method(Tools.prototype, 'restrict', () => { throw denied })
  const f = await fixture(t, { customProvider: true }), agent = f.make('unsupported-permission')
  await assert.rejects(agent.ready(), error => error === denied)
  await assert.rejects(agent.step(), error => error === denied)
  assert.equal(restriction.mock.callCount(), 2)
})

test('directory presets without profileContext resolve shell modules from their owning profile', async t => {
  for (const platform of ['win32', 'darwin'] as const) {
    const f = await fixture(t, { platform, profileContext: false })
    const root = f.make('profile-fallback-' + platform)
    await root.ready()
    assert.deepEqual((await f.names(root.agent)).filter(name => ['bash', 'pwsh'].includes(name)), ['bash'])
    const result = await f.call(root.agent, 'bash')
    assert.equal(result.isError, false)
    assert.match(JSON.stringify(result), platform === 'win32' ? /verified-bash\.exe/ : /host-pwsh/)
  }
})
