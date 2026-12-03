import { windowsShellInstructions } from './windows-shell-instructions.js'
/** Select the host's standard shell tool; Windows can use the bundled Bash executable. */
import { addAbortListener } from 'node:events'
import { createRequire } from 'node:module'
import { win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { configurationOf } from './budgets.js'
import { prepareWindowsRuntime, waitForBundledBashStartup, windowsRuntimeEnvironment } from '../core/windows-runtime.js'
import { findGitBash } from '../core/windows-git-bash.js'
import type { WindowsRuntime } from '../core/windows-runtime.js'
import { openspecProvider } from './openspec-shell.js'
import { creatorOf, applyShellLifecycle, ShellPreparationError, shellPreparationFailure } from './windows-shell-lifecycle.js'
import { toolRuntime, registeredTool } from './tool-access.js'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import type { ToolProfile } from './tool-profiles.js'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'dsh-super-code/windows-shell': { kind: 'dsh-super-code/windows-shell' } }
}

const shellSelections = new WeakMap<object, {
  select(agent: Agent, kind: ToolProfile['shell']): void
  release(agent: Agent): void
}>()

/** 在空闲维护阶段同步切换限制，先于宿主冻结下一步工具集合。 */
export function selectWindowsShell(ctx: Context, agent: Agent, kind: ToolProfile['shell']): void {
  for (const scope of scopeChainOf(agent)) {
    const selection = shellSelections.get(scope)
    if (selection) { selection.select(agent, kind); return }
  }
}

/** Remove restrictions installed by this preset when a blank Agent moves to another preset. */
export function releaseWindowsShell(ctx: Context, agent: Agent): void {
  shellSelections.get(scopeOf(ctx)!)?.release(agent)
}

export { creatorOf } from './windows-shell-lifecycle.js'

export interface ShellSpec {
  command: string
  env?: NodeJS.ProcessEnv
  sandboxPolicy?: { mode: string; [key: string]: unknown }
  [key: string]: unknown
}
interface HostShell {
  readonly config: Record<string, unknown>
  readonly sandboxMode?: string
  resolve(request: ShellSpec): ShellSpec
  argv(spec: ShellSpec): string[]
}
export interface ShellConstructor {
  new(ctx: Context, config: Record<string, unknown>): HostShell
  readonly inject?: readonly string[]
}

/** Use the host provider's argv extension point, including its sandboxed implementation. */
export function bundledBashProvider(Base: ShellConstructor, runtime: WindowsRuntime | (() => WindowsRuntime)): ShellConstructor {
  const current = (): WindowsRuntime => typeof runtime === 'function' ? runtime() : runtime
  return class extends Base {
    override resolve(request: ShellSpec): ShellSpec {
      const spec = super.resolve(request)
      const mode = spec.sandboxPolicy?.mode ?? this.sandboxMode
      // MSYS needs named pipes that Windows restricted tokens cannot create.
      // The standard tool resolves an approved per-call mode before this point.
      if (process.platform === 'win32' && mode !== undefined && mode !== 'danger-full-access') {
        throw new Error('SUPER_CODE_BASH_SANDBOX: The Windows sandbox cannot start bundled Bash because MSYS requires internal named pipes. '
          + 'This command was not executed. If it is still needed and approvals are available, request DSH approval for the exact same command '
          + 'with sandbox_permissions="danger-full-access" and a justification. Approval applies only to that invocation; do not change the session permission or switch shells. '
          + 'If approval is rejected, cancelled or disabled, stop this command.')
      }
      return { ...spec, env: windowsRuntimeEnvironment(current(), spec.env) }
    }
    override argv(spec: ShellSpec): string[] {
      return [current().bash, '--noprofile', '--norc', '-c', spec.command]
    }
  }
}

/** Resolve the running host's modules, including installed directory presets and Desktop profiles. */
export function hostRequire(ctx: Context): NodeJS.Require {
  const profile = ctx.get('profileContext') as { installAnchor?: string } | undefined
  // Directory-preset hosts predate profileContext; their root retains the profile's module fallback links.
  const anchor = profile?.installAnchor ?? (ctx.root.baseUrl
    ? new URL('package.json', ctx.root.baseUrl)
    : new URL('../../package.json', import.meta.url))
  return createRequire(anchor)
}

export async function hostModule(ctx: Context, name: string): Promise<Record<string, unknown>> {
  return await import(pathToFileURL(hostRequire(ctx).resolve(name)).href)
}

async function hostTool(ctx: Context, name: string): Promise<Plugin.Object> {
  const module = await hostModule(ctx, name)
  if (typeof module.apply !== 'function') throw new Error(`Invalid host shell tool: ${name}`)
  return module as unknown as Plugin.Object
}

