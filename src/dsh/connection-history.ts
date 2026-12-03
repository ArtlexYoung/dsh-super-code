/** Bounded public journal reads. Never return streams, reasoning, headers or host configuration. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { recordedToolResult } from './adapters/host-messages.js'
import { ConnectionError } from '../connection/types.js'
import type { HistoryCursor, HistoryPage, HistoryEntry } from '../connection/types.js'

export function publicMessageText(content: unknown): string {
  return Array.isArray(content) ? content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n') : ''
}
function publicEvent(event: SessionEvent): Pick<HistoryEntry, 'text' | 'isError' | 'callId' | 'callId' | 'rootCallId' | 'parentCallId' | 'subCallId'> {
  const data = event.data as Record<string, any>, type: string = event.type
  switch (type) {
    case 'assistant/message': return { text: publicMessageText(data.message?.content ?? data.content) }
    case 'user/message': {
      // Runtime snapshots use the user role too; identify their producer rather
      // than filtering text that an actual user may legitimately have written.
      const source = data.source ?? data.message?.source
      if (source?.kind === 'runtime-context' || source?.kind === 'system-prompt'
        || source?.kind === 'plugin:@deepseek-ai/dsh-system-prompt'
        || source?.kind === 'plugin' && source.plugin === '@deepseek-ai/dsh-system-prompt') return { text: '' }
      return { text: publicMessageText(data.content ?? data.message?.content) }
    }
    case 'tool/call': return { text: `${data.name ?? 'tool'}\n${typeof data.arguments === 'string' ? data.arguments : ''}`, ...publicCallIds(data) }
    // PTC records already contain decoded arguments and public outcome blocks.
    case 'tool/ptc-dispatch-start': return { text: `${data.name}\n${JSON.stringify(data.arguments)}`, ...publicCallIds(data) }
    case 'tool/ptc-dispatch': return { text: `${data.name}\n${publicMessageText(data.content)}`, isError: data.isError === true, ...publicCallIds(data) }
    case 'tool/result': {
      const result = recordedToolResult(data.message)
      return result.kind === 'record' ? { text: result.texts.join('\n'), isError: result.isError, callId: result.callId } : { text: '[Tool result layout unavailable]' }
    }
    case 'turn/end': return { text: JSON.stringify({ reason: data.reason?.kind ?? 'unknown', ...(typeof data.reason?.error?.code === 'string' ? { errorCode: data.reason.error.code.slice(0, 128) } : {}) }) }
    case 'approval/asked': return { text: 'User confirmation required in DSH.' }
    case 'approval/decided': return { text: 'DSH confirmation resolved.' }
    default: return { text: '' }
  }
}
function publicCallIds(data: Record<string, unknown>): Pick<HistoryEntry, 'callId' | 'rootCallId' | 'parentCallId' | 'subCallId'> {
  return Object.fromEntries(['callId', 'rootCallId', 'parentCallId', 'subCallId'].flatMap(key => typeof data[key] === 'string' ? [[key, data[key]]] : []))
}
/** Host journals are ordered by seq; start skips inherited events without copying them. */
export function connectionHistoryPage(events: readonly SessionEvent[], cursor: HistoryCursor, limit: number, start = 0): HistoryPage {
  if (!Number.isSafeInteger(cursor.seq) || cursor.seq < 0 || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 20) throw new ConnectionError('invalid-history-cursor')
  const entries: HistoryPage['entries'] = []
  let low = start, high = events.length
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (events[middle]!.seq < cursor.seq) low = middle + 1
    else high = middle
  }
  let index = low, nextCursor = { ...cursor }, chars = 0, scanned = 0
  if (index === events.length) {
    if (cursor.offset) throw new ConnectionError('invalid-history-cursor')
    return { entries, nextCursor, hasMore: false, scope: 'own-public-events' }
  }
  if (cursor.offset && events[index]!.seq !== cursor.seq) throw new ConnectionError('invalid-history-cursor')
  while (index < events.length && entries.length < limit && chars < 16000 && scanned++ < 2000) {
    const event = events[index]!, content = publicEvent(event), offset = event.seq === cursor.seq ? cursor.offset : 0
    if (offset > content.text.length || offset > 0 && /[\uD800-\uDBFF]/.test(content.text[offset - 1]!) && /[\uDC00-\uDFFF]/.test(content.text[offset]!)) throw new ConnectionError('invalid-history-cursor')
    let end = Math.min(content.text.length, offset + Math.min(4000, 16000 - chars))
    if (end < content.text.length && /[\uD800-\uDBFF]/.test(content.text[end - 1]!)) end--
    if (content.text.length > offset) {
      entries.push({ seq: event.seq, type: event.type, offset, totalChars: content.text.length, ...content, text: content.text.slice(offset, end) })
      chars += end - offset
    }
    nextCursor = end < content.text.length ? { seq: event.seq, offset: end } : { seq: event.seq + 1, offset: 0 }
    if (end < content.text.length) break
    index++
  }
  return { entries, nextCursor, hasMore: index < events.length, scope: 'own-public-events' }
}
