import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { BrowserAction, BrowserCommandResult, BrowserEvent, BrowserFrame } from './types.js'

const rectSchema = z.object({ x: z.number(), y: z.number(), width: z.number().nonnegative(), height: z.number().nonnegative() }).strict()
const elementSchema = z.object({ tag: z.string().max(100), text: z.string().max(400), selector: z.string().max(1000), url: z.string().max(8192), rect: rectSchema }).strict()
const frameSchema = z.object({ kind: z.literal('frame'), sequence: z.number().int().positive(), data: z.string().max(2_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/u),
  width: z.number().positive().max(10000), height: z.number().positive().max(10000), url: z.string().max(8192) }).strict()
const resultSchema = z.object({ id: z.string().uuid(), result: z.object({ element: elementSchema.optional() }).strict().optional(), error: z.string().max(500).optional() }).strict()
interface PendingCommand {
  payload: BrowserAction & { id: string }
  resolve(value: BrowserCommandResult): void
  reject(error: Error): void
  cancel(): void
}

/** Loopback-only bridge between the DSH-owned MCP process and authenticated workbench Remote streams. */
export class BrowserRelay {
  readonly token: string = randomBytes(32).toString('hex')
  private readonly server = createServer((request, response) => { void this.receive(request, response) })
  private endpoint = ''
  private latest?: BrowserFrame
  private closed = false
  private commandResponse?: ServerResponse
  private readonly pending = new Map<string, PendingCommand>()
  private readonly queue: PendingCommand[] = []
  private readonly listeners = new Set<() => void>()

  async open(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => { this.server.off('error', reject); resolve() })
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('WORKBENCH_BROWSER_CONNECT')
    this.endpoint = `http://127.0.0.1:${address.port}`
    return this.endpoint
  }

  async command(action: BrowserAction, signal: AbortSignal): Promise<BrowserCommandResult> {
    signal.throwIfAborted()
    if (this.closed) throw new Error('WORKBENCH_BROWSER_CLOSED')
    if (this.pending.size >= 64) throw new Error('WORKBENCH_BROWSER_BUSY')
    return new Promise<BrowserCommandResult>((resolve, reject) => {
      const id = randomUUID()
      const finish = (): void => { clearTimeout(timeout); signal.removeEventListener('abort', abort); this.pending.delete(id) }
      const abort = (): void => { finish(); reject(new Error('WORKBENCH_BROWSER_CANCELLED')) }
      const timeout = setTimeout(() => { finish(); reject(new Error('WORKBENCH_BROWSER_TIMEOUT')) }, 25000)
      timeout.unref()
      const pending: PendingCommand = { payload: { ...action, id }, resolve: value => { finish(); resolve(value) }, reject: error => { finish(); reject(error) }, cancel: finish }
      signal.addEventListener('abort', abort, { once: true })
      this.pending.set(id, pending); this.queue.push(pending); this.deliver()
    })
  }

  async *frames(signal: AbortSignal): AsyncGenerator<BrowserEvent> {
    let sequence = 0
    while (!signal.aborted && !this.closed) {
      if (this.latest && this.latest.sequence > sequence) { sequence = this.latest.sequence; yield this.latest; continue }
      await new Promise<void>(resolve => {
        const wake = (): void => { this.listeners.delete(wake); signal.removeEventListener('abort', wake); resolve() }
        this.listeners.add(wake); signal.addEventListener('abort', wake, { once: true })
        if (signal.aborted || this.closed || this.latest && this.latest.sequence > sequence) wake()
      })
    }
    if (!signal.aborted) yield { kind: 'closed', error: 'WORKBENCH_BROWSER_CLOSED' }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.latest = undefined
    for (const pending of this.pending.values()) pending.reject(new Error('WORKBENCH_BROWSER_CLOSED'))
    this.queue.length = 0
    this.commandResponse?.writeHead(410).end()
    this.commandResponse = undefined
    for (const listener of this.listeners) listener()
    this.server.closeAllConnections()
    await new Promise<void>(resolve => { this.server.close(() => resolve()) })
  }

  private deliver(): void {
    const response = this.commandResponse
    if (!response) return
    let command: PendingCommand | undefined
    while ((command = this.queue.shift())) {
      if (!this.pending.has(command.payload.id)) continue
      this.commandResponse = undefined
      response.end(JSON.stringify(command.payload)); return
    }
  }

  private poll(response: ServerResponse): void {
    if (this.commandResponse) { response.writeHead(409).end(); return }
    this.commandResponse = response
    const timeout = setTimeout(() => { if (this.commandResponse === response) { this.commandResponse = undefined; response.end('null') } }, 18000)
    response.on('close', () => {
      clearTimeout(timeout)
      if (this.commandResponse !== response) return
      this.commandResponse = undefined
      if (!response.writableEnded) void this.close()
    })
    this.deliver()
  }

  private acceptFrame(body: unknown): void {
    const frame = frameSchema.parse(body)
    if (this.latest && frame.sequence <= this.latest.sequence) return
    this.latest = frame
    for (const listener of this.listeners) listener()
  }

  private complete(body: unknown): void {
    const value = resultSchema.parse(body), pending = this.pending.get(value.id)
    if (value.error) { pending?.reject(new Error(value.error === 'WORKBENCH_BROWSER_FRAME_CHANGED' ? value.error : 'WORKBENCH_BROWSER_ACTION')); return }
    pending?.resolve(value.result ?? {})
  }

  private accepts(request: IncomingMessage, response: ServerResponse): boolean {
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    if (request.headers.authorization !== `Bearer ${this.token}`) { response.writeHead(403).end(); return false }
    if (this.closed) { response.writeHead(410).end(); return false }
    if (request.method === 'GET' && request.url === '/command') return true
    if (request.method === 'POST' && ['/frame', '/result', '/closed'].includes(request.url ?? '')) return true
    response.writeHead(404).end(); return false
  }

  private async receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.accepts(request, response)) return
    if (request.method === 'GET') { this.poll(response); return }
    try {
      const body = await readPayload(request)
      if (request.url === '/frame') this.acceptFrame(body)
      if (request.url === '/result') this.complete(body)
      response.end('{}')
      if (request.url === '/closed') await this.close()
    } catch (error) { if (!response.headersSent) response.writeHead(error instanceof RangeError ? 413 : 400).end() }
  }
}

async function readPayload(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []; let bytes = 0
  for await (const chunk of request) {
    const data = Buffer.from(chunk as Uint8Array)
    bytes += data.length
    if (bytes > 2_100_000) throw new RangeError('Browser frame too large')
    chunks.push(data)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
