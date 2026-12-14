import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { root: { type: 'string' }, bundle: { type: 'string', default: 'acceptance' }, apply: { type: 'boolean' } } });
const manifests = {
  acceptance: 'Manifest.json',
  skill: 'Skill-manifest.json',
  'single-linux': 'Single-linux-manifest.json',
  'single-linux-skill': 'Single-linux-skill-manifest.json',
  'batch-session': 'Batch-session-manifest.json',
  throughput: 'Throughput-manifest.json',
  'reuse-scope': 'Reuse-scope-manifest.json',
  'batch-reuse': 'Batch-reuse-manifest.json',
  'platform-layout': 'Platform-layout-manifest.json',
  'pool-availability': 'Pool-availability-manifest.json',
  'graphics-cache': 'Graphics-cache-manifest.json',
};
if (!values.root || !Object.hasOwn(manifests, values.bundle)) {
  throw new Error('Specify --root and --bundle acceptance|skill|single-linux|single-linux-skill|batch-session|throughput|reuse-scope|batch-reuse|platform-layout|pool-availability|graphics-cache; --apply is optional');
}
const directory = fileURLToPath(new URL('.', import.meta.url)), root = resolve(values.root);
const manifest = JSON.parse(await readFile(join(directory, manifests[values.bundle]), 'utf8'));
const rows = [];
for (const row of manifest.files) {
  if (!row.path || row.path.startsWith('/') || row.path.split('/').includes('..')) throw new Error('Invalid integration path');
  const path = join(root, row.path);
  let digest = null;
  try { await access(path); digest = createHash('sha256').update(await readFile(path)).digest('hex'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const baseline = [row, ...(row.variants ?? [])].find(({before, after}) => digest === before || digest === after);
  rows.push({ ...row, ...baseline, digest });
}
if (rows.every(row => row.digest === row.after)) {
  console.log(JSON.stringify({ status: 'already-applied', files: rows.length }));
} else {
  const pending = rows.filter(row => row.digest !== row.after);
  const mismatched = pending.filter(row => row.digest !== row.before);
  if (mismatched.length) throw new Error('Preserve changed files; manually merge: ' + mismatched.map(row => row.path).join(', '));
  const patch = join(directory, values.bundle + '.patch');
  const options = { cwd: root, stdio: 'pipe', env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(root) } };
  // git apply treats includes as patterns; select each pending path literally.
  const includes = pending.map(row => '--include=' + row.path.replace(/[?*[\]\\]/g, character => '\\' + character));
  execFileSync('git', ['apply', '--unidiff-zero', ...includes, '--check', patch], options);
  if (values.apply) {
    execFileSync('git', ['apply', '--unidiff-zero', ...includes, patch], options);
    for (const row of rows) {
      const after = createHash('sha256').update(await readFile(join(root, row.path))).digest('hex');
      if (after !== row.after) throw new Error('Patch result differs: ' + row.path);
    }
  }
  console.log(JSON.stringify({ status: values.apply ? 'applied' : 'ready', files: rows.length }));
}
