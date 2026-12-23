/** User-facing memory API. Workspace identity comes from the host. */
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { LongMemoryStore, currentMemoryBranch, memoryWorkspace, memoryGlobalNamespace, GLOBAL_PREFERENCES_TOPIC, memoryEntryToken } from '../long-memory.js'
import type { LongMemoryEntry, MemoryLibraryChange } from '../long-memory.js'
import { z } from 'zod'
import { PROJECT_RULES_TOPIC, isProjectRule } from '../core/project-rules.js'

export interface MemoryLibraryItem {
  topic: string; revision: number; id: string; summary: string; kind: LongMemoryEntry['kind']; projectRule?: boolean; paused?: boolean; branch?: string
}
export type MemoryLibraryDetail = { kind: 'missing' } | { kind: 'found'; entry: MemoryLibraryItem & {
  token: string; detail: string; source: { kind: 'user' | 'tool' | 'manual'; sessionId: string; eventSeq?: number }; sourceVersion?: string
} }

const scopeSchema = z.enum(['project', 'global'])
const sessionIdSchema = z.string().min(1).max(256)
const contentSchema = z.string().max(16000)
const saveInputSchema = z.object({ expected: z.string(), kind: z.enum(['constraint', 'fact', 'experience']),
  paused: z.boolean().optional(), branch: z.string().max(240).optional(), summary: z.string(), detail: z.string() }).strict()

export class MemoryLibraryReader {
  constructor(private readonly ctx: Context, private readonly store: LongMemoryStore) {}

  private async workspace(sessionId: string, scope: string): Promise<string> {
    scopeSchema.parse(scope)
    const id = SessionId(sessionIdSchema.parse(sessionId))
    const session = this.ctx.sessions.get(id)
    // Archived conversations need only trusted metadata, not replay or an Agent.
    const persistence = this.ctx.get('sessionPersistence') as { stat(id: string): Promise<{ header: { cwd?: string } } | undefined> } | undefined
    const header = session?.header ?? (await persistence?.stat(id))?.header
    if (!header) throw new Error('Select an existing conversation to view its memory')
    return scope === 'global' ? memoryGlobalNamespace() : memoryWorkspace({ header })
  }

  async list(sessionId: string, scope: string): Promise<{ items: MemoryLibraryItem[]; currentBranch?: string }> {
    const workspace = await this.workspace(sessionId, scope)
    const topics = this.store.topics(workspace).filter(row => scope !== 'global' || row.topic === GLOBAL_PREFERENCES_TOPIC)
    const currentBranch = scope === 'project' ? currentMemoryBranch(this.ctx.sessions.get(SessionId(sessionId))?.header.cwd) : undefined
    return { ...(currentBranch ? { currentBranch } : {}), items: topics.flatMap(({ topic }) => {
      const found = this.store.read(workspace, topic)
      if (found.kind === 'missing') return []
      return found.value.entries.map(entry => ({ topic, revision: found.value.revision, id: entry.id, summary: entry.summary, kind: entry.kind,
        ...(scope === 'project' && topic === PROJECT_RULES_TOPIC ? { projectRule: isProjectRule(entry), ...(entry.paused ? { paused: true } : {}), ...(entry.branch ? { branch: entry.branch } : {}) } : {}) }))
    }) }
  }

  async read(sessionId: string, scope: string, topic: string, id: string): Promise<MemoryLibraryDetail> {
    const workspace = await this.workspace(sessionId, scope)
    if (scope === 'global' && topic !== GLOBAL_PREFERENCES_TOPIC) throw new Error('Invalid global topic')
    const found = this.store.read(workspace, topic)
    if (found.kind === 'missing') return { kind: 'missing' }
    const entry = found.value.entries.find(item => item.id === id)
    if (!entry) return { kind: 'missing' }
    return { kind: 'found', entry: { topic, revision: found.value.revision, id, kind: entry.kind, summary: entry.summary,
      ...(entry.paused ? { paused: true } : {}), ...(entry.branch ? { branch: entry.branch } : {}),
      token: memoryEntryToken(entry), detail: entry.detail, ...(entry.sourceVersion ? { sourceVersion: entry.sourceVersion } : {}),
      source: { kind: entry.source.kind, sessionId: entry.source.sessionId, ...('eventSeq' in entry.source ? { eventSeq: entry.source.eventSeq } : {}) } } }
  }

  async save(sessionId: string, scope: string, topic: string, id: string, content: string): Promise<MemoryLibraryChange> {
    const workspace = await this.workspace(sessionId, scope)
    if (scope === 'global' && topic !== GLOBAL_PREFERENCES_TOPIC) throw new Error('Invalid global topic')
    const input = saveInputSchema.parse(JSON.parse(contentSchema.parse(content)))
    if (scope === 'global' && input.kind !== 'constraint') throw new Error('Global memory accepts only user preferences')
    const rule = scope === 'project' && topic === PROJECT_RULES_TOPIC
    const previous = rule && input.expected ? this.store.read(workspace, topic) : undefined
    const original = previous?.kind === 'found' ? previous.value.entries.find(item => item.id === id) : undefined
    const paused = input.paused ?? original?.paused
    const branch = input.branch ?? original?.branch
    if ((paused || branch) && !rule) throw new Error('Invalid rule scope')
    if (input.branch && input.branch !== original?.branch && input.branch !== currentMemoryBranch(this.ctx.sessions.get(SessionId(sessionId))?.header.cwd))
      return { kind: 'conflict' }
    return this.store.edit(workspace, topic, id, input.expected, { kind: 'save', entry: {
      id, kind: input.kind, summary: input.summary, detail: input.detail,
      ...(paused ? { paused: true } : {}), ...(branch ? { branch } : {}),
      source: original && isProjectRule(original) ? original.source : { kind: 'manual', sessionId },
    } })
  }

  async remove(sessionId: string, scope: string, topic: string, id: string, expected: string): Promise<MemoryLibraryChange> {
    const workspace = await this.workspace(sessionId, scope)
    if (scope === 'global' && topic !== GLOBAL_PREFERENCES_TOPIC) throw new Error('Invalid global topic')
    return this.store.edit(workspace, topic, id, expected, { kind: 'remove' })
  }
}

export class SuperCodeMemory extends TypertRemoteService {
  private readonly reader: MemoryLibraryReader
  constructor(ctx: Context, store: LongMemoryStore) {
    super(ctx, 'superCodeMemory')
    this.reader = new MemoryLibraryReader(ctx, store)
  }
  @Remote
  list(sessionId: string, scope: string): Promise<{ items: MemoryLibraryItem[]; currentBranch?: string }> { return this.reader.list(sessionId, scope) }
  @Remote
  saveEntry(sessionId: string, scope: string, topic: string, id: string, content: string): Promise<MemoryLibraryChange> { return this.reader.save(sessionId, scope, topic, id, content) }
  @Remote
  deleteEntry(sessionId: string, scope: string, topic: string, id: string, expected: string): Promise<MemoryLibraryChange> { return this.reader.remove(sessionId, scope, topic, id, expected) }
  @Remote
  read(sessionId: string, scope: string, topic: string, id: string): Promise<MemoryLibraryDetail> { return this.reader.read(sessionId, scope, topic, id) }
}
