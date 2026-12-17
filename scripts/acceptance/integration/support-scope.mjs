import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const excludedChannels = ['next'];
export const excludedCaseIds = ['darwin-next', 'win32-next', 'phone-next-allow', 'phone-next-decline', 'phone-next-cancel', 'phone-next-reconnect', 'next-desktop-remote', 'next-desktop-remote-arm64-vm', 'next-desktop-native-x64', 'next-desktop-remote-native-x64'];

export const retiredVersions = [
  '0.1.7-alpha.1', '0.2.1-rc.1', '0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.2-alpha.2', '0.2.2-alpha.3',
];
export const dsh030Versions = ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4'];

const addedVersion = '0.2.3-alpha.4';
const previousVersion = '0.2.3-alpha.3';
const hostPlatforms = { 'Mac-hosts.json': 'darwin', 'Linux-hosts.json': 'linux', 'Windows-hosts.json': 'win32' };

// Keep local paths and historical evidence in their original configuration files.
export async function updateSupportScope(root, apply = false, alpha4Hosts, alpha4Desktop = {}, hostRoots) {
  const { macSha256, windowsExecutable } = alpha4Desktop;
  if (macSha256) assert.match(macSha256, /^[a-f0-9]{64}$/);
  assert(alpha4Hosts || !(macSha256 || windowsExecutable), 'Supply the alpha.4 host paths before registering Desktop');
  const changes = [];
  const files = ['Suite.json', ...Object.keys(hostPlatforms)];
  if (hostRoots) {
    for (const platform of Object.values(hostPlatforms)) assert(hostRoots[platform], `Missing 0.3.0 host root for ${platform}`);
  }
  if (alpha4Hosts || hostRoots) files.push('Resources.json');
  for (const name of files) {
    const path = join(root, name), before = await readFile(path, 'utf8');
    const data = JSON.parse(before);
    if (name === 'Suite.json') {
      data.versions = data.versions.filter(version => !retiredVersions.includes(version));
      data.cases = data.cases.filter(row => !retiredVersions.includes(row.version));
      data.excludedChannels = [...new Set([...(data.excludedChannels ?? []), ...excludedChannels])];
      data.excludedCaseIds = [...new Set([...(data.excludedCaseIds ?? []), ...excludedCaseIds])];
      data.retiredVersions = [...new Set([...(data.retiredVersions ?? []), ...retiredVersions])];
      const additions = [...(alpha4Hosts ? [addedVersion] : []), ...(hostRoots ? dsh030Versions : [])];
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
      if (alpha4Hosts) {
        const desktops = [
          ['darwin', macSha256 && { desktopArchiveSha256: macSha256 }],
          ['win32', windowsExecutable && { executable: windowsExecutable }],
        ];
        for (const [platform, installation] of desktops) {
          if (!installation) continue;
          const id = `${platform}-desktop-alpha4`;
          const existing = data.cases.find(row => row.id === id);
          if (existing) {
            for (const [key, value] of Object.entries(installation)) assert.equal(existing[key], value, `Preserve the existing ${id} installation`);
            continue;
          }
          const index = data.cases.findIndex(row => row.id === `${platform}-desktop-latest`);
          assert(index >= 0, `Missing Desktop lifecycle case for ${platform}`);
          data.cases.splice(index + 1, 0, { ...data.cases[index], ...installation, id, version: addedVersion });
        }
      }
    } else if (name === 'Resources.json') {
      for (const platform of Object.values(hostPlatforms)) {
        const runtimes = data.webNodeOverrides?.[platform];
        assert(runtimes?.[previousVersion], `Missing Node runtime for ${platform} ${previousVersion}`);
        if (alpha4Hosts) runtimes[addedVersion] ??= runtimes[previousVersion];
        if (hostRoots) for (const version of dsh030Versions) runtimes[version] ??= runtimes[addedVersion] ?? runtimes[previousVersion];
      }
    } else {
      for (const version of retiredVersions) delete data[version];
      if (alpha4Hosts) {
        const host = alpha4Hosts[hostPlatforms[name]];
        assert(host, `Supply the canonical ${hostPlatforms[name]} alpha.4 installation path`);
        assert(!data[addedVersion] || data[addedVersion] === host, `Preserve the existing alpha.4 installation in ${name}`);
        data[addedVersion] = host;
      }
      if (hostRoots) for (const version of dsh030Versions) {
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
    'alpha4-macos': { type: 'string' }, 'alpha4-linux': { type: 'string' }, 'alpha4-windows': { type: 'string' },
    'alpha4-macos-desktop-sha256': { type: 'string' }, 'alpha4-windows-desktop-exe': { type: 'string' },
  } });
  if (!values.root) throw new Error('Specify --root; --apply is optional');
  const alpha4Hosts = { darwin: values['alpha4-macos'], linux: values['alpha4-linux'], win32: values['alpha4-windows'] };
  const includeAlpha4 = Object.values(alpha4Hosts).some(Boolean);
  const alpha4Desktop = { macSha256: values['alpha4-macos-desktop-sha256'], windowsExecutable: values['alpha4-windows-desktop-exe'] };
  const roots = { darwin: values['dsh030-macos'], linux: values['dsh030-linux'], win32: values['dsh030-windows'] };
  const hostRoots = Object.values(roots).some(Boolean) ? roots : undefined;
  console.log(JSON.stringify(await updateSupportScope(resolve(values.root), values.apply, includeAlpha4 ? alpha4Hosts : undefined, alpha4Desktop, hostRoots)));
}
