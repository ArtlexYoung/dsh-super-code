import { addAbortListener } from 'node:events'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import { FILE_BLOCK_BYTES, MAX_BLOCK_FILE_BYTES, largeBlockSchema, largeFileVersion, readLargeBlocks } from './large-file.js'

interface BlockLines { breaks: number; startsWithLF?: boolean; endsWithCR?: boolean; empty?: boolean }
interface LineRequest { version: string; encoding?: 'gbk' | undefined; line: number; edits: (BlockLines & { offset: number })[] }

export const largeLineSchema: z.ZodType<LineRequest> = largeBlockSchema.pick({ version: true, encoding: true }).extend({
  line: z.int().min(1).max(MAX_BLOCK_FILE_BYTES + 1),
  edits: z.array(largeBlockSchema.pick({ offset: true }).extend({ breaks: z.int().min(0).max(FILE_BLOCK_BYTES * 4),
    startsWithLF: z.boolean().optional(), endsWithCR: z.boolean().optional(), empty: z.boolean().optional(),
  }).strict()).max(128),
}).strict()
export interface LargeLineLocation { block: number; line: number }
interface LineIndex { version: string; encoding?: 'gbk' | undefined; blocks: BlockLines[]; extending?: Promise<void> }
const READ_BLOCKS = 32

export class LargeFileLines {
  private readonly indexes = new Map<string, LineIndex>()
  constructor(private readonly fs: FileSystem) {}

  async locate(target: FsTarget, { version, encoding, line, edits }: z.infer<typeof largeLineSchema>, signal?: AbortSignal): Promise<LargeLineLocation> {
    const { size } = await largeFileVersion(this.fs, target, version, signal)
    const key = target.targetKey, cached = this.indexes.get(key)
    const index: LineIndex = cached?.version === version && cached.encoding === encoding ? cached : { version, encoding, blocks: [] }
    this.indexes.delete(key); this.indexes.set(key, index)
    if (this.indexes.size > 4) this.indexes.delete(this.indexes.keys().next().value!)
    const changes = new Map(edits.map(edit => [edit.offset / FILE_BLOCK_BYTES, edit]))
    if (changes.size !== edits.length || edits.some(edit => edit.offset >= size)) throw new Error('WORKBENCH_RANGE')
    let remaining = line - 1, endsWithCR = false
    const blocks = Math.max(1, Math.ceil(size / FILE_BLOCK_BYTES))
    for (let block = 0; block < blocks; block++) {
      signal?.throwIfAborted()
      if (!remaining) {
        await largeFileVersion(this.fs, target, version, signal)
        return { block, line: 0 }
      }
      if (block === index.blocks.length && size) {
        // Each shared read covers at most 2 MiB. Cancelling one view must not cancel the other.
        index.extending ??= this.extend(target, index, size).finally(() => { index.extending = undefined })
        if (!signal) await index.extending
        if (signal) {
          let listener: ReturnType<typeof addAbortListener> | undefined
          const cancelled = new Promise<never>((_resolve, reject) => { listener = addAbortListener(signal, () => reject(signal.reason)) })
          try { await Promise.race([index.extending, cancelled]) }
          finally { listener?.[Symbol.dispose]() }
        }
      }
      const data = changes.get(block) ?? index.blocks[block]
      if (!data || data.empty) continue
      const joinedCRLF = endsWithCR && data.startsWithLF ? 1 : 0
      if (remaining <= data.breaks - joinedCRLF) {
        await largeFileVersion(this.fs, target, version, signal)
        return { block, line: remaining + joinedCRLF }
      }
      remaining -= data.breaks - joinedCRLF
      endsWithCR = data.endsWithCR === true
    }
    throw new Error('WORKBENCH_LARGE_LINE_RANGE')
  }

  private async extend(target: FsTarget, index: LineIndex, size: number): Promise<void> {
    const block = index.blocks.length, offset = block * FILE_BLOCK_BYTES
    const blocks = await readLargeBlocks(this.fs, target, offset, Math.min(READ_BLOCKS, Math.ceil((size - offset) / FILE_BLOCK_BYTES)), index.version, undefined, index.encoding)
    if (index.blocks.length !== block) return
    for (const { text } of blocks) {
      let breaks = 0, previous = -1
      for (let position = 0; position < text.length; position++) {
        const character = text.charCodeAt(position)
        if (character === 13 || character === 10 && previous !== 13) breaks++
        previous = character
      }
      index.blocks.push({ breaks, startsWithLF: text.startsWith('\n'), endsWithCR: previous === 13, empty: !text.length })
    }
  }
}
