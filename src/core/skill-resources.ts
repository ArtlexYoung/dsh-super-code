import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const fileSchema = z.object({ path: z.string().refine(value => !!value && !value.includes('\\') && !value.includes('\0') && !value.includes(':')
  && !value.startsWith('/') && !value.split('/').some(part => !part || part === '.' || part === '..')),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative(), executable: z.boolean() }).strict()
export interface SkillResourceInventory {
  version: string; revision: string; digest: string
  files: { path: string; sha256: string; bytes: number; executable: boolean }[]
}
const inventorySchema: z.ZodType<SkillResourceInventory> = z.object({ version: z.string(), revision: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/), files: z.array(fileSchema) }).strict()
export type SkillResourceLocation = { state: 'available'; directory: string; source: 'builtin' | 'local'; digest: string }
  | { state: 'missing'; id: string; digest: string }
const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex')

/** The inventory ships with the program; imported content cannot choose its own expected hash. */
export async function readResourceInventories(file: string): Promise<Record<string, SkillResourceInventory>> {
  const inventories = z.record(z.string().regex(/^[a-z0-9-]+$/), inventorySchema).parse(JSON.parse(await readFile(file, 'utf8')))
  for (const inventory of Object.values(inventories)) {
    if (new Set(inventory.files.map(row => row.path)).size !== inventory.files.length || sha256(JSON.stringify(inventory.files)) !== inventory.digest) throw new Error('Invalid Skill resource inventory')
  }
  return inventories
}

async function directoryExists(path: string): Promise<boolean> {
  try { const info = await lstat(path); return info.isDirectory() && !info.isSymbolicLink() }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}

/** Source content is checked at import. The user-owned copy keeps its existing full integrity check. */
export async function locateSkillResource(builtin: string, store: string, id: string, inventory: SkillResourceInventory): Promise<SkillResourceLocation> {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid Skill package id')
  const imported = join(store, id, inventory.digest)
  try {
    if (await readFile(join(imported, 'Receipt.json'), 'utf8') === inventory.digest && await directoryExists(join(imported, 'content'))) {
      await verifySkillResource(join(imported, 'content'), inventory, { allowLocalMetadata: false })
      return { state: 'available', directory: join(imported, 'content'), source: 'local', digest: inventory.digest }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  const entry = inventory.files.find(file => /(?:^|\/)SKILL\.md$/.test(file.path))
  const present = entry && await lstat(join(builtin, id, entry.path)).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
  if (present?.isFile() && !present.isSymbolicLink()) {
    return { state: 'available', directory: join(builtin, id), source: 'builtin', digest: inventory.digest }
  }
  return { state: 'missing', id, digest: inventory.digest }
}

export async function verifySkillResource(directory: string, inventory: SkillResourceInventory, { allowLocalMetadata = true }: { allowLocalMetadata?: boolean } = {}): Promise<void> {
  const files: string[] = []
  const walk = async (path: string, prefix: string): Promise<void> => {
    if (!await directoryExists(path)) throw new Error('Invalid Skill resource directory')
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (['.DS_Store', '__pycache__', '.git', 'node_modules'].includes(entry.name) || entry.name.endsWith('.pyc')) {
        if (allowLocalMetadata) continue
        throw new Error(`Skill resource file set differs: ${prefix}${entry.name}`)
      }
      const name = prefix + entry.name
      if (entry.isDirectory()) { await walk(join(path, entry.name), name + '/'); continue }
      if (!entry.isFile()) throw new Error('Skill resources cannot contain links or special files')
      files.push(name)
    }
  }
  await walk(directory, '')
  if (JSON.stringify(files.sort()) !== JSON.stringify(inventory.files.map(row => row.path).sort())) throw new Error('Skill resource file set differs')
  for (const file of inventory.files) {
    const path = join(directory, file.path), info = await lstat(path)
    if (info.size !== file.bytes || sha256(await readFile(path)) !== file.sha256
      || process.platform !== 'win32' && Boolean(info.mode & 0o111) !== file.executable) throw new Error(`Skill resource differs: ${file.path}`)
  }
}

/** Import a local resource directory atomically. A failed/interrupted attempt never becomes active. */
export async function importSkillResource(store: string, source: string, id: string, inventory: SkillResourceInventory): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid Skill package id')
  inventory = inventorySchema.parse(inventory)
  if (sha256(JSON.stringify(inventory.files)) !== inventory.digest) throw new Error('Invalid Skill resource inventory')
  const parent = join(store, id), target = join(parent, inventory.digest)
  await mkdir(parent, { recursive: true })
  if (await directoryExists(target)) { await verifySkillResource(join(target, 'content'), inventory, { allowLocalMetadata: false }); return join(target, 'content') }
  await verifySkillResource(source, inventory)
  const stage = await mkdtemp(join(parent, '.import-'))
  try {
    const content = join(stage, 'content')
    await mkdir(content)
    for (const file of inventory.files) {
      const destination = join(content, file.path)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(join(source, file.path), destination)
    }
    await verifySkillResource(join(stage, 'content'), inventory, { allowLocalMetadata: false })
    await writeFile(join(stage, 'Receipt.json'), inventory.digest, { flag: 'wx' })
    try { await rename(stage, target) }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await verifySkillResource(join(target, 'content'), inventory, { allowLocalMetadata: false })
    }
    return join(target, 'content')
  } finally { await rm(stage, { recursive: true, force: true }) }
}
