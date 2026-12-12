import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export function packageExecutable(root, name, binary) {
  const require = createRequire(join(root, 'package.json'));
  return join(dirname(require.resolve(`${name}/package.json`)), binary);
}

export function npmCommand(args) {
  const cli = process.env.npm_execpath;
  if (cli?.endsWith('npm-cli.js')) return [process.execPath, cli, ...args];
  return [process.platform === 'win32' ? 'npm.cmd' : 'npm', ...args];
}

export async function runCommand(argv, { root, log, stderrLog, env = process.env, signal } = {}) {
  const childEnvironment = { ...env };
  // A parent's node:test context makes nested --test commands skip all files and exit 0.
  delete childEnvironment.NODE_TEST_CONTEXT;
  const output = await open(log, 'w');
  const started = performance.now();
  let diagnostics;
  try {
    if (stderrLog && stderrLog !== log) diagnostics = await open(stderrLog, 'w');
    await new Promise((resolve, reject) => {
      const child = spawn(argv[0], argv.slice(1), { cwd: root, env: childEnvironment, signal,
        stdio: ['ignore', output.fd, diagnostics?.fd ?? output.fd], shell: argv[0].endsWith('.cmd') });
      child.once('error', reject);
      child.once('exit', (code, exitSignal) => {
        if (code === 0) resolve();
        else reject(new Error(`Command failed (${exitSignal || code}); see ${log}${diagnostics ? ' and ' + stderrLog : ''}`));
      });
    });
    return { elapsedMs: performance.now() - started, log };
  } finally { await Promise.all([output.close(), diagnostics?.close()]); }
}
