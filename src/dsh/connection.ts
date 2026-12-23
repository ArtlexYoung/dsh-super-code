import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { fileURLToPath } from 'node:url'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ConnectionService } from '../connection/service.js'
import type { ConnectionSaveResult, ConnectionSnapshot } from '../connection/service.js'
import { ConnectionError, defaultConnectionConfig } from '../connection/types.js'
import { ConnectionStore } from '../connection/store.js'
import { ConnectionHost } from './connection-host.js'
import type { ConnectionHostServices } from './connection-host.js'
import { applyConnectionApproval } from './connection-approval.js'
import { workspaceDirectory } from './adapters/workspace-directory.js'
import type { WorkspaceDirectoryRegistry, WorkspaceLocation } from './adapters/workspace-directory.js'

interface DirectoryListing { path: string; home: string; crumbs: { name: string; path: string; hidden: boolean }[]; entries: { name: string; path: string; hidden: boolean }[]; truncated: boolean }
interface SettingsEnvironment {
  workspaces: false | (WorkspaceDirectoryRegistry & { list(): readonly (WorkspaceLocation & { title: string })[] })
  picker: false | { capability(): { kind: string; pick?(signal: AbortSignal): Promise<string | null>; list?(path?: string, signal?: AbortSignal): Promise<DirectoryListing> } }
}

