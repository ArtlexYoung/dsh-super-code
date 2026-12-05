import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserInputIdentity, runBrowserScripts } from '../../../scripts/checks/browser.mjs';
import { behaviorKey, inheritedCheck } from '../../../scripts/checks/reuse.mjs';
import { buildIdentity, fileDigest, outputIdentity } from '../../../scripts/checks/identity.mjs';
import { runChecks, summarize } from '../../../scripts/checks/run.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));

async function browserWorkspace(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'super-code-browser-entry-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await symlink(join(root, 'node_modules'), join(workspace, 'node_modules'), 'dir');
  for (const path of ['src', 'client', 'builtin', 'runtime', 'presets', 'locales', 'docs', 'test', 'source/readme', 'lib', 'dist', '.development/build']) await mkdir(join(workspace, path), { recursive: true });
  await cp(join(root, 'scripts/checks'), join(workspace, 'scripts/checks'), { recursive: true });
  for (const path of ['package.json', 'package-lock.json', 'tsconfig.json', 'cordis.patch.yml', 'README.md', 'README.en.md', 'LICENSE']) await cp(join(root, path), join(workspace, path));
  return workspace;
}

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

test('browser reuse detects same-path external changes and declines unverified overrides', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'super-code-browser-input-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const executable = join(temp, 'browser'), style = join(temp, 'style.css'), script = join(temp, 'probe.browser.mjs');
  await writeFile(executable, 'browser-v1'); await writeFile(style, 'expected-style');
  await writeFile(script, "import{readFileSync}from'node:fs';if(readFileSync(process.env.SC_TEST_STYLE,'utf8')!=='expected-style')throw Error('external style changed');");
  const env = { ...process.env, SC_TEST_EXECUTABLE: executable, SC_TEST_STYLE: style };
  const check = { id: 'browser-tests' }, inputs = { files: [], toolchain: 'fixture' };
  const identity = () => browserInputIdentity(root, env);
  const firstIdentity = await identity(), key = behaviorKey(check, inputs, undefined, firstIdentity);
  async function run(name, runtimeInputs, previous) {
    const directory = join(temp, name); await mkdir(directory);
    return runBrowserScripts([script], { root, directory, env, previous, runtimeInputs, key: behaviorKey(check, inputs, undefined, runtimeInputs) });
  }
  const first = await run('first', firstIdentity); assert.equal(first[0].status, 'passed');
  const previous = join(temp, 'Report.json');
  await writeFile(previous, JSON.stringify({ state: 'finished', checks: [{ ...check, status: 'passed', behaviorKey: key, logs: first }] }));
  assert.equal((await inheritedCheck(previous, check, key, undefined, firstIdentity)).execution, 'reused');
  assert.equal((await run('unchanged', await identity(), previous))[0].inheritedFrom, previous);
  await writeFile(style, 'broken-style');
  const changed = await identity(); assert.notEqual(behaviorKey(check, inputs, undefined, changed), key);
  assert.equal(await inheritedCheck(previous, check, behaviorKey(check, inputs, undefined, changed), undefined, changed), undefined);
  assert.equal((await run('changed', changed, previous))[0].status, 'failed');
  await writeFile(style, 'expected-style'); await writeFile(executable, 'browser-v2');
  assert.notEqual(behaviorKey(check, inputs, undefined, await identity()), key);
  for (const [name, value] of [['SC_TEST_BASELINE', temp], ['SC_TEST_PACKAGE', temp], ['SC_TEST_CASE', 'subset'], ['SC_TEST_FUTURE_INPUT', temp]]) {
    const unverified = await browserInputIdentity(root, { ...env, [name]: value });
    assert.equal(unverified.reusable, false);
    assert.equal(await inheritedCheck(previous, check, key, undefined, unverified), undefined);
    const directory = join(temp, name); await mkdir(directory);
    const result = await runBrowserScripts([script], { root, directory, env, previous, key, runtimeInputs: unverified });
    assert.equal(result[0].status, 'passed'); assert.equal(result[0].inheritedFrom, undefined);
  }
  assert.equal((await browserInputIdentity(root, {})).reusable, false);
});

test('unified browser checks bind external files before reuse and detect changes during execution', async t => {
  const workspace = await browserWorkspace(t);
  await writeFile(join(workspace, 'test/probe.browser.mjs'), "import{readFileSync,writeFileSync}from'node:fs';if(readFileSync(process.env.SC_TEST_STYLE,'utf8')!=='expected')throw Error('style fault');if(process.env.SC_TEST_MUTATE)writeFileSync(process.env.SC_TEST_STYLE,'changed-during-run');");
  await writeFile(join(workspace, '.development/build/Build.json'), JSON.stringify({ schema: 1, inputDigest: (await buildIdentity(workspace)).digest, outputDigest: (await outputIdentity(workspace)).digest }));
  const executable = join(workspace, 'browser'), style = join(workspace, 'style.css');
  await writeFile(executable, 'fixture executable'); await writeFile(style, 'expected');
  const names = ['SC_TEST_EXECUTABLE', 'SC_TEST_STYLE', 'SC_TEST_MUTATE'], previousEnv = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => { for (const name of names) { if (previousEnv[name] === undefined) delete process.env[name]; else process.env[name] = previousEnv[name]; } });
  Object.assign(process.env, { SC_TEST_EXECUTABLE: executable, SC_TEST_STYLE: style }); delete process.env.SC_TEST_MUTATE;
  const first = await runChecks({ root: workspace, mode: 'browser', output: join(workspace, 'first') });
  assert.equal(first.outcome, 'passed'); assert.equal(summarize(first).browserReuse.eligible, true);
  const reused = await runChecks({ root: workspace, mode: 'browser', output: join(workspace, 'reused'), previous: first.reportPath });
  assert.equal(reused.checks[0].execution, 'reused');
  await writeFile(style, 'broken');
  const changed = await runChecks({ root: workspace, mode: 'browser', output: join(workspace, 'changed'), previous: first.reportPath });
  t.after(() => rm(changed.testRoot, { recursive: true, force: true }));
  assert.equal(changed.outcome, 'failed'); assert.equal(changed.checks[0].execution, 'fresh');
  await writeFile(style, 'expected'); process.env.SC_TEST_MUTATE = '1';
  const during = await runChecks({ root: workspace, mode: 'browser', output: join(workspace, 'during'), previous: first.reportPath });
  t.after(() => rm(during.testRoot, { recursive: true, force: true }));
  assert.equal(during.outcome, 'failed'); assert.match(during.error, /Browser inputs changed during checks/);
  assert.equal(summarize(during).browserReuse.eligible, false);
});

