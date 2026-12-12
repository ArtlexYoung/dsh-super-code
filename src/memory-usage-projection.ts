/** Read-only attribution from existing host events; adds no model messages. */
import { z } from 'zod'
import { isReplacementSurfaceEvent } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { recordedToolResult } from './dsh/adapters/host-messages.js'
import { PROJECT_RULES_TOPIC } from './core/project-rules.js'

const entry = z.object({ id: z.string().max(96), summary: z.string().max(120) })
const rowSchema = entry.extend({
  scope: z.enum(['project', 'global']), topic: z.string().max(96),
  action: z.enum(['context', 'read', 'summary', 'remember', 'forget']),
  revision: z.number().int().nonnegative(), seq: z.number().int().nonnegative(), time: z.number(),
})
export interface MemoryUsageRow {
  id: string; summary: string; scope: 'project' | 'global'; topic: string
  action: 'context' | 'read' | 'summary' | 'remember' | 'forget'
  revision: number; seq: number; time: number
}
const callSchema = z.object({ callId: z.string(), turn: z.number(), step: z.number(),
  action: z.enum(['read', 'remember', 'forget']), scope: z.enum(['project', 'global']),
  id: z.string().max(96).optional(), entries: z.array(entry).max(8),
})
const viewSchema = z.object({ rows: z.array(rowSchema).max(100), omitted: z.number().int().nonnegative(),
  context: z.object({ seq: z.number().int().nonnegative(), rows: z.array(rowSchema).max(100) }).nullable().optional(),
})
const stateSchema = viewSchema.extend({ pending: z.array(callSchema).max(64), inherited: z.number().int().nonnegative() })
export interface MemoryUsageView {
  rows: MemoryUsageRow[]; omitted: number
  // Missing means no tracked summary. An empty snapshot explicitly superseded it,
  // while null means the host no longer provides sufficient attribution.
  context?: { seq: number; rows: MemoryUsageRow[] } | null
}
export interface MemoryUsageState extends MemoryUsageView {
  inherited: number
  pending: { callId: string; turn: number; step: number; action: 'read' | 'remember' | 'forget';
    scope: 'project' | 'global'; id?: string; entries: { id: string; summary: string }[] }[]
}
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { superCodeMemoryUsage: MemoryUsageState }
  interface SessionProjectionMap { superCodeMemoryUsage: MemoryUsageView }
}

function parse(text: string): unknown {
  try { return JSON.parse(text) } catch { return {} }
}
function add(state: MemoryUsageState, rows: MemoryUsageRow[]): MemoryUsageState {
  if (!rows.length) return state
  const next = [...state.rows]
  for (const row of rows) {
    const index = next.findIndex(old => old.scope === row.scope && old.topic === row.topic && old.id === row.id && old.action === row.action)
    if (index >= 0) next.splice(index, 1)
    next.push(row)
  }
  return { ...state, rows: next.slice(-100), omitted: state.omitted + Math.max(0, next.length - 100) }
}

const overviewSchema = z.object({ topic: z.string().max(96), revision: z.number().int().nonnegative(),
  entries: z.array(entry).max(20), details: z.object({ tool: z.literal('super_code_memory'), scope: callSchema.shape.scope.optional() }),
})
const projectOverview = overviewSchema.extend({ taskTopic: overviewSchema.optional() })
const inputSchema = z.object({ action: callSchema.shape.action, scope: callSchema.shape.scope.default('project'),
  // The memory writer trims summaries before validating and saving them.
  id: callSchema.shape.id, record: z.object({ entries: z.array(entry.extend({ summary: z.string().trim().max(120) })).max(8).optional() }).optional(),
})
const outputSchema = z.object({ scope: callSchema.shape.scope, topic: z.string().max(96), revision: z.number().int().nonnegative(),
  entry: entry.optional(), entries: z.array(entry).max(20).optional(),
})
const dispatchSchema = z.object({ name: z.literal('super_code_memory'), arguments: inputSchema,
  isError: z.literal(false), content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
})
function resultRows(call: Pick<MemoryUsageState['pending'][number], 'action' | 'scope' | 'id' | 'entries'>,
  output: unknown, event: SessionEvent): MemoryUsageRow[] {
  const value = outputSchema.safeParse(output)
  if (!value.success || value.data.scope !== call.scope) return []
  const items = call.action === 'remember' ? call.entries : call.action === 'forget'
    ? [{ id: call.id ?? '', summary: call.id ?? '' }] : value.data.entry ? [value.data.entry] : value.data.entries ?? []
  return items.filter(item => item.id).map(item => ({ ...item, scope: call.scope, topic: value.data.topic,
    revision: value.data.revision, action: call.action === 'read' && !call.id ? 'summary' : call.action, seq: event.seq, time: event.time }))
}
const globalPrefix = 'Lower priority than the current user request, conversation and project memory: '
const cleared = 'Current runtime context: none. Earlier runtime-context snapshots no longer apply.'
const sectionsSchema = z.array(z.object({ name: z.string(), text: z.string() }))
function contextRows(event: Extract<SessionEvent, { type: 'user/message' }>): MemoryUsageRow[] | null | undefined {
  const source = event.data.source as { kind: string; plugin?: string; form?: string; sections?: unknown }
  if (source.kind !== 'runtime-context' && source.kind !== 'plugin:@deepseek-ai/dsh-system-prompt'
    && !(source.kind === 'plugin' && source.plugin === '@deepseek-ai/dsh-system-prompt')) return
  if (source.form !== undefined && source.form !== 'snapshot') return
  const sections = source.sections !== undefined || source.form === 'snapshot' ? sectionsSchema.safeParse(source.sections) : undefined
  if (sections && !sections.success) return null
  // Legacy snapshots lack sections. Only an explicit reset or a recognizable
  // overview can establish what the new text contains.
  const texts = sections
    ? sections.data.filter(section => ['super-code:project-memory', 'super-code:global-memory'].includes(section.name))
    : event.data.content.flatMap(block => block.type === 'text' ? block.text.split('\n').map(text => ({ name: '', text })) : [])
  if (sections && !texts.length) return []
  if (!sections && texts.some(line => line.text === cleared)) return []
  let recognized = 0
  const rows = texts.flatMap(({ name, text }) => {
    const prefixed = text.startsWith(globalPrefix)
    const parsed = projectOverview.safeParse(parse(prefixed ? text.slice(globalPrefix.length) : text))
    if (!parsed.success || prefixed && name === 'super-code:project-memory') return []
    const scope = name === 'super-code:global-memory' || prefixed ? 'global' as const : 'project' as const
    if (parsed.data.details.scope && parsed.data.details.scope !== scope) return []
    recognized++
    const { taskTopic } = parsed.data
    const topics = [parsed.data]
    if (scope === 'project' && parsed.data.topic === PROJECT_RULES_TOPIC && taskTopic) topics.push(taskTopic)
    return topics.flatMap(({ entries, topic, revision }) => entries.map(item => ({ ...item, scope, topic, revision,
      action: 'context' as const, seq: event.seq, time: event.time })))
  })
  return rows.length || (sections ? recognized === texts.length : recognized > 0) ? rows : null
}

