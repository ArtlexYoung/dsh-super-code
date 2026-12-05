import { browserInputIdentity, runBrowserScripts } from './browser.mjs';
import { behaviorKey, inheritedCheck } from './reuse.mjs';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildIdentity, fileDigest, outputIdentity } from './identity.mjs';
import { ensureBuild, saveJson } from './build.mjs';
import { freezeCandidate, readCandidate, unpackCandidate } from './candidate.mjs';
import { checkCatalog, checkDependencies, discoverTests } from './catalog.mjs';
import { runCommand, packageExecutable } from './process.mjs';

function commandFor(root, check, suites) {
  if (check.suite) return [process.execPath, packageExecutable(root, 'tsx', 'dist/cli.mjs'), '--test', '--test-concurrency=4', ...suites[check.suite]];
  if (check.command[0] === 'node') return [process.execPath, ...check.command.slice(1)];
  if (check.command[0] === 'python') return [process.env.SUPER_CODE_PYTHON || 'python3', ...check.command.slice(1)];
  return [process.execPath, packageExecutable(root, check.command[0], check.command[1]), ...check.command.slice(2)];
}

async function executeCheck(check, report, env, signal, { key, previous }) {
  const directory = resolve(report.reportPath, '..'), root = report.root;
  const log = join(directory, `${check.id}.log`), startedAt = new Date().toISOString();
  report.activeCheck = check.id; await saveJson(report.reportPath, report);
  try {
    if (check.suite === 'browser') {
      const logs = await runBrowserScripts(report.suites.browser, { root, directory, env, signal, previous, key, runtimeInputs: report.browserInputs, inputs: report.inputs, build: report.build });
      const failed = logs.filter(row => row.status === 'failed').map(row => row.file);
      report.checks.push({ id: check.id, status: failed.length ? 'failed' : 'passed', startedAt, elapsedMs: logs.reduce((total, row) => total + row.elapsedMs, 0), logs, failed });
      return;
    }
    const result = await runCommand(commandFor(root, check, report.suites), { root, log, env, signal });
    report.checks.push({ id: check.id, status: 'passed', startedAt, elapsedMs: result.elapsedMs, logs: [{ ...result, logSha256: await fileDigest(log) }] });
  } catch (error) {
    report.checks.push({ id: check.id, status: 'failed', startedAt, log, error: error.message });
    if (signal?.aborted) throw error;
  } finally {
    delete report.activeCheck; await saveJson(report.reportPath, report);
  }
}

async function finishRun(report, unpacked, signal) {
  report.state = signal?.aborted ? 'interrupted' : 'finished';
  report.finishedAt = new Date().toISOString();
  if (report.outcome === 'passed') {
    try {
      await rm(report.testRoot, { recursive: true, force: true });
      if (unpacked) await rm(resolve(unpacked, '..'), { recursive: true, force: true });
    } catch (error) { report.outcome = 'failed'; report.cleanupError = error.message; }
  }
  await saveJson(report.reportPath, report);
}

