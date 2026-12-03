import { join } from 'node:path';
import { fileDigest, readJson } from './identity.mjs';
import { runCommand } from './process.mjs';

async function priorScripts(previous, key) {
  if (!previous) return new Map();
  const report = await readJson(previous);
  if (report.state !== 'finished' || report.error || report.cleanupError) return new Map();
  const check = report.checks.find(row => row.id === 'browser-tests' && row.behaviorKey === key);
  return new Map((check?.logs ?? []).filter(row => row.file && row.status === 'passed').map(row => [row.file, row]));
}

async function intact(receipt) {
  if (!receipt?.logSha256) return false;
  try { return await fileDigest(receipt.log) === receipt.logSha256; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

export async function runBrowserScripts(files, { root, directory, env, signal, previous, key }) {
  const prior = await priorScripts(previous, key);
  const logs = [];
  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    const receipt = prior.get(file);
    if (await intact(receipt)) {
      logs.push({ ...receipt, inheritedFrom: receipt.inheritedFrom ?? previous, elapsedMs: 0 });
      continue;
    }
    const log = join(directory, `browser-${index}.log`);
    const started = performance.now();
    try {
      // Browser fixtures can import project TypeScript, including parameter properties.
      const run = await runCommand([process.execPath, '--import', 'tsx', file], { root, env, signal, log });
      logs.push({ ...run, file, status: 'passed', logSha256: await fileDigest(log) });
    } catch (error) {
      signal?.throwIfAborted();
      logs.push({ file, status: 'failed', elapsedMs: performance.now() - started, log, error: error.message });
    }
  }
  return logs;
}
