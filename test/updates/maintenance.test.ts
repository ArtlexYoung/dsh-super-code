import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm, readFile, realpath, access, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safePath, blobHash, mappings, adaptOil, command, inspectSource, readSources, inspectionInputs } from '../../scripts/updates/sources.mjs';
import { parseOptions, inspectUpdates, applyUpdates } from '../../scripts/updates/run.mjs';
import { acquireLock, updateCheckout } from '../../scripts/updates/checkout.mjs';
import { auditLock, newestVersion } from '../../scripts/updates/dependencies.mjs';
import { developmentInstall } from '../../scripts/updates/install.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url));

test('maintenance requires a separate explicit branch and known targets', async () => {
  for (const args of [['--apply'], ['--apply', '--branch', 'main'], ['--apply', '--branch', 'feat/../main']]) assert.throws(() => parseOptions(args));
  await assert.rejects(inspectUpdates(project, ['unknown']), /Unknown update target/);
  assert.deepEqual(parseOptions(['--only', 'oil-ui,dependencies:marked']).only, ['oil-ui', 'dependencies:marked']);
});

test('inspection identity changes when installed metadata changes, not when notes change', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-inspection-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'builtin/skills/example'), { recursive: true });
  await writeFile(join(root, 'builtin/skills/catalog.json'), JSON.stringify([{ id: 'example' }]));
  for (const path of ['package.json', 'package-lock.json', 'builtin/skills/example/distribution.json', 'builtin/skills/example/LICENSE']) await writeFile(join(root, path), '{}');
  const before = await inspectionInputs(root);
  await writeFile(join(root, 'notes.md'), 'unrelated');
  assert.deepEqual(await inspectionInputs(root), before);
  await writeFile(join(root, 'builtin/skills/example/distribution.json'), '{"version":"2"}');
  const after = await inspectionInputs(root);
  assert.deepEqual(after.filter((row, i) => row.sha256 !== before[i].sha256).map(row => row.path), ['builtin/skills/example/distribution.json']);
});

test('inspection selects defaults and update policies from the target checkout', async t => {
  const checkout = await mkdtemp(join(tmpdir(), 'super-code-candidate-catalog-'));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  const bundle = join(checkout, 'builtin/skills/candidate-only');
  await mkdir(bundle, { recursive: true });
  const update = { policy: 'manual', repo: 'candidate/repo', reason: 'Candidate policy' };
  await writeFile(join(checkout, 'builtin/skills/catalog.json'), JSON.stringify([{ id: 'candidate-only', update }]));
  await writeFile(join(bundle, 'distribution.json'), JSON.stringify({ version: '1.0.0', revision: 'a'.repeat(40) }));
  await writeFile(join(checkout, 'package.json'), JSON.stringify({ dependencies: {}, devDependencies: {} }));
  await writeFile(join(checkout, 'package-lock.json'), JSON.stringify({ packages: {} }));
  const report = await inspectUpdates(checkout);
  assert.deepEqual(report.targets, ['candidate-only', 'dependencies']);
  assert.deepEqual(report.failures, []);
  assert.equal(report.skills[0].repo, update.repo);
  assert.equal(report.skills[0].reason, update.reason);
  assert.equal(report.skills[0].updateStatus, 'manual');
  await assert.rejects(inspectUpdates(checkout, ['oil-ui']), /Unknown update target/);
});

