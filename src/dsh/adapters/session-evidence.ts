import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { EvidenceEvent, SessionEvidenceSource } from '../../core/session-evidence.js'
import { recordedToolResult } from './host-messages.js'

export function evidenceEvent(event: SessionEvent | undefined): EvidenceEvent | undefined {
  if (event?.type === 'tool/call') return { kind: 'call', seq: event.seq, callId: event.data.callId,
    turn: event.data.turn, step: event.data.step, name: event.data.name, arguments: event.data.arguments }
  if (event?.type !== 'tool/result') return undefined
  const result = recordedToolResult(event.data.message)
  if (result.kind !== 'record') return undefined
  return { kind: 'result', seq: event.seq, time: event.time, callId: result.callId,
    turn: event.data.turn, step: event.data.step, isError: result.isError, texts: result.texts }
}

/** Capture a session boundary without copying or retaining a second event journal. */
export function sessionEvidenceSource(sessionId: string, end: number, eventAt: (seq: number) => SessionEvent | undefined): SessionEvidenceSource {
  return { sessionId, end, eventAt: seq => evidenceEvent(eventAt(seq)) }
}
