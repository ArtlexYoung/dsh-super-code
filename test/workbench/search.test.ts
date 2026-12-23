import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { WorkbenchFiles, MAX_FILE_BYTES } from '../../src/workbench/files.js'
import { searchProject } from '../../src/workbench/search.js'
import { literalMatches, locationBatches, searchMatches, searchPathFilter } from '../../src/workbench/search-query.js'
import { validationRoot } from '../validation-root.js'

test('全局替换使用字面文本，保留正则符号、中文、换行及大小写的准确偏移', () => {
  assert.deepEqual([...literalMatches('A.$甲\nA.$', 'a.$', false)], [{ from: 0, to: 3 }, { from: 5, to: 8 }])
  assert.deepEqual([...literalMatches('😀Foo\r\nfoo', 'Foo', true)], [{ from: 2, to: 5 }])
  assert.deepEqual([...literalMatches('a\nb', '\nb', true)], [{ from: 1, to: 3 }])
  assert.deepEqual([...literalMatches('anything', '', false)], [])
})

test('全局替换遍历超过2000个文本文件，不借有限索引，明确统计二进制和大文件', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-project-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root, diffBasisMaxBytes: 1024 })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  for (let i = 0; i < 2005; i += 50) await Promise.all(Array.from({ length: Math.min(50, 2005 - i) }, (_, index) => writeFile(join(root, `file${i + index}.txt`), 'hello 项目')))
  await mkdir(join(root, 'node_modules')); await writeFile(join(root, 'node_modules/skip.txt'), 'hello')
  await writeFile(join(root, 'binary'), Buffer.from([0, 1, 2])); await writeFile(join(root, 'large'), Buffer.alloc(MAX_FILE_BYTES + 1))
  const signal = new AbortController().signal, matches = []
  for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'session', { search: 'HELLO', replace: '你好', caseSensitive: false }, signal)) matches.push(event)
  assert.equal(matches.filter(event => event.kind === 'file').length, 2005)
  for (const onlyFiles of [[], ['file27.txt']]) {
    const scoped = await Array.fromAsync(searchProject(ctx.fs, files, { cwd: root }, 'session',
      { search: 'hello', replace: '', caseSensitive: true, onlyFiles }, signal))
    assert.deepEqual(scoped.flatMap(event => event.kind === 'file' ? [event.path] : []), onlyFiles)
  }
  assert.deepEqual(matches.at(-1), { kind: 'done', scanned: 2005, skipped: 2, largeSkipped: 1 })
  const abort = new AbortController(); abort.abort()
  await assert.rejects(async () => { for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'session', { search: 'hello', replace: '', caseSensitive: true }, abort.signal)) {} })
  await assert.rejects(async () => { for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'session', { search: '', replace: '', caseSensitive: true }, signal)) {} })
})

test('全局替换跳过任意名称的Python虚拟环境，包含嵌套目录但保留普通文本', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-environment-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const path of ['environment', 'tools/custom-runtime', 'source']) {
    await mkdir(join(root, path, 'nested'), { recursive: true })
    if (path !== 'source') await writeFile(join(root, path, 'pyvenv.cfg'), 'home=demo')
    await writeFile(join(root, path, 'dependency.py'), 'needle=1')
    await writeFile(join(root, path, 'nested/dependency.py'), 'needle=2')
  }
  await writeFile(join(root, 'notes.txt'), 'needle')
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root })), paths: string[] = []
  for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'demo', { search: 'needle', replace: '', caseSensitive: true }, new AbortController().signal)) {
    if (event.kind === 'file') paths.push(event.path)
    else assert.deepEqual(event, { kind: 'done', scanned: 3, skipped: 0 })
  }
  assert.deepEqual(paths.sort(), ['notes.txt', 'source/dependency.py', 'source/nested/dependency.py'])
})

