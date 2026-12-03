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
