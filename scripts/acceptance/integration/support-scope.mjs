import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const excludedChannels = ['next'];
export const excludedCaseIds = ['darwin-next', 'win32-next', 'phone-next-allow', 'phone-next-decline', 'phone-next-cancel', 'phone-next-reconnect', 'next-desktop-remote', 'next-desktop-remote-arm64-vm', 'next-desktop-native-x64', 'next-desktop-remote-native-x64'];

export const retiredVersions = ['0.1.7-alpha.1', '0.2.2-alpha.2', '0.2.2-alpha.3'];

// Keep local paths and historical evidence in their original configuration files.
export async function updateSupportScope(root, apply = false) {
  const changes = [];
  for (const name of ['Suite.json', 'Mac-hosts.json', 'Linux-hosts.json', 'Windows-hosts.json']) {
    const path = join(root, name), before = await readFile(path, 'utf8');
    const data = JSON.parse(before);
    if (name === 'Suite.json') {
      data.versions = data.versions.filter(version => !retiredVersions.includes(version));
      data.cases = data.cases.filter(row => !retiredVersions.includes(row.version));
      data.excludedChannels = [...new Set([...(data.excludedChannels ?? []), ...excludedChannels])];
      data.excludedCaseIds = [...new Set([...(data.excludedCaseIds ?? []), ...excludedCaseIds])];
      data.retiredVersions = [...new Set([...(data.retiredVersions ?? []), ...retiredVersions])];
    } else {
      for (const version of retiredVersions) delete data[version];
    }
    const after = JSON.stringify(data, null, 2) + '\n';
    if (JSON.stringify(JSON.parse(before)) !== JSON.stringify(data)) changes.push({ name, path, before, after });
  }
  if (apply) {
    for (const row of changes) {
      if (await readFile(row.path, 'utf8') !== row.before) throw new Error(`Configuration changed: ${row.name}`);
      const temporary = row.path + `.support-scope-${process.pid}`;
      await writeFile(temporary, row.after, { flag: 'wx' });
      await rename(temporary, row.path);
    }
  }
  return { status: changes.length ? (apply ? 'applied' : 'ready') : 'already-applied', files: changes.map(row => row.name) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { root: { type: 'string' }, apply: { type: 'boolean' } } });
  if (!values.root) throw new Error('Specify --root; --apply is optional');
  console.log(JSON.stringify(await updateSupportScope(resolve(values.root), values.apply)));
}