test('项目位置查询与替换覆盖相同文本范围，分批返回超过500处匹配且每个文件只读取一次', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-locations-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const name of ['main.ts', 'notes.txt', 'Dockerfile']) await writeFile(join(root, name), 'needle\n'.repeat(name === 'Dockerfile' ? 650 : 1))
  let rootLookups = 0
  const files = new WorkbenchFiles(ctx.fs, async () => { rootLookups++; return { cwd: root } })
  const read = files.read.bind(files), reads = new Map<string, number>()
  files.read = async (...args) => {
    const [, path] = args
    reads.set(path, (reads.get(path) || 0) + 1)
    return read(...args)
  }
  const query = { search: 'needle', replace: '', caseSensitive: true }, positions: any[] = [], preview: string[] = []
  for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'demo', { ...query, locations: true }, new AbortController().signal)) positions.push(event)
  assert.equal(positions.filter(event => event.kind === 'matches').reduce((n, event) => n + event.matches.length, 0), 652)
  assert(positions.filter(event => event.kind === 'matches').every(event => event.matches.length <= 256))
  assert.deepEqual([...reads.values()], [1, 1, 1])
  for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'demo', query, new AbortController().signal)) if (event.kind === 'file') preview.push(event.path)
  assert.deepEqual([...new Set(positions.filter(event => event.kind === 'matches').map(event => event.path))].sort(), preview.sort())
  assert.deepEqual(positions.at(-1), { kind: 'done', scanned: 3, skipped: 0 })
  assert.equal(rootLookups, 0)
})

test('搜索复用项目根目录时仍检查真实路径和读取前后的文件版本', async t => {
  await mkdir(validationRoot, { recursive: true })
  const fixture = await mkdtemp(join(validationRoot, 'search-root-'))
  const root = join(fixture, 'project')
  await mkdir(root)
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(fixture, { recursive: true, force: true }) })
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const base = await ctx.fs.resolve(root)
  const signal = new AbortController().signal
  const external = join(fixture, 'outside.txt')
  await writeFile(external, 'outside')
  if (process.platform !== 'win32') {
    await symlink(external, join(root, 'outside.txt'))
    await assert.rejects(files.read('demo', 'outside.txt', signal, base), /WORKBENCH_PATH/)
  }
  const target = join(root, 'repeat.txt')
  await writeFile(target, 'before')
  const readBytes = ctx.fs.readBytes.bind(ctx.fs)
  ctx.fs.readBytes = async (...args) => {
    const bytes = await readBytes(...args)
    await writeFile(target, 'after version change')
    return bytes
  }
  await assert.rejects(files.read('demo', 'repeat.txt', signal, base), /WORKBENCH_CONFLICT/)
  ctx.fs.readBytes = readBytes
  assert.equal((await files.read('demo', 'repeat.txt', signal, base)).text, 'after version change')
})

test('项目搜索最多并行读取六个文件，按枚举顺序发送结果，关闭流时取消余下读取', async t => {
  await mkdir(validationRoot, { recursive: true })
  const root = await mkdtemp(join(validationRoot, 'search-prefetch-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  for (let index = 0; index < 9; index++) await writeFile(join(root, `${index}.txt`), 'needle')
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root })), read = files.read.bind(files)
  const paths = (await ctx.fs.listDir(await ctx.fs.resolve(root))).map(entry => entry.name)
  const started: string[] = [], cancelled: string[] = []
  files.read = async (session, path, signal, base) => {
    started.push(path)
    if (paths.indexOf(path) >= 2) {
      try { await new Promise<void>((_resolve, reject) => {
        signal?.throwIfAborted()
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      }) } catch (error) { cancelled.push(path); throw error }
    }
    if (path === paths[0]) await setImmediate()
    return read(session, path, signal, base)
  }
  const stream = searchProject(ctx.fs, files, { cwd: root }, 'demo', { search: 'needle', replace: '', caseSensitive: true }, new AbortController().signal)
  const first = await stream.next()
  const second = await stream.next()
  await stream.return(undefined)
  assert(!first.done && first.value.kind === 'file')
  assert(!second.done && second.value.kind === 'file')
  assert.deepEqual([first.value.path, second.value.path], paths.slice(0, 2))
  assert.deepEqual(started, paths.slice(0, 6))
  assert.deepEqual(cancelled, paths.slice(2, 6))
})

