import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectHeadlessPeers } from '../../src/dsh/headless-readiness.js'

const names = ['@deepseek-ai/cordis', '@deepseek-ai/dsh-scope', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-system-prompt', '@deepseek-ai/dsh-agent-presets']

test('headless peer inspection distinguishes shared, missing, duplicate and unsupported peers without installing anything', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-headless-peers-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let host = join(root, 'host'), plugin = join(root, 'plugin')
  for (const path of [host, plugin]) { await mkdir(join(path, 'node_modules/@deepseek-ai'), { recursive: true }); await writeFile(join(path, 'package.json'), '{}') }
  for (const name of names) {
    const path = join(root, 'shared', name)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'index.js'), 'export default {}')
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version: name.endsWith('/cordis') ? '4.0.2' : '0.2.1-rc.5', exports: { '.': './index.js', './package.json': './package.json' } }))
    for (const anchor of [host, plugin]) await symlink(path, join(anchor, 'node_modules', name))
  }
  const inspect = () => inspectHeadlessPeers(join(host, 'package.json'), join(plugin, 'package.json'))
  const fresh = async (name: string) => {
    const nextHost=join(root,name,'host'),nextPlugin=join(root,name,'plugin')
    for(const [previous,next] of [[host,nextHost],[plugin,nextPlugin]]) {
      await mkdir(join(next,'node_modules/@deepseek-ai'),{recursive:true});await writeFile(join(next,'package.json'),'{}')
      for(const module of names){
        const {readlink}=await import('node:fs/promises')
        try{await symlink(await readlink(join(previous,'node_modules',module)),join(next,'node_modules',module))}catch(error){if(!(error && typeof error==='object'&&'code'in error&&error.code==='ENOENT'))throw error}
      }
    }
    host=nextHost;plugin=nextPlugin
  }
  assert.ok(inspect().every(row => row.state === 'shared'))
  const tools = '@deepseek-ai/dsh-tools'
  const writeVersion = (version: string) => writeFile(join(root, 'shared', tools, 'package.json'),
    JSON.stringify({ name: tools, version, main: 'index.js' }))
  for (const version of ['0.2.3-alpha.1', '0.2.3-alpha.4', '0.2.3-rc.1', '0.2.3', '0.3.0-alpha.1',
    '0.3.0-alpha.2', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-alpha.1',
    '0.4.0-alpha.2', '0.4.0-alpha.3', '0.4.0-rc.1']) {
    await writeVersion(version)
    assert.equal(inspect().find(row => row.name === tools)?.state, 'shared', version)
  }
  for (const version of ['0.2.1-rc.1', '0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.4', '0.3.0-alpha.0',
    '0.3.0-beta.1', '0.3.0-rc.6', '0.3.0', '0.4.0-alpha.4', '0.4.0-rc.2']) {
    await writeVersion(version)
    assert.equal(inspect().find(row => row.name === tools)?.state, 'version-mismatch', version)
  }
  await writeVersion('0.2.1-rc.5')
  const metadataAlias = join(root, 'metadata-alias')
  await mkdir(metadataAlias)
  await symlink(join(root, 'shared/@deepseek-ai/dsh-tools/index.js'), join(metadataAlias, 'index.js'))
  await writeFile(join(metadataAlias, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', version: '9.0.0', main: 'index.js' }))
  await rm(join(plugin, 'node_modules/@deepseek-ai/dsh-tools'))
  await symlink(metadataAlias, join(plugin, 'node_modules/@deepseek-ai/dsh-tools'))
  await fresh('metadata-disagreement')
  assert.equal(inspect().find(row => row.name.endsWith('/dsh-tools'))?.state, 'version-mismatch')
  await rm(join(plugin, 'node_modules/@deepseek-ai/dsh-tools'))
  await symlink(join(root, 'shared/@deepseek-ai/dsh-tools'), join(plugin, 'node_modules/@deepseek-ai/dsh-tools'))
  await fresh('metadata-restored')
  const duplicate = join(root, 'duplicate')
  await mkdir(duplicate)
  await writeFile(join(duplicate, 'index.js'), 'export default {}')
  await writeFile(join(duplicate, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-scope', version: '0.2.1-rc.5', main: 'index.js' }))
  await rm(join(plugin, 'node_modules/@deepseek-ai/dsh-scope'))
  await symlink(duplicate, join(plugin, 'node_modules/@deepseek-ai/dsh-scope'))
  await fresh('identity')
  assert.equal(inspect().find(row => row.name.endsWith('/dsh-scope'))?.state, 'identity-mismatch')
  await writeFile(join(root, 'shared/@deepseek-ai/dsh-tools/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', version: '9.0.0', main: 'index.js' }))
  assert.equal(inspect().find(row => row.name.endsWith('/dsh-tools'))?.state, 'version-mismatch')
  await rm(join(host, 'node_modules/@deepseek-ai/dsh-agent'))
  await fresh('missing')
  assert.equal(inspect().find(row => row.name.endsWith('/dsh-agent'))?.state, 'missing')
})
