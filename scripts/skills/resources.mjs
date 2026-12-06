import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fileInventory, filesUnder } from '../checks/identity.mjs';

const root = fileURLToPath(new URL('../../builtin/skills/', import.meta.url));
const catalog = JSON.parse(await readFile(new URL('../../builtin/skills/catalog.json', import.meta.url), 'utf8'));
const resources = {};
for (const { id } of catalog) {
  const directory = root + id;
  const distribution = JSON.parse(await readFile(directory + '/distribution.json', 'utf8'));
  let excluded = [];
  try {
    excluded = (await readFile(directory + '/.npmignore', 'utf8')).split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  // The vendored distribution uses only root-relative files/directories. Fail closed for new syntax.
  if (excluded.some(path => !/^\/[\w./-]+$/.test(path))) throw new Error('Review unsupported resource .npmignore rule: ' + id);
  const files = (await filesUnder(directory)).filter(path => path !== '.npmignore' && !excluded.some(rule => rule.endsWith('/') ? path.startsWith(rule.slice(1)) : path === rule.slice(1)));
  resources[id] = { version: distribution.version, revision: distribution.revision, ...await fileInventory(directory, files) };
}
const file = root + 'resources.json', content = JSON.stringify(resources, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (await readFile(file, 'utf8') !== content) throw new Error('Skill resource inventory is stale; run npm run skills:build');
} else await writeFile(file, content);
