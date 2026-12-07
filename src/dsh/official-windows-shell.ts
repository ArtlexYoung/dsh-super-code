import { windowsShellInstructions } from './windows-shell-instructions.js'
/** Opt official one-shot shell presets into Bash without editing their composition. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Scope } from '@deepseek-ai/dsh-scope'
import { configurationOf } from './budgets.js'
import { hostModule, hostRequire, mountBundledBash, creatorOf } from './windows-shell.js'
import { applyShellLifecycle, ShellPreparationError, shellPreparationFailure } from './windows-shell-lifecycle.js'
import { registeredTool, toolRuntime } from './tool-access.js'

interface Registry {
  composedPreset(ctx: Context): string | undefined
  serviceFor?(agent: Agent, name: string): unknown
}
interface ScopeApi {
  scopeParentOf(key: object): object | undefined
  createScope(ctx: Context, key: object): Scope
}
interface Mount {
  readonly scope: Scope
  readonly ready: Promise<false | (() => Promise<void>)>
  users: number
  closing?: Promise<void>
}
interface MountLease { mount: Mount; release(): void }
interface AgentMount {
  readonly key: object
  readonly lease: Promise<MountLease>
  release(): void
}
interface Selection {
  readonly key: object
  readonly enabled: boolean
  ready: Promise<void>
  release(): void
  disposed: boolean
}
// Minimal has a persistent PTY, with a different execution and approval contract.
const presets = new Set(['standard', 'ptc', 'cordis'])
const affectedPersistentPowerShellVersions = new Set(['0.2.3-alpha.2', '0.2.3-alpha.3', '0.2.3-alpha.4'])

function guardReadOnlyPersistentPowerShell(ctx: Context): void {
  ctx.inject(['agentPresets', 'sandboxPolicy', 'tools'], owner => {
    const registry = owner.get('agentPresets') as Registry
    try {
      const manifest = hostRequire(owner)('@deepseek-ai/dsh-terminal-bash/package.json') as { version?: string }
      if (!manifest.version || !affectedPersistentPowerShellVersions.has(manifest.version)) return
    } catch { return }
    owner.tools.guard(({ name, agent }) => {
      if (name !== 'pwsh' || !agent?.session || registeredTool(owner, 'remote_bash', agent)) return
      const runtime = toolRuntime(owner, agent)
      const persistent = runtime ? runtime.profile(agent).shell === 'persistent'
        : registry.composedPreset(agent.ctx) === 'minimal' && registry.serviceFor?.(agent, 'terminals')
      if (!persistent || owner.sandboxPolicy.resolve({ session: agent.session }).mode !== 'read-only') return
      // This PTY's readiness command uses [Console]::Write, which ConstrainedLanguage rejects.
      return 'SUPER_CODE_READ_ONLY_PERSISTENT_PWSH_UNSUPPORTED: Persistent PowerShell cannot start in read-only mode on this Windows DSH version. No command ran. Use ordinary PowerShell in a Standard conversation with the same read-only permission.'
    })
  })
}

export function applyOfficialWindowsShell(ctx: Context): void {
  if (process.platform !== 'win32') return
  guardReadOnlyPersistentPowerShell(ctx)
  ctx.inject(['agentPresets', 'agents', 'tools', 'systemPrompt', 'shell'], async owner => {
    const registry = owner.get('agentPresets') as Registry
    const { scopeParentOf, createScope } = await hostModule(owner, '@deepseek-ai/dsh-scope') as unknown as ScopeApi
    const mounts = new WeakMap<object, Mount>(), selected = new WeakMap<Agent, Selection>()
    const agentMounts = new WeakMap<Agent, AgentMount>()
    const acquire = async (key: object): Promise<MountLease> => {
      let mount = mounts.get(key)
      if (mount?.closing) { await mount.closing; return acquire(key) }
      if (!mount) {
        // Same generation key: tools remain inherited and capability filters still apply.
        const scope = createScope(owner, key)
        mount = { scope, ready: mountBundledBash(scope.ctx), users: 0 }
        mounts.set(key, mount)
      }
      const entry = mount
      entry.users++
      let released = false
      return { mount: entry, release() {
        if (released) return
        released = true
        if (--entry.users) return
        // Wait for in-flight registration before removing it. A new user awaits teardown.
        entry.closing = entry.ready.then(() => {}, () => {}).then(() => entry.scope.dispose()).finally(() => {
          if (mounts.get(key) === entry) mounts.delete(key)
        })
      } }
    }
    const presetKey = (agent: Agent): object | undefined => {
      const id = registry.composedPreset(agent.ctx)
      return presets.has(id ?? '') ? scopeParentOf(agent) : undefined
    }
    const retainMount = (agent: Agent, key: object): AgentMount => {
      const previous = agentMounts.get(agent)
      if (previous?.key === key) return previous
      previous?.release()
      const lease = acquire(key)
      const release = owner.effect(() => () => {
        agentMounts.delete(agent)
        void lease.then(entry => entry.release(), () => {})
      })
      const entry = { key, lease, release }
      agentMounts.set(agent, entry)
      agent.ctx.effect(() => release)
      return entry
    }
    const install = (agent: Agent): Promise<void> => {
      const previous = selected.get(agent)
      const key = registeredTool(owner, 'remote_bash', agent) ? undefined : presetKey(agent)
      if (previous && previous.key === key) return previous.ready
      previous?.release()
      selected.delete(agent)
      if (!key) {
        agentMounts.get(agent)?.release()
        return Promise.resolve()
      }
      const config = configurationOf(owner, agent)
      const creator = creatorOf(owner, agent)
      const parent = creator ? selected.get(creator) : undefined
      const enabled = parent?.key === key ? parent.enabled : config.windowsBash !== false && config.windowsBashForOfficialPresets === true
      const cleanups: (() => void)[] = []
      const state: Selection = { key, enabled, ready: Promise.resolve(), disposed: false, release() {
        if (state.disposed) return
        state.disposed = true
        for (const cleanup of cleanups.splice(0).reverse()) cleanup()
      } }
      selected.set(agent, state)
      agent.ctx.effect(() => state.release)
      // Plugin unload restores filters even while the owning Agent remains alive.
      cleanups.push(owner.effect(() => state.release))
      const tools = agent.ctx.get('tools')!, denied = enabled ? 'pwsh' : 'bash'
      let restricted = false
      const restrictChoice = (): void => {
        if (restricted || !tools.get(denied, key)) return
        cleanups.push(tools.restrict({ deny: [denied] }))
        restricted = true
      }
      // 已挂载的工具必须在首步快照前筛选；子任务发布通知不等待异步监听器。
      restrictChoice()
      const mount = retainMount(agent, key)
      cleanups.push(mount.release)
      state.ready = (async () => {
        const lease = await mount.lease
        if (state.disposed) return
        let prepare: Awaited<Mount['ready']>
        try { prepare = await lease.mount.ready }
        catch (error) {
          if (!state.disposed) {
            const tools = agent.ctx.get('tools')!
            const deny = (enabled ? ['pwsh', 'bash'] : ['bash']).filter(name => tools.get(name, key))
            if (deny.length) cleanups.push(tools.restrict({ deny }))
          }
          if (enabled) throw shellPreparationFailure('Bundled Bash could not be registered', error)
          return
        }
        if (state.disposed) return
        if (!prepare) {
          if (!enabled) return
          restrictChoice()
          throw new ShellPreparationError('Unsupported host shell provider; disable bundled Bash to use the host shell')
        }
        restrictChoice()
        if (!enabled) return
        try {
          if (parent?.key === key) await parent.ready
          await prepare()
        }
        catch (error) {
          if (!state.disposed) cleanups.push(tools.restrict({ deny: ['bash'] }))
          throw shellPreparationFailure('Bundled Bash could not be prepared', error)
        }
      })()
      return state.ready
    }
    const mountWithoutSelection = async (agent: Agent): Promise<void> => {
      const key = presetKey(agent)
      if (!key || registeredTool(owner, 'remote_bash', agent)) return
      const { lease } = retainMount(agent, key)
      // 提前注册供首步工具解析，挂载错误交由正式选择处理。
      await lease.then(entry => entry.mount.ready).catch(() => {})
    }
    const prepare = applyShellLifecycle(owner, install, {
      prepend: true,
      // rc.2 会等待创建监听器，但这时尚未登记子 Agent 的归属。
      preparePendingOwnership: mountWithoutSelection,
      mountPendingWorkspace: mountWithoutSelection,
    })
    // The host captures tools before pre-step, so update the filter as soon as the preset is rebound.
    owner.on('agent-preset/selected', sessionId => {
      const agent = owner.agents.list().find(candidate => candidate.id === sessionId)
      if (!agent) return
      void prepare(agent).catch(error => owner.logger.warn('Failed to update the shell after a preset change.', error))
    })
    owner.systemPrompt.section({ name: 'super-code:official-windows-shell', order: 94,
      text: ({ agent }) => agent && selected.get(agent)?.enabled
        ? windowsShellInstructions : '' })
    owner.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
      const assembled = await next(), state = agent && selected.get(agent)
      if (!state || state.disposed) return assembled
      const hidden = state.enabled ? 'tool:pwsh' : 'tool:bash'
      return { ...assembled, sections: assembled.sections.filter(section => section.name !== hidden) }
    })
  })
}