test('位置查询保留UTF-16列、CRLF与跨行长度，长行只返回匹配附近片段', () => {
  const text = '😀甲\r\nfoo\rbar\n' + 'x'.repeat(10000) + 'needle'
  assert.deepEqual([...locationBatches(text, '甲\r\nfoo', true)].flat(), [{ line: 0, character: 2, length: 5, lineText: '😀甲' }])
  assert.deepEqual([...locationBatches(text, 'bar', true)].flat(), [{ line: 2, character: 0, length: 3, lineText: 'bar' }])
  const last = [...locationBatches(text, 'needle', true)].flat()[0]!
  assert.equal(last.line, 3); assert.equal(last.character, 10000); assert(last.lineText.includes('needle')); assert(last.lineText.length <= 240)
  assert.deepEqual([...locationBatches('', 'needle', false)], [])
  assert.deepEqual([...locationBatches('anything', '', false)], [])
})

test('位置查询不能用缓冲清单绕过排除或文本校验，失败与取消不返回完成', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-locations-boundary-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await writeFile(join(root, 'notes.txt'), 'disk only')
  await writeFile(join(root, 'many.txt'), 'needle\n'.repeat(650))
  await mkdir(join(root, 'node_modules')); await writeFile(join(root, 'node_modules/hidden.txt'), 'needle')
  await writeFile(join(root, 'binary'), Buffer.from([0, 1, 2])); await writeFile(join(root, 'large'), Buffer.alloc(MAX_FILE_BYTES + 1))
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root })), query = { search: 'needle', replace: '', caseSensitive: true, locations: true, buffers: ['notes.txt', 'node_modules/hidden.txt', 'binary', 'large'] }, events: any[] = []
  for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'demo', query, new AbortController().signal)) events.push(event)
  assert.deepEqual(events.filter(event => event.kind === 'matches' && !event.matches.length).map(event => event.path), ['notes.txt'])
  assert.deepEqual(events.at(-1), { kind: 'done', scanned: 2, skipped: 2, largeSkipped: 1 })
  for (const invalid of [{ ...query, locations: 'yes' }, { ...query, buffers: ['../outside'] }, { ...query, unknown: true }]) {
    await assert.rejects(async () => { for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'demo', invalid, new AbortController().signal)) {} })
  }
  const abort = new AbortController(), stream = searchProject(ctx.fs, files, { cwd: root }, 'demo', { ...query, buffers: [] }, abort.signal)
  const first = await stream.next(); assert.equal(first.value?.kind, 'matches'); abort.abort(); await assert.rejects(stream.next(), { name: 'AbortError' })
  files.read = async () => { throw new Error('ACCESS_DENIED') }
  await assert.rejects(async () => { for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'demo', query, new AbortController().signal)) {} }, /ACCESS_DENIED/)
})

test('重复搜索用文件版本过滤不可能命中的文本，修改后重新读取且不漏新增匹配', async t => {
  await mkdir(validationRoot, {recursive:true});const root=await mkdtemp(join(validationRoot,'search-filter-'))
  const ctx=new Context();await ctx.plugin(LocalFileSystem,{cwd:root})
  t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})})
  await writeFile(join(root,'first.txt'),'needle-first');await writeFile(join(root,'last.txt'),'needle-last')
  const files=new WorkbenchFiles(ctx.fs,async()=>({cwd:root})),read=files.read.bind(files),reads:string[]=[]
  files.read=async(...args)=>{reads.push(args[1]);return read(...args)}
  const run=async(query:string)=>{const rows:any[]=[];for await(const event of searchProject(ctx.fs,files,{cwd:root},'demo',{search:query,replace:'',caseSensitive:true,locations:true},new AbortController().signal))rows.push(event);return rows}
  await run('needle-first');reads.length=0
  const second=await run('needle-last')
  assert.deepEqual(reads,['last.txt'])
  assert.deepEqual(second.at(-1),{kind:'done',scanned:2,skipped:0})
  await writeFile(join(root,'first.txt'),'new needle-last');reads.length=0
  assert.equal((await run('needle-last')).filter(event=>event.kind==='matches').length,2)
  assert.deepEqual(reads.sort(),['first.txt','last.txt'])
})

