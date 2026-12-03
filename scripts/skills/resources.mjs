import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fileInventory, filesUnder } from '../checks/identity.mjs';

const root = fileURLToPath(new URL('../../builtin/skills/', import.meta.url));
const catalog = JSON.parse(await readFile(new URL('../../builtin/skills/catalog.json', import.meta.url), 'utf8'));
const resources = {};
for (const { id } of catalog) {
  const directory = root + id;
  const distribution = JSON.parse(await readFile(directory + '/distribution.json', 'utf8'));
  resources[id] = { version: distribution.version, revision: distribution.revision, ...await fileInventory(directory, await filesUnder(directory)) };
}
const file = root + 'resources.json', content = JSON.stringify(resources, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (await readFile(file, 'utf8') !== content) throw new Error('Skill resource inventory is stale; run npm run skills:build');
} else await writeFile(file, content);
