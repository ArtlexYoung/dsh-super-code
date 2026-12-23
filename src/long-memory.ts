/** Small, host-home memory shared by sessions in one project or globally. */
import { createHash } from 'node:crypto'
import { realpathSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { DomainTableSpec, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { isProjectRule, PROJECT_RULES_TOPIC, PROJECT_SUMMARY_LIMIT } from './core/project-rules.js'
import type { TaskMemory } from './core/task-memory.js'

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/)
const summary = z.string().trim().min(1).refine(value => value.length <= 30 || value.length <= 60 && Array.from(value).length <= 30, 'Summary exceeds 30 characters')
export interface LongMemoryEntry {
  paused?: boolean; branch?: string
  id: string; kind: 'constraint' | 'fact' | 'experience'; summary: string; detail: string
  source: { sessionId: string; eventSeq: number; kind: 'user'; quote: string }
    | { sessionId: string; eventSeq: number; kind: 'tool'; callSeq: number }
    | { sessionId: string; kind: 'manual' }
  sourceVersion?: string
}
export const longMemoryEntrySchema: z.ZodType<LongMemoryEntry> = z.object({
  paused: z.boolean().optional(), branch: z.string().min(1).max(240).optional(),
  id, kind: z.enum(['constraint', 'fact', 'experience']), summary,
  detail: z.string().trim().min(1).max(1000),
  source: z.discriminatedUnion('kind', [
    z.object({ sessionId: z.string().min(1), eventSeq: z.number().int().nonnegative(), kind: z.literal('user'), quote: z.string().min(1).max(4000) }).strict(),
    z.object({ sessionId: z.string().min(1), eventSeq: z.number().int().nonnegative(), kind: z.literal('tool'), callSeq: z.number().int().nonnegative() }).strict(),
    z.object({ sessionId: z.string().min(1), kind: z.literal('manual') }).strict(),
  ]),
  sourceVersion: z.string().min(1).max(4000).optional(),
}).strict().superRefine((entry, ctx) => {
  if ((entry.paused !== undefined || entry.branch !== undefined) && !isProjectRule(entry))
    ctx.addIssue({ code: 'custom', message: 'Only manual project rules support delivery options' })
  if (entry.source.kind === 'manual') {
    if (entry.sourceVersion !== undefined) ctx.addIssue({ code: 'custom', message: 'Manual memory has no code version' })
    return
  }
  if (entry.kind === 'constraint' && entry.source.kind !== 'user') ctx.addIssue({ code: 'custom', message: 'A constraint requires a user source' })
  if (entry.kind !== 'constraint' && (entry.source.kind !== 'tool' || !entry.sourceVersion)) {
    ctx.addIssue({ code: 'custom', message: 'A fact or experience requires a tool source and version' })
  }
})

export interface LongMemoryTopic { workspace: string; topic: string; revision: number; entries: LongMemoryEntry[] }
export type LongMemoryRead = { kind: 'found'; value: LongMemoryTopic } | { kind: 'missing' }
export const longMemoryTopicSchema: z.ZodType<LongMemoryTopic> = z.object({
  workspace: z.string().length(64), topic: id, revision: z.number().int().positive(),
  entries: z.array(longMemoryEntrySchema).max(20),
}).strict()
type StoredLongMemoryTopic = LongMemoryTopic | { readonly corrupt: true }
// The host opens the entire table at once. Keep decoded but invalid records
// identifiable by key so a single broken topic cannot hide healthy topics.
const storedLongMemoryTopicSchema = z.unknown().transform((raw): StoredLongMemoryTopic => {
  const parsed = longMemoryTopicSchema.safeParse(raw)
  return parsed.success ? parsed.data : { corrupt: true }
})
const additionsSchema = z.array(longMemoryEntrySchema).min(1).max(8)
const entryTokenSchema = z.string().regex(/^(?:[a-f0-9]{64})?$/)

/** One atomic record per topic; workspaces and profiles remain separate. */
export const longMemoryDomainSpec: { readonly name: string; readonly version: number; readonly layout: 'per-record';
  readonly tables: { readonly topics: DomainTableSpec<string, StoredLongMemoryTopic> } } = defineDomain({
  name: 'super_code_memory', version: 1, layout: 'per-record',
  tables: { topics: domainTable<string, StoredLongMemoryTopic>(storedLongMemoryTopicSchema) },
})

/** Canonical identity of the session's current workspace, never a tool-supplied path. */
export function memoryWorkspace(session: { readonly header: { readonly cwd?: string } }): string {
  if (session.header.cwd === undefined) throw new Error('Long memory requires a session workspace')
  return createHash('sha256').update(realpathSync.native(session.header.cwd)).digest('hex')
}

/**
 * Global memory is isolated by the host's configured storage root. The
 * standard Harness bundle puts that root under DSH_HOME/storages; a constant
 * namespace here shares preferences across projects and profiles using it.
 */
export const GLOBAL_MEMORY_NAMESPACE: string = createHash('sha256').update('dsh-super-code/global/v1').digest('hex')
export const GLOBAL_PREFERENCES_TOPIC = 'preferences'

export function memoryGlobalNamespace(): string { return GLOBAL_MEMORY_NAMESPACE }

function recordKey(workspace: string, topic: string): string {
  return createHash('sha256').update(`${workspace}\0${topic}`).digest('hex')
}

/** Opaque current-content check; never stores a prior entry or a version history. */
export function memoryEntryToken(entry: LongMemoryEntry): string {
  return createHash('sha256').update(JSON.stringify(entry)).digest('hex')
}
export type MemoryLibraryChange = { kind: 'saved'; entry: LongMemoryEntry } | { kind: 'removed' | 'conflict' | 'missing' | 'full' }

/** A single host-owned writer serializes topic creation and revision checks. */
export class LongMemoryStore {
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly table: Pick<KvTable<string, StoredLongMemoryTopic>, 'entries' | 'get' | 'put'>) {}

  private full(workspace: string): boolean {
    let count = 0
    for (const [, value] of this.table.entries()) {
      if (!('corrupt' in value) && value.workspace === workspace && value.entries.length && ++count >= 200) return true
    }
    return false
  }

  topics(workspace: string): { topic: string; revision: number; count: number }[] {
    return [...this.table.entries()].flatMap(([, value]) => {
      if ('corrupt' in value || value.workspace !== workspace) return []
      return [{ topic: value.topic, revision: value.revision, count: value.entries.length }]
    })
      .sort((a, b) => a.topic.localeCompare(b.topic))
  }

  read(workspace: string, topic: string): LongMemoryRead {
    id.parse(topic)
    const record = this.table.get(recordKey(workspace, topic))
    if (record && 'corrupt' in record) throw new Error(`Stored long memory topic ${topic} is damaged. Restore it from a backup before editing.`)
    return record?.workspace === workspace && record.topic === topic ? { kind: 'found', value: record } : { kind: 'missing' }
  }

  private mutate<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const operation = this.tail.catch(() => {}).then(() => {
      // A tool can be cancelled while waiting behind another topic's write.
      signal?.throwIfAborted()
      return run()
    })
    this.tail = operation
    return operation
  }

  remember(workspace: string, topic: string, expectedRevision: number, entries: LongMemoryEntry[], signal?: AbortSignal): Promise<LongMemoryTopic> {
    id.parse(topic)
    const additions = additionsSchema.parse(entries)
    if (new Set(additions.map(entry => entry.id)).size !== additions.length) throw new Error('Duplicate memory ids in one update')
    return this.mutate(async () => {
      const found = this.read(workspace, topic)
      const current = found.kind === 'found' ? found.value : undefined
      if ((current?.revision ?? 0) !== expectedRevision) throw new Error(`Stale topic ${topic}; read revision ${current?.revision ?? 0}`)
      // Empty records retain revision checks but do not consume a live topic slot.
      if (!current?.entries.length && this.full(workspace)) throw new Error('Workspace memory is full')
      const updated = new Map(current?.entries.map(entry => [entry.id, entry]) ?? [])
      for (const entry of additions) updated.set(entry.id, entry)
      const value = longMemoryTopicSchema.parse({ workspace, topic, revision: expectedRevision + 1, entries: [...updated.values()] })
      await this.table.put(recordKey(workspace, topic), value)
      return value
    }, signal)
  }

  /** UI changes share the Agent writer queue and compare only the affected entry. */
  edit(workspace: string, topic: string, entryId: string, expected: string, change: { kind: 'save'; entry: LongMemoryEntry } | { kind: 'remove' }): Promise<MemoryLibraryChange> {
    id.parse(topic); id.parse(entryId)
    entryTokenSchema.parse(expected)
    const replacement = change.kind === 'save' ? longMemoryEntrySchema.parse(change.entry) : undefined
    if (replacement && replacement.id !== entryId) throw new Error('Memory identity cannot change during editing')
    return this.mutate(async () => {
      const found = this.read(workspace, topic)
      const current = found.kind === 'found' ? found.value : undefined
      const entry = current?.entries.find(item => item.id === entryId)
      if (expected && !entry) return { kind: 'missing' }
      if (entry ? memoryEntryToken(entry) !== expected : expected !== '') return { kind: 'conflict' }
      if (change.kind === 'remove' && !entry) return { kind: 'missing' }
      if (replacement && ((!current?.entries.length && this.full(workspace)) || (!entry && (current?.entries.length ?? 0) >= 20))) return { kind: 'full' }
      const entries = new Map(current?.entries.map(item => [item.id, item]) ?? [])
      if (replacement) entries.set(entryId, replacement); else entries.delete(entryId)
      const value = longMemoryTopicSchema.parse({ workspace, topic, revision: (current?.revision ?? 0) + 1, entries: [...entries.values()] })
      await this.table.put(recordKey(workspace, topic), value)
      return replacement ? { kind: 'saved', entry: replacement } : { kind: 'removed' }
    })
  }

  forget(workspace: string, topic: string, expectedRevision: number, entryId: string, signal?: AbortSignal): Promise<LongMemoryTopic> {
    id.parse(entryId)
    return this.mutate(async () => {
      const found = this.read(workspace, topic)
      if (found.kind === 'missing' || found.value.revision !== expectedRevision) throw new Error(`Stale or missing topic ${topic}`)
      const current = found.value
      if (!current.entries.some(entry => entry.id === entryId)) throw new Error(`Unknown memory ${entryId}`)
      const value = longMemoryTopicSchema.parse({ ...current, revision: current.revision + 1,
        entries: current.entries.filter(entry => entry.id !== entryId) })
      await this.table.put(recordKey(workspace, topic), value)
      return value
    }, signal)
  }
}

