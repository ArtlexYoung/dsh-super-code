import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'
import { FILE_BLOCK_BYTES, MAX_BLOCK_FILE_BYTES, largeBlockBounds, largeBlockSchema, largeFileVersion } from './large-file.js'

interface BlockLines { breaks: number; startsWithLF?: boolean; endsWithCR?: boolean; empty?: boolean }
interface LineRequest { version: string; line: number; edits: (BlockLines & { offset: number })[] }

export const largeLineSchema: z.ZodType<LineRequest> = largeBlockSchema.pick({ version: true }).extend({
  line: z.int().min(1).max(MAX_BLOCK_FILE_BYTES + 1),
  edits: z.array(largeBlockSchema.pick({ offset: true }).extend({ breaks: z.int().min(0).max(FILE_BLOCK_BYTES * 4),
    startsWithLF: z.boolean().optional(), endsWithCR: z.boolean().optional(), empty: z.boolean().optional(),
  }).strict()).max(128),
}).strict()
export interface LargeLineLocation { block: number; line: number }
interface LineIndex { version: string; blocks: BlockLines[] }
const READ_BYTES = 2 * 1024 * 1024

export class LargeFileLines {
  private readonly indexes = new Map<string, LineIndex>()
  constructor(private readonly fs: FileSystem) {}

  async locate(target: FsTarget, { version, line, edits }: z.infer<typeof largeLineSchema>, signal?: AbortSignal): Promise<LargeLineLocation> {
    const { size } = await largeFileVersion(this.fs, target, version, signal)
    const key = target.targetKey, cached = this.indexes.get(key)
    const index = cached?.version === version ? cached : { version, blocks: [] }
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
      if (block === index.blocks.length && size) await this.extend(target, index, size, signal)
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

  private async extend(target: FsTarget, index: LineIndex, size: number, signal?: AbortSignal): Promise<void> {
    const block = index.blocks.length, offset = block * FILE_BLOCK_BYTES
    const length = Math.min(size - offset, READ_BYTES)
    const preceding = offset ? 1 : 0
    const rangeLength = Math.min(size - offset, length + 3) + preceding
    const bytes = await this.fs.readByteRange(target, { offset: offset - preceding, length: rangeLength }, signal)
    signal?.throwIfAborted()
    if (bytes.length !== rangeLength) throw new Error('WORKBENCH_CONFLICT')
    if (index.blocks.length !== block) return
    for (let start = preceding; start < preceding + length; start += FILE_BLOCK_BYTES) {
      const [first, last] = largeBlockBounds(bytes, start)
      const end = start + last
      let breaks = 0, previous = -1
      for (let position = start + first; position < end; position++) {
        const byte = bytes[position]!
        if (byte === 13 || byte === 10 && previous !== 13) breaks++
        previous = byte
      }
      index.blocks.push({ breaks, startsWithLF: bytes[start + first] === 10, endsWithCR: previous === 13, empty: first >= last })
    }
  }
}