test('索引版本不可用时完整读取，Unicode与短查询不被过滤', async t => {
  await mkdir(validationRoot,{recursive:true});const root=await mkdtemp(join(validationRoot,'search-no-version-'))
  const ctx=new Context();await ctx.plugin(LocalFileSystem,{cwd:root})
  t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})})
  await writeFile(join(root,'sample.txt'),'甲乙 ſK S k ab')
  const files=new WorkbenchFiles(ctx.fs,async()=>({cwd:root})),list=ctx.fs.listDir.bind(ctx.fs),read=files.read.bind(files)
  let reads=0;files.read=async(...args)=>{reads++;return read(...args)}
  ctx.fs.listDir=async(...args)=>(await list(...args)).map(entry=>({...entry,version:undefined}))
  for(const query of ['xyz','甲','ſ','ab']){
    const events:any[]=[];for await(const event of searchProject(ctx.fs,files,{cwd:root},'demo',{search:query,replace:'',caseSensitive:false,locations:true},new AbortController().signal))events.push(event)
    assert.equal(events.filter(event=>event.kind==='matches').length,query==='xyz'?0:1)
  }
  assert.equal(reads,4)
})

test('全词和正则支持Unicode词边界、跨行、零长度和非法表达式', () => {
  const query = { search: 'foo', caseSensitive: false, wholeWord: true }
  assert.deepEqual([...searchMatches('Foo food _foo foo甲 foo', query)].map(match => match.index), [0, 19])
  assert.deepEqual([...locationBatches('id=12\r\nid=34', '^id=(\\d+)$', true, { regexp: true })].flat().map(item => [item.line, item.character, item.length]), [[0, 0, 5], [1, 0, 5]])
  assert.deepEqual([...searchMatches('😀a', { search: '(?=.)', caseSensitive: true, regexp: true })].map(match => match.index), [0, 2])
  assert.throws(() => [...searchMatches('a', { search: '[', caseSensitive: true, regexp: true })], /WORKBENCH_SEARCH_REGEXP/)
})

test('目录及包含排除规则支持多规则、任意深度和根目录文件，按路径区分大小写', () => {
  const filter = searchPathFilter({ directory: 'src', include: '*.ts, **/*.tsx', exclude: '**/*.test.ts\ngenerated' })
  assert.deepEqual(['src/main.ts', 'src/ui/view.tsx', 'src/main.test.ts', 'src/generated/code.ts', 'other/src/main.ts', 'src/data.json'].filter(filter.file), ['src/main.ts', 'src/ui/view.tsx'])
  assert.equal(searchPathFilter({ include: '**/*.ts' }).file('root.ts'), true)
  assert.equal(searchPathFilter({ include: 'a?.ts' }).file('dir/ab.ts'), true)
  assert.equal(searchPathFilter({ include: 'a?.ts' }).file('dir/abc.ts'), false)
  assert.equal(searchPathFilter({ directory: 'Src' }).file('src/main.ts'), false)
  assert.throws(() => searchPathFilter({ include: '../outside' }), /WORKBENCH_SEARCH_SCOPE/)
})

