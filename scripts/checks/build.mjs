import { mkdir, mkdtemp, rename, rm, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIdentity, filesUnder, outputIdentity, readJson } from './identity.mjs';
import { runCommand, packageExecutable } from './process.mjs';

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export async function saveJson(path, value) {
  await writeFile(`${path}.partial`, JSON.stringify(value, null, 2) + '\n');
  await rename(`${path}.partial`, path);
}

export async function currentBuild(root) {
  try {
    const receipt = await readJson(join(root, '.development/build/Build.json'));
    if (receipt?.schema !== 1 || typeof receipt.outputDigest !== 'string') return null;
    if (receipt.inputDigest !== (await buildIdentity(root)).digest) return null;
    if (receipt.outputDigest !== (await outputIdentity(root)).digest) return null;
    return receipt;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

// Only generated directories owned by this checkout are replaced, with rollback.
export async function publishOutputs(root, temporary) {
  const moved = [], published = [];
  try {
    for (const directory of ['lib', 'dist']) {
      const target = join(root, directory);
      const existing = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (existing?.isSymbolicLink()) throw new Error(`Refusing to replace shared build output: ${target}`);
      if (existing) { await rename(target, join(temporary, `${directory}-previous`)); moved.push(directory); }
      await rename(join(temporary, directory), target); published.push(directory);
    }
  } catch (error) {
    for (const directory of published.reverse()) await rename(join(root, directory), join(temporary, directory));
    for (const directory of moved.reverse()) await rename(join(temporary, `${directory}-previous`), join(root, directory));
    throw error;
  }
  for (const directory of moved) await rm(join(temporary, `${directory}-previous`), { recursive: true });
}

export async function relocateSourceMaps(temporary, root) {
  for (const path of (await filesUnder(temporary, 'lib')).filter(path => path.endsWith('.map'))) {
    const file = join(temporary, path), map = await readJson(file);
    map.sources = map.sources.map(source => relative(dirname(join(root, path)), resolve(dirname(file), source)).split(sep).join('/'));
    await writeFile(file, JSON.stringify(map));
  }
}

export async function ensureBuild(root = projectRoot, { force = false, signal } = {}) {
  const state = join(root, '.development/build');
  await mkdir(state, { recursive: true });
  const lock = join(state, 'active');
  try { await mkdir(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Build already active or interrupted; inspect ${lock}`);
    throw error;
  }
  await saveJson(join(lock, 'Owner.json'), { pid: process.pid, startedAt: new Date().toISOString() });
  try {
    const existing = !force && await currentBuild(root);
    if (existing) return { ...existing, reused: true };
    const temporary = await mkdtemp(join(state, 'attempt-'));
    const commands = [
      ['skills-pstack', [process.execPath, 'scripts/skills/pstack/convert.mjs']],
      ['skills-catalog', [process.execPath, 'scripts/skills/catalog.mjs']],
      ['skills-resources', [process.execPath, 'scripts/skills/resources.mjs']],
    ];
    for (const [name, argv] of commands) await runCommand(argv, { root, log: join(temporary, `${name}.log`), signal });
    const inputs = await buildIdentity(root);
    await runCommand([process.execPath, packageExecutable(root, 'typescript', 'bin/tsc'), '-p', 'tsconfig.json', '--outDir', join(temporary, 'lib')],
      { root, log: join(temporary, 'typescript.log'), signal });
    await runCommand([process.execPath, 'runtime/workbench/build.mjs', '--out-dir', join(temporary, 'dist')],
      { root, log: join(temporary, 'client.log'), signal });
    await relocateSourceMaps(temporary, root);
    if ((await buildIdentity(root)).digest !== inputs.digest) throw new Error(`Source changed during build; outputs retained at ${temporary}`);
    const outputs = await outputIdentity(temporary);
    await publishOutputs(root, temporary);
    const receipt = { schema: 1, inputDigest: inputs.digest, outputDigest: outputs.digest,
      finishedAt: new Date().toISOString(), inputs, outputs, evidence: temporary };
    await saveJson(join(state, 'Build.json'), receipt);
    return { ...receipt, reused: false };
  } finally { await rm(lock, { recursive: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const receipt = await ensureBuild();
  console.log(JSON.stringify({ reused: receipt.reused, inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, evidence: receipt.evidence }));
}
