import { z } from 'zod'

export type JsonStyle = 'idea' | 'twoSpaces' | 'fourSpaces' | 'tabs' | 'compact'
export const jsonStyleSchema: z.ZodType<JsonStyle> = z.enum(['idea', 'twoSpaces', 'fourSpaces', 'tabs', 'compact'])
type Phase = 'firstKey' | 'key' | 'colon' | 'firstValue' | 'value' | 'next'
interface Container { close: '}' | ']'; phase: Phase }
const fail = (): never => { throw new Error('WORKBENCH_JSON_INVALID') }
const numberNext: Record<string, (digit: string) => string | undefined> = {
  start: digit => digit === '-' ? 'minus' : digit === '0' ? 'zero' : /^[1-9]$/.test(digit) ? 'integer' : undefined,
  minus: digit => digit === '0' ? 'zero' : /^[1-9]$/.test(digit) ? 'integer' : undefined,
  zero: digit => digit === '.' ? 'dot' : /^[eE]$/.test(digit) ? 'exponent' : undefined,
  integer: digit => /^[0-9]$/.test(digit) ? 'integer' : numberNext.zero!(digit),
  dot: digit => /^[0-9]$/.test(digit) ? 'fraction' : undefined,
  fraction: digit => /^[0-9]$/.test(digit) ? 'fraction' : /^[eE]$/.test(digit) ? 'exponent' : undefined,
  exponent: digit => /^[+-]$/.test(digit) ? 'sign' : numberNext.sign!(digit),
  sign: digit => /^[0-9]$/.test(digit) ? 'exponentDigits' : undefined,
  exponentDigits: digit => numberNext.sign!(digit),
}

/** Keep token spelling, object key order, and duplicates while validating incrementally. */
export async function* formatJson(source: AsyncIterable<string | Uint8Array> | Iterable<string>, style: JsonStyle, signal?: AbortSignal, lineEnding = '\n'): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true })
  const units = { idea: '  ', twoSpaces: '  ', fourSpaces: '    ', tabs: '\t', compact: '' }
  const indent = units[style], space = (depth: number): string => style === 'compact' ? '' : lineEnding + indent.repeat(depth)
  const stack: Container[] = []
  let root = false, output = '', trailing = 0, afterCR = false, quoted = false, escape = false, hex = 0, number = '', literal = '', atStart = true
  const value = (): void => {
    const frame = stack.at(-1)
    if (!frame) { if (root) fail(); root = true; return }
    if (frame.phase !== 'value' && frame.phase !== 'firstValue') fail()
    if (frame.phase === 'firstValue') output += space(stack.length)
    frame.phase = 'next'
  }
  const consume = (input: string): void => {
    for (let index = 0; index < input.length; index++) {
      const character = input[index]!
      if (atStart) { atStart = false; if (character === '\ufeff') { output += character; continue } }
      if (quoted) {
        if (hex) { if (!/^[\da-f]$/i.test(character)) fail(); hex-- }
        else if (escape) { if (character === 'u') hex = 4; else if (!'"\\/bfnrt'.includes(character)) fail(); escape = false }
        else if (character === '\\') escape = true
        else if (character === '"') quoted = false
        else if (character.charCodeAt(0) < 32) fail()
        output += character; continue
      }
      if (literal) {
        if (character !== literal[0]) fail()
        literal = literal.slice(1); output += character; continue
      }
      if (number) {
        const next = numberNext[number]!(character)
        if (next) { number = next; output += character; continue }
        if (!['zero', 'integer', 'fraction', 'exponentDigits'].includes(number)) fail()
        number = ''
      }
      if (' \t\r\n'.includes(character)) {
        if (style === 'idea' && root && stack.length === 0) {
          if (character === '\r' || character === '\n' && !afterCR) trailing++
          afterCR = character === '\r'
        }
        continue
      }
      const frame = stack.at(-1)
      if (character === '}' || character === ']') {
        if (!frame || frame.close !== character || !['firstKey', 'firstValue', 'next'].includes(frame.phase)) fail()
        stack.pop()
        if (frame?.phase === 'next') output += space(stack.length)
      } else if (character === ',') {
        if (!frame || frame.phase !== 'next') fail()
        if (frame) frame.phase = frame.close === '}' ? 'key' : 'value'
        output += ',' + space(stack.length); continue
      } else if (character === ':') {
        if (frame?.phase !== 'colon') fail()
        if (frame) frame.phase = 'value'
        output += style === 'compact' ? ':' : ': '; continue
      } else if (character === '"' && frame && ['firstKey', 'key'].includes(frame.phase)) {
        if (frame.phase === 'firstKey') output += space(stack.length)
        frame.phase = 'colon'; quoted = true
      } else {
        value()
        if (character === '{' || character === '[') {
          if (stack.length >= 512) throw new Error('WORKBENCH_JSON_DEPTH')
          stack.push(character === '{' ? { close: '}', phase: 'firstKey' } : { close: ']', phase: 'firstValue' })
        } else if (character === '"') quoted = true
        else if (character === 't') literal = 'rue'
        else if (character === 'f') literal = 'alse'
        else if (character === 'n') literal = 'ull'
        else number = numberNext.start!(character) ?? fail()
      }
      output += character
    }
  }
  for await (const piece of source) {
    signal?.throwIfAborted()
    const input = typeof piece === 'string' ? piece : decoder.decode(piece, { stream: true })
    for (let index = 0; index < input.length;) {
      let end = Math.min(input.length, index + 4096)
      if (end < input.length && /[\uD800-\uDBFF]/.test(input[end - 1]!)) end++
      consume(input.slice(index, end)); index = end
      if (output.length >= 64 * 1024) { yield output; output = '' }
    }
  }
  consume(decoder.decode())
  if (!root || stack.length || quoted || literal || number && !['zero', 'integer', 'fraction', 'exponentDigits'].includes(number)) fail()
  if (output) yield output
  while (trailing > 0) {
    signal?.throwIfAborted()
    const count = Math.min(trailing, 16 * 1024)
    yield lineEnding.repeat(count)
    trailing -= count
  }
}