export interface ShellStatus {
  readonly platform: string
  readonly state: 'host' | 'pending' | 'ready' | 'error'
  readonly version?: string
  readonly error?: string
}
interface RuntimeService {
  status(): ShellStatus
  prepare(): Promise<WindowsRuntime>
  ensureStarted(runtime: WindowsRuntime): Promise<void>
}
declare module '@deepseek-ai/cordis' { interface Context { superCodeShell: RuntimeService } }

/** One shared preparation result; no installation subprocess or global environment mutation. */
export function applyWindowsShell(ctx: Context): void {
  let status: ShellStatus = { platform: process.platform, state: process.platform === 'win32' ? 'pending' : 'host' }
  let preparing: Promise<WindowsRuntime> | false = false
  let startup: Promise<void> | undefined
  ctx.provide('superCodeShell', {
    status: () => ({ ...status }),
    ensureStarted: runtime => startup ??= waitForBundledBashStartup(runtime).catch(error => {
      startup = undefined
      throw error
    }),
    prepare: () => {
      if (!preparing) {
        status = { platform: process.platform, state: 'pending' }
        preparing = (async () => await findGitBash() ?? await prepareWindowsRuntime())().then(runtime => {
          status = { platform: process.platform, state: 'ready', version: runtime.version }
          return runtime
        }, (error: unknown) => {
          preparing = false
          status = { platform: process.platform, state: 'error', error: error instanceof Error ? error.message : 'Bundled Bash preparation failed' }
          throw error
        })
      }
      return preparing
    },
  })
}

export const name = 'super-code-shell'
export const inject: string[] = ['tools', 'systemPrompt', 'shell']

const windowsBashPathRecovery = 'Bundled Windows Bash could not use a path in this command. '
  + 'For a read-only operation, use native read on the same intended path. '
  + 'For a command that may have changed files, inspect each affected path using native read-only file tools before writing. '
  + 'For a copy or redirection, use native read separately on the source and on the destination, even if you expect the destination to be empty. '
  + 'Use native write or edit only for work that still needs to be done. '
  + 'Do not replay the original command or use Bash to inspect, stage, or write the affected files. '
  + 'If a required file tool is unavailable or you cannot establish what already changed, report the limitation.'

const windowsBashSharingRecovery = 'Windows reported that a file needed by bundled Bash was temporarily in use. '
  + 'The command may already have changed files. Use native read-only file tools to inspect the affected paths before writing. '
  + 'Never replay a compound command or a command with side effects. You may retry a separately verified read-only step once. '
  + 'Use available native file tools to finish the remaining work.'

function windowsBashRecovery(result: ToolExecutionResult): string | undefined {
  const value = result.value
  if (result.isError || !value || typeof value !== 'object' || Array.isArray(value) || value.kind !== 'foreground'
    || typeof value.exitCode !== 'number' || value.signal || value.aborted || value.timedOut || value.stopped) return
  const sandbox = value.sandbox
  if (sandbox && typeof sandbox === 'object' && !Array.isArray(sandbox) && (sandbox.denied || sandbox.runnerFailed)) return
  const stderr = value.stderr
  const text = stderr && typeof stderr === 'object' && !Array.isArray(stderr) && typeof stderr.text === 'string' ? stderr.text : ''
  if (/permission denied|access is denied|operation not permitted|remote.*(?:disconnect|closed)|super_code_bash_sandbox/i.test(text)) return
  // Windows can return STATUS_SHARING_VIOLATION directly before Bash produces stderr.
  // A failed applet can also emit stderr while the final pipeline stage exits successfully.
  if ((value.exitCode >>> 0) === 0xc0000043 || /(?:^|[\s:])\/usr\/bin\/[^:\r\n]+: Device or resource busy\r?$/im.test(text)) {
    return windowsBashSharingRecovery
  }
  if (value.exitCode === 0) return
  if (/(?:^|: )(?:file ?name too long|the filename or extension is too long)\.?\s*$/im.test(text)) return windowsBashPathRecovery

  // BusyBox ash reports a long cd target as missing. The same error for a short path is ordinary ENOENT.
  const failedDirectory = /(?:^|: )cd: line \d+: can't cd to ([^\r\n]+): No such file or directory\r?$/im.exec(text)?.[1]
  if (!failedDirectory) return
  const cwd = typeof value.cwd === 'string' ? value.cwd : ''
  const directory = win32.isAbsolute(failedDirectory) || !win32.isAbsolute(cwd)
    ? win32.normalize(failedDirectory) : win32.resolve(cwd, failedDirectory)
  if (directory.length >= 259) return windowsBashPathRecovery
}

