import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { MAX_FILE_BYTES } from '../files.js'
import type { HistoryBlob, HistoryCommit, HistoryReader } from './history-reader.js'

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const invalidOutput = () => new Error('WORKBENCH_GIT_NATIVE')
type GitObjectType = 'commit' | 'tree' | 'blob'

/** One ordered Git request at a time. Buffer only the current object. */
export class GitObjectBatch {
  private readonly stdout: AsyncIterator<Buffer>
  private readonly exited: Promise<void>
  private remaining: Buffer = Buffer.alloc(0)
  private stderr = ''

  constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly signal: AbortSignal,
    private readonly commandError: (stderr: string) => Error) {
    this.stdout = child.stdout[Symbol.asyncIterator]()
    this.exited = new Promise(resolve => child.once('close', () => resolve()))
    child.on('error', () => { /* EOF is reported by the pending read. */ })
    child.stdin.on('error', () => { /* A failed write reports through its callback. */ })
    child.stderr.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString('utf8')).slice(-8192) })
  }

  async read(oid: string, type: GitObjectType): Promise<Buffer | null> {
    this.signal.throwIfAborted()
    if (!objectId.test(oid)) throw invalidOutput()
    try {
      await new Promise<void>((resolve, reject) => this.child.stdin.write(`${oid}\n`, error => error ? reject(error) : resolve()))
      const header = await this.readHeader()
      if (header === `${oid} missing`) return null
      const [hash, objectType, length, extra] = header.split(' ')
      if (!hash || !objectId.test(hash) || objectType !== type || !length || !/^\d+$/.test(length) || extra !== undefined) throw invalidOutput()
      const size = Number(length)
      if (size > MAX_FILE_BYTES) throw new Error('WORKBENCH_FILE_SIZE')
      const bytes = await this.readBytes(size + 1)
      if (bytes[size] !== 10) throw invalidOutput()
      return bytes.subarray(0, size)
    } catch (error) {
      this.signal.throwIfAborted()
      if (error instanceof Error && error.message === 'WORKBENCH_FILE_SIZE') throw error
      throw this.commandError(this.stderr)
    }
  }

  async close(interrupt = false): Promise<void> {
    this.child.stdin.end()
    if (interrupt) {
      this.child.kill()
      // An oversized response can leave stdout paused with unread bytes, delaying close.
      this.child.stdout.destroy()
      this.child.stderr.destroy()
    }
    await this.exited
  }

  private async chunk(): Promise<Buffer> {
    const result = await this.stdout.next()
    if (result.done) throw invalidOutput()
    return result.value
  }

  private async readHeader(): Promise<string> {
    let end = this.remaining.indexOf(10)
    while (end < 0 && this.remaining.length <= 128) {
      this.remaining = Buffer.concat([this.remaining, await this.chunk()])
      end = this.remaining.indexOf(10)
    }
    if (end < 0 || end > 128) throw invalidOutput()
    const header = this.remaining.toString('ascii', 0, end)
    this.remaining = this.remaining.subarray(end + 1)
    return header
  }

  private async readBytes(length: number): Promise<Buffer> {
    if (this.remaining.length >= length) {
      const bytes = this.remaining.subarray(0, length)
      this.remaining = this.remaining.subarray(length)
      return bytes
    }
    const bytes = Buffer.allocUnsafe(length)
    for (let offset = 0; offset < length;) {
      if (!this.remaining.length) this.remaining = await this.chunk()
      const copied = this.remaining.copy(bytes, offset)
      this.remaining = this.remaining.subarray(copied)
      offset += copied
    }
    return bytes
  }
}

type NativeCommit = { tree: string; commit: HistoryCommit }
type TreeEntry = Pick<HistoryBlob, 'mode' | 'oid'>
type ReadGitObject = (oid: string, type: GitObjectType) => Promise<Buffer | null>

function parseCommit(oid: string, object: Buffer): NativeCommit {
  const text = object.toString('utf8'), separator = text.indexOf('\n\n'), header = text.slice(0, separator)
  const author = /^author (.*) <[^\n]*> (\d+) [+-]\d{4}$/m.exec(header)
  const tree = /^tree ([a-f0-9]+)$/m.exec(header)?.[1]
  if (separator < 0 || !author || !tree || tree.length !== oid.length || !objectId.test(tree)) throw invalidOutput()
  const parent = [...header.matchAll(/^parent ([a-f0-9]+)$/gm)].map(match => match[1]!)
  if (parent.some(id => id.length !== oid.length || !objectId.test(id))) throw invalidOutput()
  return { tree, commit: { oid, parent, message: text.slice(separator + 2), author: author[1]!, timestamp: Number(author[2]) } }
}

function findEntry(tree: Buffer, name: string, hashBytes: number): TreeEntry | null {
  // A raw tree stores each entry as mode, space, name, NUL and the binary object ID.
  const expected = Buffer.from(name)
  for (let offset = 0; offset < tree.length;) {
    const space = tree.indexOf(32, offset), end = tree.indexOf(0, offset)
    const next = end + 1 + hashBytes
    if (space <= offset || end <= space || next > tree.length) throw invalidOutput()
    if (tree.subarray(space + 1, end).equals(expected)) {
      const mode = tree.toString('ascii', offset, space)
      if (!/^[0-7]{5,6}$/.test(mode)) throw invalidOutput()
      return { mode: Number.parseInt(mode, 8), oid: tree.toString('hex', end + 1, next) }
    }
    offset = next
  }
  return null
}

export function batchedHistory(read: ReadGitObject, fallbackFile: HistoryReader['file'], deleted: HistoryReader['deleted']): HistoryReader {
  const commits = new Map<string, NativeCommit | null>()
  const commitAt = async (oid: string) => {
    if (commits.has(oid)) return commits.get(oid) ?? null
    const bytes = await read(oid, 'commit')
    const commit = bytes ? parseCommit(oid, bytes) : null
    commits.set(oid, commit)
    return commit
  }
  return {
    async commit(oid) { return (await commitAt(oid))?.commit ?? null },
    async file(oid, path) {
      const commit = await commitAt(oid)
      if (!commit) return null
      let treeId = commit.tree
      const parts = path.split('/')
      for (const [index, name] of parts.entries()) {
        const tree = await read(treeId, 'tree').catch(error => {
          // A very wide tree can exceed the buffer limit. Git can find the path without sending that entire tree.
          if (error instanceof Error && error.message === 'WORKBENCH_FILE_SIZE') return false as const
          throw error
        })
        if (tree === false) return fallbackFile(oid, path)
        if (!tree) return null
        const entry = findEntry(tree, name, treeId.length / 2)
        if (!entry) return null
        const kind = entry.mode & 0o170000
        if (index === parts.length - 1) {
          if (kind !== 0o100000 && kind !== 0o120000) return null
          return { ...entry, async content() {
            const bytes = await read(entry.oid, 'blob')
            if (!bytes) throw invalidOutput()
            return bytes
          } }
        }
        if (kind !== 0o040000) return null
        treeId = entry.oid
      }
      return null
    },
    deleted,
  }
}
