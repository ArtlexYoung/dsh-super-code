import { constants } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { buildIdentity, fileDigest, outputIdentity, readJson } from './identity.mjs';
import { ensureBuild, saveJson } from './build.mjs';
import { npmCommand, runCommand } from './process.mjs';

export async function readCandidate(path) {
  const candidate = await readJson(resolve(path));
  if (candidate?.schema !== 1 || typeof candidate.path !== 'string' || !isAbsolute(candidate.path) || !/^[a-f0-9]{64}$/.test(candidate.sha256) || !candidate.inputs?.digest || !Array.isArray(candidate.files)) throw new Error(`Invalid candidate manifest: ${path}`);
  if (await fileDigest(candidate.path) !== candidate.sha256) throw new Error(`Candidate content changed: ${candidate.path}`);
  return candidate;
}

// npm does not reliably traverse a linked top-level node_modules when collecting bundles.
// Copy only the installed runtime closure; use filesystem clones where supported.
async function copyRuntimeDependencies(root, stage) {
  const modules = await realpath(join(root, 'node_modules'));
  const visited = new Set();
  async function visit(manifestPath) {
    const manifest = await readJson(manifestPath);
    const require = createRequire(manifestPath);
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
      const found = require.resolve.paths(name)?.map(base => join(base, name, 'package.json')).find(existsSync);
      if (!found) {
        if (name in (manifest.optionalDependencies ?? {})) continue;
        throw new Error(`Missing installed runtime dependency: ${name}`);
      }
      const source = dirname(await realpath(found)), key = relative(modules, source);
      if (key.startsWith('..') || key === '') throw new Error(`Runtime dependency outside installed modules: ${name}`);
      if (visited.has(source)) continue;
      visited.add(source);
      const target = join(stage, 'node_modules', key);
      await mkdir(dirname(target), { recursive: true });
      await cp(source, target, { recursive: true, mode: constants.COPYFILE_FICLONE,
        filter: path => !relative(source, path).split(sep).some(part => part === 'node_modules' || part === '.DS_Store') });
      await visit(join(source, 'package.json'));
    }
  }
  await visit(join(root, 'package.json'));
}

export async function freezeCandidate(root, directory, { signal } = {}) {
  await mkdir(directory, { recursive: true });
  const build = await ensureBuild(root, { signal });
  const inputs = await buildIdentity(root, { distribution: true });
  const stage = await mkdtemp(join(directory, 'package-'));
  const outputs = await outputIdentity(root);
  if (outputs.digest !== build.outputDigest) throw new Error('Build outputs changed before packaging');
  for (const { path } of [...inputs.files, ...outputs.files]) {
    const target = join(stage, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(root, path), target, constants.COPYFILE_FICLONE);
  }
  await symlink(await realpath(join(root, 'node_modules')), join(stage, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  if ((await buildIdentity(stage, { distribution: true })).digest !== inputs.digest) throw new Error('Source changed while freezing candidate');
  if ((await outputIdentity(stage)).digest !== build.outputDigest) throw new Error('Build outputs changed while freezing candidate');
  await unlink(join(stage, 'node_modules'));
  await copyRuntimeDependencies(root, stage);
  const packLog = join(directory, 'Pack.log');
  // npm caches the tarball under the temporary source path, which will never be reused.
  const packCache = await mkdtemp(join(directory, 'pack-cache-'));
  // Even with --json, npm may print an upgrade notice on stderr after the manifest.
  await runCommand(npmCommand(['pack', '--cache', resolve(packCache), '--ignore-scripts', '--json', '--pack-destination', directory]),
    { root: stage, log: packLog, stderrLog: join(directory, 'Pack.stderr.log'), signal });
  const [packed] = JSON.parse(await readFile(packLog, 'utf8'));
  if (packed.name !== 'dsh-super-code' || packed.filename !== `dsh-super-code-${packed.version}.tgz`) throw new Error('Unexpected package identity');
  const path = join(directory, packed.filename);
  const candidate = { schema: 1, path, sha256: await fileDigest(path), version: packed.version, bytes: packed.size,
    inputs, build: { inputDigest: build.inputDigest, outputDigest: build.outputDigest }, files: packed.files,
    workspace: root, manifest: join(directory, 'Candidate.json'), frozenAt: new Date().toISOString() };
  if ((await buildIdentity(root, { distribution: true })).digest !== inputs.digest) throw new Error('Workspace changed during packaging');
  await saveJson(candidate.manifest, candidate);
  await rm(packCache, { recursive: true });
  await rm(stage, { recursive: true });
  return candidate;
}

export async function unpackCandidate(candidate, output, { signal } = {}) {
  const directory = await mkdtemp(join(output, 'unpacked-'));
  await runCommand(['tar', '-tzf', candidate.path], { root: directory, log: join(directory, 'Entries.log'), signal });
  const entries = (await readFile(join(directory, 'Entries.log'), 'utf8')).trim().split('\n');
  if (entries.some(path => !path.startsWith('package/') || path.split('/').includes('..'))) throw new Error('Candidate contains unsafe archive paths');
  await runCommand(['tar', '-xzf', candidate.path, '-C', directory], { root: directory, log: join(directory, 'Extract.log'), signal });
  return join(directory, 'package');
}
