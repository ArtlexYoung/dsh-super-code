import test from 'node:test'
import assert from 'node:assert/strict'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { listToolEvidence, readToolEvidence, toolEvidenceRef } from '../../src/core/tool-evidence.js'
import { readToolEvidence as readCaptured } from '../../src/core/evidence-reader.js'
import { sessionEvidenceSource } from '../../src/dsh/adapters/session-evidence.js'

const root = { turn: 4, step: 2, callId: 'wrapper', name: 'run_code', arguments: '{"code":"parent program"}' }
const parentResult = { turn: 4, step: 2, message: { role: 'tool', toolCallId: root.callId, isError: false,
  content: [{ type: 'text', text: 'outer output' }] } }
const start = { rootCallId: root.callId, parentCallId: root.callId, subCallId: 'opaque', name: 'bash', arguments: { command: 'check' } }
const result = { ...start, isError: false, content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }],
  meta: { debug: 'private metadata' } }
const call = (data: object = start) => ({ type: 'tool/ptc-dispatch-start', data })
const settle = (data: object = result) => ({ type: 'tool/ptc-dispatch', data })
const outer = { type: 'tool/call', data: root }
const returned = { type: 'tool/result', data: parentResult }
const sessionId = 'project:a'
function journal(rows = [outer, call(), settle(), returned]) {
  const events = rows.map((row, seq) => ({ ...row, seq, time: 100 + seq })) as SessionEvent[]
  const at = (seq: number) => events[seq]
  const ref = (callSeq: number, resultSeq: number) => toolEvidenceRef({ sessionId, callSeq, resultSeq })
  const read = (from = 1, to = 2, offset?: number) => readToolEvidence(sessionId, ref(from, to), at, offset)
  const list = (before = events.length) => listToolEvidence(events.length, before, at, new AbortController().signal)
  return { events, at, ref, read, list }
}

test('PTC directory and exact references use the inner result and the enclosing turn and step', async () => {
  const { read, list, ref, events } = journal()
  const before = JSON.stringify(events)
  const directory = await list()
  assert.deepEqual(directory.records.slice(1, 3), [
    { seq: 2, type: 'result', callId: 'opaque', turn: 4, step: 2, isError: false },
    { seq: 1, type: 'call', callId: 'opaque', turn: 4, step: 2, tool: 'bash', arguments: '{"command":"check"}', truncated: false },
  ])
  assert.doesNotMatch(JSON.stringify(directory), /first|second|outer output|private metadata/)
  assert.deepEqual(read(), { kind: 'recorded', ref: ref(1, 2), tool: 'bash', callId: 'opaque', time: 102,
    outcome: 'tool-returned', arguments: '{"command":"check"}', output: 'first\nsecond', outputChars: 12,
    outputView: 'complete', truncated: false, acceptance: 'not-established', currentCode: 'not-verified' })
  const parent = read(0, 3)
  assert.ok(parent.kind === 'recorded' && parent.output === 'outer output')
  assert.equal(JSON.stringify(events), before)
})

test('interleaved PTC calls retain exact identities across pages and preserve failures as errors', async () => {
  const children = Array.from({ length: 7 }, (_, i) => ({ ...start, subCallId: 'child-' + i }))
  const { list, read } = journal([outer, ...children.map(call), ...children.toReversed().map(child =>
    settle({ ...result, ...child, isError: child === children[0] })), returned])
  const first = await list()
  assert.equal(first.records.length, 12)
  const second = await list(first.nextBeforeSeq)
  assert.equal(second.done, true)
  assert.deepEqual([...first.records, ...second.records].map(row => row.seq), Array.from({ length: 16 }, (_, i) => 15 - i))
  const failure = read(1, 14)
  assert.ok(failure.kind === 'recorded' && failure.outcome === 'tool-error')
  assert.equal(read(1, 13).kind, 'unavailable')
  assert.equal(read(0, 14).kind, 'unavailable')
  assert.equal(read(1, 15).kind, 'unavailable')
})

