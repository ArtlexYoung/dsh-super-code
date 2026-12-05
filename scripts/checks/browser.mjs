import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileDigest, readJson } from './identity.mjs';
import { runCommand } from './process.mjs';
import { behaviorKey } from './reuse.mjs';

export async function browserInputIdentity(root, environment = process.env) {
  const files = {}, overrides = {}, reasons = [];
  for (const [name, value] of Object.entries(environment).sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith('SC_TEST_') || !value || ['SC_TEST_BROWSER', 'SC_TEST_ARTIFACTS'].includes(name)) continue;
    if (['SC_TEST_EXECUTABLE', 'SC_TEST_STYLE', 'SC_TEST_WINDOW_SCRIPT'].includes(name)) {
      const path = await realpath(resolve(root, value));
      files[name] = { path, sha256: await fileDigest(path), executable: Boolean((await stat(path)).mode & 0o111) };
      if (name !== 'SC_TEST_EXECUTABLE') overrides[name] = value;
      continue;
    }
    overrides[name] = value;
    reasons.push('Unverified external or conditional input: ' + name);
  }
  if (!files.SC_TEST_EXECUTABLE) reasons.push('Default browser installation is not fingerprinted; set SC_TEST_EXECUTABLE to use verified reuse');
  return { engine: environment.SC_TEST_BROWSER || 'chromium', files, overrides, reusable: reasons.length === 0, reasons };
}

async function scriptInputs(files, { root, inputs, build, runtimeInputs, key }) {
  if (!inputs) return new Map(files.map(file => [file, { behaviorKey: key, inputScope: 'complete' }]));
  const declarationPath = 'scripts/checks/browser-inputs.json';
  const declaration = await readJson(join(root, declarationPath)).catch(error => { if (error.code === 'ENOENT') return {}; throw error; });
  const inventory = new Map(inputs.files.map(row => [row.path, row.sha256]));
  const shared = declaration.shared ?? {};
  const audited = declaration.schema === 1 && Object.entries(shared).every(([file, sha]) => inventory.get(file) === sha);
  return new Map(files.map(file => {
    if (!audited || !declaration.scripts?.[file] || declaration.scripts[file] !== inventory.get(file)) return [file, { behaviorKey: key, inputScope: 'complete' }];
    // Keep all product/distribution/execution inputs. Only audited test reads are narrowed.
    const scoped = inputs.files.filter(row => row.path !== declarationPath && (!row.path.startsWith('test/') || row.path === file || Object.hasOwn(shared, row.path)));
    const check = { id: 'browser-tests', build: true, script: file, declaration: { schema: declaration.schema, shared, sha256: declaration.scripts[file] } };
    return [file, { behaviorKey: behaviorKey(check, { ...inputs, files: scoped }, build, runtimeInputs), inputScope: 'audited-test-files', sharedTestInputs: Object.keys(shared) }];
  }));
}

async function priorScripts(previous, runtimeInputs) {
  if (!previous || runtimeInputs?.reusable === false) return new Map();
  const report = await readJson(previous);
  if (report.state !== 'finished' || report.error || report.cleanupError) return new Map();
  const check = report.checks.find(row => row.id === 'browser-tests');
  return new Map((check?.logs ?? []).filter(row => row.file && row.status === 'passed').map(row => [row.file, { ...row, behaviorKey: row.behaviorKey ?? check.behaviorKey }]));
}

async function intact(receipt) {
  if (!receipt?.logSha256) return false;
  try { return await fileDigest(receipt.log) === receipt.logSha256; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

export async function runBrowserScripts(files, { root, directory, env, signal, previous, key, runtimeInputs, inputs, build }) {
  const scopes = await scriptInputs(files, { root, inputs, build, runtimeInputs, key });
  const prior = await priorScripts(previous, runtimeInputs);
  const logs = [];
  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    const receipt = prior.get(file);
    const scope = scopes.get(file);
    if (receipt?.behaviorKey === scope.behaviorKey && await intact(receipt)) {
      logs.push({ ...receipt, inheritedFrom: receipt.inheritedFrom ?? previous, elapsedMs: 0 });
      continue;
    }
    const log = join(directory, `browser-${index}.log`);
    const started = performance.now();
    try {
      // Browser fixtures can import project TypeScript, including parameter properties.
      const run = await runCommand([process.execPath, '--import', 'tsx', file], { root, env, signal, log });
      logs.push({ ...run, file, ...scope, status: 'passed', logSha256: await fileDigest(log) });
    } catch (error) {
      signal?.throwIfAborted();
      logs.push({ file, ...scope, status: 'failed', elapsedMs: performance.now() - started, log, error: error.message });
    }
  }
  return logs;
}