/** Contribute an inherited tool without changing the host provider or session policy. */
export async function mountBundledBash(ctx: Context): Promise<false | (() => Promise<void>)> {
  const host = ctx.get('shell') as unknown as HostShell
  const provider = await hostModule(ctx, host.sandboxMode === undefined ? '@deepseek-ai/dsh-pwsh-local' : '@deepseek-ai/dsh-pwsh-sandbox')
  const Base = provider.default as ShellConstructor
  if (typeof Base !== 'function' || !(host instanceof Base)) return false
  let runtime: WindowsRuntime | false = false
  let ensureStarted: (() => Promise<void>) | undefined
  const Bundled = bundledBashProvider(openspecProvider(Base, () => configurationOf(ctx).openspecSkills === true), () => {
    if (!runtime) throw new Error('Bundled Bash is not ready for this conversation')
    return runtime
  })
  const bash = ctx.isolate('shell').isolate('settings')
  await bash.plugin({ inject: [...Base.inject ?? []], apply(scope: Context) { new Bundled(scope, host.config) } })
  await bash.plugin(await hostTool(ctx, '@deepseek-ai/dsh-tool-bash'))
  const ownerScope = scopeOf(ctx)
  if (process.platform === 'win32' && ownerScope) {
    // Tool executors can have a different Cordis service scope from the isolated shell.
    const isBundledCall = (exec: ToolExecution): boolean => exec.name === 'bash' && !!exec.agent
      && scopeChainOf(exec.agent).includes(ownerScope) && !!runtime && runtime.source !== 'git'
      && !registeredTool(ctx, 'remote_bash', exec.agent)
    ctx.on('tools/execute', async (exec, next) => {
      if (!ensureStarted || !isBundledCall(exec)) return next()
      exec.signal.throwIfAborted()
      const startup = ensureStarted()
      // Cancelling this caller leaves the shared check available to other Bash calls.
      let abortListener: ReturnType<typeof addAbortListener> | undefined
      const cancelled = new Promise<never>((_, reject) => {
        abortListener = addAbortListener(exec.signal, () => reject(exec.signal.reason))
      })
      try { await Promise.race([startup, cancelled]) }
      finally {
        abortListener?.[Symbol.dispose]()
        exec.signal.throwIfAborted()
      }
      return next()
    }, { global: true })
    ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      if (decision.kind !== 'accept' || decision.value !== undefined || exec.signal.aborted || !isBundledCall(exec)) return decision
      const recovery = windowsBashRecovery(result)
      if (!recovery) return decision
      // PTC forwards sub-call contexts to run_code. Native forwards them beside the original result.
      // Session format v4 requires the producer's own source kind.
      const notice = createUserMessage({ source: { kind: 'dsh-super-code/windows-shell' },
        content: [{ type: 'text', text: recovery }] })
      return { ...decision, additionalContexts: [...decision.additionalContexts ?? [], notice] }
    }, { global: true, prepend: true })
  }
  return async () => {
    const service = ctx.get('superCodeShell')
    if (!service) throw new Error('Super Code shell service is unavailable')
    const prepared = await service.prepare()
    runtime = prepared
    ensureStarted = () => service.ensureStarted(prepared)
  }
}

