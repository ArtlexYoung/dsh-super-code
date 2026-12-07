import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileDigest, fileInventory, filesUnder } from '../../../scripts/checks/identity.mjs';
import { behaviorKey, inheritedCheck } from '../../../scripts/checks/reuse.mjs';

const execute = promisify(execFile);
const repository = fileURLToPath(new URL('../../../', import.meta.url));

test('Python evidence survives a UI edit but never hides a real staging-tool failure', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-staging-selection-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(join(repository, 'runtime/storage'), join(root, 'runtime/storage'), { recursive: true });
  await mkdir(join(root, 'builtin/workbench'), { recursive: true });
  const check = { id: 'storage-tests' };
  const key = async () => behaviorKey(check, await fileInventory(root, await filesUnder(root)));
  const run = () => execute(process.env.SUPER_CODE_PYTHON ?? 'python3', ['runtime/storage/test_stage_evaluation_storage.py'], { cwd: root });
  const result = await run();
  const originalKey = await key(), log = join(root, 'staging.log'), previous = join(root, 'Report.json');
  await writeFile(log, result.stdout + result.stderr);
  await writeFile(previous, JSON.stringify({ state: 'finished', checks: [{ ...check, status: 'passed', behaviorKey: originalKey, logs: [{ log, logSha256: await fileDigest(log) }] }] }));
  await writeFile(join(root, 'builtin/workbench/example.jsx'), 'export const changed = true;');
  assert.equal((await inheritedCheck(previous, check, await key())).execution, 'reused');
  const source = join(root, 'runtime/storage/stage-evaluation-storage.py');
  await writeFile(source, "raise RuntimeError('injected staging regression')\n" + await readFile(source, 'utf8'));
  assert.equal(await inheritedCheck(previous, check, await key()), undefined);
  await assert.rejects(run(), error => error.code === 1 && /injected staging regression/.test(error.stderr));
});

test('core-test evidence survives documentation changes but detects broken policy and new tests', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-core-selection-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['src/core/tool-policy.ts', 'test/core/tool-policy.test.ts']) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await cp(join(repository, file), join(root, file));
  }
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  const check = { id: 'fast-tests' };
  const key = async () => behaviorKey(check, await fileInventory(root, await filesUnder(root)));
  // Node otherwise silently skips a nested --test invocation while exiting successfully.
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  const run = async () => execute(process.execPath, [join(repository, 'node_modules/tsx/dist/cli.mjs'), '--test',
    ...(await filesUnder(root, 'test/core')).filter(file => file.endsWith('.test.ts'))], { cwd: root, env: environment });
  const result = await run(), originalKey = await key();
  assert.match(result.stdout, /tool policy retains remote/);
  const log = join(root, 'core.log'), previous = join(root, 'Report.json');
  await writeFile(log, result.stdout + result.stderr);
  await writeFile(previous, JSON.stringify({ state: 'finished', checks: [{ ...check, status: 'passed', behaviorKey: originalKey, logs: [{ log, logSha256: await fileDigest(log) }] }] }));
  await writeFile(join(root, 'README.md'), 'Documentation-only update');
  assert.equal((await inheritedCheck(previous, check, await key())).execution, 'reused');
  await run(); // Shadow execution confirms that the excluded change leaves the original assertions intact.
  const source = join(root, 'src/core/tool-policy.ts'), original = await readFile(source, 'utf8');
  await writeFile(source, original.replace("if (facts.remote) return { execution: 'native'", "if (facts.remote) return { execution: 'ptc'"));
  assert.equal(await inheritedCheck(previous, check, await key()), undefined);
  await assert.rejects(run(), error => error.code === 1 && /AssertionError/.test(error.stdout));
  await writeFile(source, original);
  await writeFile(join(root, 'test/core/new.test.ts'), "import test from 'node:test'; test('new coverage', () => { throw new Error('new assertion fails'); });\n");
  assert.equal(await inheritedCheck(previous, check, await key()), undefined);
  await assert.rejects(run(), error => error.code === 1 && /new assertion fails/.test(error.stdout));
});
