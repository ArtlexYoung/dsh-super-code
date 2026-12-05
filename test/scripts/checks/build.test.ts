import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
// The build runner is executable JavaScript and intentionally shares the actual implementation.
// @ts-ignore no declaration is needed for repository-only build scripts
import { publishOutputs, relocateSourceMaps } from '../../../scripts/checks/build.mjs'
// @ts-ignore repository-only build scripts
import { buildIdentity, fileInventory, filesUnder } from '../../../scripts/checks/identity.mjs'
// @ts-ignore repository-only build scripts
import { checkCatalog, discoverTests } from '../../../scripts/checks/catalog.mjs'

test('publishing clean outputs removes renamed modules without touching another checkout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-build-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const stage = join(root, 'stage')
  for (const directory of ['lib', 'dist', 'stage/lib', 'stage/dist', 'other/lib']) await mkdir(join(root, directory), { recursive: true })
  await writeFile(join(root, 'lib/old.js'), 'old')
  await writeFile(join(root, 'other/lib/untouched.js'), 'other')
  await writeFile(join(stage, 'lib/new.js'), 'new')
  await writeFile(join(stage, 'dist/client.js'), 'client')
  await publishOutputs(root, stage)
  assert.deepEqual(await readdir(join(root, 'lib')), ['new.js'])
  assert.equal(await readFile(join(root, 'other/lib/untouched.js'), 'utf8'), 'other')
})

test('a failed output publication restores the previous complete outputs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-build-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const stage = join(root, 'stage')
  for (const directory of ['lib', 'dist', 'stage/lib']) await mkdir(join(root, directory), { recursive: true })
  await writeFile(join(root, 'lib/original.js'), 'original')
  await writeFile(join(root, 'dist/client.js'), 'previous-client')
  await writeFile(join(stage, 'lib/new.js'), 'new')
  await assert.rejects(publishOutputs(root, stage), { code: 'ENOENT' })
  assert.deepEqual(await readdir(join(root, 'lib')), ['original.js'])
  assert.equal(await readFile(join(root, 'dist/client.js'), 'utf8'), 'previous-client')
})

test('source and declaration maps retain their source after staged outputs move', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-maps-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const temporary = join(root, 'stage')
  await mkdir(join(temporary, 'lib/nested'), { recursive: true })
  for (const suffix of ['js.map', 'd.ts.map']) {
    await writeFile(join(temporary, `lib/nested/example.${suffix}`), JSON.stringify({ version: 3, sources: ['../../../src/nested/example.ts'] }))
  }
  await relocateSourceMaps(temporary, root)
  for (const suffix of ['js.map', 'd.ts.map']) {
    assert.deepEqual(JSON.parse(await readFile(join(temporary, `lib/nested/example.${suffix}`), 'utf8')).sources, ['../../src/nested/example.ts'])
  }
})

test('input inventory detects additions, renames, deletion and executable changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-inputs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const identity = async () => (await fileInventory(root, await filesUnder(root))).digest
  await writeFile(join(root, 'first.ts'), 'export const first = 1')
  const initial = await identity()
  await rename(join(root, 'first.ts'), join(root, 'renamed.ts'))
  const renamed = await identity(); assert.notEqual(initial, renamed)
  await writeFile(join(root, 'added.ts'), 'export const second = 2')
  assert.notEqual(renamed, await identity())
  await rm(join(root, 'added.ts'))
  assert.equal(renamed, await identity())
  await chmod(join(root, 'renamed.ts'), 0o755)
  assert.notEqual(renamed, await identity())
  await symlink('renamed.ts', join(root, 'link.ts'))
  await assert.rejects(filesUnder(root), /explicit input mapping/)
})

test('full mode schedules all TS tests exactly once and explicitly registers independent suites', async () => {
  const root = new URL('../../../', import.meta.url).pathname
  const suites = await discoverTests(root)
  const expected = (await filesUnder(root, 'test')).filter((path: string) => path.endsWith('.test.ts')).sort()
  assert.deepEqual([...suites.source, ...suites.package].sort(), expected)
  assert.equal(new Set([...suites.source, ...suites.package]).size, expected.length)
  assert.ok(suites.scripts.includes('test/readme/update-trends.test.mjs'))
  assert.ok(suites.scripts.includes('runtime/storage/session-snapshots.test.mjs'))
  assert.equal(checkCatalog.filter((check: { modes: string[]; candidate?: boolean }) => check.modes.includes('full') && check.candidate).length, 1)
})

test('acceptance-only edits preserve build identity but remain part of candidate identity', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-build-inputs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const repository = new URL('../../../', import.meta.url).pathname
  await symlink(join(repository, 'node_modules'), join(root, 'node_modules'), 'dir')
  for (const directory of ['src', 'client', 'builtin', 'runtime', 'presets', 'locales', 'docs', 'scripts/acceptance', 'scripts/updates', 'scripts/checks', 'scripts/skills']) {
    await mkdir(join(root, directory), { recursive: true })
  }
  for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'cordis.patch.yml', 'README.md', 'README.en.md', 'LICENSE']) {
    await writeFile(join(root, name), '{}')
  }
  await writeFile(join(root, 'src/main.ts'), 'export const value = 1')
  const before = await buildIdentity(root)
  const candidateBefore = await buildIdentity(root, { distribution: true })
  for (const name of ['acceptance/runner.mjs', 'updates/run.mjs', 'checks/browser.mjs', 'checks/browser-inputs.json']) {
    await writeFile(join(root, 'scripts', name), 'export const updated = true')
  }
  assert.equal((await buildIdentity(root)).digest, before.digest)
  assert.notEqual((await buildIdentity(root, { distribution: true })).digest, candidateBefore.digest)
  for (const name of ['src/main.ts', 'scripts/checks/build.mjs', 'scripts/checks/unknown-helper.mjs', 'scripts/skills/resources.mjs']) {
    const prior = await buildIdentity(root)
    await writeFile(join(root, name), 'export const changed = true')
    assert.notEqual((await buildIdentity(root)).digest, prior.digest, name)
  }
})
