import { join } from 'node:path';
import { digest, fileDigest, readJson } from './identity.mjs';

const selects = {
  types: path => /^(?:src\/|tsconfig\.json$|package(?:-lock)?\.json$)/.test(path),
  architecture: path => path.startsWith('src/'),
  'skills-pstack': path => /^(?:builtin\/skills\/pstack\/|scripts\/skills\/pstack\/|package(?:-lock)?\.json$)/.test(path),
  'skills-catalog': path => /^(?:builtin\/(?:skills|workflows)\/|scripts\/skills\/|package(?:-lock)?\.json$)/.test(path),
  'skills-resources': path => /^(?:builtin\/skills\/|scripts\/skills\/|package(?:-lock)?\.json$)/.test(path),
};
export function behaviorKey(check, inputs, build) {
  const select = selects[check.id] ?? (() => true);
  // Execution code is always part of the key, including newly introduced helpers.
  const files = inputs.files.filter(row => select(row.path) || row.path.startsWith('scripts/checks/'));
  // The orchestration call ID changes on every command without changing test behavior.
  const environment = digest(JSON.stringify(Object.entries(process.env).filter(([key]) => !['_', 'SHLVL', 'OLDPWD', 'CODEX_TOOL_CALL_ID'].includes(key)).sort(([a], [b]) => a.localeCompare(b))));
  return digest(JSON.stringify({ schema: 2, check, files, environment, toolchain: inputs.toolchain, output: check.build ? build?.outputDigest : undefined }));
}
export async function inheritedCheck(previous, check, key, candidate) {
  if (!previous || check.candidate) return undefined;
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