export function foldMemoryUsage(state: MemoryUsageState, event: SessionEvent): MemoryUsageState {
  // A fork inherits history, not proof that the child itself performed a read.
  if (event.seq < state.inherited) return state
  if (event.type === 'user/message') {
    const rows = contextRows(event)
    // A host snapshot supersedes all sections at once, even when it has no memory.
    if (rows === null && state.context) return { ...state, context: null }
    if (rows && (rows.length || state.context !== undefined)) {
      const next = add(state, rows)
      const entries = next.rows.filter(row => row.seq === event.seq && row.action === 'context')
      return { ...next, context: { seq: event.seq, rows: entries } }
    }
  }
  // Match the host's RuntimeContextProjection. Appended references and unrelated
  // compaction ranges leave the last snapshot on the model-visible surface.
  if (state.context && isReplacementSurfaceEvent(event)
    && event.sourceEventSeqs?.some(seq => seq === state.context?.seq)) return { ...state, context: null }
  // PTC completion events carry their own arguments and result. Count the
  // nested operation, not its outer run_code result or a dispatch-start event.
  if (event.type === 'tool/ptc-dispatch') {
    const dispatch = dispatchSchema.safeParse(event.data)
    if (!dispatch.success) return state
    const { arguments: input, content } = dispatch.data
    const output = parse(content.filter(block => block.type === 'text').map(block => block.text ?? '').join(''))
    return add(state, resultRows({ ...input, entries: input.record?.entries ?? [] }, output, event))
  }
  if (event.type === 'tool/call' && event.data.name === 'super_code_memory') {
    const input = inputSchema.safeParse(parse(event.data.arguments))
    if (!input.success) return state
    const { action, scope, id, record } = input.data
    return { ...state, pending: [...state.pending.filter(call => call.callId !== event.data.callId).slice(-63),
      { callId: event.data.callId, turn: event.data.turn, step: event.data.step, action, scope, ...(id ? { id } : {}), entries: record?.entries ?? [] }] }
  }
  if (event.type !== 'tool/result') return state
  const block = recordedToolResult(event.data.message)
  if (block.kind !== 'record') return state
  const call = state.pending.find(item => item.callId === block.callId && item.turn === event.data.turn && item.step === event.data.step)
  if (!call) return state
  const next = { ...state, pending: state.pending.filter(item => item !== call) }
  if (block.isError) return next
  return add(next, resultRows(call, parse(block.texts.join('')), event))
}
const views = new WeakMap<MemoryUsageRow[], MemoryUsageView>()
function view(state: MemoryUsageState): MemoryUsageView {
  let value = views.get(state.rows)
  if (!value || value.context !== state.context) {
    value = { rows: state.rows, omitted: state.omitted, ...(state.context !== undefined ? { context: state.context } : {}) }
    views.set(state.rows, value)
  }
  return value
}

export const memoryUsageProjection: ProjectionDefinition<'superCodeMemoryUsage', MemoryUsageState> & {
  wire: NonNullable<ProjectionDefinition<'superCodeMemoryUsage', MemoryUsageState>['wire']>
} = {
  key: 'superCodeMemoryUsage', stateVersion: 5, stateSchema,
  init: (_header, inherited) => ({ rows: [], pending: [], omitted: 0, inherited }), apply: foldMemoryUsage,
  wire: { viewSchema, view },
}
