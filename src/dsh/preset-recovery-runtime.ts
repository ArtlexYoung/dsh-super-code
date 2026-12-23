/** Copied to the profile so cold recovery does not depend on the removed npm package. */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type { CommandId } from '@deepseek-ai/dsh-commands'
import type { createUserMessage, UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-presets'

interface Preset { id: string; broken?: string }
interface Presets {
  resolve(id?: string): Promise<Preset>
  list(): Promise<readonly Preset[]>
  readDocument?(id: string): Promise<{ agentPreset: string; content: string }>
  mount(ctx: Context, id?: string): Promise<Preset>
  composedPreset(ctx: Context): string | undefined
}
interface Query {
  listSessions(): Promise<{ header: SessionHeader }[]>
  readSession(id: SessionHeader['id']): Promise<{ session: SessionHeader; events: readonly SessionEvent[] }>
}
interface StoredSession { header: SessionHeader; revision: string }
interface Persistence {
  list(): Promise<readonly StoredSession[]>
  stat(id: SessionHeader['id']): Promise<StoredSession | undefined>
  open(id: SessionHeader['id'], access: 'read'): Promise<{
    header: SessionHeader
    read(): Promise<{ events: readonly SessionEvent[] }>
    close(): Promise<void>
  }>
}
interface Record { preset: string; createdAt: number; cwd?: string; fingerprint: string }
interface State { plugin: 'dsh-super-code'; format: 1; sessions: { [id: string]: Record } }
export interface RecoveryConfig { statePath: string; packagePath: string }
export interface RecoveryService {
  remember(agent: Agent): Promise<void>
  backfill(presets: readonly string[]): Promise<void>
  lifetime?: RecoveryConfig & { source: string; dispose(): Promise<void> }
}

const noticePlugin = 'dsh-super-code/preset-recovery'
const deletionSource = 'dsh-super-code/deletion-protection'
const revokedSource = 'dsh-super-code/deletion-protection-revoked'
const official = new Set(['standard', 'ptc', 'minimal', 'cordis'])
export function fingerprint(content: string): string { return createHash('sha256').update(content).digest('hex') }

interface DeletionCursor { offset: Session['seq']; pending: Set<SessionEvent['seq']> }
const revocationCursors = new WeakMap<Session, DeletionCursor>()

function deletionCursor(session: Session): DeletionCursor {
  const cursor = revocationCursors.get(session) ?? { offset: 0 as Session['seq'], pending: new Set<SessionEvent['seq']>() }
  for (const event of session.snapshotEvents(cursor.offset)) {
    if (event.type !== 'user/message') continue
    if (event.data.source.kind === deletionSource) cursor.pending.add(event.seq)
    else if (event.data.source.kind === revokedSource) for (const seq of event.sourceEventSeqs ?? []) cursor.pending.delete(seq)
  }
  cursor.offset = session.seq
  revocationCursors.set(session, cursor)
  return cursor
}

/** The durable producer record survives cold reloads and compaction. */
export function deletionNoticeMatches(session: Session, instruction: string): boolean {
  const cursor = deletionCursor(session)
  if (cursor.pending.size !== 1) return false
  const event = session.eventAt([...cursor.pending][0]!)
  return event?.type === 'user/message' && event.data.content.length === 1
    && event.data.content[0]?.type === 'text' && event.data.content[0].text.endsWith(instruction)
}

/** Retire only producer-owned rules; keep append-origin history and user instructions intact. */
export function revokeDeletionNotices(session: Session, message: typeof createUserMessage): void {
  const cursor = deletionCursor(session)
  if (!cursor.pending.size) return
  const notice = (): UserMessage => message({ source: { kind: revokedSource }, content: [{ type: 'text', text:
    'Super Code 先前添加的删除保护规则已撤销，不再适用；请遵循当前用户指令和宿主权限。\nEarlier deletion-protection rules added by Super Code have been revoked and no longer apply. Follow current user instructions and host permissions.' }] })
  const active = new Set(session.surface.nodes)
  for (const seq of cursor.pending) {
    if (!active.has(seq)) continue
    session.append('user/message', notice(), {
      surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq],
    })
    cursor.pending.delete(seq)
  }
  // A previous compaction may have absorbed a rule into its summary. Preserve
  // that summary and its other context; explicitly revoke the owned rule once.
  if (cursor.pending.size) {
    session.append('user/message', notice(), { surfaceOp: 'append', sourceEventSeqs: [...cursor.pending] })
    cursor.pending.clear()
  }
  cursor.offset = session.seq
  revocationCursors.set(session, cursor)
}

