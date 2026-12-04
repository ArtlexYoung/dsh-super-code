import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

test('npm ships every runtime resource once and retains public exports and third-party notices', { timeout: 90000 }, async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const cli = process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath : false
  const args = ['pack', '--dry-run', '--json', '--ignore-scripts']
  const packed = spawnSync(cli ? process.execPath : 'npm', cli ? [cli, ...args] : args, {
    cwd: root, encoding: 'utf8', timeout: 80000, maxBuffer: 4 * 1024 * 1024,
    shell: !cli && process.platform === 'win32',
  })
  assert.equal(packed.status, 0, packed.stderr || String(packed.error))
  const files = new Set<string>(JSON.parse(packed.stdout)[0].files.map((row: { path: string }) => row.path))
  assert.ok([...files].every(path => !path.split('/').includes('..')), 'Bundled dependencies must stay inside the package')
  for (const file of ['README.md', 'README.en.md']) {
    const readme = await readFile(join(root, file), 'utf8')
    for (const match of readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)|(?:src|srcset)="([^"]+)"/g)) {
      const image = match[1] ?? match[2]
      if (/^(?:https?:|data:)/.test(image)) continue
      assert.ok(files.has(image.replace(/^\.\//, '')), file + ': unbundled image ' + image)
    }
  }
  const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
  for (const name of Object.keys(pkg.dependencies)) {
    assert.ok(files.has('node_modules/' + name + '/package.json'), name + ' must ship for offline installation')
  }
  for (const path of files) {
    if (!/(^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(path)) continue
    const manifest = JSON.parse(await readFile(join(root, path), 'utf8'))
    const require = createRequire(join(root, path))
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const dependency = require.resolve.paths(name)?.map(base => join(base, name, 'package.json')).find(existsSync)
      assert.ok(dependency, path + ': missing dependency ' + name)
      assert.ok(files.has(relative(root, dependency).split(sep).join('/')), path + ': unbundled dependency ' + name)
    }
  }
  assert.ok(![...files].some(path => path.startsWith('node_modules/@deepseek-ai/')), 'Host modules remain supplied by DSH')
  for (const name of ['typescript', 'tsx', '@types/node']) assert.ok(!files.has('node_modules/' + name + '/package.json'), name + ' is build-only')
  for (const target of Object.values(pkg.exports).flatMap(value => typeof value === 'string' ? [value] : Object.values(value as object))) {
    if (!(target as string).includes('*')) assert.ok(files.has((target as string).replace(/^\.\//, '')), String(target))
  }
  for (const target of Object.values(pkg.bin)) assert.ok(files.has(target as string), String(target))
  for (const path of ['presets/super-code/tool-presentation.js', 'lib/dsh/tool-presentation.js']) assert.ok(files.has(path), path)
  for (const path of ['runtime/harnessmm/LICENSE', 'runtime/harnessmm/UPSTREAM.txt', 'runtime/harnessmm/adapter.mjs',
    'runtime/harnessmm/dsh-plugin/harnessmm-desktop/lib/index.js', 'runtime/harnessmm/dsh-plugin/harnessmm-desktop/lib/controller.mjs']) {
    assert.ok(files.has(path), path)
  }
  assert.ok(files.has('builtin/README.md'))
  for (const font of ['JetBrainsMono[wght].woff2', 'JetBrainsMono-Italic[wght].woff2', 'OFL.txt', 'upstream.json']) assert.ok(files.has('builtin/workbench/fonts/' + font), font)
  assert.ok(files.has('builtin/skills/oil-ui/SKILL.md'))
  assert.ok(files.has('builtin/skills/oil-ui/LICENSE'))
  assert.ok(![...files].some(path => /^presets\/super-code\/(skills|skill-packs)\//.test(path)), 'Builtin resources are not duplicated in presets')
  for (const pack of ['openspec', 'mattpocock', 'ui-ux-pro-max', 'taste-skill', 'impeccable']) {
    const prefix = `builtin/skills/${pack}/`
    const distribution = JSON.parse(await readFile(new URL(`../../${prefix}distribution.json`, import.meta.url), 'utf8'))
    for (const { path } of Object.values(distribution.files) as { path: string }[]) assert.ok(files.has(prefix + path), pack + '/' + path)
    for (const name of ['LICENSE', 'UPSTREAM.md', 'distribution.json']) assert.ok(files.has(prefix + name), pack + '/' + name)
  }
  const tastePrefix = 'builtin/skills/taste-skill/'
  const tasteFiles = [...files].filter(path => path.startsWith(tastePrefix))
  const tasteContents = new Map(await Promise.all(tasteFiles.map(async path => [
    path.slice(tastePrefix.length), await readFile(join(root, path)),
  ] as const)))
  const tasteDistribution = JSON.parse(tasteContents.get('distribution.json')!.toString('utf8')) as {
    files: Record<string, { path: string; sha256: string }>
    localFiles: { path: string; sha256: string }[]
  }
  const tasteResources = [...Object.values(tasteDistribution.files), ...tasteDistribution.localFiles]
  assert.deepEqual(tasteFiles.map(path => path.slice(tastePrefix.length)).sort(),
    [...tasteResources.map(record => record.path), 'distribution.json', 'UPSTREAM.md'].sort())
  for (const { path, sha256 } of tasteResources) {
    assert.equal(createHash('sha256').update(tasteContents.get(path)!).digest('hex'), sha256, path)
  }
  const tasteSkill = 'skills/design-taste-frontend/'
  assert.ok(!tasteFiles.some(path => /\/(assets|scripts)\//.test(path)), 'Taste Skill ships text guidance only')
  assert.equal(tasteDistribution.files['skills/taste-skill/SKILL.md']?.path, tasteSkill + 'references/upstream-workflow.md')
  const tasteEntry = tasteContents.get(tasteSkill + 'SKILL.md')!.toString('utf8')
  for (const [, path] of tasteEntry.matchAll(/\]\(((?:references|library)\/[^)]+)\)/g)) {
    assert.ok(tasteContents.has(tasteSkill + path), path)
  }
  // Approximate the compressed contribution using npm's listed contents, with room for tar headers.
  const compressedTaste = gzipSync(Buffer.concat([...tasteContents].flatMap(([path, contents]) => [
    Buffer.from(path + '\0'), contents,
  ])), { level: 9 }).byteLength
  assert.ok(compressedTaste < 250_000, `Taste Skill gzip payload exceeds 250 KB: ${compressedTaste} bytes`)
  const prefix = 'builtin/skills/pstack/'
  const manifest = JSON.parse(await readFile(new URL(`../../${prefix}dsh/adaptation.json`, import.meta.url), 'utf8'))
  for (const path of [...Object.keys(manifest.files), 'adaptation.json']) assert.ok(files.has(prefix + 'dsh/' + path), path)
  assert.equal([...files].filter(path => path.startsWith(prefix + 'dsh/skills/') && path.endsWith('/SKILL.md')).length, 58)
  assert.ok(files.has(prefix + 'LICENSE'))
  assert.ok(files.has(prefix + 'UPSTREAM.md'))
  assert.ok(files.has(prefix + 'distribution.json'))
  assert.ok(![...files].some(path => /^builtin\/skills\/pstack\/(agents|assets|docs|skills)\//.test(path)), 'Unadapted PStack originals duplicate the DSH distribution')
  assert.ok(![...files].some(path => path.startsWith('scripts/skills/pstack/')), 'Build-time adapters stay in Git')
  assert.ok(![...files].some(path => /^builtin\/(settings|sidebar|ui)\//.test(path)), 'Frontend source stays in Git; npm loads the compiled client without a duplicate source tree')
  for (const shim of ['openspec', 'openspec.cmd']) assert.ok(files.has('builtin/openspec/bin/' + shim))
  assert.equal(pkg.dependencies['@fission-ai/openspec'], '1.17.0', 'the CLI matches the pinned Skill distribution')
  const windows = JSON.parse(await readFile(new URL('../../builtin/windows/manifest.json', import.meta.url), 'utf8'))
  for (const file of windows.files) assert.ok(files.has('builtin/windows/' + file.asset), file.asset)
  const sources = JSON.parse(await readFile(new URL('../../builtin/windows/sources.json', import.meta.url), 'utf8'))
  assert.ok(files.has('builtin/windows/' + sources.busybox.source.bundled), 'the exact corresponding BusyBox source ships with its binaries')
  assert.ok(files.has('builtin/windows/licenses/BusyBox-LICENSE.txt'))
  for (const path of [
    'dist/window.js', 'lib/workbench/window.js', 'lib/workbench/window-launcher.js',
    'builtin/workbench/native/darwin/Super Code.app/Contents/MacOS/Super Code',
    'builtin/workbench/native/darwin/Super Code.app/Contents/Info.plist',
    'builtin/workbench/native/linux-arm64/super-code-window',
    'builtin/workbench/native/linux-x64/super-code-window',
    'builtin/workbench/native/win32/SuperCode.Window.exe',
    'builtin/workbench/native/win32/SuperCode.Window.exe.config',
    'builtin/workbench/native/win32/Microsoft.Web.WebView2.Core.dll',
    'builtin/workbench/native/win32/Microsoft.Web.WebView2.WinForms.dll',
    'builtin/workbench/native/win32/WebView2.LICENSE.txt',
    ...['arm64', 'x64', 'x86'].map(arch => `builtin/workbench/native/win32/runtimes/win-${arch}/native/WebView2Loader.dll`),
  ]) assert.ok(files.has(path), path)
  for (const artifact of ['dist/git.cjs', 'dist/THIRD_PARTY_NOTICES.txt']) assert.ok(files.has(artifact), artifact)
  assert.ok(![...files].some(path => /^builtin\/workbench\/(?!fonts\/|native\/).+\.(?:js|jsx|css)$/.test(path)), '工作台前端源码不重复发布')
})
