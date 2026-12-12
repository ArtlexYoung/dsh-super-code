/** Compatibility facade for the existing public Harness event API. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { listToolEvidence as list, readToolEvidence as read } from './evidence-reader.js'
import type { ToolEvidence, ToolEvidenceIdentity } from './evidence-reader.js'
import { sessionEvidenceSource } from '../dsh/adapters/session-evidence.js'
export { toolEvidenceRef, parseToolEvidenceRef } from './evidence-reader.js'
export type { ToolEvidence, ToolEvidenceIdentity, ToolEvidenceRef } from './evidence-reader.js'

export function listToolEvidence(end: number, before: number, eventAt: (seq: number) => SessionEvent | undefined, signal: AbortSignal): Promise<{
  kind: 'directory'; records: ToolEvidenceIdentity[]; nextBeforeSeq: number; done: boolean; scanned: number
}> {
  return list(sessionEvidenceSource('', end, eventAt), before, signal)
}
export function readToolEvidence(sessionId: string, ref: string, eventAt: (seq: number) => SessionEvent | undefined, offset?: number): ToolEvidence {
  return read(sessionEvidenceSource(sessionId, undefined, eventAt), ref, offset)
}