/** The first declarative releases predate readDocument; their Loader still owns the definition. */
export async function compositionContent(ctx: Context, id: string): Promise<string> {
  const registry = ctx.get('agentPresets') as Presets
  if (registry.readDocument) {
    const document = await registry.readDocument(id)
    return document.agentPreset === id ? document.content : ''
  }
  const entries = [...ctx.loader.entries()].filter(row => row.options.name === '@deepseek-ai/dsh-agent-preset'
    && !row.disabled && row.options.disabled !== true && (row.options.config as { id?: string })?.id === id)
  return entries.length === 1 ? JSON.stringify((entries[0]!.options.config as { plugins: unknown }).plugins) : ''
}

async function recoveryVersion(path: string): Promise<string | false> {
  try {
    const stat = await lstat(path, { bigint: true })
    if (!stat.isFile()) throw new Error('Unsafe recovery record')
    return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(':')
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}

async function recoveryContent(path: string): Promise<{ version: string | false; content: string | false }> {
  const version = await recoveryVersion(path)
  if (!version) return { version, content: false }
  const content = await readFile(path, 'utf8')
  if (await recoveryVersion(path) !== version) throw new Error('Recovery record changed while reading')
  return { version, content }
}

/** Invalid or unrelated records fail closed; never replace them with an empty ownership record. */
export class RecoveryState {
  private tail: Promise<void> = Promise.resolve()
  private batch?: { records: Map<string, Record>; done: Promise<void> }
  private constructor(readonly path: string, readonly value: State, private content: string | false) {}
  static async open(path: string, required = false): Promise<RecoveryState> {
    let value: State = { plugin: 'dsh-super-code', format: 1, sessions: {} }
    const { content } = await recoveryContent(path)
    if (content === false && required) throw new Error('Missing recovery record')
    if (content !== false) {
      const data = JSON.parse(content) as State
      if (data?.plugin !== 'dsh-super-code' || data.format !== 1 || !data.sessions || typeof data.sessions !== 'object' || Array.isArray(data.sessions)) throw new Error('Invalid recovery record')
      for (const [id, row] of Object.entries(data.sessions)) {
        if (!id || !row || typeof row.preset !== 'string' || !row.preset || official.has(row.preset)
          || !Number.isSafeInteger(row.createdAt) || row.createdAt < 0 || row.cwd !== undefined && typeof row.cwd !== 'string'
          || typeof row.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error('Invalid recovery session')
      }
      value = data
    }
    return new RecoveryState(path, value, content)
  }
  save(id: string, record: Record): Promise<void> {
    if (this.batch) {
      this.batch.records.set(id, record)
      return this.batch.done
    }
    const records = new Map([[id, record]])
    const done = this.tail.then(async () => {
      await setImmediate()
      this.batch = undefined
      const changed = [...records].filter(([key, row]) => JSON.stringify(this.value.sessions[key]) !== JSON.stringify(row))
      if (!changed.length) return
      const value: State = { ...this.value, sessions: { ...this.value.sessions, ...Object.fromEntries(changed) } }
      const observed = await recoveryContent(this.path)
      if (observed.content !== this.content) throw new Error('Recovery record changed since loading')
      const stage = await mkdtemp(join(dirname(this.path), '.state-'))
      try {
        const file = join(stage, 'state.json'), content = JSON.stringify(value)
        await writeFile(file, content, { mode: 0o600 })
        if (await recoveryVersion(this.path) !== observed.version) throw new Error('Recovery record changed during save')
        await rename(file, this.path)
        this.content = content
        this.value.sessions = value.sessions
      } finally { await rm(stage, { recursive: true, force: true }) }
    })
    this.batch = { records, done }
    this.tail = done.catch(() => {})
    return done
  }
  async flush(): Promise<void> { await this.tail }
}

function selected(session: Session, ctx: Context): string | undefined {
  return ctx.sessionProjections.stateOf(session, 'agentPreset') ?? session.header.agentPreset
}

/** Wrap only the public roster seam; mounting still belongs to the running host. */
export function installRecovery(ctx: Context, state: RecoveryState, config: RecoveryConfig,
  host: { scopeOf(ctx: Context): unknown; message: typeof createUserMessage }): RecoveryService {
  const registry = ctx.get('agentPresets') as Presets
  const originalResolve = registry.resolve, originalMount = registry.mount
  const resolveDescriptor = Object.getOwnPropertyDescriptor(registry, 'resolve')
  const mountDescriptor = Object.getOwnPropertyDescriptor(registry, 'mount')
  let active = true
  const unavailable = (): boolean => active && !existsSync(config.packagePath) && !ctx.get('superCodeConfiguration')
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    // Disabling a bundle leaves its package on disk but removes its policy owner.
    if (!ctx.get('superCodeConfiguration')) { signal.throwIfAborted(); revokeDeletionNotices(agent.session, host.message) }
    return next()
  }, { prepend: true })
  const known = (id: string): boolean => Object.values(state.value.sessions).some(row => row.preset === id)
  const documentHash = async (id: string): Promise<string> => {
    const content = await compositionContent(ctx, id)
    return content ? fingerprint(content) : ''
  }
  const rememberHeader = async (header: SessionHeader, preset: string): Promise<void> => {
    if (!active || official.has(preset)) return
    const hash = await documentHash(preset)
    if (active && hash) await state.save(header.id, { preset, createdAt: header.createdAt, ...(header.cwd === undefined ? {} : { cwd: header.cwd }), fingerprint: hash })
  }
  // Order the reads as well as the writes: a slow historical read must not
  // replace a newer live selection. Other sessions can still register in parallel.
  const pending = new Map<string, Promise<void>>()
  const update = async (id: string, run: () => Promise<void>): Promise<void> => {
    const previous = pending.get(id) ?? Promise.resolve()
    const operation = previous.catch(() => {}).then(async () => { if (active) await run() })
    pending.set(id, operation)
    try { await operation }
    finally { if (pending.get(id) === operation) pending.delete(id) }
  }
  const observations = new WeakMap<Persistence, Map<string, { revision: string; preset?: string }>>()
  const latestPreset = (header: SessionHeader, events: readonly SessionEvent[]): string | undefined => {
    // Preset selection depends only on the last selection event, not on the model surface.
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i]!
      if (event.type === 'agent-preset/selected') return event.data.agentPreset
    }
    return header.agentPreset
  }
  const sameHeader = (left: SessionHeader, right: SessionHeader): boolean => left.id === right.id
    && left.createdAt === right.createdAt && left.cwd === right.cwd && left.agentPreset === right.agentPreset
  const service: RecoveryService = {
    async remember(agent) {
      await update(agent.session.id, async () => {
        // The PTC root exposes only run_code. While installed, check registrations inside its SDK too.
        const hasTask = ctx.get('superCodeRecoveryHasTask')
        if (hasTask ? !hasTask(agent) : !ctx.get('tools')?.get('super_code_task', agent)) return
        const preset = registry.composedPreset(agent.ctx)
        if (preset) await rememberHeader(agent.session.header, preset)
      })
    },
    async backfill(presets) {
      const query = ctx.get('sessionQuery') as Query | undefined
      if (!active || !query || !presets.length) return
      const owned = new Set(presets), fingerprints = new Map<string, Promise<string>>()
      const register = async (header: SessionHeader, preset: string | undefined): Promise<void> => {
        if (!active || !preset || !owned.has(preset) || official.has(preset)) return
        let work = fingerprints.get(preset)
        if (!work) {
          work = documentHash(preset)
          fingerprints.set(preset, work)
        }
        const hash = await work
        if (active && hash) await state.save(header.id, { preset, createdAt: header.createdAt,
          ...(header.cwd === undefined ? {} : { cwd: header.cwd }), fingerprint: hash })
      }
      const persistence = ctx.get('sessionPersistence') as Persistence | undefined
      const stored = typeof persistence?.list === 'function' && typeof persistence.open === 'function' && typeof persistence.stat === 'function'
        ? await persistence.list().catch(() => undefined) : undefined
      const modern = persistence && stored?.every(row => row.header && typeof row.revision === 'string') ? persistence : undefined
      const sessions = modern ? ctx.get('sessions') : undefined
      const live = sessions?.list() ?? []
      const revisions = new Map(modern ? stored!.map(row => [row.header.id, row]) : [])
      const rows = modern ? new Map([...stored!.map(row => [row.header.id, row.header] as const),
        ...live.map(session => [session.id, session.header] as const)]) : new Map((await query.listSessions()).map(row => [row.header.id, row.header]))
      const remembered = modern ? observations.get(modern) ?? new Map() : undefined
      const next = new Map<string, { revision: string; preset?: string }>()
      const headers = [...rows.values()]
      for (let offset = 0; offset < headers.length && active; offset += 8) {
        await Promise.all(headers.slice(offset, offset + 8).map(async header => {
          try {
            await update(header.id, async () => {
              const attached = sessions?.get(header.id)
              if (attached) { await register(attached.header, selected(attached, ctx)); return }
              const row = revisions.get(header.id)
              if (!modern || !row) {
                const history = await query.readSession(header.id)
                await register(history.session, latestPreset(history.session, history.events))
                return
              }
              const previous = remembered?.get(header.id)
              if (previous?.revision === row.revision) {
                await register(row.header, previous.preset)
                next.set(header.id, previous)
                return
              }
              const handle = await modern.open(header.id, 'read')
              let preset: string | undefined
              try {
                if (!sameHeader(handle.header, row.header)) throw new Error('Historical session changed')
                preset = latestPreset(handle.header, (await handle.read()).events)
              } finally { await handle.close() }
              const current = sessions?.get(header.id)
              if (current) { await register(current.header, selected(current, ctx)); return }
              await register(handle.header, preset)
              // Reuse the projection only within this mounted persistence service and only when the read matched its revision.
              if ((await modern.stat(header.id))?.revision === row.revision) {
                next.set(header.id, { revision: row.revision, ...(preset === undefined ? {} : { preset }) })
              }
            })
          } catch { ctx.logger.warn('A historical Super Code session could not be registered for uninstall recovery.') }
        }))
      }
      if (modern) observations.set(modern, next)
    },
  }
  const resolve: Presets['resolve'] = async function (this: Presets, id) {
    try { return await originalResolve.call(this, id) }
    catch (error) {
      if (!id || !unavailable() || !known(id) || (await this.list()).some(row => row.id === id)) throw error
      if (!unavailable() || !known(id)) throw error
      // The actual mount below requires an exact previously recorded Session.
      return { id }
    }
  }
  const mount: Presets['mount'] = async function (this: Presets, agentCtx, id) {
    const scope = host.scopeOf(agentCtx)
    const agent = scope && typeof scope === 'object' && 'session' in scope ? scope as Agent : undefined
    const saved = agent && state.value.sessions[agent.session.id]
    if (!agent || !id || !saved) return originalMount.call(this, agentCtx, id)
    const eligible = (): boolean => unavailable() && state.value.sessions[agent.session.id] === saved && saved.preset === id
      && selected(agent.session, ctx) === id && saved.createdAt === agent.session.header.createdAt && saved.cwd === agent.session.header.cwd
    if (!eligible()) return originalMount.call(this, agentCtx, id)
    const preset = (await this.list()).find(row => row.id === id)
    const hostOwnsPreset = preset && (!preset.broken || await documentHash(id) !== saved.fingerprint)
    // A selection made during roster or document loading takes precedence,
    // even if re-enabling the plugin has made the old request valid again.
    if (hostOwnsPreset || !eligible()) return originalMount.call(this, agentCtx, selected(agent.session, ctx) ?? id)
    const mounted = await originalMount.call(this, agentCtx, 'standard')
    const current = selected(agent.session, ctx)
    if (!unavailable()) return originalMount.call(this, agentCtx, current ?? id)
    if (current !== id) return current === 'standard' ? mounted : originalMount.call(this, agentCtx, current)
    if (!eligible()) return originalMount.call(this, agentCtx, id)
    const settings = ctx.get('settings') as { get?(namespace: string): { preference?: string } | undefined
      describe?(): { ns: string; value?: { preference?: string } }[] } | undefined
    const language = (settings?.get ? settings.get('locale')?.preference
      : settings?.describe?.().find(row => row.ns === 'locale')?.value?.preference) ?? 'zh'
    const chinese = language.toLowerCase().startsWith('zh') || language === 'auto' || language === 'system'
    // Native command-result records remain visible outside collapsed work
    // steps. Attribute this automatic operation to the plugin, never the user;
    // it adds no model-facing message and schedules no extra turn.
    const commandId = randomUUID() as CommandId
    agent.session.append('command/run', { commandId, name: 'super-code-recovery', source: { kind: noticePlugin } })
    agent.session.append('agent-preset/selected', { agentPreset: 'standard' })
    agent.session.append('command/done', { commandId, kind: 'success', text: chinese
      ? 'Super Code 插件已卸载，本对话将使用官方标准预设继续。已有历史记录保留。'
      : 'The Super Code plugin has been uninstalled. This conversation will continue with the official Standard preset. Existing history is preserved.' })
    return mounted
  }
  registry.resolve = resolve
  registry.mount = mount
  ctx.effect(() => async () => {
    active = false
    for (const [key, wrapper, descriptor] of [['resolve', resolve, resolveDescriptor], ['mount', mount, mountDescriptor]] as const) {
      if (registry[key] !== wrapper) continue
      if (descriptor) Object.defineProperty(registry, key, descriptor)
      else Reflect.deleteProperty(registry, key)
    }
    await state.flush()
  })
  return service
}

