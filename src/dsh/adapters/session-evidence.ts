import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools/types'
import { DispatchPairs } from '../../core/session-evidence.js'
import type { EvidenceEvent, SessionEvidenceSource } from '../../core/session-evidence.js'
import { recordedToolResult } from './host-messages.js'

type EventAt = (seq: number) => SessionEvent | undefined

export function evidenceEvent(event: SessionEvent | undefined): EvidenceEvent | undefined {
  if (event?.type === 'tool/call') return { kind: 'call', seq: event.seq, callId: event.data.callId,
    turn: event.data.turn, step: event.data.step, name: event.data.name, arguments: event.data.arguments }
  if (event?.type !== 'tool/result') return undefined
  const result = recordedToolResult(event.data.message)
  if (result.kind !== 'record') return undefined
  return { kind: 'result', seq: event.seq, time: event.time, callId: result.callId,
    turn: event.data.turn, step: event.data.step, isError: result.isError, texts: result.texts }
}

interface DispatchStep {
  first: number; last: number; pairs?: DispatchPairs; turn?: number; step?: number
}

/** PTC IDs are opaque. Prove uniqueness within one bounded step, never across a turn or a missing log segment. */
function dispatchStep(anchor: number, end: number | undefined, at: EventAt): DispatchStep {
  const window: DispatchStep = { first: anchor, last: anchor }
  const pairs = new DispatchPairs()
  for (const direction of [-1, 1]) {
    const start = direction < 0 ? anchor : anchor + 1
    for (let seq = start; seq >= 0 && (end === undefined || seq < end); seq += direction) {
      const event = at(seq)
      // The public exact-read facade omits the end cursor. Harness logs are contiguous up to EOF.
      if (!event && end === undefined && direction > 0) break
      if (!event || event.seq !== seq || typeof event.type !== 'string') return window
      if (event.type === 'step/start' || event.type === 'step/end' || event.type === 'turn/start' || event.type === 'turn/end') {
        const opens = event.type === 'step/start' || event.type === 'turn/start'
        if (opens !== (direction < 0) || !Number.isSafeInteger(event.data?.turn)
          || (window.turn !== undefined && window.turn !== event.data.turn)) return window
        window.turn = event.data.turn
        if (event.type === 'step/start' || event.type === 'step/end') {
          if (!Number.isSafeInteger(event.data.step) || (window.step !== undefined && window.step !== event.data.step)) return window
          window.step = event.data.step
        }
        break
      }
      window.first = Math.min(window.first, seq)
      window.last = Math.max(window.last, seq)
      if (window.last - window.first >= 4096 || (event.type.startsWith('tool/') && !event.data)) return window
      switch (event.type) {
        case 'tool/call': pairs.add(event.data.callId, 'callSeq', seq); break
        case 'tool/result': {
          const result = recordedToolResult(event.data.message)
          if (result.kind === 'record') pairs.add(result.callId, 'resultSeq', seq)
          break
        }
        case 'tool/ptc-dispatch-start': pairs.add(event.data.subCallId, 'callSeq', seq); break
        case 'tool/ptc-dispatch': pairs.add(event.data.subCallId, 'resultSeq', seq); break
      }
    }
  }
  return { ...window, pairs }
}

function dispatchEvidence(event: SessionEvent<'tool/ptc-dispatch-start' | 'tool/ptc-dispatch'>,
  window: DispatchStep, at: EventAt): EvidenceEvent | undefined {
  if (!event.data) return undefined
  const { rootCallId, subCallId, name } = event.data
  if (![rootCallId, subCallId, name].every(value => typeof value === 'string' && value.trim())) return undefined
  const enclosed = window.pairs?.enclosed(rootCallId, subCallId)
  if (!enclosed) return undefined
  const { root, child } = enclosed
  const invoked = at(root.callSeq), returned = at(root.resultSeq)
  if (invoked?.type !== 'tool/call' || returned?.type !== 'tool/result'
    || (returned.surfaceOp !== undefined && returned.surfaceOp !== 'append')) return undefined
  const parent = invoked.data, outcome = recordedToolResult(returned.data.message)
  if (parent.name !== 'run_code' || typeof parent.arguments !== 'string' || parent.callId !== rootCallId
    || outcome.kind !== 'record' || outcome.callId !== rootCallId || outcome.isError || returned.data.error !== undefined
    || parent.turn !== returned.data.turn || parent.step !== returned.data.step
    || (window.turn !== undefined && window.turn !== parent.turn) || (window.step !== undefined && window.step !== parent.step)
    || !Number.isSafeInteger(parent.turn) || parent.turn < 0 || !Number.isSafeInteger(parent.step) || parent.step < 0) return undefined
  const source = returned.data.message.source
  if (source !== undefined && (source?.kind !== 'tool' || source.callId !== rootCallId)) return undefined

  // PTC events omit turn and step. Only a complete direct child can inherit them from this run_code pair.
  const started = at(child.callSeq), settled = at(child.resultSeq)
  if (started?.type !== 'tool/ptc-dispatch-start' || settled?.type !== 'tool/ptc-dispatch') return undefined
  for (const data of [started.data, settled.data]) {
    if (data.rootCallId !== rootCallId || data.parentCallId !== rootCallId || data.subCallId !== subCallId || data.name !== name
      || ('turn' in data && data.turn !== parent.turn) || ('step' in data && data.step !== parent.step)) return undefined
  }
  if (!Number.isFinite(settled.time) || typeof settled.data.isError !== 'boolean' || !Array.isArray(settled.data.content)
    || settled.data.content.some(block => !block || typeof block.type !== 'string' || (block.type === 'text' && typeof block.text !== 'string'))) return undefined
  let args: string
  try {
    args = JSON.stringify(started.data.arguments)
    if (args === undefined || args !== JSON.stringify(settled.data.arguments)) return undefined
  } catch { return undefined }
  const identity = { seq: event.seq, callId: subCallId, turn: parent.turn, step: parent.step }
  if (event.type === 'tool/ptc-dispatch-start') return { ...identity, kind: 'call', name, arguments: args, dispatchResultSeq: child.resultSeq }
  return { ...identity, kind: 'result', time: settled.time, isError: settled.data.isError, dispatchCallSeq: child.callSeq,
    texts: settled.data.content.flatMap(block => block.type === 'text' ? [block.text] : []) }
}

/** Capture a session boundary without copying or retaining a second event journal. */
export function sessionEvidenceSource(sessionId: string, end: number | undefined, eventAt: EventAt): SessionEvidenceSource {
  let window: DispatchStep | undefined
  return { sessionId, end: end ?? 0, eventAt(seq) {
    if (end !== undefined && seq >= end) return undefined
    const event = eventAt(seq)
    if (event?.type !== 'tool/ptc-dispatch-start' && event?.type !== 'tool/ptc-dispatch') return evidenceEvent(event)
    if (!window || seq < window.first || seq > window.last) window = dispatchStep(seq, end, eventAt)
    return dispatchEvidence(event, window, eventAt)
  } }
}