test('PTC output pages omit metadata and keep the Unicode boundaries of the original text', () => {
  const args = { command: 'x'.repeat(1987) + '😀 tail' }
  const text = 'x'.repeat(7999) + '😀 tail'
  const { read } = journal([outer, call({ ...start, arguments: args }),
    settle({ ...result, arguments: args, content: [{ type: 'text', text }] }), returned])
  const first = read(1, 2, 0)
  assert.ok(first.kind === 'recorded' && first.truncated)
  assert.equal(first.output, text.slice(0, 7999))
  assert.equal(first.arguments, JSON.stringify(args).slice(0, 1999))
  assert.equal(first.readMore?.record.offset, 7999)
  assert.equal(read(1, 2, 8000).kind, 'unavailable')
  const last = read(1, 2, 7999)
  assert.ok(last.kind === 'recorded' && last.output === '😀 tail')
})

test('unmatched, conflicting and malformed PTC identities cannot become observations', async () => {
  for (const invalid of [{ subCallId: 'other' }, { rootCallId: 'other' }, { parentCallId: 'other' }, { name: 'other' },
    { arguments: { command: 'another' } }, { arguments: undefined }, { turn: 5 }, { step: 3 }, { isError: undefined },
    { isError: 'false' }, { content: undefined }, { content: [{ type: 'text', text: 7 }] }]) {
    const { read, list } = journal([outer, call(), settle({ ...result, ...invalid }), returned])
    assert.equal(read().kind, 'unavailable', JSON.stringify(invalid))
    assert.ok((await list()).records.every(row => row.callId === root.callId))
  }
  for (const invalid of [{ subCallId: '' }, { subCallId: root.callId }, { rootCallId: '' }, { name: '' }, { arguments: undefined },
    { parentCallId: 'another' }, { rootCallId: 'other', parentCallId: 'other' }, { turn: 7, step: 1 }]) {
    const { read } = journal([outer, call({ ...start, ...invalid }), settle({ ...result, ...invalid }), returned])
    assert.equal(read().kind, 'unavailable', JSON.stringify(invalid))
  }
})

test('PTC evidence requires a unique enclosing run_code pair in the same step and captured session', () => {
  const wrong = (data: object) => ({ ...returned, data: { ...parentResult, ...data } })
  for (const rows of [
    [outer, call(), settle()], [outer, call(), settle(), wrong({ turn: 3 })], [outer, call(), settle(), wrong({ step: 3 })],
    [outer, call(), settle(), wrong({ message: { ...parentResult.message, isError: true } })],
    [outer, call(), settle(), { ...returned, surfaceOp: 'replace' }],
    [{ ...outer, data: { ...root, name: 'read' } }, call(), settle(), returned],
    [outer, call(), settle(), call(), returned], [outer, call(), settle(), settle(), returned],
    [outer, call(), settle(), returned, outer, returned], [outer, call(), settle(), returned, settle()],
    [outer, call(), settle(), returned, { ...outer, data: { ...root, callId: start.subCallId } }],
    [outer, call(), settle(), returned, call({ ...start, rootCallId: 'other', parentCallId: 'other' })],
    [outer, call(), settle(), { type: 'step/end', data: { turn: 4, step: 2 } }, returned],
    [returned, call(), settle(), outer],
  ]) assert.equal(journal(rows).read().kind, 'unavailable', JSON.stringify(rows))
  assert.equal(journal([call(), settle()]).read(0, 1).kind, 'unavailable')
  const { at, ref, events } = journal()
  const captured = sessionEvidenceSource(sessionId, 3, at)
  assert.equal(readCaptured(captured, ref(1, 2)).kind, 'unavailable', 'later parent result is outside the captured log')
  assert.equal(readCaptured(sessionEvidenceSource('other', events.length, at), ref(1, 2)).kind, 'unavailable')
})