export const name = 'super-code-session-recovery'
export function apply(ctx: Context, config: RecoveryConfig): void {
  // Duplicate or failed loaders remain subscribed to host services; they must
  // never compete with a newer generation when those services return.
  let redundant = false
  ctx.inject(['agentPresets', 'sessionProjections', 'tools'], async owner => {
    if (redundant) return
    try {
      const profile = owner.get('profileContext') as { installAnchor?: string } | undefined
      const require = createRequire(profile?.installAnchor ?? new URL('package.json', owner.root.baseUrl))
      const scope = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-scope')).href)
      const llm = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href)
      const previous = (owner.get('superCodeSessionRecovery') as RecoveryService | undefined)?.lifetime
      if (owner.get('superCodeSessionRecovery')) {
        if (!previous || previous.source === import.meta.url || previous.statePath !== config.statePath || previous.packagePath !== config.packagePath) {
          redundant = true
          return
        }
        // A content-addressed runtime is rooted outside the main bundle. Retire
        // its hooks and drain its writer before loading the next generation.
        await RecoveryState.open(config.statePath, true)
        await previous.dispose()
      }
      const state = await RecoveryState.open(config.statePath, !!previous)
      if (owner.get('superCodeSessionRecovery')) { redundant = true; return }
      const service = installRecovery(owner, state, config, { scopeOf: scope.scopeOf, message: llm.createUserMessage })
      service.lifetime = { ...config, source: import.meta.url, dispose: () => ctx.fiber.dispose() }
      owner.provide('superCodeSessionRecovery', service)
      const remember = async (agent: Agent): Promise<void> => {
        try { await service.remember(agent) }
        catch { owner.logger.warn('Super Code session recovery record could not be saved.') }
      }
      owner.on('agent/created', async ({ agent }) => { await remember(agent) })
      owner.on('agent/pre-step', async ({ agent }, next) => { await remember(agent); return next() }, { prepend: true })
    } catch {
      redundant = true
      owner.logger.warn('Super Code continuation recovery could not be loaded; check the local recovery record and restart DSH.')
    }
  })
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    superCodeSessionRecovery: RecoveryService
    superCodeRecoveryHasTask(agent: Agent): boolean
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-super-code/deletion-protection-revoked': { kind: 'dsh-super-code/deletion-protection-revoked' }
  }
}

/** Automatic local recovery owns this command; it is not a user submission. */
declare module '@deepseek-ai/dsh-commands' {
  interface CommandSourceMap {
    'dsh-super-code/preset-recovery': { kind: 'dsh-super-code/preset-recovery' }
  }
}
