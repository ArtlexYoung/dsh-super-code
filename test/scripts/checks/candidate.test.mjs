import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { freezeCandidate, readCandidate } from '../../../scripts/checks/candidate.mjs';
import { buildDirectories, buildIdentity, outputIdentity, readJson } from '../../../scripts/checks/identity.mjs';

async function packagingFixture(t, name, verbose = false) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-pack-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'output'), cache = join(root, 'shared');
  for (const [key, value] of Object.entries({ npm_config_cache: cache, npm_config_offline: 'true', ...(verbose ? { npm_config_loglevel: 'verbose' } : {}) })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  for (const path of [...buildDirectories, 'docs', 'lib', 'dist']) {
    await mkdir(join(root, path));
    await writeFile(join(root, path, 'index.js'), 'export default 1;\n');
  }
  for (const tool of ['typescript', 'esbuild']) {
    const dir = join(root, 'node_modules', tool);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: tool, version: '1.0.0' }));
  }
  for (const path of ['package-lock.json', 'tsconfig.json', 'cordis.patch.yml', 'README.md', 'README.en.md', 'LICENSE']) {
    await writeFile(join(root, path), '{}\n');
  }
  const pkg = { name, version: '0.0.1', files: ['lib', 'dist'] };
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg));
  await mkdir(join(root, '.development/build'), { recursive: true });
  await writeFile(join(root, '.development/build/Build.json'), JSON.stringify({
    schema: 1, inputDigest: (await buildIdentity(root)).digest, outputDigest: (await outputIdentity(root)).digest,
  }));
  await mkdir(directory);
  await mkdir(cache);
  await writeFile(join(directory, 'pack-cache-existing'), 'keep');
  await writeFile(join(cache, 'existing'), 'keep');
  return { root, directory, cache };
}

test('offline candidate packaging keeps the archive without caching a second copy in npm', async t => {
  const { root, directory, cache } = await packagingFixture(t, 'dsh-super-code');
  const candidate = await freezeCandidate(root, directory);
  assert.deepEqual(await readCandidate(candidate.manifest), candidate);
  assert.equal((await readJson(join(directory, 'Pack.log')))[0].size, candidate.bytes);
  assert.ok(candidate.files.some(file => file.path === 'lib/index.js'));
  assert.equal(await readFile(join(directory, 'pack-cache-existing'), 'utf8'), 'keep');
  assert.equal(await readFile(join(cache, 'existing'), 'utf8'), 'keep');
  assert.ok(!(await readdir(cache)).includes('_cacache'), 'shared npm cache contains the packed candidate');
  assert.deepEqual((await readdir(directory)).sort(), ['Candidate.json', 'Pack.log', 'Pack.stderr.log', 'dsh-super-code-0.0.1.tgz', 'pack-cache-existing']);
});

test('npm diagnostic output stays available without corrupting the candidate JSON', async t => {
  const { root, directory } = await packagingFixture(t, 'dsh-super-code', true);
  const candidate = await freezeCandidate(root, directory);
  const [packed] = await readJson(join(directory, 'Pack.log'));
  assert.equal(packed.filename, 'dsh-super-code-' + candidate.version + '.tgz');
  assert.match(await readFile(join(directory, 'Pack.stderr.log'), 'utf8'), /npm (verbose|verb|info)/);
});

test('a rejected package keeps its private diagnostics and leaves the shared cache alone', async t => {
  const { root, directory, cache } = await packagingFixture(t, 'unexpected-package');
  await assert.rejects(freezeCandidate(root, directory), /Unexpected package identity/);
  const entries = await readdir(directory, { withFileTypes: true });
  assert.ok(entries.some(entry => entry.isDirectory() && entry.name.startsWith('pack-cache-')));
  assert.ok(entries.some(entry => entry.isDirectory() && entry.name.startsWith('package-')));
  assert.ok(!entries.some(entry => entry.name === 'Candidate.json'));
  assert.equal((await readJson(join(directory, 'Pack.log')))[0].name, 'unexpected-package');
  assert.deepEqual(await readdir(cache), ['existing']);
});
