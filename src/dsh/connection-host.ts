/** Structural adapter over public host services, shared by supported v3/v4 journals. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { ConnectionError } from '../connection/types.js'
import type { DelegationHost, HostObservation, ModelSelection, ObservationDetails, HistoryCursor, HistoryPage } from '../connection/types.js'
import type { PresetInstallationStatus } from './preset-installation.js'
import { connectionHistoryPage, publicMessageText } from './connection-history.js'
import { workspaceDirectory } from './adapters/workspace-directory.js'
import type { WorkspaceDirectoryRegistry, WorkspaceLocation } from './adapters/workspace-directory.js'

interface HostAgent { status: string; cancel(cause: { kind: 'user' }, options: { keepInbox: boolean }): void }
interface SessionCut extends Disposable { events: readonly SessionEvent[]; inheritedEventCount: number }
interface Descendant { id: string; parentId: string; kind: string; mode?: string; activity?: string }
export interface ConnectionHostServices {
  presets: { status(): Promise<PresetInstallationStatus> }
  controller: {
    create(request: { sessionId: string; cwd?: string; workspaceId?: string; agentPreset: string }): Promise<{ sessionId: string; agentPreset?: string }>
    rename?(request: { sessionId: string; title: string }): Promise<{ title: string; seq: number }>
    prompt(request: { sessionId: string; requestId: string; mode: 'queue'; content: { type: 'text'; text: string }[] }, signal: AbortSignal): Promise<unknown>
    modelCatalog?(): Promise<unknown>
    selectModel?(request: { sessionId: string; provider: string; model: string; reasoningEffort?: string }): Promise<{ selected: ModelSelection }>
  }
  workspaceRegistry?: WorkspaceDirectoryRegistry & {
    list(): readonly (WorkspaceLocation & { id: string })[]
    create?(path: string, title?: string): Promise<WorkspaceLocation & { id: string }>
  }
  agents: { get(id: string): HostAgent | undefined }
  query: { observeSession(id: string, options: { projectionMode: 'none'; signal: AbortSignal }): Promise<SessionCut> }
  subagents: { listDescendants(id: string, signal?: AbortSignal): Promise<Descendant[]>;
    interrupt(id: string, authority: { kind: 'user'; parentSessionId: string }): Promise<unknown> }
}
interface SessionFacts { status: HostObservation['status']; output: string; observation: ObservationDetails }
interface ObservedFacts extends SessionFacts { requestAt: number; endedAt: number; latestRequestId: string }
function record(value: unknown): Record<string, any> { return value && typeof value === 'object' ? value as Record<string, any> : {} }
/** Own events only; idle without a settled, admitted request is not a completed task. */
function scanSessionFacts(events: readonly SessionEvent[], agentStatus: string, requestId: string, cancelling = false, start = 0): ObservedFacts {
  let admitted = requestId === '', requestSeq = -1, endSeq = -1, reason = '', output = '', outputTruncated = false, errorCode = ''
  let lastEventSeq = -1, lastEventType = '', requestClosed = false
  let requestAt = 0, endedAt = 0, latestRequestId = ''
  const approvals = new Set<string>(), external = new Set<string>()
  for (let index = start; index < events.length; index++) {
    const event = events[index]!
    const data = record(event.data), type: string = event.type
    // Whole-session timing and request admission still include later turns,
    // while the requested turn's output and outcome remain fixed below.
    if (type === 'user/message' && typeof data.source?.rpcId === 'string') latestRequestId = data.source.rpcId
    if (type === 'user/message' && data.source?.rpcId === requestId) requestAt = event.time
    if (type === 'turn/end') endedAt = event.time
    // Keep live-work safety across the session, but attribute results to one admitted turn.
    if (type === 'subagent/start' && data.runId) external.add(data.runId)
    if (type === 'subagent/end') external.delete(data.runId)
    if (requestId && admitted && (endSeq > requestSeq || type === 'turn/start')) requestClosed = true
    if (requestClosed) continue
    if (type === 'user/message' && data.source?.rpcId === requestId) { admitted = true; requestSeq = event.seq; output = ''; outputTruncated = false; errorCode = '' }
    if (!admitted) continue
    if (['user/message', 'assistant/message', 'tool/call', 'tool/result', 'tool/ptc-dispatch-start', 'tool/ptc-dispatch', 'step/start', 'turn/end', 'approval/asked', 'approval/decided', 'llm/retry'].includes(type)) {
      lastEventSeq = event.seq; lastEventType = type
    }
    if (type === 'turn/start') { reason = ''; errorCode = ''; approvals.clear() }
    if (type === 'turn/end') { endSeq = event.seq; reason = data.reason?.kind ?? ''; errorCode = typeof data.reason?.error?.code === 'string' ? data.reason.error.code.slice(0, 128) : ''; approvals.clear() }
    if (type === 'approval/asked' && typeof data.id === 'string') approvals.add(data.id)
    if (type === 'approval/decided') approvals.delete(data.id)
    if (type === 'assistant/message' && event.seq > requestSeq) {
      const text = publicMessageText(data.message?.content ?? data.content)
      if (text) {
        let start = Math.max(0, text.length - 12000)
        if (start > 0 && /[\uDC00-\uDFFF]/.test(text[start]!) && /[\uD800-\uDBFF]/.test(text[start - 1]!)) start++
        output = text.slice(start); outputTruncated = start > 0
      }
    }
  }
  const observation: ObservationDetails = { lastEventSeq, lastEventType, outputTruncated, ...(errorCode ? { errorCode } : {}) }
  const result = (status: HostObservation['status']): ObservedFacts => ({ status, output, observation, requestAt, endedAt, latestRequestId })
  if (approvals.size) return result('waiting_confirmation')
  if (agentStatus === 'running' || external.size) return result(agentStatus === 'missing' ? 'unavailable' : 'running')
  if (cancelling && agentStatus === 'idle') return result('interrupted')
  if (!admitted || endSeq <= requestSeq || !reason) return result(agentStatus === 'missing' ? 'unavailable' : 'running')
  if (reason === 'error' || reason === 'max-tokens') return result('failed')
  if (['aborted', 'interrupted', 'forked'].includes(reason)) return result('interrupted')
  if (reason === 'blocked') return result('waiting_confirmation')
  return result(reason === 'completed' ? 'finished' : 'unavailable')
}
export function connectionSessionFacts(events: readonly SessionEvent[], agentStatus: string, requestId: string, cancelling = false): SessionFacts {
  const { status, output, observation } = scanSessionFacts(events, agentStatus, requestId, cancelling)
  return { status, output, observation }
}
export class ConnectionHost implements DelegationHost {
  private readonly factsByEvents = new WeakMap<readonly SessionEvent[], {
    requestId: string; status: string; cancelling: boolean; start: number; value: ObservedFacts
  }>()
  constructor(private readonly services: ConnectionHostServices) {}
  async preset(): Promise<string> {
    const preset = await this.services.presets.status()
    if (!['available', 'installed'].includes(preset.state)) throw new ConnectionError('super-code-preset-unavailable')
    return preset.id
  }
  async create(sessionId: string, cwd: string, preset: string, title = `[MCP] ${basename(cwd) || 'conversation'}`): Promise<void> {
    const registry = this.services.workspaceRegistry
    let workspaceId: string | undefined
    if (registry) {
      for (const workspace of registry.list()) {
        const path = workspaceDirectory(registry, workspace)
        if (!path) continue
        if (await realpath(path).catch(() => undefined) !== cwd) continue
        workspaceId = workspace.id
        break
      }
      workspaceId ??= (await registry.create?.(cwd))?.id
    }
    const request = workspaceId !== undefined
      ? { sessionId, workspaceId, agentPreset: preset }
      : { sessionId, cwd, agentPreset: preset }
    const created = await this.services.controller.create(request)
    if (created.sessionId !== sessionId || created.agentPreset !== undefined && created.agentPreset !== preset) throw new ConnectionError('session-identity-mismatch')
    if (this.services.controller.rename) {
      try { await this.services.controller.rename({ sessionId, title }) }
      catch { /* Older hosts may mount no session-title service; execution remains usable. */ }
    }
  }
  async models(): Promise<unknown> {
    if (!this.services.controller.modelCatalog) throw new ConnectionError('model-catalog-unavailable')
    return this.services.controller.modelCatalog()
  }
  async history(sessionId: string, cursor: HistoryCursor, limit: number, descendantId: string = sessionId): Promise<HistoryPage> {
    const descendants = await this.services.subagents.listDescendants(sessionId, AbortSignal.timeout(5000)).catch(() => [])
    if (descendantId !== sessionId && !descendants.some(child => child.id === descendantId)) throw new ConnectionError('history-session-not-owned')
    const cut = await this.services.query.observeSession(descendantId, { projectionMode: 'none', signal: AbortSignal.timeout(5000) })
    try { return { ...connectionHistoryPage(cut.events, cursor, limit, cut.inheritedEventCount), sessionId: descendantId,
      descendants: descendants.slice(0, 100).map(child => ({ sessionId: child.id, kind: child.kind })), descendantsTruncated: descendants.length > 100 } }
    finally { cut[Symbol.dispose]() }
  }
  async selectModel(sessionId: string, selection: ModelSelection): Promise<ModelSelection> {
    if (!this.services.controller.selectModel) throw new ConnectionError('model-selection-unavailable')
    const result = await this.services.controller.selectModel({ sessionId, ...selection })
    const selected = result.selected
    return { provider: selected.provider, model: selected.model,
      ...(selected.reasoningEffort ? { reasoningEffort: selected.reasoningEffort } : {}) }
  }
  async prompt(sessionId: string, requestId: string, prompt: string): Promise<void> {
    await this.services.controller.prompt({ sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: prompt }] }, new AbortController().signal)
  }
  private async facts(id: string, requestId: string, cancelling = false): Promise<ObservedFacts> {
    const cut = await this.services.query.observeSession(id, { projectionMode: 'none', signal: AbortSignal.timeout(5000) })
    try {
      const events = cut.events, status = this.services.agents.get(id)?.status ?? 'missing'
      if (!('source' in cut) || cut.source !== 'prepared' || !Object.isFrozen(events)) {
        return scanSessionFacts(events, status, requestId, cancelling, cut.inheritedEventCount)
      }
      const cached = this.factsByEvents.get(events)
      if (cached && cached.requestId === requestId && cached.status === status
        && cached.cancelling === cancelling && cached.start === cut.inheritedEventCount) {
        return { ...cached.value, observation: { ...cached.value.observation } }
      }
      const value = scanSessionFacts(events, status, requestId, cancelling, cut.inheritedEventCount)
      this.factsByEvents.set(events, { requestId, status, cancelling, start: cut.inheritedEventCount, value: { ...value, observation: { ...value.observation } } })
      return value
    }
    finally { cut[Symbol.dispose]() }
  }
  async observe(sessionId: string, requestId: string, cancelling = false): Promise<HostObservation> {
    try {
      const root = await this.facts(sessionId, requestId, cancelling)
      const children = await this.services.subagents.listDescendants(sessionId, AbortSignal.timeout(5000))
      let status = root.status
      for (const child of children) {
        if (child.kind === 'diagnostic') { status = 'unavailable'; break }
        if (child.mode === 'external') continue // Root start/end run facts track these activations.
        const facts = await this.facts(child.id, '', cancelling)
        if (facts.status === 'waiting_confirmation') { status = 'waiting_confirmation'; break }
        if (facts.status === 'unavailable') { status = 'unavailable'; break }
        if (facts.status === 'running' && status !== 'waiting_confirmation') status = 'running'
        // Catalogs retain old children. A settled failure from before this request must not fail every later continuation.
        if (['failed', 'interrupted'].includes(facts.status) && status === 'finished'
          && (!root.requestAt || !facts.endedAt || facts.endedAt >= root.requestAt)) status = 'failed'
      }
      return { status, output: root.output, observation: root.observation, latestRequestId: root.latestRequestId, detail: status === 'finished' ? 'Root and managed descendants settled. Acceptance has not been verified.'
        : status === 'failed' ? `DSH task tree failed${root.observation.errorCode ? ` (${root.observation.errorCode})` : ''}; inspect public history with dsh_read. No automatic retry.`
        : status === 'waiting_confirmation' ? 'A permission request or blocked turn is pending. Check dsh_wait.callerApproval for the authorized approval path; otherwise resolve it in DSH.' : `DSH task tree: ${status}.` }
    } catch { return { status: 'unavailable', output: '', detail: 'Could not observe the complete DSH task tree. No request was replayed.' } }
  }
  async cancel(sessionId: string): Promise<void> {
    // Clear queued follow-ups as well as aborting the root, so cancellation cannot wake another turn.
    let unconfirmed = false
    try { this.services.agents.get(sessionId)?.cancel({ kind: 'user' }, { keepInbox: false }) }
    catch { unconfirmed = true }
    const children = await this.services.subagents.listDescendants(sessionId, AbortSignal.timeout(5000))
    for (const child of [...children].reverse()) {
      if (child.kind === 'diagnostic') { unconfirmed = true; continue }
      const agent = this.services.agents.get(child.id)
      try { agent?.cancel({ kind: 'user' }, { keepInbox: false }) }
      catch { unconfirmed = true }
      if (child.mode === 'external' || agent?.status === 'running') {
        try { await this.services.subagents.interrupt(child.id, { kind: 'user', parentSessionId: child.parentId }) }
        catch { unconfirmed = true }
      }
    }
    if (unconfirmed) throw new ConnectionError('cancellation-unconfirmed')
  }
}
