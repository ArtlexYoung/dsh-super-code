import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dsh030Versions, updateSupportScope } from '../../../scripts/acceptance/integration/support-scope.mjs';

test('register current 0.3.0 hosts and retire obsolete RCs while preserving historical results', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = (name, data) => writeFile(join(root, name), JSON.stringify(data));
  const read = async name => JSON.parse(await readFile(join(root, name), 'utf8'));
  const platforms = { darwin: 'Mac', linux: 'Linux', win32: 'Windows' };
  const roots = { darwin: '/mac', linux: '/linux', win32: 'T:/hosts/' };
  const versions = [1, 2, 3, 4, 5].map(i => '0.2.1-rc.' + i).concat('0.2.3-alpha.3', '0.2.3-alpha.4');
  const cases = Object.keys(platforms).flatMap(platform => versions.map(version =>
    ({ id: platform + '-web-' + version, platform, version, channel: 'web', driver: platform })));
  const historicalCases = [cases[0]];
  await write('Suite.json', { versions, cases, historicalCases });
  const webNodeOverrides = {};
  for (const [platform, name] of Object.entries(platforms)) {
    await write(name + '-hosts.json', Object.fromEntries(versions.map(v => [v, platform + '/' + v])));
    webNodeOverrides[platform] = { '0.2.3-alpha.3': 'old', '0.2.3-alpha.4': 'node24' };
  }
  await write('Resources.json', { webNodeOverrides });
  const run = apply => updateSupportScope(root, apply, undefined, {}, roots);
  assert.equal((await run(false)).status, 'ready');
  assert.deepEqual((await read('Suite.json')).versions, versions);
  assert.equal((await run(true)).status, 'applied');
  assert.equal((await run(true)).status, 'already-applied');
  const suite = await read('Suite.json');
  assert.deepEqual(suite.historicalCases, historicalCases);
  assert.deepEqual(suite.versions, [...versions.slice(4), ...dsh030Versions]);
  assert.equal(suite.cases.length, suite.versions.length * Object.keys(platforms).length);
  for (const [platform, name] of Object.entries(platforms)) {
    const hosts = await read(name + '-hosts.json');
    assert.deepEqual(Object.keys(hosts), suite.versions);
    assert.deepEqual(suite.cases.filter(c => c.platform === platform).map(c => c.version), suite.versions);
    for (const v of dsh030Versions) {
      assert.equal(hosts[v], roots[platform].replace(/\/$/, '') + '/' + v);
      assert.equal((await read('Resources.json')).webNodeOverrides[platform][v], 'node24');
    }
  }
  await assert.rejects(updateSupportScope(root, true, undefined, {}, { ...roots, linux: '/other' }), /Preserve/);
});