export class SuperCodeConnection extends TypertRemoteService {
  private readonly directoryListeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  constructor(ctx: Context, private readonly current: () => ConnectionService | false,
    private readonly environment: SettingsEnvironment = { workspaces: false, picker: false }) {
    super(ctx, 'superCodeConnection')
    ctx.effect(() => () => { this.lifetime.abort() })
  }
  directoriesChanged(): void { for (const notify of this.directoryListeners) notify() }
  private service(): ConnectionService { const service = this.current(); if (!service) throw new ConnectionError('unavailable'); return service }
  @Remote
  readConfig(): ConnectionSnapshot { return this.current() ? this.service().read() : { configuration: structuredClone(defaultConnectionConfig), revision: 0, writable: false, state: 'error', error: 'unavailable', url: '' } }
  @Remote
  saveConfig(content: string, expected: string): Promise<ConnectionSaveResult> { return this.service().save(content, expected) }
  @Remote
  revealToken(): { token: string } { return this.service().reveal() }
  @Remote
  rotateToken(expected: string): Promise<ConnectionSaveResult> { return this.service().rotate(expected) }
  @Remote
  overview(): ReturnType<ConnectionService['overview']> { return this.current() ? this.service().overview() : { connections: [], sessions: [] } }
  @Remote
  disconnectClient(id: string): Promise<{ disconnected: true }> { return this.service().disconnect(id) }
  @Remote
  pendingDirectories(): ReturnType<ConnectionService['pendingDirectories']> { return this.current() ? this.service().pendingDirectories() : [] }
  @Remote({ mode: 'stream' })
  async *watchDirectories(signal: AbortSignal): AsyncGenerator<ReturnType<ConnectionService['pendingDirectories']>> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    let wake: () => void = () => {}
    const changed = (): void => { wake() }
    this.directoryListeners.add(changed)
    lifetime.addEventListener('abort', changed, { once: true })
    try {
      while (!lifetime.aborted) {
        // 先订阅再取快照；等待期间的变更合并为下一份最新状态。
        const update = new Promise<void>(resolve => { wake = resolve })
        yield this.pendingDirectories()
        await update
      }
    } finally { this.directoryListeners.delete(changed); lifetime.removeEventListener('abort', changed) }
  }
  @Remote
  resolveDirectory(id: string, decision: string): ReturnType<ConnectionService['resolveDirectory']> { return this.service().resolveDirectory(id, decision) }
  @Remote
  async directories(): Promise<{ items: { path: string; title: string; available: boolean; workspace: boolean }[]; picker: string; available: boolean }> {
    const registry = this.environment.workspaces
    const config = this.current() ? this.service().read().configuration : defaultConnectionConfig
    const configured = new Set([...config.knownDirectories, ...config.allowedDirectories])
    // Registry entities expose these fields through prototype getters.
    // Bound automatic discovery while preserving saved workspace metadata and availability.
    const workspaces = registry ? registry.list().flatMap((record, index) => {
      const path = workspaceDirectory(registry, record)
      return path && (index < 500 || configured.has(path)) ? [{ path, title: record.title, workspace: true }] : []
    }) : []
    const rows = [...workspaces,
      ...[...configured].map(path => ({ path, title: '', workspace: false }))]
    const items = await Promise.all(rows.map(async row => {
      try { const path = await realpath(row.path); return { path, title: row.title, workspace: row.workspace, available: (await stat(path)).isDirectory() } }
      catch { return { path: row.path, title: row.title, workspace: row.workspace, available: false } }
    }))
    return { items: items.filter((row, index) => items.findIndex(other => other.path === row.path) === index),
      picker: this.environment.picker ? this.environment.picker.capability().kind : 'unavailable', available: !!this.environment.workspaces }
  }
  @Remote
  async pickDirectory(signal: AbortSignal): Promise<{ kind: 'selected'; path: string } | { kind: 'cancelled' }> {
    const picker = this.environment.picker && this.environment.picker.capability()
    if (!picker || picker.kind !== 'native' || !picker.pick) throw new ConnectionError('picker-unavailable')
    const path = await picker.pick(signal)
    return path === null ? { kind: 'cancelled' } : { kind: 'selected', path }
  }
  @Remote
  async browseDirectory(path: string, signal: AbortSignal): Promise<DirectoryListing> {
    const picker = this.environment.picker && this.environment.picker.capability()
    if (!picker || picker.kind !== 'browse' || !picker.list) throw new ConnectionError('picker-unavailable')
    return picker.list(path || undefined, signal)
  }
}
export function applyConnection(ctx: Context): void {
  let service: ConnectionService | false = false
  const environment: SettingsEnvironment = { workspaces: false, picker: false }
  const remote = new SuperCodeConnection(ctx, () => service, environment)
  applyConnectionApproval(ctx, () => service)
  ctx.inject(['workspaceRegistry'], owner => {
    environment.workspaces = owner.get('workspaceRegistry')
    owner.effect(() => () => { environment.workspaces = false })
  })
  ctx.inject(['directoryPicker'], owner => {
    environment.picker = owner.get('directoryPicker')
    owner.effect(() => () => { environment.picker = false })
  })
  const profileServices = 'profileContext' in ctx ? ['profileContext'] : []
  ctx.inject([...profileServices, 'sessionController', 'agents', 'sessionQuery', 'subagents', 'superCodePresets'], async owner => {
    let disposed = false
    let startup: { connection: ConnectionService; initialized: Promise<void> } | false = false
    // Own teardown before profile discovery too: early hosts read it from disk.
    owner.effect(() => async (): Promise<void> => {
      disposed = true
      if (!startup) return
      const { connection, initialized } = startup
      try { await initialized } catch { return }
      if (service === connection) { service = false; remote.directoriesChanged() }
      await connection.close()
    })
    let directory: string
    try {
      if (profileServices.length) {
        const profile = owner.get('profileContext') as { patchPath: string }
        directory = dirname(profile.patchPath)
      } else {
        // Early hosts expose the profile only as the boot context base URL. Verify its manifest.
        const baseUrl = owner.root.baseUrl
        if (!baseUrl) throw new Error('Profile base URL unavailable')
        directory = fileURLToPath(baseUrl)
        const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
        if (!Array.isArray(manifest.dsh?.profile?.bundles)) throw new Error('Not a profile')
      }
    } catch { owner.logger.warn('Super Code connection requires a persistent host profile.'); return }
    if (disposed) return
    const host = new ConnectionHost({ presets: owner.get('superCodePresets'), controller: owner.get('sessionController'),
      workspaceRegistry: owner.get('workspaceRegistry'), agents: owner.get('agents'), query: owner.get('sessionQuery'),
      subagents: owner.get('subagents') } as ConnectionHostServices)
    const connection = new ConnectionService(new ConnectionStore(join(directory, 'super-code-connection')), host, () => remote.directoriesChanged())
    try {
      startup = { connection, initialized: connection.initialize() }
      await startup.initialized
      if (!disposed) { service = connection; remote.directoriesChanged() }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      owner.logger.warn(code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'ENOSYS'
        ? 'Super Code connection storage requires atomic hard links. Move the DSH profile to a local APFS, NTFS or ext4 filesystem. No endpoint was started.'
        : 'Super Code connection storage is unavailable or already owned by another host. No endpoint was started.')
    }
  })
}
