import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const fileDigest = async path => digest(await readFile(path));
export const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
export const buildDirectories = ['src', 'client', 'builtin', 'runtime', 'presets', 'locales', 'scripts'];
const configuration = ['package.json', 'package-lock.json', 'tsconfig.json', 'cordis.patch.yml'];
const checkOnlyFiles = new Set(['architecture.mjs', 'browser.mjs', 'candidate.mjs', 'catalog.mjs', 'reuse.mjs', 'run.mjs', 'usage.mjs'].map(name => 'scripts/checks/' + name));

// These tools consume build outputs. Product compilation never imports them.
export function isBuildInput(path) {
  return !path.startsWith('scripts/acceptance/') && !path.startsWith('scripts/updates/') && path !== 'scripts/checks/browser-inputs.json' && !checkOnlyFiles.has(path);
}

export async function filesUnder(root, prefix = '') {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  const result = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (['node_modules', '.git', '.DS_Store', '__pycache__'].includes(entry.name) || entry.name.endsWith('.pyc')) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Source links require an explicit input mapping: ${path}`);
    if (entry.isDirectory()) result.push(...await filesUnder(root, path));
    if (entry.isFile()) result.push(path);
  }
  return result;
}

export async function fileInventory(root, paths) {
  const entries = [];
  for (const path of [...new Set(paths)].sort()) {
    const metadata = await stat(join(root, path));
    entries.push({ path, sha256: await fileDigest(join(root, path)), bytes: metadata.size, executable: Boolean(metadata.mode & 0o111) });
  }
  return { digest: digest(JSON.stringify(entries)), files: entries };
}

export async function buildIdentity(root, { distribution = false, tests = false } = {}) {
  const paths = [...configuration];
  for (const directory of [...buildDirectories, ...(distribution ? ['docs'] : []), ...(tests ? ['test'] : [])]) {
    paths.push(...await filesUnder(root, directory));
  }
  if (distribution) paths.push('README.md', 'README.en.md', 'LICENSE');
  if (tests) paths.push(...await filesUnder(root, 'source/readme'));
  const inventory = await fileInventory(root, distribution || tests ? paths : paths.filter(isBuildInput));
  const require = createRequire(join(root, 'package.json'));
  const tools = Object.fromEntries(await Promise.all(['typescript', 'esbuild'].map(async name => {
    const path = require.resolve(`${name}/package.json`);
    return [name, { version: (await readJson(path)).version, manifestSha256: await fileDigest(path) }];
  })));
  const installedLock = await fileDigest(join(root, 'node_modules/.package-lock.json')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  const toolchain = { node: process.version, platform: process.platform, arch: process.arch, tools, installedLock };
  return { ...inventory, toolchain, digest: digest(JSON.stringify({ files: inventory.files, toolchain })) };
}

export async function outputIdentity(root) {
  const paths = [];
  for (const directory of ['lib', 'dist']) paths.push(...await filesUnder(root, directory));
  return fileInventory(root, paths);
}
