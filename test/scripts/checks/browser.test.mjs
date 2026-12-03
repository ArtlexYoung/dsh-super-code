import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBrowserScripts } from '../../../scripts/checks/browser.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('browser suite runs TypeScript fixtures, continues after failures and reuses only intact successes', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'super-code-browser-check-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const broken = join(temp, 'broken.browser.mjs'), working = join(temp, 'working.browser.mjs');
  await writeFile(join(temp, 'model.mts'), 'export class Model { constructor(public value: number) {} }');
  await writeFile(working, "import {Model} from './model.mts'; if(new Model(7).value !== 7) throw Error('wrong value');");
  await writeFile(broken, 'process.exitCode = 1;');
  async function run(name, previous, key = 'fixture-key') {
    const directory = join(temp, name);
    await mkdir(directory);
    return runBrowserScripts([broken, working], { root, directory, env: process.env, previous, key });
  }
  const first = await run('first');
  assert.deepEqual(first.map(row => row.status), ['failed', 'passed']);
  const previous = join(temp, 'Report.json');
  await writeFile(previous, JSON.stringify({ state: 'finished', checks: [{ id: 'browser-tests', behaviorKey: 'fixture-key', status: 'failed', logs: first }] }));
  const second = await run('second', previous);
  assert.equal(second[0].inheritedFrom, undefined);
  assert.equal(second[1].inheritedFrom, previous);
  const changed = await run('different-inputs', previous, 'new-key');
  assert.equal(changed[1].inheritedFrom, undefined);
  await writeFile(first[1].log, 'changed');
  const repaired = await run('damaged-log', previous);
  assert.equal(repaired[1].status, 'passed');
  assert.equal(repaired[1].inheritedFrom, undefined);
});
