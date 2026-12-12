import type { SessionEvidenceSource } from './session-evidence.js'
import { scanSessionPage } from './session-scan.js'

export interface ToolEvidenceIdentity {
  seq: number; type: 'call' | 'result'; callId: string; turn: number; step: number
  tool?: string; arguments?: string; truncated?: boolean; isError?: boolean
}

/** Keep bounded argument previews from splitting a UTF-16 surrogate pair. */
function argumentPreview(value: string, limit: number): string {
  const high = value.charCodeAt(limit - 1), low = value.charCodeAt(limit)
  if (high >= 0xD800 && high <= 0xDBFF && low >= 0xDC00 && low <= 0xDFFF) limit--
  return value.slice(0, limit)
}
/** Discover identities only on demand; unmatched events remain explicit across pages. */
export async function listToolEvidence(source: SessionEvidenceSource, before: number, signal: AbortSignal): Promise<{
  kind: 'directory'; records: ToolEvidenceIdentity[]; nextBeforeSeq: number; done: boolean; scanned: number
}> {
  const records: ToolEvidenceIdentity[] = []
  const page = await scanSessionPage(source.end, before, seq => source.eventAt(seq), event => {
    if (event.kind === 'call') records.push({ seq: event.seq, type: 'call', callId: event.callId,
      turn: event.turn, step: event.step, tool: event.name, arguments: argumentPreview(event.arguments, 240), truncated: event.arguments.length > 240 })
    if (event.kind === 'result') {
      records.push({ seq: event.seq, type: 'result', callId: event.callId,
        turn: event.turn, step: event.step, isError: event.isError })
    }
    return records.length >= 12
  }, signal)
  return { kind: 'directory' as const, records, ...page }
}

export interface ToolEvidenceRef { sessionId: string; callSeq: number; resultSeq: number }
export type ToolEvidence = {
  kind: 'recorded'; ref: string; tool: string; callId: string; time: number
  outcome: 'tool-returned' | 'tool-error'; arguments: string; output: string; truncated: boolean
  acceptance: 'not-established'; currentCode: 'not-verified'
  outputChars: number; outputView: 'complete' | 'head-tail' | 'page'; offset?: number
  readMore?: { tool: 'super_code_task'; action: 'evidence'; record: { ref: string; offset: number } }
} | { kind: 'unavailable'; reason: string }

export function toolEvidenceRef(input: ToolEvidenceRef): string {
  if (!input.sessionId.trim() || !Number.isSafeInteger(input.callSeq) || input.callSeq < 0 || !Number.isSafeInteger(input.resultSeq) || input.resultSeq <= input.callSeq) throw new Error('Invalid tool evidence identity')
  return `dsh-tool:${encodeURIComponent(input.sessionId)}:${input.callSeq}:${input.resultSeq}`
}

export function parseToolEvidenceRef(ref: string): ToolEvidenceRef {
  const match = /^dsh-tool:([^:]+):(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(ref)
  if (!match) throw new Error('Expected a dsh-tool evidence reference')
  const result = { sessionId: decodeURIComponent(match[1]!), callSeq: Number(match[2]), resultSeq: Number(match[3]) }
  if (toolEvidenceRef(result) !== ref) throw new Error('Noncanonical tool evidence reference')
  return result
}

/** Native calls use two direct reads. Nested calls also require a unique enclosing execution. */
export function readToolEvidence(source: SessionEvidenceSource, ref: string, offset?: number): ToolEvidence {
  let identity: ToolEvidenceRef
  try { identity = parseToolEvidenceRef(ref) } catch { return { kind: 'unavailable', reason: 'invalid reference' } }
  if (identity.sessionId !== source.sessionId) return { kind: 'unavailable', reason: 'reference belongs to another session' }
  const call = source.eventAt(identity.callSeq), result = source.eventAt(identity.resultSeq)
  if (call?.seq !== identity.callSeq || call.kind !== 'call' || result?.seq !== identity.resultSeq || result.kind !== 'result') return { kind: 'unavailable', reason: 'original tool records are missing' }
  const nested = call.dispatchResultSeq !== undefined || result.dispatchCallSeq !== undefined
  if (result.callId !== call.callId || call.turn !== result.turn || call.step !== result.step
    || (nested && (call.dispatchResultSeq !== result.seq || result.dispatchCallSeq !== call.seq))) {
    return { kind: 'unavailable', reason: 'tool call and result do not match' }
  }
  // Keep references to original strings; never concatenate a large transcript.
  const parts = result.texts
  const total = parts.reduce((sum, text, index) => sum + text.length + Number(index > 0), 0)
  if (offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0 || offset > total)) return { kind: 'unavailable', reason: 'output offset is outside the recorded text' }
  const slice = (start: number, end: number): string => {
    let position = 0, value = ''
    for (let index = 0; index < parts.length && position < end; index++) {
      if (index > 0) { if (position >= start && position < end) value += '\n'; position++ }
      const part = parts[index]!
      if (position + part.length > start) value += part.slice(Math.max(0, start - position), Math.max(0, end - position))
      position += part.length
    }
    return value
  }
  const isHigh = (text: string): boolean => /[\uD800-\uDBFF]$/.test(text)
  if (offset !== undefined && offset > 0 && isHigh(slice(offset - 1, offset)) && /^[\uDC00-\uDFFF]/.test(slice(offset, offset + 1))) {
    return { kind: 'unavailable', reason: 'output offset splits a Unicode character' }
  }
  const start = offset ?? 0
  let end = Math.min(total, start + 8000)
  if (end < total && isHigh(slice(end - 1, end))) end--
  const excerpt = offset === undefined && total > 8000
  let output = slice(start, end)
  if (excerpt) {
    let headEnd = 3000, tailStart = total - 4000
    if (isHigh(slice(headEnd - 1, headEnd))) headEnd--
    if (isHigh(slice(tailStart - 1, tailStart))) tailStart++
    output = `${slice(0, headEnd)}\n[Middle omitted; this excerpt is not a complete check result. Read pages only if needed.]\n${slice(tailStart, total)}`
  }
  const nextOffset = excerpt ? 0 : end
  return { kind: 'recorded', ref, tool: call.name, callId: call.callId, time: result.time,
    outcome: result.isError ? 'tool-error' : 'tool-returned', arguments: argumentPreview(call.arguments, 2000), output,
    outputChars: total, outputView: excerpt ? 'head-tail' : offset !== undefined ? 'page' : 'complete',
    ...(offset === undefined ? {} : { offset }),
    ...(nextOffset < total ? { readMore: { tool: 'super_code_task' as const, action: 'evidence' as const, record: { ref, offset: nextOffset } } } : {}),
    truncated: excerpt || start > 0 || end < total || call.arguments.length > 2000, acceptance: 'not-established', currentCode: 'not-verified' }
}
