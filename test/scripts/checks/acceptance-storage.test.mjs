import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('../../../scripts/acceptance/check_storage.py', import.meta.url));
// The local storage layout uses POSIX symbolic links, including deliberately broken links.
const storageTest = process.platform === 'win32' ? test.skip : test;

async function fixture(t) {
  const code = await realpath(await mkdtemp(join(tmpdir(), 'dsh-storage-')));
  t.after(() => rm(code, {recursive: true, force: true}));
  const project = join(code, 'project/dsh-plugin');
  const library = join(code, 'algorithm_library');
  const models = join(library, 'models');
  const data = join(library, 'datasets/dsh-plugin');
  const images = join(code, 'images/dsh-plugin');
  const platform = 'unified-acceptance/dsh-super-code';
  const base = join(images, platform);
  const entry = join(project, 'source', platform);
  const cache = join(base, 'cache');
  const json = (path, value) => writeFile(path, JSON.stringify(value));
  const source = 'source/' + platform + '/resources/platforms';
  for (const folder of [models, join(data, 'evaluation'), join(entry, 'resources'),
    join(entry, 'acceptance'), join(base, 'linux'), join(cache, 'installed-profiles')]) {
    await mkdir(folder, {recursive: true});
  }
  await symlink(base, join(project, source));
  const register = (store, name, destination, overrides = {}) => {
    const rows = [{source: name, destination}];
    const registry = store === images ? {links: rows, root: images, platforms: platform} : {paths: rows};
    return json(join(store, 'Path-map.json'), {source_root: project, ...registry, ...overrides});
  };
  await register(images, source, platform);
  await register(data, 'dataset', 'evaluation');
  const resources = join(entry, 'acceptance/Resources.json');
  await json(resources, {cache});
  const docker = join(base, 'linux/Docker.json');
  await json(docker, {mounts: [{source: join(cache, 'installed-profiles'), target: '/installed-profiles'}]});
  const run = () => spawnSync(process.env.PYTHON ?? 'python3',
    ['-B', script, '--code', code, '--project', project], {encoding: 'utf8'});
  return {run, project, data, library, models, register, images, source, platform, resources, docker, json};
}

storageTest('reads datasets directly and rejects compatibility aliases', async t => {
  const {run, library, models} = await fixture(t);
  await writeFile(join(models, 'weights.safetensors'), 'sample');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).datasetPaths, 1);
  assert.equal(JSON.parse(result.stdout).files.models, 1);
  await symlink('models', join(library, 'model_library'));
  assert.match(run().stderr, /Symbolic link in library/);
  await unlink(join(library, 'model_library'));
  await symlink(library, join(library, '..', 'model'));
  assert.match(run().stderr, /Old algorithm library shortcut/);
});

storageTest('rejects library redirects, loops, broken shortcuts and misplaced VM disks', async t => {
  const {run, data, models, library, project} = await fixture(t);
  for (const [path, target] of [[join(library, 'model_library'), project],
    [join(data, 'images'), 'missing'], [join(models, 'loop'), '.']]) {
    await symlink(target, path);
    assert.equal(run().status, 1);
    await unlink(path);
  }
  for (const name of ['vm.qcow2', 'Docker.raw', 'copy.alias', 'external.webloc']) {
    await writeFile(join(data, name), '');
    assert.equal(run().status, 1);
    await unlink(join(data, name));
  }
});

storageTest('refuses direct and indirect dataset shortcuts in the project', async t => {
  const {run, data, project} = await fixture(t);
  await symlink(join(data, 'evaluation'), join(project, 'dataset'));
  assert.match(run().stderr, /Dataset shortcut/);
  await unlink(join(project, 'dataset'));
  await symlink(join(data, 'evaluation'), join(project, 'intermediate'));
  await symlink('intermediate', join(project, 'dataset'));
  assert.match(run().stderr, /Dataset shortcut/);
});

storageTest('checks VM bundles at the library root and secondary Dev selection links', async t => {
  const {run, library, project} = await fixture(t);
  const bundle = join(library, 'old.utm');
  await mkdir(bundle);
  assert.match(run().stderr, /Virtual disk in library/);
  await rm(bundle, {recursive: true});
  const folder = join(project, 'dsh-super-code/.development/swebench-dev-selection');
  await mkdir(folder, {recursive: true});
  await symlink('missing', join(folder, 'current.json'));
  assert.match(run().stderr, /Dataset shortcut/);
});

storageTest('requires both model and dataset directories', async t => {
  const {run, models} = await fixture(t);
  await rm(models, {recursive: true});
  assert.match(run().stderr, /Missing library directories.*models/);
  await writeFile(models, '');
  assert.match(run().stderr, /Expected directory/);
});

storageTest('rejects a path that escapes the registry and an obsolete Docker mount', async t => {
  const {run, data, register, docker, json} = await fixture(t);
  await register(data, 'dataset', 'evaluation/../evaluation');
  assert.match(run().stderr, /Invalid relative path/);
  await register(data, 'dataset', 'evaluation');
  await json(docker, {mounts: [{source: join(data, 'cache'), target: '/installed-profiles'}]});
  assert.match(run().stderr, /Linux profile mount/);
});

storageTest('rejects outdated image metadata and missing dataset entries', async t => {
  const {run, data, register, images, source, platform} = await fixture(t);
  await register(images, source, platform, {root: data});
  assert.match(run().stderr, /Wrong image location/);
  await register(images, source, platform, {platforms: 'history'});
  assert.match(run().stderr, /Wrong image location/);
  await register(images, source, platform);
  await mkdir(join(data, 'archives'));
  await register(data, 'dataset', 'archives/missing.zip');
  assert.match(run().stderr, /missing.zip/);
});

storageTest('rejects a cache path left in the dataset directory', async t => {
  const {run, data, resources, json} = await fixture(t);
  await json(resources, {cache: join(data, 'acceptance-cache')});
  assert.match(run().stderr, /acceptance cache path/);
});

test('detects a Finder alias without a filename extension', {skip: process.platform !== 'darwin'}, async t => {
  const {run, models} = await fixture(t);
  const file = join(models, 'shortcut');
  await writeFile(file, '');
  const mark = spawnSync('/usr/bin/xattr', ['-wx', 'com.apple.FinderInfo',
    '616c6973000000008000' + '00'.repeat(22), file], {encoding: 'utf8'});
  assert.equal(mark.status, 0, mark.stderr);
  assert.match(run().stderr, /Shortcut in library/);
});