test('真实磁盘：范围与正则在查找和替换预览中一致，缓存不能把正则当字面文本过滤', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-options-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  for (const path of ['src/main.ts', 'src/nested/main.ts', 'src/skip.test.ts', 'src/info.txt', 'outside.ts']) {
    await mkdir(join(root, path, '..'), { recursive: true }); await writeFile(join(root, path), 'Token12 token34 tokenLong')
  }
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root })), signal = new AbortController().signal
  const query = { search: 'token', replace: 'new', caseSensitive: false }
  for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'demo', query, signal)) {}
  for (const locations of [true, false]) {
    const paths = []
    for await (const event of searchProject(ctx.fs, files, { cwd: root }, 'demo', { ...query, search: 'token\\d+', regexp: true, wholeWord: true, directory: 'src', include: '*.ts', exclude: '*.test.ts', locations }, signal)) {
      if (event.kind !== 'done') { paths.push(event.path); assert.equal(event.kind === 'file' ? event.count : event.matches.length, 2) }
      else assert.deepEqual(event, { kind: 'done', scanned: 2, skipped: 0 })
    }
    assert.deepEqual(paths.sort(), ['src/main.ts', 'src/nested/main.ts'])
  }
  for (const invalid of [{ regexp: true, search: '[' }, { directory: '../outside' }, { include: '../outside' }]) {
    await assert.rejects(async () => { for await (const _event of searchProject(ctx.fs, files, { cwd: root }, 'demo', { ...query, ...invalid }, signal)) {} })
  }
})

test('项目搜索限量列出目录，保留顺序，关闭流时停止预读并可重试', async t => {
  await mkdir(validationRoot, { recursive: true })
  const root = await mkdtemp(join(validationRoot, 'search-directories-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  for (let index = 0; index < 6; index++) {
    await mkdir(join(root, String(index)))
    await writeFile(join(root, String(index), 'file.txt'), 'needle')
  }
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const originalList = ctx.fs.listDir.bind(ctx.fs)
  const paths = (await originalList(await ctx.fs.resolve(root))).map(entry => entry.name)
  const started: string[] = [], cancelled: string[] = []
  const stream = () => searchProject(ctx.fs, files, { cwd: root }, 'demo', { search: 'needle', replace: '', caseSensitive: true }, new AbortController().signal)
  let phase: 'cancel' | 'fail' | 'retry' = 'cancel'
  t.mock.method(ctx.fs, 'listDir', async (...args: Parameters<typeof originalList>) => {
    const [target, signal] = args
    const name = paths.find(path => join(root, path) === ctx.fs.processPath(target))
    if (!name) return originalList(...args)
    started.push(name)
    if (phase === 'fail' && name === paths[1]) throw new Error('TEST_DIRECTORY_READ')
    if (phase === 'cancel' && name !== paths[0]) {
      try { await new Promise<void>((_resolve, reject) => {
        signal?.throwIfAborted()
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      }) } catch (error) { cancelled.push(name); throw error }
    }
    return originalList(...args)
  })
  const first = stream()
  const record = await first.next()
  assert(!record.done && record.value.kind === 'file')
  assert.equal(record.value.path, `${paths[0]}/file.txt`)
  assert.deepEqual(started, paths.slice(0, 4))
  await first.return(undefined)
  assert.deepEqual(cancelled, paths.slice(1, 4))

  phase = 'fail'
  const broken = stream()
  const beforeFailure = await broken.next()
  assert(!beforeFailure.done && beforeFailure.value.kind === 'file')
  assert.equal(beforeFailure.value.path, `${paths[0]}/file.txt`)
  await assert.rejects(broken.next(), /TEST_DIRECTORY_READ/)

  phase = 'retry'
  const [firstRetry, secondRetry] = await Promise.all([stream(), stream()].map(async retry => {
    const result: string[] = []
    for await (const event of retry) if (event.kind === 'file') result.push(event.path)
    return result
  }))
  assert.deepEqual(firstRetry, paths.map(path => `${path}/file.txt`))
  assert.deepEqual(secondRetry, firstRetry)
})

test('大文件项目搜索能跨分块匹配并返回整文件及块内位置', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-large-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const prefix = 'top\r\n' + 'x'.repeat(65_529)
  await writeFile(join(root, 'large.txt'), prefix + ' needle\r\nneedle\n' + 'x'.repeat(MAX_FILE_BYTES))
  const query = { search: 'needle', replace: '', caseSensitive: true, wholeWord: true, locations: true }
  const search = (signal: AbortSignal, regexp = false) => searchProject(ctx.fs, files, { cwd: root }, 'demo', { ...query, regexp }, signal)
  const events = await Array.fromAsync(search(new AbortController().signal))
  const matches = events.flatMap(event => event.kind === 'matches' ? event.matches : [])
  assert.deepEqual(matches.map(({ line, character, large }) => ({ line, character, large })), [
    { line: 1, character: 65_530, large: { block: 0, line: 1, character: 65_530, length: 1 } },
    { line: 2, character: 0, large: { block: 1, line: 1, character: 0, length: 6 } },
  ])
  assert.deepEqual(events.at(-1), { kind: 'done', scanned: 1, skipped: 0 })
  assert.deepEqual((await Array.fromAsync(search(new AbortController().signal, true))).at(-1), { kind: 'done', scanned: 0, skipped: 1, largeSkipped: 1 })
  const controller = new AbortController()
  const stream = search(controller.signal)
  assert.equal((await stream.next()).value?.kind, 'matches')
  controller.abort()
  await assert.rejects(stream.next(), { name: 'AbortError' })
  const changing = search(new AbortController().signal)
  assert.equal((await changing.next()).value?.kind, 'matches')
  await writeFile(join(root, 'large.txt'), 'changed')
  assert.equal((await changing.next()).value?.invalidated, true)
  assert.deepEqual((await changing.next()).value, { kind: 'done', scanned: 0, skipped: 1, changedSkipped: 1 })
})

