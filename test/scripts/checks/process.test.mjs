import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from '../../../scripts/checks/process.mjs';

test('nested checks execute assertions and report failures without mutating caller environment', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-nested-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, 'sample.test.mjs'), log = join(root, 'output.log');
  const env = { ...process.env, NODE_TEST_CONTEXT: 'child-v8', SC_CHECK_FIXTURE: 'preserved' };
  const run = () => runCommand([process.execPath, '--test', entry], { root, log, env });
  await writeFile(entry, "import test from 'node:test'; test('intentional nested failure', () => { throw new Error('fixture assertion executed'); });\n");
  await assert.rejects(run(), /Command failed \(1\)/);
  assert.match(await readFile(log, 'utf8'), /fixture assertion executed/);
  await writeFile(entry, "import test from 'node:test'; import assert from 'node:assert/strict'; test('nested success executed', () => assert.equal(process.env.SC_CHECK_FIXTURE, 'preserved'));\n");
  await run();
  assert.match(await readFile(log, 'utf8'), /nested success executed/);
  assert.equal(env.NODE_TEST_CONTEXT, 'child-v8');
});
