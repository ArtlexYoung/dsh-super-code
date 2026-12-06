import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSkillResource, readResourceInventories } from '../../lib/core/skill-resources.js';

const { values } = parseArgs({ options: { store: { type: 'string' }, directory: { type: 'string' }, package: { type: 'string' } } });
if (!values.store || !values.directory || !values.package) throw new Error('Specify --store, --directory and --package; build first with npm run build');
const inventories = await readResourceInventories(fileURLToPath(new URL('../../builtin/skills/resources.json', import.meta.url)));
const inventory = inventories[values.package];
if (!inventory) throw new Error('Unknown Skill package');
const directory = await importSkillResource(resolve(values.store), resolve(values.directory), values.package, inventory);
console.log(JSON.stringify({ package: values.package, digest: inventory.digest, directory, activation: 'Existing enable switch is retained; restart DSH to discover the imported resource' }));
