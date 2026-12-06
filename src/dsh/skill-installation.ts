/** Own only the copies installed below DSH's user Skill directory. */
import { constants } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { isDirectoryMetadata } from './directory-metadata.js'

const marker = '.super-code-skill.json'
const owner = 'dsh-super-code'
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const resourceSchema = z.array(z.tuple([z.string(), z.string(), sha256]))
const metadata = z.object({ owner: z.literal(owner), digest: sha256.optional() }).strict()
const cacheSchema = z.object({ owner: z.literal(owner), resources: resourceSchema, source: resourceSchema }).strict()
type Resources = z.infer<typeof resourceSchema>
type SkillDigest = { digest: string; resources: Resources }
const identity = (stat: import('node:fs').BigIntStats): string =>
  [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode].join(':')
export type SkillCopyError = 'conflict' | 'modified' | 'write-failed' | 'path-unavailable' | 'resource-missing' | 'resource-invalid'

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}

/** Include every resource and executable bit; never follow user-provided links. */
async function digest(root: string, previous: Resources = []): Promise<SkillDigest> {
  const hash = createHash('sha256'), resources: Resources = []
  const cached = new Map(previous.map(row => [row[0], row]))
  if (!(await lstat(root)).isDirectory()) throw new Error('Unsupported Skill directory')
  const walk = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (isDirectoryMetadata(entry)) continue
      if (!prefix && entry.name === marker) continue
      const path = join(directory, entry.name), name = prefix + entry.name
      if (entry.isSymbolicLink() || !entry.isFile() && !entry.isDirectory()) throw new Error('Unsupported Skill resource')
      if (entry.isDirectory()) { hash.update(JSON.stringify([name, 'directory'])); await walk(path, name + '/') }
      else {
        const before = await lstat(path, { bigint: true })
        if (!before.isFile()) throw new Error('Unsupported Skill resource')
        const revision = identity(before), saved = cached.get(name)
        const checksum = saved?.[1] === revision ? saved[2] : createHash('sha256').update(await readFile(path)).digest('hex')
        if (saved?.[1] !== revision && identity(await lstat(path, { bigint: true })) !== revision) throw new Error('Skill resource changed while reading')
        hash.update(JSON.stringify([name, 'file', Number(before.mode & 0o111n), checksum]))
        resources.push([name, revision, checksum])
      }
    }
  }
  await walk(root, '')
  return { digest: hash.digest('hex'), resources }
}

async function readMarker(directory: string): Promise<z.infer<typeof metadata> | false> {
  const info = await lstat(directory)
  if (!info.isDirectory() || info.isSymbolicLink()) return false
  const file = join(directory, marker)
  if (!await exists(file)) return false
  const infoFile = await lstat(file)
  if (!infoFile.isFile() || infoFile.isSymbolicLink()) return false
  try {
    const parsed = metadata.safeParse(JSON.parse(await readFile(file, 'utf8')))
    return parsed.success ? parsed.data : false
  } catch (error) { if (error instanceof SyntaxError) return false; throw error }
}

export class SkillDirectoryConflict extends Error {}

export function skillCopyError(error: unknown): SkillCopyError {
  if (error instanceof SkillDirectoryConflict) return 'conflict'
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code && ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EINVAL'].includes(code) ? 'path-unavailable' : 'write-failed'
}

/** An unmarked root is never adopted, even if its name matches ours. */
export async function prepareSkillDirectory(directory: string): Promise<void> {
  if (!await exists(directory)) {
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, marker), JSON.stringify({ owner }), { flag: 'wx' })
  }
  if (!await readMarker(directory)) throw new SkillDirectoryConflict('Skill directory conflict')
}

async function replaceCopy(target: string, source: string, directory: string, present: boolean, bundled?: SkillDigest): Promise<{ resources: Resources; source: Resources }> {
  const staging = await mkdtemp(join(directory, '.stage-'))
  const old = join(directory, '.retired-' + randomUUID())
  try {
    const next = join(staging, 'content')
    await cp(source, next, { recursive: true, errorOnExist: true, force: false, mode: constants.COPYFILE_FICLONE })
    const copied = await digest(next)
    // Check a newly installed copy against the same source observed for the upgrade.
    const original = bundled ?? await digest(source)
    if (copied.digest !== original.digest) throw new Error('Skill source changed while copying')
    await writeFile(join(next, marker), JSON.stringify({ owner, digest: copied.digest }))
    if (present) await rename(target, old)
    try { await rename(next, target) }
    catch (error) { if (present) await rename(old, target); throw error }
    if (present) await rm(old, { recursive: true })
    return { resources: copied.resources, source: original.resources }
  } finally { await rm(staging, { recursive: true, force: true }) }
}

async function readResourceCache(path: string): Promise<z.infer<typeof cacheSchema> | undefined> {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size > 8 * 1024 ** 2) return
    return cacheSchema.safeParse(JSON.parse(await readFile(path, 'utf8'))).data
  } catch { return undefined }
}

async function saveResourceCache(path: string, directory: string, cache: { resources: Resources; source: Resources }): Promise<void> {
  const temporary = join(directory, '.skill-cache-' + randomUUID())
  try {
    await writeFile(temporary, JSON.stringify({ owner, ...cache }), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally { await rm(temporary, { force: true }) }
}

export async function synchronizeSkillCopy(directory: string, id: string, source: string, enabled: boolean): Promise<{ available: boolean; error?: SkillCopyError }> {
  const target = join(directory, id)
  try {
    const present = await exists(target), record = present && await readMarker(target)
    const recorded = record && record.digest
    if (present && !recorded) return { available: false, error: 'conflict' }
    if (!present && !enabled) return { available: false }
    const cachePath = join(directory, `.super-code-resources-${id}.json`)
    const cache = await readResourceCache(cachePath)
    const store = async (next: { resources: Resources; source: Resources }): Promise<void> => {
      if (cache && JSON.stringify(cache) === JSON.stringify({ owner, ...next })) return
      if (!cache && await exists(cachePath)) return
      // The cache is optional. The original ownership marker remains compatible with older packages.
      await saveResourceCache(cachePath, directory, next).catch(() => {})
    }
    let bundled: SkillDigest | undefined
    if (record) {
      let current: SkillDigest
      try { current = await digest(target, cache?.resources) }
      catch { return { available: enabled, error: 'modified' } }
      if (current.digest !== recorded) return { available: enabled, error: 'modified' }
      if (!enabled) {
        await rm(target, { recursive: true })
        if (cache) await rm(cachePath, { force: true }).catch(() => {})
        return { available: false }
      }
      bundled = await digest(source, cache?.source)
      if (current.digest === bundled.digest) {
        await store({ resources: current.resources, source: bundled.resources })
        return { available: true }
      }
    }
    await store(await replaceCopy(target, source, directory, present, bundled))
    return { available: true }
  } catch (error) { return { available: false, error: skillCopyError(error) } }
}
