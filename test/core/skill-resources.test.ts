import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { importSkillResource, locateSkillResource, readResourceInventories } from '../../src/core/skill-resources.js'
import { skillCatalog } from '../../src/core/skill-catalog.js'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')

test('all seven Skill packages retain independently readable metadata and resource identities', async () => {
  const inventories = await readResourceInventories(new URL('../../builtin/skills/resources.json', import.meta.url).pathname)
  assert.equal(skillCatalog.length, 7)
  assert.deepEqual(Object.keys(inventories).sort(), skillCatalog.map(pack => pack.id).sort())
  for (const pack of skillCatalog) {
    assert.ok(inventories[pack.id].files.some(file => file.path.endsWith('SKILL.md')))
    assert.ok(inventories[pack.id].files.some(file => file.path === pack.license))
  }
})

test('local resource import validates content, publishes atomically and retains old versions on failure', async t => {
  const root = await mkdtemp(join(tmpdir(), 'skill-resources-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'input'), store = join(root, 'store'), builtin = join(root, 'builtin')
  await mkdir(source); await mkdir(builtin)
  const text = '# Example\n', files = [{ path: 'SKILL.md', sha256: hash(text), bytes: Buffer.byteLength(text), executable: false }]
  const inventory = { version: '1', revision: 'fixed', files, digest: hash(JSON.stringify(files)) }
  await writeFile(join(source, 'SKILL.md'), text, { mode: 0o600 })
  assert.equal((await locateSkillResource(builtin, store, 'example', inventory)).state, 'missing')
  const installed = await importSkillResource(store, source, 'example', inventory)
  assert.equal(await importSkillResource(store, source, 'example', inventory), installed)
  assert.equal((await locateSkillResource(builtin, store, 'example', inventory)).state, 'available')
  await writeFile(join(source, 'SKILL.md'), 'corrupted')
  await assert.rejects(importSkillResource(store, source, 'another', inventory), /differs/)
  assert.equal(await readFile(join(installed, 'SKILL.md'), 'utf8'), text)
  await symlink('SKILL.md', join(source, 'link'))
  await assert.rejects(importSkillResource(store, source, 'linked', inventory), /links/)
  await assert.rejects(importSkillResource(store, source, '../escape', inventory), /package id/)
  await writeFile(join(installed, 'SKILL.md'), 'tampered')
  await assert.rejects(locateSkillResource(builtin, store, 'example', inventory), /differs/)
})
