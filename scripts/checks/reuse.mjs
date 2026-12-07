import { digest, fileDigest, readJson } from './identity.mjs';
import { checkDependencies } from './catalog.mjs';

export function behaviorKey(check, inputs, build, runtimeInputs) {
  const dependencies = checkDependencies(check);
  // Execution code is always part of the key, including newly introduced helpers.
  const paths = [...dependencies.paths, ...dependencies.execution];
  const files = inputs.files.filter(row => paths.some(path => path === '*' || (path.endsWith('/') ? row.path.startsWith(path) : row.path === path)));
  // The orchestration call ID changes on every command without changing test behavior.
  const environment = digest(JSON.stringify(Object.entries(process.env).filter(([key]) => !['_', 'SHLVL', 'OLDPWD', 'CODEX_TOOL_CALL_ID'].includes(key)).sort(([a], [b]) => a.localeCompare(b))));
  return digest(JSON.stringify({ schema: 3, check, dependencies, files, environment, toolchain: inputs.toolchain, output: check.build ? build?.outputDigest : undefined, runtimeInputs }));
}
export async function inheritedCheck(previous, check, key, candidate, runtimeInputs) {
  if (!previous || check.candidate || runtimeInputs?.reusable === false) return undefined;
  const report = await readJson(previous);
  if (report.state !== 'finished' || report.error || report.cleanupError) return undefined;
  const row = report.checks.find(row => row.id === check.id && row.status === 'passed' && row.behaviorKey === key);
  if (!row || !row.logs?.length) return undefined;
  try {
    for (const log of row.logs) if (!log.logSha256 || await fileDigest(log.log) !== log.logSha256) return undefined;
  } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  return { ...row, execution: 'reused', inheritedFrom: previous, elapsedMs: 0,
    currentCandidate: candidate?.sha256, testedCandidate: row.testedCandidate ?? report.candidate?.sha256,
    originalRun: row.originalRun ?? report.reportPath, reason: 'Identical declared behavior inputs and intact successful evidence' };
}