test('取消等待共享索引的搜索会立即返回，其余搜索复用现有读取', async t => {
  await mkdir(validationRoot, { recursive: true }); const root = await mkdtemp(join(validationRoot, 'search-shared-index-'))
  const ctx = new Context(); await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mkdir(join(root, '.dsh-super-code/index'), { recursive: true })
  await writeFile(join(root, '.dsh-super-code/index/workbench-v3.json'), '{}')
  await writeFile(join(root, 'entry.txt'), 'needle')
  const start = Promise.withResolvers(), release = Promise.withResolvers(), waiting = Promise.withResolvers()
  const abort = new AbortController()
  const resolve = ctx.fs.resolve.bind(ctx.fs)
  t.mock.method(ctx.fs, 'resolve', async (...args: Parameters<typeof resolve>) => {
    const result = await resolve(...args)
    if (args[1]?.signal === abort.signal) waiting.resolve(undefined)
    return result
  })
  const read = ctx.fs.readBytes.bind(ctx.fs)
  let reads = 0
  t.mock.method(ctx.fs, 'readBytes', async (...args: Parameters<typeof read>) => {
    if (ctx.fs.processPath(args[0]).endsWith('workbench-v3.json')) { reads++; start.resolve(undefined); await release.promise }
    return read(...args)
  })
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const execute = (signal: AbortSignal) => Array.fromAsync(searchProject(ctx.fs, files, { cwd: root }, 'demo', { search: 'needle', replace: '', caseSensitive: true }, signal))
  const continuing = execute(AbortSignal.timeout(3000))
  try {
    await Promise.race([start.promise, continuing])
    const cancelled = execute(abort.signal)
    await waiting.promise
    await setImmediate()
    abort.abort()
    const timed = AbortSignal.timeout(250)
    await assert.rejects(Promise.race([cancelled, new Promise((_, reject) => timed.addEventListener('abort', () => reject(timed.reason), { once: true }))]), { name: 'AbortError' })
  } finally { release.resolve(undefined) }
  assert.equal((await continuing).find(event => event.kind === 'file')?.path, 'entry.txt')
  assert.equal(reads, 1)
})

