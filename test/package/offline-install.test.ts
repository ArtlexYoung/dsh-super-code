import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validationRoot } from '../validation-root.js'
import { packageCandidate } from './candidate.js'

test('local tgz installs offline with empty cache and default peer resolution', { timeout: 180000 }, async (t) => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const { tarball } = await packageCandidate()
  await mkdir(validationRoot, { recursive: true })
  const evidence = await mkdtemp(join(validationRoot, 'offline-peers-'))
  const dir = await mkdtemp(join(tmpdir(), 'super-code-offline-peers-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const cli = process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath : false
  const npm = (args: string[], cwd: string, env = process.env) => spawnSync(
    cli ? process.execPath : 'npm', cli ? [cli, ...args] : args,
    { cwd, env, encoding: 'utf8', timeout: 80000, maxBuffer: 4 * 1024 * 1024, shell: !cli && process.platform === 'win32' },
  )
  await writeFile(join(evidence, 'Candidate.txt'), tarball + '\n')
  const installDir = join(dir, '安装 目录')
  const cache = join(dir, 'cache')
  await mkdir(installDir)
  await mkdir(cache)
  await writeFile(join(installDir, 'package.json'), JSON.stringify({ private: true }))
  const config = join(dir, 'npmrc')
  const globalConfig = join(dir, 'global-npmrc')
  await writeFile(config, '')
  await writeFile(globalConfig, '')
  assert.deepEqual(await readdir(cache), [])
  const installed = npm([
    'install', tarball, '--offline', '--cache', cache, '--no-audit', '--no-fund',
    '--legacy-peer-deps=false', '--force=false',
  ], installDir, { ...process.env, npm_config_userconfig: config, npm_config_globalconfig: globalConfig, npm_config_update_notifier: 'false' })
  await writeFile(join(evidence, 'Install.log'), installed.stdout + installed.stderr)
  assert.equal(installed.status, 0, installed.stderr || String(installed.error))
  const modules = join(installDir, 'node_modules')
  assert.ok(!(await readdir(modules)).includes('@deepseek-ai'), 'DSH provides its own modules at runtime')
  const pkg = JSON.parse(await readFile(join(modules, 'dsh-super-code', 'package.json'), 'utf8'))
  const lockfile = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  assert.deepEqual(pkg.peerDependencies, lockfile.packages[''].peerDependencies)
  for (const [name, range] of Object.entries<string>(pkg.peerDependencies)) {
    if (!name.startsWith('@deepseek-ai/dsh-')) continue
    const versions = range.split(' || ')
    assert.deepEqual(versions.filter(version => version.includes('0.2.1-')), ['0.2.1-rc.5'], name)
    for (const supported of ['>=0.2.3-alpha.1 <0.2.4-0', '>=0.3.0-alpha.1 <0.3.0-beta', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1']) {
      assert.ok(versions.includes(supported), `${name} must allow ${supported}`)
    }
  }
  assert.ok(pkg.peerDependencies['@deepseek-ai/cordis'].split(' || ').includes('~4.2.0-alpha.1'))
  assert.ok(pkg.peerDependencies['@deepseek-ai/cordis'].split(' || ').includes('~4.3.0'))
  assert.ok(pkg.peerDependencies['@deepseek-ai/schemastery'].split(' || ').includes('~3.20.0-alpha.1'))
  assert.ok(pkg.peerDependencies['@deepseek-ai/schemastery'].split(' || ').includes('~3.21.0'))
  for (const name of Object.keys(pkg.dependencies)) {
    await readFile(join(modules, 'dsh-super-code', 'node_modules', name, 'package.json'), 'utf8')
  }
  assert.equal((await readFile(join(modules, 'dsh-super-code', 'lib/index.js'), 'utf8')).length > 0, true)

  await writeFile(join(evidence, 'package-lock.json'), await readFile(join(installDir, 'package-lock.json')))
})
