/** Only facts needed by evidence readers; strings reference the original transcript. */
export type EvidenceEvent = {
  readonly kind: 'call'; readonly seq: number; readonly callId: string; readonly turn: number
  readonly step: number; readonly name: string; readonly arguments: string
} | {
  readonly kind: 'result'; readonly seq: number; readonly time: number; readonly callId: string
  readonly turn: number; readonly step: number; readonly isError: boolean; readonly texts: readonly string[]
}
export interface SessionEvidenceSource {
  readonly sessionId: string
  readonly end: number
  eventAt(seq: number): EvidenceEvent | undefined
}