test('重复搜索中文、短词和正则时复用已核对版本的正文，只读取变过的文件', async t => {
  await mkdir(validationRoot, { recursive: true })
  const root = await mkdtemp(join(validationRoot, 'search-text-reuse-')), ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await writeFile(join(root, 'a.txt'), '甲乙\r\nS')
  await writeFile(join(root, 'b.txt'), 'abcd')
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const reads: string[] = [], readBytes = ctx.fs.readBytes.bind(ctx.fs)
  t.mock.method(ctx.fs, 'readBytes', (...args: Parameters<typeof readBytes>) => {
    const path = ctx.fs.processPath(args[0])
    if (path === join(root, 'a.txt') || path === join(root, 'b.txt')) reads.push(path)
    return readBytes(...args)
  })
  const query = async (search: string, regexp = false) => (await Array.fromAsync(searchProject(ctx.fs, files, { cwd: root }, 'session',
    { search, replace: '', caseSensitive: false, regexp }, new AbortController().signal)))
    .flatMap(event => event.kind === 'file' ? [event.path] : [])
  assert.deepEqual(await query('甲'), ['a.txt'])
  assert.equal(reads.splice(0).length, 2)
  assert.deepEqual(await query('ſ'), ['a.txt'])
  assert.deepEqual(await query('^甲乙\nS$', true), ['a.txt'])
  assert.equal(reads.length, 0)
  await writeFile(join(root, 'b.txt'), '甲')
  assert.deepEqual((await query('甲')).sort(), ['a.txt', 'b.txt'])
  assert.deepEqual(reads, [join(root, 'b.txt')])
})

test('项目超过正文缓存时，重复搜索记住未命中文件，外部修改仍会命中', { timeout: 15_000 }, async t => {
  await mkdir(validationRoot, { recursive: true })
  const root = await mkdtemp(join(validationRoot, 'large-search-reuse-')), ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const paths = Array.from({ length: 14 }, (_, index) => `large-${index}.txt`)
  const text = 'abc\n'.repeat(475_000)
  await Promise.all(paths.map(path => writeFile(join(root, path), text)))
  await writeFile(join(root, 'match.txt'), '甲乙\n')
  const files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }))
  const reads: string[] = [], readBytes = ctx.fs.readBytes.bind(ctx.fs)
  const sourcePaths = new Set([...paths, 'match.txt'].map(path => join(root, path)))
  t.mock.method(ctx.fs, 'readBytes', (...args: Parameters<typeof readBytes>) => {
    const path = ctx.fs.processPath(args[0])
    if (sourcePaths.has(path)) reads.push(path)
    return readBytes(...args)
  })
  const query = (search: string, regexp = false, locations = false, buffers?: string[]) => Array.fromAsync(searchProject(ctx.fs, files, { cwd: root }, 'session',
    { search, replace: '', caseSensitive: false, regexp, locations, buffers }, new AbortController().signal))
  const results = await query('^甲[乙丙]$', true)
  assert.deepEqual(results.flatMap(event => event.kind === 'file' ? [event.path] : []), ['match.txt'])
  assert.equal(reads.splice(0).length, 15)
  assert.deepEqual(await query('^甲[乙丙]$', true), results)
  t.diagnostic(`超过正文缓存后重复正则搜索读取 ${reads.length} 个文件`)
  assert.equal(reads.length, 0)
  assert.deepEqual((await query('^甲[乙丙]$', true, true)).flatMap(event => event.kind === 'matches' ? [event.path] : []), ['match.txt'])
  assert.equal(reads.length, 0)
  await writeFile(join(root, paths[0]!), '甲丙\n')
  assert.deepEqual((await query('^甲[乙丙]$', true)).flatMap(event => event.kind === 'file' ? [event.path] : []).sort(), [paths[0]!, 'match.txt'])
  assert.deepEqual(reads, [join(root, paths[0]!)])
  assert.deepEqual((await query('乙')).flatMap(event => event.kind === 'file' ? [event.path] : []), ['match.txt'])
  reads.length = 0
  assert.deepEqual((await query('乙')).flatMap(event => event.kind === 'file' ? [event.path] : []), ['match.txt'])
  t.diagnostic(`超过正文缓存后重复单字搜索读取 ${reads.length} 个文件`)
  assert.equal(reads.length, 0)
  const buffered = paths[1]!
  assert.ok((await query('乙', false, true, [buffered])).some(event => event.kind === 'matches' && event.path === buffered && !event.matches.length))
})
