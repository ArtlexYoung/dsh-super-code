import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const digest = content => createHash('sha256').update(content).digest('hex');
const entries = [
  {path: 'first.txt', before: 'first before\n', after: 'first after\n'},
  {path: 'nested/name[1].txt', before: 'second before\n', after: 'second after\n'},
  {path: 'added.txt', before: null, after: 'added\n'},
];

async function fixture(t, {partial = false, conflict = false} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-integration-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const bundle = join(directory, 'bundle'), target = join(directory, 'target');
  await mkdir(bundle);
  await mkdir(join(target, 'nested'), {recursive: true});
  await copyFile(new URL('../../../scripts/acceptance/integration/apply.mjs', import.meta.url), join(bundle, 'apply.mjs'));
  const manifest = {files: entries.map(row => ({path: row.path, before: row.before === null ? null : digest(row.before), after: digest(row.after)}))};
  const patch = entries.map(row => `diff --git a/${row.path} b/${row.path}\n${row.before === null ? 'new file mode 100644\n' : ''}--- ${row.before === null ? '/dev/null' : 'a/' + row.path}\n+++ b/${row.path}\n@@ -${row.before === null ? '0,0' : '1'} +1 @@\n${row.before === null ? '' : '-' + row.before}+${row.after}`).join('');
  for (const [name, value] of [['Manifest.json', JSON.stringify(manifest)], ['Skill-manifest.json', JSON.stringify(manifest)], ['acceptance.patch', patch], ['skill.patch', patch]]) {
    await writeFile(join(bundle, name), value);
  }
  for (const [index, row] of entries.entries()) {
    const content = conflict && index === 0 ? 'unrelated user edit\n' : partial && index === 0 ? row.after : row.before;
    if (content !== null) await writeFile(join(target, row.path), content);
  }
  // An include pattern must not accidentally select this unrelated filename.
  await writeFile(join(target, 'nested/name1.txt'), 'preserve this file\n');
  return {
    target,
    run: (...args) => spawnSync(process.execPath, [join(bundle, 'apply.mjs'), '--root', target, ...args], {encoding: 'utf8'}),
    read: path => readFile(join(target, path), 'utf8'),
  };
}

test('integration dry run leaves a partial application intact and apply finishes only pending files', async t => {
  const f = await fixture(t, {partial: true});
  const dry = f.run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).status, 'ready');
  assert.equal(await f.read('first.txt'), entries[0].after);
  assert.equal(await f.read(entries[1].path), entries[1].before);
  await assert.rejects(f.read('added.txt'), {code: 'ENOENT'});
  const applied = f.run('--apply');
  assert.equal(applied.status, 0, applied.stderr);
  for (const row of entries) assert.equal(await f.read(row.path), row.after);
  assert.equal(await f.read('nested/name1.txt'), 'preserve this file\n');
  const repeated = f.run('--apply');
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(JSON.parse(repeated.stdout).status, 'already-applied');
});

test('integration rejects unknown edits before changing any pending file', async t => {
  const f = await fixture(t, {conflict: true});
  const result = f.run('--apply');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Preserve changed files; manually merge: first.txt/);
  assert.equal(await f.read('first.txt'), 'unrelated user edit\n');
  assert.equal(await f.read(entries[1].path), entries[1].before);
  await assert.rejects(f.read('added.txt'), {code: 'ENOENT'});
});

test('integration still applies the complete original baseline', async t => {
  const f = await fixture(t);
  const result = f.run('--apply');
  assert.equal(result.status, 0, result.stderr);
  for (const row of entries) assert.equal(await f.read(row.path), row.after);
});

test('skill integration also resumes a partial application', async t => {
  const f = await fixture(t, {partial: true});
  const result = f.run('--bundle', 'skill', '--apply');
  assert.equal(result.status, 0, result.stderr);
  for (const row of entries) assert.equal(await f.read(row.path), row.after);
});
