/** One global writer; preset scopes reuse the installed library. */
import type { Context } from '@deepseek-ai/cordis'
import { homedir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { configurationOf } from './budgets.js'
import type { Configuration } from './budgets.js'
import { prepareSkillDirectory, skillCopyError, synchronizeSkillCopy } from './skill-installation.js'
import type { SkillCopyError } from './skill-installation.js'

export interface SkillDirectoryStatus {
  readonly state: 'syncing' | 'ready' | 'error'
  readonly canOpen: boolean
  readonly issues: readonly { id: string; error: SkillCopyError }[]
}
const packages = {
  'oil-ui': (config: Configuration) => config.oilUiSkill === true,
  'ui-ux-pro-max': (config: Configuration) => config.uiUxProMaxSkill === true,
  'taste-skill': (config: Configuration) => config.tasteSkill === true,
  impeccable: (config: Configuration) => config.impeccableSkill === true,
  openspec: (config: Configuration) => config.openspecSkills === true,
  mattpocock: (config: Configuration) => config.mattpocockSkills === true || config.grillMeSkill === true,
  pstack: (config: Configuration) => config.pstackSkills === true,
}
export function skillDirectoryCommand(directory: string, platform: NodeJS.Platform): { command: string; args: string[] } {
  if (platform === 'darwin') return { command: 'open', args: [directory] }
  if (platform === 'win32') {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR
    if (!systemRoot) throw new Error('Windows system directory unavailable')
    const command = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return { command, args: ['-NoProfile', '-NonInteractive', '-Command', `Invoke-Item -LiteralPath '${directory.replaceAll("'", "''")}'`] }
  }
  if (platform === 'linux') return { command: 'xdg-open', args: [directory] }
  throw new Error('Skill directory opener unavailable')
}

export class SkillDirectory {
  private tail: Promise<void> = Promise.resolve()
  private signature = ''
  private request = 0
  private closed = false
  private readonly installed = new Set<string>()
  private readonly synchronized = new Map<string, boolean>()
  private readonly listeners = new Set<() => void>()
  private current: SkillDirectoryStatus = { state: 'syncing', canOpen: this.canOpen(), issues: [] }
  constructor(readonly directory: string, private readonly source: string, private readonly configuration: () => Configuration) {}
  status(): SkillDirectoryStatus { return structuredClone(this.current) }
  ready(): Promise<void> { return this.tail }
  available(id: string): boolean { return !this.closed && this.installed.has(id) }
  subscribe(refresh: () => void): () => void { this.listeners.add(refresh); return () => { this.listeners.delete(refresh) } }
  close(): Promise<void> { this.closed = true; return this.tail }
  private canOpen(): boolean { return ['darwin', 'win32'].includes(process.platform) || process.platform === 'linux' && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY) }

  synchronize(): Promise<void> {
    if (this.closed) return this.tail
    const configuration = this.configuration()
    const enabled = Object.entries(packages).map(([id, isEnabled]) => [id, isEnabled(configuration)] as const)
    const signature = JSON.stringify(enabled)
    if (signature === this.signature) return this.tail
    this.signature = signature
    const request = ++this.request
    this.current = { ...this.current, state: 'syncing' }
    this.tail = this.tail.then(async () => {
      // A newer selection replaces queued work that has not touched disk yet.
      if (this.closed || request !== this.request) return
      const issues: { id: string; error: SkillCopyError }[] = []
      const finish = (): void => {
        if (request === this.request) {
          if (issues.length) this.signature = ''
          this.current = { ...this.current, state: issues.length ? 'error' : 'ready', issues }
        }
        for (const refresh of this.listeners) refresh()
      }
      try { await prepareSkillDirectory(this.directory) }
      catch (error) {
        this.installed.clear()
        this.synchronized.clear()
        issues.push({ id: 'dsh-super-code', error: skillCopyError(error) })
        finish()
        return
      }
      for (const [id, active] of enabled) {
        if (this.closed) return
        if (this.synchronized.get(id) === active) continue
        const result = await synchronizeSkillCopy(this.directory, id, join(this.source, id), active)
        if (result.available) this.installed.add(id); else this.installed.delete(id)
        if (result.error) { this.synchronized.delete(id); issues.push({ id, error: result.error }) }
        else this.synchronized.set(id, active)
      }
      finish()
    })
    return this.tail
  }

  async open(): Promise<{ opened: true }> {
    if (this.closed || !this.canOpen()) throw new Error('Skill directory opener unavailable')
    await this.synchronize()
    // Open the standard parent folder, including the user's independently installed Skills.
    const { command, args } = skillDirectoryCommand(join(this.directory, '..'), process.platform)
    await new Promise<void>((resolveOpen, reject) => {
      execFile(command, args, { timeout: 10000 }, error => error ? reject(new Error('Cannot open Skill directory')) : resolveOpen())
    })
    return { opened: true }
  }
}
declare module '@deepseek-ai/cordis' { interface Context { superCodeSkills: SkillDirectory } }

export function applySkillDirectory(ctx: Context): void {
  const configured = process.env.DSH_HOME?.trim() ? process.env.DSH_HOME : join(homedir(), '.dsh')
  const home = configured === '~' ? homedir() : /^~[/\\]/.test(configured) ? join(homedir(), configured.slice(2)) : configured
  const service = new SkillDirectory(join(resolve(home), 'skills/dsh-super-code'),
    fileURLToPath(new URL('../../builtin/skills/', import.meta.url)), () => configurationOf(ctx))
  ctx.provide('superCodeSkills', service)
  ctx.effect(() => () => service.close())
  // The settings provider can become ready before our namespace is registered.
  // Its Remote is published only after the persisted switches are resolved.
  ctx.inject(['superCodeBudgets'], owner => {
    const refresh = (): void => { void service.synchronize() }
    owner.on('settings/updated', refresh)
    owner.on('settings/document-updated', refresh)
    refresh()
  })
  ctx.inject(['skills'], async owner => {
    const { registerBundledSkills } = await import('./bundled-skills.js')
    registerBundledSkills(owner, { bundledSkillDir: service.directory, layout: 'builtin' }, service)
  })
}
