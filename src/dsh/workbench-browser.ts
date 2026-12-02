import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolCallBlock } from '@deepseek-ai/dsh-llm'
import { BROWSER_MINIMUM_VERSION, browserVersionSupported } from '../workbench/browser/types.js'
import type { BrowserAction, BrowserAvailability, BrowserCommandResult, BrowserEvent } from '../workbench/browser/types.js'
import { BrowserRelay } from '../workbench/browser/relay.js'
import { browserDriverCode } from '../workbench/browser/driver.js'
import { toolAllowed, toolRuntime } from './tool-access.js'

interface BatchToolRuntime {
  registered?(name: string, agent: Agent): unknown
  executable?(name: string, agent: Agent): unknown
  execute(input: { calls: readonly ToolCallBlock[]; agent: Agent; signal: AbortSignal }): Promise<{
    results: readonly { callId: ToolCallId; result: { isError?: boolean } }[]
  }>
}

function batchToolRuntime(tools: NonNullable<Context['tools']>): BatchToolRuntime | undefined {
  if ('registered' in tools || 'executable' in tools) return tools as unknown as BatchToolRuntime
}

function hostVersion(ctx: Context): string {
  const profile = ctx.get('profileContext') as { installAnchor?: string } | undefined
  const anchor = profile?.installAnchor ?? (ctx.root.baseUrl ? new URL('package.json', ctx.root.baseUrl) : new URL('../../package.json', import.meta.url))
  try {
    const manifest: unknown = createRequire(anchor)('@deepseek-ai/dsh-agent/package.json')
    if (typeof manifest === 'object' && manifest && 'version' in manifest && typeof manifest.version === 'string') return manifest.version
  } catch { /* An unresolved host is unavailable; never assume a recent version. */ }
  return ''
}

/** Reuse the exact calling Agent's installed browser provider; never launch a second browser. */
export class WorkbenchBrowser {
  private readonly relays = new Map<string, { id: string; relay: BrowserRelay; ready: Promise<void>; lease?: ReturnType<typeof setTimeout> }>()
  constructor(private readonly ctx: Context, private readonly version: string = hostVersion(ctx)) {
    ctx.effect(() => () => this.dispose())
    ctx.on('agent/disposed', ({ agent }) => this.disconnect(agent.id))
  }

  availability(sessionId: string): BrowserAvailability {
    const base = { version: this.version, minimumVersion: BROWSER_MINIMUM_VERSION }
    if (!browserVersionSupported(this.version)) return { ...base, available: false, reason: 'version' }
    const provider = this.ctx.get('browserUse') as { providerName?: string } | undefined
    if (provider?.providerName !== 'playwright-mcp') return { ...base, available: false, reason: 'provider' }
    const agent = this.ctx.get('agents')?.get(SessionId(sessionId))
    if (!agent) return { ...base, available: false, reason: 'session' }
    if (!this.tool(sessionId)) return { ...base, available: false, reason: 'tool' }
    return { ...base, available: true }
  }

  private tool(sessionId: string): string | undefined {
    const agent = this.ctx.get('agents')?.get(SessionId(sessionId)), tools = this.ctx.get('tools')
    if (!agent || !tools) return
    const batch = batchToolRuntime(tools)
    return ['mcp__playwright-mcp__browser_run_code_unsafe', 'mcp__playwright-mcp__browser_run_code'].find(name => {
      if (!toolAllowed(this.ctx, agent, name)) return false
      // The alpha.2 registry separates visible definitions from tools callable outside a model step.
      if (batch?.executable && !batch.registered) return batch.executable(name, agent)
      // New PTC hosts bind the Agent's registered tools inside run_code.
      return tools.get(name, agent) || tools.get('run_code', agent) && batch?.registered?.(name, agent)
    })
  }