/** Keep tools inherited so both root and child capability restrictions still apply. */
export async function apply(ctx: Context): Promise<void> {
  // Shell state remains preset-local; no shared host or process environment is changed.
  const host = ctx.get('shell') as unknown as HostShell
  const Base = host.constructor as ShellConstructor
  if (typeof Base.prototype.resolve === 'function') {
    const owner = ctx.isolate('shell').isolate('settings')
    const OpenSpec = openspecProvider(Base, () => configurationOf(ctx).openspecSkills === true)
    await owner.plugin({ inject: [...Base.inject ?? []], apply(scope: Context) { new OpenSpec(scope, host.config) } })
    ctx = owner
  }
  if (process.platform !== 'win32') {
    await ctx.plugin(await hostTool(ctx, '@deepseek-ai/dsh-tool-bash'))
    return
  }
  let disposed = false
  ctx.effect(() => () => { disposed = true })
  const failedShellRestrictions = new WeakMap<Agent, () => void>()
  const restrict = (agent: Agent, deny: string[]): void => {
    if (disposed || !scopeChainOf(agent).includes(scopeOf(ctx)!)) return
    const tools = agent.ctx.get('tools')!
    const release = ctx.effect(() => tools.restrict({ deny }))
    failedShellRestrictions.set(agent, release)
    agent.ctx.effect(() => release)
  }
  const choices = new WeakMap<Agent, { deny: string; release: () => void }>()
  const persistent = (agent: Agent): boolean => toolRuntime(ctx, agent)?.profile(agent).shell === 'persistent'
  const restrictChoice = (agent: Agent, enabled: boolean, kind?: ToolProfile['shell']): void => {
    const deny = (kind ? kind === 'persistent' : persistent(agent)) || !enabled ? 'bash' : 'pwsh'
    const previous = choices.get(agent)
    if (previous?.deny === deny) return
    const release = ctx.effect(() => agent.ctx.get('tools')!.restrict({ deny: [deny] }))
    previous?.release()
    choices.set(agent, { deny, release })
    if (!previous) agent.ctx.effect(() => () => { choices.get(agent)?.release(); choices.delete(agent) })
  }
  const { scopeParentOf } = await hostModule(ctx, '@deepseek-ai/dsh-scope') as { scopeParentOf(key: object): object | undefined }
  const attachSelection = (enabled: (agent: Agent) => boolean): void => {
    const scope = scopeOf(ctx)!
    shellSelections.set(scope, {
      select: (agent, kind) => restrictChoice(agent, enabled(agent), kind),
      release: agent => {
        choices.get(agent)?.release()
        choices.delete(agent)
        failedShellRestrictions.get(agent)?.()
        failedShellRestrictions.delete(agent)
      },
    })
    ctx.effect(() => () => { shellSelections.delete(scope) })
  }
  const prepare = await mountBundledBash(ctx)
  if (!prepare) {
    await ctx.plugin(await hostTool(ctx, '@deepseek-ai/dsh-tool-pwsh'))
    const ownershipChoices = new WeakMap<object, boolean>()
    attachSelection(agent => ownershipChoices.get(agent) ?? configurationOf(ctx, agent).windowsBash !== false)
    const check = (agent: Agent): void => {
      if (disposed) return
      if (ownershipChoices.has(agent)) {
        const enabled = ownershipChoices.get(agent)!
        if (enabled || persistent(agent)) restrictChoice(agent, enabled)
        return
      }
      if (registeredTool(ctx, 'remote_bash', agent)) return
      const creator = creatorOf(ctx, agent)
      let enabled = creator ? ownershipChoices.get(creator) : undefined
      for (let current: object | undefined = agent; current; current = scopeParentOf(current)) {
        if (ownershipChoices.has(current)) { enabled = ownershipChoices.get(current); break }
      }
      enabled ??= configurationOf(ctx, agent).windowsBash !== false
      if (enabled || persistent(agent)) restrictChoice(agent, enabled)
      ownershipChoices.set(agent, enabled)
      if (enabled && !persistent(agent)) {
        throw new ShellPreparationError('Unsupported host shell provider; disable bundled Bash to use the host shell')
      }
    }
    applyShellLifecycle(ctx, check)
    return
  }
  const installed = new WeakMap<Agent, { enabled: boolean; ready: Promise<void> }>()
  const choice = (agent?: Agent): boolean => {
    for (let current: object | undefined = agent; current; current = scopeParentOf(current)) {
      const state = installed.get(current as Agent)
      if (state) return state.enabled
    }
    return configurationOf(ctx, agent).windowsBash !== false
  }
  attachSelection(agent => choice(agent))
  await ctx.plugin(await hostTool(ctx, '@deepseek-ai/dsh-tool-pwsh'))
  ctx.systemPrompt.section({ name: 'super-code:windows-shell', order: 94,
    text: ({ agent }) => agent && !registeredTool(ctx, 'remote_bash', agent) && choice(agent)
      ? windowsShellInstructions : '' })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembled = await next()
    const hidden = agent && persistent(agent) || !choice(agent) ? 'tool:bash' : 'tool:pwsh'
    return { ...assembled, sections: assembled.sections.filter(section => section.name !== hidden) }
  })
  const install = (agent: Agent): Promise<void> => {
    if (disposed) return Promise.resolve()
    if (registeredTool(ctx, 'remote_bash', agent)) return Promise.resolve()
    restrictChoice(agent, choice(agent))
    const existing = installed.get(agent)
    if (existing) return existing.ready
    // Descendants retain their conversation's shell and capability filters.
    for (let parent = scopeParentOf(agent); parent; parent = scopeParentOf(parent)) {
      const inherited = installed.get(parent as Agent)
      if (inherited) { installed.set(agent, inherited); return inherited.ready }
    }
    const creator = creatorOf(ctx, agent), inherited = creator && installed.get(creator)
    const enabled = inherited ? inherited.enabled : configurationOf(ctx, agent).windowsBash !== false
    restrictChoice(agent, enabled)
    const ready = (async () => {
      if (enabled || inherited) {
        try {
          if (inherited) await inherited.ready
          else await prepare()
        } catch (error) {
          if (disposed) return
          // Sibling recovery must not activate a conversation that failed preparation.
          restrict(agent, ['bash'])
          throw shellPreparationFailure('Bundled Bash could not be prepared', error)
        }
      }
    })()
    installed.set(agent, { enabled, ready })
    return ready
  }
  applyShellLifecycle(ctx, install)
}