export async function runChecks({ root, mode = 'full', output, candidatePath, signal, previous, force = false, shadow = false }) {
  if (!root) throw new Error('An explicit workspace is required');
  root = resolve(root);
  if (!['fast', 'full', 'package', 'browser', 'plan', 'candidate'].includes(mode)) throw new Error(`Unknown check mode: ${mode}`);
  const suites = await discoverTests(root);
  const checks = checkCatalog.filter(check => check.modes.includes(mode));
  if (mode === 'plan') return { checks: checkCatalog.map(check => ({ ...check, dependencies: checkDependencies(check) })), suites };
  const state = join(root, '.development/checks');
  await mkdir(state, { recursive: true });
  const directory = output ? resolve(output) : await mkdtemp(join(state, 'run-'));
  await mkdir(directory, { recursive: true });
  const reportPath = join(directory, 'Report.json');
  // Reusing a directory is explicit: completed records must be interpreted, not overwritten.
  try { await readFile(reportPath); throw new Error(`Run already recorded; inspect ${reportPath}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const testRoot = await realpath(await mkdtemp(join(tmpdir(), 'super-code-checks-')));
  const report = { schema: 1, mode, root, state: 'running', startedAt: new Date().toISOString(), checks: [], suites, testRoot, reportPath };
  await saveJson(reportPath, report);
  let unpacked;
  try {
    if (checks.some(check => check.build || check.candidate) || mode === 'candidate') report.build = await ensureBuild(root, { signal });
    report.inputs = await buildIdentity(root, { distribution: true, tests: true });
    if (checks.some(check => check.candidate) || mode === 'candidate') {
      report.candidate = candidatePath ? await readCandidate(candidatePath) : await freezeCandidate(root, directory, { signal });
      // Package assertions belong to the candidate and must not silently inspect another checkout.
      if (report.candidate.inputs.digest !== (await buildIdentity(root, { distribution: true })).digest) throw new Error('Candidate inputs do not match workspace; use its matching checkout');
      unpacked = await unpackCandidate(report.candidate, directory, { signal });
    }
    const env = { ...process.env, SUPER_CODE_TEST_ROOT: testRoot,
      ...(report.candidate ? { SUPER_CODE_CANDIDATE: report.candidate.manifest, SUPER_CODE_PACKAGE_ROOT: unpacked } : {}) };
    if (checks.some(check => check.suite === 'browser')) report.browserInputs = await browserInputIdentity(root, env);
    for (const check of checks) {
      const runtimeInputs = check.suite === 'browser' ? report.browserInputs : undefined;
      const key = behaviorKey(check, report.inputs, report.build, runtimeInputs);
      const inherited = !force && await inheritedCheck(previous, check, key, report.candidate, runtimeInputs);
      if (inherited && !shadow) { report.checks.push(inherited); await saveJson(reportPath, report); continue; }
      await executeCheck(check, report, env, signal, { key, previous: force || shadow ? undefined : previous });
      Object.assign(report.checks.at(-1), { dependencies: checkDependencies(check), behaviorKey: key, execution: 'fresh', testedCandidate: report.candidate?.sha256, ...(shadow ? { shadowReuse: { eligible: Boolean(inherited), originalRun: inherited?.originalRun } } : {}) });
    }
    if (report.browserInputs && JSON.stringify(await browserInputIdentity(root, env)) !== JSON.stringify(report.browserInputs)) throw new Error('Browser inputs changed during checks');
    if ((await buildIdentity(root, { distribution: true, tests: true })).digest !== report.inputs.digest) throw new Error('Inputs changed during checks');
    if (report.build && (await outputIdentity(root)).digest !== report.build.outputDigest) throw new Error('Build outputs changed during checks');
    if (report.candidate) await readCandidate(report.candidate.manifest);
    report.outcome = report.checks.some(check => check.status === 'failed') ? 'failed' : 'passed';
  } catch (error) {
    report.outcome = 'failed'; report.error = error.message;
  } finally { await finishRun(report, unpacked, signal); }
  return report;
}

export function summarize(report) {
  if (report.suites && !report.reportPath) return report;
  return { outcome: report.outcome, report: report.reportPath, candidate: report.candidate?.manifest,
    ...(report.browserInputs ? { browserReuse: { eligible: report.browserInputs.reusable, reasons: report.browserInputs.reasons } } : {}),
    checks: report.checks.map(({ id, status, elapsedMs, execution, failed }) => ({ id, status, elapsedMs, execution, ...(failed?.length ? { failed } : {}) })), error: report.error, cleanupError: report.cleanupError };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { workspace: { type: 'string' }, mode: { type: 'string', default: 'full' }, output: { type: 'string' }, candidate: { type: 'string' }, previous: { type: 'string' }, force: { type: 'boolean' }, shadow: { type: 'boolean' } } });
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const report = await runChecks({ root: values.workspace, mode: values.mode, output: values.output, candidatePath: values.candidate, previous: values.previous, force: values.force, shadow: values.shadow, signal: controller.signal });
  console.log(JSON.stringify(summarize(report), null, 2));
  if (report.outcome === 'failed') process.exitCode = 1;
}