  async connect(sessionId: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    const status = this.availability(sessionId)
    if (!status.available) throw new Error(`WORKBENCH_BROWSER_${status.reason?.toUpperCase()}`)
    const existing = this.relays.get(sessionId)
    if (existing) throw new Error('WORKBENCH_BROWSER_BUSY')
    const relay = new BrowserRelay()
    const ready = this.start(sessionId, relay, signal)
    const entry = { id: randomUUID(), relay, ready }; this.relays.set(sessionId, entry)
    try {
      await ready
      const lease = setTimeout(() => { void this.disconnect(sessionId, entry.id) }, 20000)
      lease.unref()
      const active = this.relays.get(sessionId)
      if (active === entry) active.lease = lease
      else clearTimeout(lease)
      return entry.id
    }
    catch (error) { if (this.relays.get(sessionId) === entry) this.relays.delete(sessionId); await relay.close(); throw error }
  }

  private async start(sessionId: string, relay: BrowserRelay, signal: AbortSignal): Promise<void> {
    const agent = this.ctx.get('agents')?.get(SessionId(sessionId)), tools = this.ctx.get('tools'), name = this.tool(sessionId)
    if (!agent || !tools || !name) throw new Error('WORKBENCH_BROWSER_SESSION')
    const endpoint = await relay.open(), code = browserDriverCode(endpoint, relay.token)
    const batch = batchToolRuntime(tools)
    // The new PTC runner uses a persistent REPL. Legacy hosts evaluate a function body.
    let runCode = !!tools.get('run_code', agent)
    if (batch?.executable && !batch.registered) {
      // Alpha.2's PTC executor owns the reserved transport without registering it as a tool.
      const runtime = toolRuntime(this.ctx, agent)
      const selection = runtime?.status().find(status => status.sessionId === sessionId)
      runCode ||= (selection?.execution ?? runtime?.profile(agent).execution) === 'ptc'
    }
    const programFormat = 'ptcRuntime' in this.ctx
      ? (this.ctx.get('ptcRuntime') as { programFormat?: string } | undefined)?.programFormat
      : undefined
    const needsReturn = !batch || programFormat === 'function-body'
    const request = runCode
      ? { name: 'run_code', arguments: { code: `${needsReturn ? 'return ' : ''}await tools[${JSON.stringify(name)}](${JSON.stringify({ code })})`, description: 'Connect the workbench to the current browser page' } }
      : { name, arguments: { code } }
    const callId = ToolCallId(`super-code-browser-${randomUUID()}`)
    // The scoped registry in newer hosts executes batches, even for one call outside a conversation turn.
    const result = batch
      ? (await batch.execute({ agent, signal, calls: [{
        type: 'tool-call', id: callId, name: request.name, arguments: JSON.stringify(request.arguments),
      }] })).results.find(call => call.callId === callId)?.result
      : await tools.execute({ callId, agent, ...request, signal })
    if (!result || result.isError) throw new Error('WORKBENCH_BROWSER_CONNECT')
    signal.throwIfAborted()
  }

  async command(sessionId: string, id: string, action: BrowserAction, signal: AbortSignal): Promise<BrowserCommandResult> {
    if (action.action === 'stop') { await this.disconnect(sessionId, id); return {} }
    const entry = this.relays.get(sessionId)
    if (!entry || entry.id !== id) throw new Error('WORKBENCH_BROWSER_CLOSED')
    await entry.ready
    return entry.relay.command(action, signal)
  }

  async *frames(sessionId: string, id: string, signal: AbortSignal): AsyncGenerator<BrowserEvent> {
    const entry = this.relays.get(sessionId)
    if (!entry || entry.id !== id) throw new Error('WORKBENCH_BROWSER_CLOSED')
    await entry.ready
    clearTimeout(entry.lease)
    try { yield* entry.relay.frames(signal) }
    finally { if (this.relays.get(sessionId) === entry) await this.disconnect(sessionId, id) }
  }

  async disconnect(sessionId: string, id?: string): Promise<void> {
    const entry = this.relays.get(sessionId)
    if (!entry || id && entry.id !== id) return
    this.relays.delete(sessionId)
    clearTimeout(entry.lease)
    await entry.relay.close()
  }

  async dispose(): Promise<void> { await Promise.all([...this.relays.keys()].map(id => this.disconnect(id))) }
}