test('audited browser scripts reuse unrelated tests and fall back when their reads change', async t => {
  const workspace = await browserWorkspace(t), executable = join(workspace, 'browser');
  await writeFile(executable, 'fixture browser');
  const previousExecutable = process.env.SC_TEST_EXECUTABLE;
  process.env.SC_TEST_EXECUTABLE = executable;
  t.after(() => { if (previousExecutable === undefined) delete process.env.SC_TEST_EXECUTABLE; else process.env.SC_TEST_EXECUTABLE = previousExecutable; });
  const source = "import assert from 'node:assert/strict';import{readFileSync,appendFileSync}from'node:fs';assert.equal(readFileSync('test/shared.txt','utf8'),'ready');appendFileSync('calls.log','called\\n');";
  for (const name of ['a', 'b']) await writeFile(join(workspace, `test/${name}.browser.mjs`), source);
  await writeFile(join(workspace, 'test/shared.txt'), 'ready');
  await writeFile(join(workspace, 'test/unrelated.test.ts'), 'before');
  const shared = { 'test/shared.txt': await fileDigest(join(workspace, 'test/shared.txt')) };
  const scripts = Object.fromEntries(await Promise.all(['a', 'b'].map(async name => [`test/${name}.browser.mjs`, await fileDigest(join(workspace, `test/${name}.browser.mjs`))])));
  await writeFile(join(workspace, 'scripts/checks/browser-inputs.json'), JSON.stringify({ schema: 1, shared, scripts }));
  await writeFile(join(workspace, '.development/build/Build.json'), JSON.stringify({ schema: 1, inputDigest: (await buildIdentity(workspace)).digest, outputDigest: (await outputIdentity(workspace)).digest }));
  const run = async (name, previous, options = {}) => {
    const report = await runChecks({ root: workspace, mode: 'browser', output: join(workspace, name), previous: previous?.reportPath, ...options });
    t.after(() => rm(report.testRoot, { recursive: true, force: true }));
    return report;
  };
  const first = await run('first'); assert.equal(first.outcome, 'passed');
  assert(first.checks[0].logs.every(row => row.inputScope === 'audited-test-files'));
  await writeFile(join(workspace, 'test/unrelated.test.ts'), 'changed');
  const unrelated = await run('unrelated', first); assert.equal(unrelated.outcome, 'passed');
  assert(unrelated.checks[0].logs.every(row => row.inheritedFrom === first.reportPath));
  assert.equal(await readFile(join(workspace, 'calls.log'), 'utf8'), 'called\ncalled\n');
  await writeFile(join(workspace, 'test/a.browser.mjs'), source + "assert.equal(readFileSync('test/unrelated.test.ts','utf8'),'new dependency');");
  const changed = await run('changed', unrelated); assert.equal(changed.outcome, 'failed');
  assert.equal(changed.checks[0].logs[0].inputScope, 'complete');
  assert.equal(changed.checks[0].logs[1].inheritedFrom, first.reportPath);
  await writeFile(join(workspace, 'test/unrelated.test.ts'), 'new dependency');
  const repaired = await run('repaired', changed); assert.equal(repaired.outcome, 'passed');
  assert.equal(repaired.checks[0].logs[0].inheritedFrom, undefined);
  assert.equal(repaired.checks[0].logs[1].inheritedFrom, first.reportPath);
  await writeFile(join(workspace, 'test/shared.txt'), 'broken shared input');
  const sharedFailure = await run('shared-failure', repaired); assert.equal(sharedFailure.outcome, 'failed');
  assert(sharedFailure.checks[0].logs.every(row => row.status === 'failed' && row.inputScope === 'complete' && !row.inheritedFrom));
  await writeFile(join(workspace, 'test/shared.txt'), 'ready');
  await writeFile(join(workspace, 'test/new.browser.mjs'), source);
  const added = await run('added', repaired); assert.equal(added.outcome, 'passed');
  assert.equal(added.checks[0].logs.find(row => row.file === 'test/new.browser.mjs').inputScope, 'complete');
  for (const option of ['force', 'shadow']) {
    const full = await run(option, added, { [option]: true }); assert.equal(full.outcome, 'passed');
    assert(full.checks[0].logs.every(row => !row.inheritedFrom));
  }
});
