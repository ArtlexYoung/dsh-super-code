import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { FILE_BLOCK_BYTES, largeFileVersion, readLargeBlocks } from './large-file.js'
import { searchExpression, searchText, type SearchLocation, type SearchQuery } from './search-query.js'

export async function* searchLargeText(fs: FileSystem, target: FsTarget, version: string, size: number, query: SearchQuery, signal: AbortSignal): AsyncGenerator<SearchLocation[]> {
  const expression = searchExpression(query), queryLength = searchText(query.search).length
  let batch: SearchLocation[] = [], preceding = '', consumed = 0, line = 0, column = 0
  let previous: { block: number; text: string } | undefined
  const scan = function* ({ block, text }: { block: number; text: string }, next: string): Generator<SearchLocation[]> {
    const window = preceding + text + next.slice(0, queryLength + 2)
    const base = preceding.length, end = base + text.length
    expression.lastIndex = base + consumed
    consumed = 0
    let blockLine = 0, localStart = base
    const breaks = /\n/g
    breaks.lastIndex = base
    let nextBreak = breaks.exec(window)
    for (let match = expression.exec(window); match && match.index < end; match = expression.exec(window)) {
      signal.throwIfAborted()
      while (nextBreak && nextBreak.index < match.index) {
        localStart = nextBreak.index + 1; blockLine++; nextBreak = breaks.exec(window)
      }
      const character = match.index - localStart
      const sample = Math.max(localStart, match.index - 80)
      batch.push({ line: line + blockLine, character: character + (blockLine ? 0 : column), length: match[0].length,
        lineText: window.slice(sample, Math.min(sample + 240, nextBreak?.index ?? window.length)),
        sampleStart: sample - localStart + (blockLine ? 0 : column),
        large: { block, line: blockLine, character, length: Math.min(match[0].length, end - match.index) } })
      consumed = Math.max(0, expression.lastIndex - end)
      if (batch.length === 256) { yield batch; batch = [] }
    }
    // The next block begins on the same line unless the previous block ended in a newline.
    const newline = text.lastIndexOf('\n')
    line += blockLine
    for (; nextBreak && nextBreak.index < end; nextBreak = breaks.exec(window)) line++
    column = newline < 0 ? column + text.length : text.length - newline - 1
    preceding = text.slice(/[\uDC00-\uDFFF]$/.test(text) ? -2 : -1) || preceding
  }
  const chunkCount = 32
  for (let offset = 0; offset < size; offset += FILE_BLOCK_BYTES * chunkCount) {
    for (const block of await readLargeBlocks(fs, target, offset, chunkCount, version, signal)) {
      signal.throwIfAborted()
      const next = { block: block.offset / FILE_BLOCK_BYTES, text: searchText(block.text) }
      if (previous) yield* scan(previous, next.text)
      previous = next
    }
    if (batch.length) { yield batch; batch = [] }
  }
  if (previous) yield* scan(previous, '')
  await largeFileVersion(fs, target, version, signal)
  if (batch.length) {
    yield batch
    await largeFileVersion(fs, target, version, signal)
  }
}