function overview(topic: LongMemoryTopic, limit: number, currentVersion?: string) {
  const relevant = topic.entries.filter(entry => entry.source.kind !== 'tool' || currentVersion === undefined || entry.sourceVersion === currentVersion)
  const entries = relevant.slice(-limit).map(({ id, kind, summary, sourceVersion }) => ({ id, kind, summary,
    ...(sourceVersion ? { sourceVersion } : {}) }))
  const global = topic.workspace === GLOBAL_MEMORY_NAMESPACE
  return { topic: topic.topic, revision: topic.revision, entries,
    omitted: relevant.length - entries.length, staleFacts: topic.entries.length - relevant.length,
    details: { tool: 'super_code_memory', action: 'read', scope: global ? 'global' : 'project', ...(global ? {} : { topic: topic.topic }) } }
}

// Never trim a user's selected rules to make room for an optional task summary.
function boundedContext(main: ReturnType<typeof overview>, maxBytes: number, taskTopic?: ReturnType<typeof overview>): string {
  for (;;) {
    const value = JSON.stringify({ ...main, taskTopic: taskTopic?.entries.length ? taskTopic : undefined,
      basis: 'historical; manual entries are user-maintained; tool source pairs checked at write time, summaries not semantically verified; verify mutable facts; no permission granted',
    }).replace(/\{\{/g, '\\u007b\\u007b')
    if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value
    const trim = taskTopic?.entries.length ? taskTopic : main
    if (!trim.entries.length) throw new Error('Long-memory context exceeds its budget')
    trim.entries.shift()
    trim.omitted++
  }
}

export function longMemoryContext(topic: LongMemoryTopic | undefined, maxBytes = 2048, currentVersion?: string): string {
  return topic ? boundedContext(overview(topic, topic.workspace === GLOBAL_MEMORY_NAMESPACE ? 4 : PROJECT_SUMMARY_LIMIT, currentVersion), maxBytes) : ''
}

/** A rule and a task entry can share an id. Each topic keeps its own revision and read arguments. */
export function currentMemoryBranch(cwd?: string): string | undefined {
  if (!cwd) return
  try {
    const git = join(cwd, '.git'), path = join(git, 'HEAD')
    if (!lstatSync(git).isDirectory()) return
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 1024) return
    return /^ref: refs\/heads\/([^\s\x00-\x1f]{1,240})\r?\n?$/.exec(readFileSync(path, 'utf8'))?.[1]
  } catch { return undefined }
}

export function projectMemoryContext(store: LongMemoryStore, workspace: string, task?: Pick<TaskMemory, 'topic' | 'sourceVersion' | 'status'>, cwd?: string): string {
  const found = store.read(workspace, PROJECT_RULES_TOPIC)
  const branch = found.kind === 'found' && found.value.entries.some(item => item.branch) ? currentMemoryBranch(cwd) : undefined
  const rules = found.kind === 'found' ? { ...found.value, entries: found.value.entries.filter(entry =>
    isProjectRule(entry) && !entry.paused && (!entry.branch || entry.branch === branch)) } : undefined
  const topic = task?.status === 'active' ? task.topic : undefined
  if (!topic || topic === PROJECT_RULES_TOPIC || (rules && rules.entries.length >= PROJECT_SUMMARY_LIMIT))
    return rules?.entries.length ? longMemoryContext(rules) : ''
  const focused = store.read(workspace, topic)
  if (!rules?.entries.length) return focused.kind === 'found' ? longMemoryContext(focused.value, 2048, task?.sourceVersion) : ''
  const extra = focused.kind === 'found' ? overview(focused.value, PROJECT_SUMMARY_LIMIT - rules.entries.length, task?.sourceVersion) : undefined
  return boundedContext(overview(rules, PROJECT_SUMMARY_LIMIT), 2048, extra)
}