test('upstream paths cannot escape or alias the candidate on Unix or Windows', () => {
  for (const path of ['../outside', '/tmp/a', 'C:/a', 'a\\b', 'a/.git/config', 'a/.GIT/config', 'a\nname', 'a/./b', 'a//b', 'a/CON.txt', 'a/file.']) assert.throws(() => safePath(path), path);
  assert.equal(safePath('skills/research/SKILL.md'), 'skills/research/SKILL.md');
  assert.equal(blobHash(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('distribution includes official resources and excludes standalone oil updates', () => {
  const files = ['LICENSE', 'SKILL.md', 'scripts/check_update.py', 'scripts/shoot.mjs', 'assets/readme/a.png', 'assets/fonts/OFL.txt'];
  assert.deepEqual(mappings({ id: 'oil-ui' }, files, {}), [['LICENSE', 'LICENSE'], ['SKILL.md', 'SKILL.md'], ['scripts/shoot.mjs', 'scripts/shoot.mjs'], ['assets/fonts/OFL.txt', 'assets/fonts/OFL.txt']]);
  assert.throws(() => mappings({ id: 'mattpocock' }, [], { skills: ['./a/tdd', './b/tdd'] }), /Duplicate/);
  const content = adaptOil('---\nname: oil-ui\nallowed-tools:\n  - shell\n---\n## 开始前\nrun updater\n## 使用\nKeep this\n');
  assert.ok(!content.includes('run updater') && !content.includes('allowed-tools'));
  assert.match(content, /Keep this/);
  assert.throws(() => adaptOil('## Changed layout'), /needs review/);
});

test('only bundled or reviewed Skill licenses pass inspection', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-license-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = (await readSources(project)).find(candidate => candidate.id === 'openspec')!;
  const bundle = join(root, 'builtin/skills/openspec');
  const originalLicense = 'MIT License\nCopyright (c) OpenSpec Contributors\n';
  const reviewedLicense = (await readFile(new URL('../../builtin/skills/openspec/LICENSE', import.meta.url), 'utf8'))
    .replace('Copyright (c) 2024 OpenSpec Contributors', 'Copyright (c) 2025 FISSION AI INC');
  const revision = 'a'.repeat(40);
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, 'LICENSE'), originalLicense);
  await writeFile(join(bundle, 'distribution.json'), JSON.stringify({ version: '1.17.0', revision: 'b'.repeat(40) }));
  await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { '@fission-ai/openspec': '1.17.0' } }));
  const inspect = (license: string, version = '1.17.0') => inspectSource(root, source, async (path: string) => {
    if (path.endsWith('/commits/HEAD')) return { sha: revision };
    if (path.endsWith(`/package.json?ref=${revision}`)) return JSON.stringify({ version });
    assert.ok(path.endsWith(`/LICENSE?ref=${revision}`), path);
    return license;
  });
  assert.equal((await inspect(originalLicense)).blocked, undefined);
  const reviewedUpdate = await inspect(reviewedLicense, '2.2.0');
  assert.equal(reviewedUpdate.license, 'MIT');
  assert.equal(reviewedUpdate.blocked, 'Major Skill update requires a compatibility review');
  for (const license of [reviewedLicense + '\nAdditional terms', 'Other license terms']) {
    const candidate = await inspect(license);
    assert.equal(candidate.revision, revision);
    assert.equal(candidate.changed, true);
    assert.equal(candidate.license, 'unreviewed');
    assert.match(candidate.blocked!, /review openspec/);
    assert.equal((await applyUpdates(root, { branch: 'chore/test-updates' }, { skills: [candidate], dependencies: [], failures: [] }, root, root)).status, 'blocked');
    assert.equal(await readFile(join(bundle, 'LICENSE'), 'utf8'), originalLicense);
  }
});

test('dependency selection sorts numeric versions; changed transitive sources, licenses and scripts are checked', () => {
  assert.equal(newestVersion(['1.9.0', '1.11.0', '1.10.4', '2.0.0-beta.1']), '1.11.0');
  const entry = { version: '1.2.3', license: 'MIT', resolved: 'https://registry.npmjs.org/example/-/example-1.2.3.tgz', integrity: 'sha512-YWJj' };
  assert.equal(auditLock({ packages: {} }, { packages: { 'node_modules/example': entry } }).length, 1);
  for (const patch of [{ license: 'AGPL-3.0-only' }, { resolved: 'https://example.com/package.tgz' }, { hasInstallScript: true }]) assert.throws(() => auditLock({ packages: {} }, { packages: { 'node_modules/example': { ...entry, ...patch } } }));
});

