/** Only facts needed by evidence readers; strings reference the original transcript. */
export type EvidenceEvent = {
  readonly kind: 'call'; readonly seq: number; readonly callId: string; readonly turn: number
  readonly step: number; readonly name: string; readonly arguments: string; readonly dispatchResultSeq?: number
} | {
  readonly kind: 'result'; readonly seq: number; readonly time: number; readonly callId: string
  readonly turn: number; readonly step: number; readonly isError: boolean; readonly texts: readonly string[]
  readonly dispatchCallSeq?: number
}
export interface SessionEvidenceSource {
  readonly sessionId: string
  readonly end: number
  eventAt(seq: number): EvidenceEvent | undefined
}

interface Pair { callSeq: number; resultSeq: number }

/** Keep only event positions. A reused ID within a step cannot identify dispatch evidence. */
export class DispatchPairs {
  private readonly pairs = new Map<string, Pair | null>()

  add(id: string, field: keyof Pair, seq: number): void {
    const known = this.pairs.get(id)
    if (known === null || (known && known[field] !== -1)) {
      this.pairs.set(id, null)
      return
    }
    const pair = known ?? { callSeq: -1, resultSeq: -1 }
    pair[field] = seq
    this.pairs.set(id, pair)
  }

  enclosed(rootId: string, childId: string): { root: Pair; child: Pair } | undefined {
    const root = this.pairs.get(rootId), child = this.pairs.get(childId)
    if (root && child && root.callSeq >= 0 && root.callSeq < child.callSeq
      && child.callSeq < child.resultSeq && child.resultSeq < root.resultSeq) return { root, child }
  }
}
