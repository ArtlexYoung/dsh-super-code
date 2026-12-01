import { join } from 'node:path'
import type { PromiseFsClient, TreeEntry } from 'isomorphic-git'
import { library } from './library.js'

const { FileSystem, GitIndexManager, git } = library
const emptyStats = {
  ctimeSeconds: 0, ctimeNanoseconds: 0, mtimeSeconds: 0, mtimeNanoseconds: 0,
  dev: 0, ino: 0, uid: 0, gid: 0, size: 0,
}

export async function resetBuiltinIndex(
  options: { fs: PromiseFsClient; dir: string; cache: object }, head: string | null, paths: string[], signal: AbortSignal,
  writeIndex: (contents: Buffer | Uint8Array | string) => Promise<void>,
): Promise<boolean> {
  const gitdir = join(options.dir, '.git')
  const trees = new Map<string, Map<string, TreeEntry>>()
  const entries = new Map<string, TreeEntry>()
  for (const filepath of paths) {
    signal.throwIfAborted()
    let oid = head
    let entry: TreeEntry | undefined
    for (const name of filepath.split('/')) {
      if (!oid) { entry = undefined; break }
      let tree = trees.get(oid)
      if (!tree) {
        const result = await git.readTree({ ...options, oid })
        tree = new Map(result.tree.map(item => [item.path, item]))
        trees.set(oid, tree)
      }
      entry = tree.get(name)
      oid = entry?.type === 'tree' ? entry.oid : null
    }
    if (entry && entry.type !== 'tree') entries.set(filepath, entry)
  }

  // Do not cache uncommitted index entries in the repository's shared read cache.
  const fs = new FileSystem(options.fs)
  let changed = false
  fs.write = async (_file, contents) => {
    signal.throwIfAborted()
    await writeIndex(contents)
    changed = true
  }
  await GitIndexManager.acquire({ fs, gitdir, cache: {} }, index => {
    signal.throwIfAborted()
    for (const filepath of paths) {
      if (index.has({ filepath })) index.delete({ filepath })
    }
    // Reject a partial selection that would give a file and a directory the same name.
    const stagedPaths = new Set<string>(index.entries.map((entry: { path: string }) => entry.path))
    for (const [filepath, { mode, oid }] of entries) {
      index.insert({ filepath, oid, stats: { ...emptyStats, mode: Number.parseInt(mode, 8) } })
      stagedPaths.add(filepath)
    }
    for (const filepath of stagedPaths) {
      for (let split = filepath.indexOf('/'); split !== -1; split = filepath.indexOf('/', split + 1)) {
        const parent = filepath.slice(0, split)
        if (stagedPaths.has(parent) && (entries.has(parent) || entries.has(filepath))) throw new Error('WORKBENCH_GIT_CONFLICT')
      }
    }
  })
  return changed
}