test('a conflicting parent message source, missing payload or missing completion time fails closed', () => {
  const invalidSource = { ...returned, data: { ...parentResult, message: {
    ...parentResult.message, source: { kind: 'tool', callId: 'different' },
  } } }
  assert.equal(journal([outer, call(), settle(), invalidSource]).read().kind, 'unavailable')
  const legacy = { ...returned, data: { ...parentResult, message: {
    role: 'user', source: { kind: 'tool', callId: root.callId }, content: [{ ...parentResult.message, type: 'tool-result' }],
  } } }
  assert.equal(journal([outer, call(), settle(), legacy]).read().kind, 'recorded')
  const { events, read } = journal()
  const valid = events[2]!
  events[2] = { ...valid, time: NaN }
  assert.equal(read().kind, 'unavailable')
  events[2] = { ...valid, data: undefined } as unknown as SessionEvent
  assert.equal(read().kind, 'unavailable')
})

test('native evidence bypasses the dispatch index and one captured history is indexed only once', () => {
  const prefix = Array.from({ length: 4999 }, () => ({ type: 'user/message', data: {} }))
  prefix.push({ type: 'step/start', data: { turn: 4, step: 2 } })
  const { events, ref } = journal([...prefix, outer, call(), settle(), returned])
  let reads = 0
  const source = sessionEvidenceSource(sessionId, events.length, seq => { reads++; return events[seq] })
  assert.equal(readCaptured(source, ref(5000, 5003)).kind, 'recorded')
  assert.equal(reads, 2)
  assert.equal(readCaptured(source, ref(5001, 5002)).kind, 'recorded')
  assert.ok(reads < 24, 'older steps must not be scanned')
  const afterFirst = reads
  assert.equal(readCaptured(source, ref(5001, 5002), 0).kind, 'recorded')
  assert.ok(reads - afterFirst < 20)
})

test('an empty capture stays empty when the live session later gains a complete pair', () => {
  const { at, ref } = journal()
  let reads = 0
  const empty = sessionEvidenceSource(sessionId, 0, seq => { reads++; return at(seq) })
  assert.equal(readCaptured(empty, ref(1, 2)).kind, 'unavailable')
  assert.equal(reads, 0)
})

test('reused IDs in distinct steps cannot link two executions or hide either exact reference', async () => {
  const step = (type: string, step: number) => ({ type, data: { turn: 4, step } })
  const rows = [step('step/start', 2), outer, call(), settle(), returned, step('step/end', 2), step('step/start', 3),
    { ...outer, data: { ...root, step: 3 } }, call(), settle(), { ...returned, data: { ...parentResult, step: 3 } }, step('step/end', 3)]
  const { read, list } = journal(rows)
  assert.equal(read(2, 3).kind, 'recorded')
  assert.equal(read(8, 9).kind, 'recorded')
  assert.equal(read(2, 9).kind, 'unavailable')
  assert.deepEqual((await list()).records.filter(row => row.callId === start.subCallId).map(row => [row.seq, row.step]),
    [[9, 3], [8, 3], [3, 2], [2, 2]])
})

test('exactly 4096 step events are verifiable across a page, an unfinished or larger window is refused', async () => {
  const boundary = (type: string) => ({ type, data: { turn: 4, step: 2 } })
  for (const length of [4096, 4097]) {
    const filler = Array.from({ length: length - 4 }, () => ({ type: 'user/message', data: {} }))
    const { read, list } = journal([boundary('step/start'), outer, call(), ...filler, settle(), returned, boundary('step/end')])
    const first = await list()
    assert.equal(first.scanned, 4096)
    assert.equal(first.nextBeforeSeq, length + 2 - 4096)
    const second = await list(first.nextBeforeSeq)
    const children = [...first.records, ...second.records].filter(row => row.callId === start.subCallId)
    assert.deepEqual(children.map(row => row.seq), length === 4096 ? [length - 1, 2] : [])
    assert.equal(read(2, length - 1).kind, length === 4096 ? 'recorded' : 'unavailable')
  }
})

test('explicit step and turn markers must agree with the enclosing call and the direction of execution', () => {
  for (const marker of [
    { type: 'turn/start', data: { turn: 5 } }, { type: 'turn/end', data: { turn: 4 } },
    { type: 'step/start', data: { turn: 4, step: 1 } }, { type: 'step/end', data: { turn: 4, step: 2 } },
  ]) assert.equal(journal([marker, outer, call(), settle(), returned]).read(2, 3).kind, 'unavailable')
})
