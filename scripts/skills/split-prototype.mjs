import { mkdir, readFile, rename, copyFile, stat, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readCandidate, unpackCandidate } from '../checks/candidate.mjs';
import { fileDigest } from '../checks/identity.mjs';
import { runCommand } from '../checks/process.mjs';

/** Internal distribution experiment. The normal candidate builder always includes every resource. */
export async function splitPrototype(candidatePath, output) {
  const candidate = await readCandidate(candidatePath);
  await mkdir(output, { recursive: false });
  const packageRoot = await unpackCandidate(candidate, output);
  const builtin = join(packageRoot, 'builtin/skills');
  const catalog = JSON.parse(await readFile(join(builtin, 'catalog.json'), 'utf8'));
  const resources = join(output, 'resources'); await mkdir(resources);
  const api = await import(pathToFileURL(join(packageRoot, 'lib/core/skill-resources.js')).href);
  const inventories = await api.readResourceInventories(join(builtin, 'resources.json'));
  for (const { id } of catalog) {
    await rename(join(builtin, id), join(resources, id));
    await mkdir(join(builtin, id));
    for (const file of ['distribution.json', 'LICENSE']) await copyFile(join(resources, id, file), join(builtin, id, file));
    await api.verifySkillResource(join(resources, id), inventories[id]);
  }
  const main = join(output, 'dsh-super-code-compact-prototype.tgz'), bundle = join(output, 'skill-resources.tgz');
  const env = { ...process.env, COPYFILE_DISABLE: '1' };
  await runCommand(['tar', '-czf', main, '-C', resolve(packageRoot, '..'), 'package'], { root: output, env, log: join(output, 'Main-pack.log') });
  await runCommand(['tar', '-czf', bundle, '-C', output, 'resources'], { root: output, env, log: join(output, 'Resources-pack.log') });
  const store = join(output, 'probe-store'), id = 'taste-skill';
  const absent = await api.locateSkillResource(builtin, store, id, inventories[id]);
  if (absent.state !== 'missing') throw new Error('Compact prototype unexpectedly has built-in content');
  await api.importSkillResource(store, join(resources, id), id, inventories[id]);
  const imported = await api.locateSkillResource(builtin, store, id, inventories[id]);
  if (imported.state !== 'available' || imported.source !== 'local') throw new Error('Local import was not discovered');
  const identity = async path => ({ path, sha256: await fileDigest(path), bytes: (await stat(path)).size });
  const report = { defaultChanged: false, distributable: false, original: { path: candidate.path, sha256: candidate.sha256, bytes: candidate.bytes },
    compact: await identity(main), resources: await identity(bundle), metadataPackages: catalog.length,
    probe: { id, missing: absent.state, imported: imported.source, integrity: 'all packages verified' },
    limitations: ['Internal prototype only; no compact-channel DSH installer or upgrade acceptance', 'Use the full default candidate for shipping and host acceptance'] };
  await import('node:fs/promises').then(fs => fs.writeFile(join(output, 'Report.json'), JSON.stringify(report, null, 2) + '\n'));
  await rm(store, { recursive: true }); await rm(resources, { recursive: true }); await rm(resolve(packageRoot, '..'), { recursive: true });
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { candidate: { type: 'string' }, output: { type: 'string' } } });
  if (!values.candidate || !values.output) throw new Error('Specify a frozen --candidate manifest and new --output directory');
  console.log(JSON.stringify(await splitPrototype(resolve(values.candidate), resolve(values.output))));
}
