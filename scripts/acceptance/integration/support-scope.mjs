import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const excludedChannels = ['next'];
export const excludedCaseIds = ['darwin-next', 'win32-next', 'phone-next-allow', 'phone-next-decline', 'phone-next-cancel', 'phone-next-reconnect', 'next-desktop-remote', 'next-desktop-remote-arm64-vm', 'next-desktop-native-x64', 'next-desktop-remote-native-x64'];

export const retiredVersions = [
  '0.1.7-alpha.1', '0.2.1-rc.1', '0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.2-alpha.2', '0.2.2-alpha.3',
  '0.2.3-alpha.1', '0.2.3-alpha.2', '0.2.3-alpha.3', '0.2.3-alpha.4',
];
export const recentWebVersions = ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1'];

const hostPlatforms = { 'Mac-hosts.json': 'darwin', 'Linux-hosts.json': 'linux', 'Windows-hosts.json': 'win32' };

// Keep local paths and historical evidence in their original configuration files.
export async function updateSupportScope(root, apply = false, hostRoots) {
  const changes = [];
  const files = ['Suite.json', 'Resources.json', ...Object.keys(hostPlatforms)];
  if (hostRoots) {
    for (const platform of Object.values(hostPlatforms)) assert(hostRoots[platform], `Missing recent DSH host root for ${platform}`);
  }
  for (const name of files) {
    const path = join(root, name), before = await readFile(path, 'utf8');
    const data = JSON.parse(before);
    if (name === 'Suite.json') {
      data.versions = data.versions.filter(version => !retiredVersions.includes(version));
      data.cases = data.cases.filter(row => !retiredVersions.includes(row.version));
      data.excludedChannels = [...new Set([...(data.excludedChannels ?? []), ...excludedChannels])];
      // These older receipts record the host version in the case ID only.
      const historicalAlphas = (data.historicalCases ?? [])
        .filter(row => /-web-0\.2\.3-alpha\.[1-4](?:-|$)/.test(row.id))
        .map(row => row.id);
      data.excludedCaseIds = [...new Set([...(data.excludedCaseIds ?? []), ...excludedCaseIds, ...historicalAlphas])];
      data.retiredVersions = [...new Set([...(data.retiredVersions ?? []), ...retiredVersions])];
      const additions = hostRoots ? recentWebVersions : [];
      for (const version of additions) {
        if (!data.versions.includes(version)) data.versions.push(version);
        for (const platform of Object.values(hostPlatforms)) {
          const id = `${platform}-web-${version}`;
          if (data.cases.some(row => row.id === id)) continue;
          const index = data.cases.findLastIndex(row => row.platform === platform && row.channel === 'web');
          assert(index >= 0, `Missing prior Web lifecycle case for ${platform}`);
          data.cases.splice(index + 1, 0, { ...data.cases[index], id, version });
        }
      }
    } else if (name === 'Resources.json') {
      for (const platform of Object.values(hostPlatforms)) {
        const runtimes = data.webNodeOverrides?.[platform];
        if (hostRoots) {
          assert(runtimes, `Missing Node runtime configuration for ${platform}`);
          const runtime = runtimes['0.3.0-alpha.1'] ?? runtimes['0.2.3-alpha.4'] ?? runtimes['0.2.3-alpha.3'];
          for (const version of recentWebVersions) {
            assert(runtimes[version] ?? runtime, `Missing Node runtime for ${platform} ${version}`);
            runtimes[version] ??= runtime;
          }
        }
        if (runtimes) for (const version of retiredVersions) delete runtimes[version];
      }
    } else {
      for (const version of retiredVersions) delete data[version];
      if (hostRoots) for (const version of recentWebVersions) {
        const target = hostRoots[hostPlatforms[name]].replace(/[\\/]+$/, '') + '/' + version;
        assert(!data[version] || data[version] === target, `Preserve the existing ${version} installation in ${name}`);
        data[version] = target;
      }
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
  const { values } = parseArgs({ options: {
    'dsh030-macos': { type: 'string' }, 'dsh030-linux': { type: 'string' }, 'dsh030-windows': { type: 'string' },
    root: { type: 'string' }, apply: { type: 'boolean' },
  } });
  if (!values.root) throw new Error('Specify --root; --apply is optional');
  const roots = { darwin: values['dsh030-macos'], linux: values['dsh030-linux'], win32: values['dsh030-windows'] };
  const hostRoots = Object.values(roots).some(Boolean) ? roots : undefined;
  console.log(JSON.stringify(await updateSupportScope(resolve(values.root), values.apply, hostRoots)));
}