test('development install uses the locked test host and restores public metadata after npm failure', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-peer-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = { name: 'fixture', peerDependencies: { '@deepseek-ai/dsh-agent': '0.2.2-rc.5' } };
  const lock = { packages: { '': { peerDependencies: manifest.peerDependencies }, 'node_modules/@deepseek-ai/dsh-agent': { version: '0.1.5-rc.2', integrity: 'sha512-fixture' } } };
  const original = JSON.stringify(manifest, null, 2) + '\n';
  await writeFile(join(root, 'package.json'), original);
  await writeFile(join(root, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
  const fake = join(root, 'npm-fixture.cjs');
  await writeFile(fake, `const fs=require('node:fs');const p=JSON.parse(fs.readFileSync('package.json'));if(p.peerDependencies['@deepseek-ai/dsh-agent']!=='0.1.5-rc.2')process.exit(8);fs.writeFileSync('observed','locked');process.exit(7);`);
  const previous = process.env.npm_execpath;
  process.env.npm_execpath = fake;
  try { await assert.rejects(developmentInstall(root, ['install']), /Command failed/); }
  finally { if (previous === undefined) delete process.env.npm_execpath; else process.env.npm_execpath = previous; }
  assert.equal(await readFile(join(root, 'observed'), 'utf8'), 'locked');
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), original);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')), lock);
});

test('update worktrees preserve dirty work, reuse clean branches and block concurrent writers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-update-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await command('git', ['init', '--quiet', '--initial-branch=main', root]);
  await writeFile(join(root, 'package.json'), '{}\n');
  await command('git', ['add', 'package.json'], root);
  await command('git', ['-c', 'user.name=Maintenance test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'test fixture'], root);
  const run = join(root, '.run'); await mkdir(run);
  await writeFile(join(root, '.git/info/exclude'), '.run\n');
  await writeFile(join(root, 'uncommitted.txt'), 'keep me');
  await assert.rejects(updateCheckout(root, { branch: 'chore/test-updates' }, run), /uncommitted/);
  assert.equal(await command('git', ['branch', '--list', 'chore/test-updates'], root), '');
  assert.equal(await readFile(join(root, 'uncommitted.txt'), 'utf8'), 'keep me');
  await rm(join(root, 'uncommitted.txt'));
  const release = await acquireLock(root, 'chore/test-updates');
  try { await assert.rejects(acquireLock(root, 'chore/test-updates'), /already running/); }
  finally { await release(); }
  const candidate = await updateCheckout(root, { branch: 'chore/test-updates' }, run);
  assert.equal(await realpath(await updateCheckout(root, { branch: 'chore/test-updates' }, run)), await realpath(candidate));
  const inspection = { skills: [], dependencies: [], failures: [] };
  assert.equal((await applyUpdates(root, { branch: 'chore/test-updates' }, inspection, run, candidate)).status, 'unchanged');
  assert.equal(await command('git', ['status', '--porcelain=v1'], root), '');
  assert.equal(await command('git', ['rev-parse', 'HEAD'], root), await command('git', ['rev-parse', 'HEAD'], candidate));
  await writeFile(join(candidate, 'owned.txt'), 'preserve candidate');
  await assert.rejects(updateCheckout(root, { branch: 'chore/test-updates' }, run), /uncommitted/);
});

test('every bundled Skill is checked and release-pinned distributions report revision and license', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const bundled = await readdir(join(root, 'builtin/skills'));
  const distributed = (await Promise.all(bundled.map(async id => {
    try { await access(join(root, 'builtin/skills', id, 'distribution.json')); return id; }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null; throw error; }
  }))).filter(Boolean).sort();
  const sources = await readSources(root);
  assert.deepEqual(sources.map(source => source.id).sort(), distributed);
  for (const id of ['impeccable', 'taste-skill', 'ui-ux-pro-max']) {
    const source = sources.find(item => item.id === id)!;
    const license = await readFile(join(root, 'builtin/skills', id, 'LICENSE'), 'utf8');
    const tag = id === 'impeccable' ? 'skill-v9.8.7' : 'v9.8.7';
    const inspect = (text: string) => inspectSource(root, source, async (path: string) => {
      if (path.includes('/releases?')) return [{ tag_name: 'engine-v9.9.9' }, { tag_name: 'v10.0.0', prerelease: true }, { tag_name: tag }];
      if (path.endsWith(`/commits/${tag}`)) return { sha: 'a'.repeat(40) };
      assert.ok(path.endsWith(`/LICENSE?ref=${'a'.repeat(40)}`), path);
      return text;
    });
    const candidate = await inspect(license);
    assert.equal(candidate.version, '9.8.7');
    assert.equal(candidate.changed, true);
    assert.equal(candidate.license, source.license);
    assert.equal(candidate.blocked, source.reason);
    assert.equal((await inspect(`${license}\nChanged terms`)).license, 'unreviewed');
  }
});
