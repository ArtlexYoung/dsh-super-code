import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile, rm, stat, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { WorkbenchFiles } from '../../src/workbench/files.js'
import type { IndexEntry } from '../../src/workbench/project-index.js'
import type { WorkbenchRoot } from '../../src/workbench/files.js'
import { ProjectIndex, INDEX_BYTES } from '../../src/workbench/project-index.js'
import { textFilter } from '../../src/workbench/text-filter.js'
import { searchProject } from '../../src/workbench/search.js'
import { SymbolIndex, analyze } from '../../builtin/workbench/analysis/index.js'
import { validationRoot } from '../validation-root.js'

const signal = new AbortController().signal, cachePath = '.dsh-super-code/index/workbench-v3.json'
async function fixture(t: any) {
  await mkdir(validationRoot, { recursive: true })
  const root = await mkdtemp(join(validationRoot, 'project-cache-')), ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  const options: WorkbenchRoot = { cwd: root }
  const create = () => new WorkbenchFiles(ctx.fs, async () => options)
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  return { root, ctx, options, create }
}
async function metadata(files: WorkbenchFiles, path: string) {
  const file = await files.read('demo', path), index = new SymbolIndex()
  await index.change(path, file.text)
  return { path, version: file.version, key: index.files.get(path)!.key, filter: Array.from(textFilter(file.text)),
    symbols: index.declarations(path).map(({ name, offset, line, character, kind }: any) => ({ name, offset, line, character, kind })) }
}

test('冷启动复用版本与精简符号，不落盘源码；详细文档仍按需解析', async t => {
  const { root, create } = await fixture(t), files = create()
  const text = '/** 私有说明不能写入缓存。 */\nexport function execute(input: string) { return input + "private-source-body"; }\nexecute("a");\n'
  await writeFile(join(root, 'main.ts'), text)
  const value = await metadata(files, 'main.ts')
  assert.deepEqual(await files.storeIndex('demo', [value], signal), { persisted: true })
  const stored = await readFile(join(root, cachePath), 'utf8')
  assert.doesNotMatch(stored, /private-source-body|私有说明|function execute|input: string/)
  assert.ok(Buffer.byteLength(stored) < INDEX_BYTES)
  assert.equal(await readFile(join(root, 'main.ts'), 'utf8'), text)
  const cold = create(), listing = await cold.project('demo', signal)
  assert.deepEqual(listing.files, ['main.ts'])
  assert.deepEqual(listing.cached?.['main.ts'], value)
  let calls = 0
  const index = new SymbolIndex(async (...args: any[]) => { calls++; return analyze(...args) }, { read: async () => text })
  index.restore('main.ts', listing.cached!['main.ts'])
  assert.equal(calls, 0)
  assert.equal(index.candidates('main.ts', 'execute').length, 1)
  const result = await index.describe(index.candidates('main.ts', 'execute'))
  assert.match(result[0]!.documentation.description, /私有说明/)
  assert.equal(calls, 1)
  await writeFile(join(root, 'main.ts'), 'export const changed = 1')
  assert.equal((await create().project('demo', signal)).cached, undefined)
})

test('磁盘符号编号可以还原全部类型，损坏的编号不进入索引', async t => {
  const { root, ctx, options } = await fixture(t)
  const kinds = ['function', 'variable', 'property', 'selector', 'tag', 'schema'] as const
  const entry: IndexEntry = {
    path: 'all.ts', version: 'v1', filter: Array<number>(64).fill(0), key: 'js:' + 'a'.repeat(64),
    symbols: kinds.map((kind, offset) => ({ name: kind, offset, line: 0, character: offset, kind })),
  }
  const index = await ProjectIndex.open(ctx.fs, options, signal)
  index.set(entry)
  assert.equal(await index.flush(options, signal), true)
  const packed = JSON.parse(await readFile(join(root, cachePath), 'utf8'))
  assert.equal(packed.format, 3)
  assert.deepEqual(packed.entries[0][4].map((symbol: [string, number, number, number, number]) => symbol[4]), [0, 1, 2, 3, 4, 5])
  const reopened = await ProjectIndex.open(ctx.fs, options, signal)
  assert.deepEqual(reopened.get(entry.path, entry.version), entry)
  packed.entries[0][4][0][4] = 6
  packed.checksum = createHash('sha256').update(JSON.stringify(packed.entries)).digest('hex')
  await writeFile(join(root, cachePath), JSON.stringify(packed))
  const invalid = await ProjectIndex.open(ctx.fs, options, signal)
  assert.equal(invalid.get(entry.path, entry.version), undefined)
})

test('JSON 空键和带注释的 JSONC 不会阻止整个项目保存符号缓存', async t => {
  const { root, create } = await fixture(t), files = create()
  await writeFile(join(root, 'config.json'), '{"": 1, "validName": 2}')
  await writeFile(join(root, 'tsconfig.json'), '{\n  // "sample"\n  "compilerOptions": { "strict": true }\n}')
  await writeFile(join(root, 'main.ts'), 'export function available() {}')
  const names = ['config.json', 'tsconfig.json', 'main.ts']
  const entries = await Promise.all(names.map(path => metadata(files, path)))
  assert.deepEqual(await files.storeIndex('demo', entries, signal), { persisted: true })
  const listing = await create().project('demo', signal)
  for (const entry of entries) assert.deepEqual(listing.cached?.[entry.path], entry)
  assert(entries[0].symbols.some(symbol => symbol.name === 'validName'))
  assert(entries[1].symbols.some(symbol => symbol.name === 'strict'))
  assert(entries[2].symbols.some(symbol => symbol.name === 'available'))
})

test('重启后搜索跳过未变文件，新增、删除与外部修改即时生效，不搜索索引自身', async t => {
  const { root, ctx, options, create } = await fixture(t)
  await writeFile(join(root, 'a.txt'), 'alpha-target')
  await writeFile(join(root, 'b.txt'), 'beta-target')
  const collect = async (files: WorkbenchFiles, search: string) => Array.fromAsync(searchProject(ctx.fs, files, options, 'demo', { search, replace: '', caseSensitive: true, locations: true }, signal))
  await collect(create(), 'alpha-target')
  const cold = create(), reads: string[] = [], original = cold.read.bind(cold)
  cold.read = async (...args) => { reads.push(args[1]); return original(...args) }
  assert.equal((await collect(cold, 'beta-target')).filter(event => event.kind === 'matches').length, 1)
  assert.deepEqual(reads, ['b.txt'])
  const before = await stat(join(root, cachePath)); await collect(cold, 'beta-target')
  assert.equal((await stat(join(root, cachePath))).mtimeMs, before.mtimeMs, '无变化搜索不能反复重写缓存')
  await writeFile(join(root, 'a.txt'), 'new beta-target')
  await rm(join(root, 'b.txt')); await writeFile(join(root, 'c.txt'), 'beta-target')
  const result = await collect(create(), 'beta-target')
  assert.deepEqual(result.filter(event => event.kind === 'matches').map(event => event.path).sort(), ['a.txt', 'c.txt'])
  assert.deepEqual(result.at(-1), { kind: 'done', scanned: 2, skipped: 0 })
  assert.ok(!JSON.parse(await readFile(join(root, cachePath), 'utf8')).entries.some(([path]: [string]) => path === 'b.txt'))
})

for (const contents of ['user-owned-file', '{"owner":"dsh-super-code-workbench","format":999,"entries":[]}', '{broken']) test('未知或损坏缓存不覆盖用户内容：' + contents.slice(0, 20), async t => {
  const { root, create } = await fixture(t)
  await mkdir(join(root, '.dsh-super-code/index'), { recursive: true }); await writeFile(join(root, cachePath), contents)
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const files = create()
  assert.deepEqual(await files.storeIndex('demo', [await metadata(files, 'main.ts')], signal), { persisted: false })
  assert.equal((await files.project('demo', signal)).files.length, 1)
  assert.equal(await readFile(join(root, cachePath), 'utf8'), contents)
})

test('只读和不可写时使用临时索引；文件占用缓存目录、越界链接不影响源码', async t => {
  const { root, options, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const files = create(), value = await metadata(files, 'main.ts')
  options.policy = { mode: 'read-only', workspaceRoot: root }
  assert.equal((await files.storeIndex('demo', [value], signal)).persisted, false)
  await assert.rejects(stat(join(root, '.dsh-super-code')), { code: 'ENOENT' })
  assert.equal((await files.project('demo', signal)).cached?.['main.ts']?.key, value.key)
  options.policy = undefined
  await writeFile(join(root, '.dsh-super-code'), 'user data')
  assert.equal((await create().storeIndex('demo', [value], signal)).persisted, false)
  assert.equal(await readFile(join(root, '.dsh-super-code'), 'utf8'), 'user data')
  await rm(join(root, '.dsh-super-code'))
  const outside = await mkdtemp(join(validationRoot, 'cache-outside-'))
  t.after(() => rm(outside, { recursive: true, force: true }))
  await symlink(outside, join(root, '.dsh-super-code'))
  assert.equal((await create().storeIndex('demo', [value], signal)).persisted, false)
  await assert.rejects(stat(join(outside, 'index')), { code: 'ENOENT' })
})

test('缓存请求拒绝源码、非法路径及位置；晚到的旧版本不能覆盖新符号', async t => {
  const { root, create } = await fixture(t), files = create()
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const value = await metadata(files, 'main.ts')
  for (const invalid of [{ ...value, text: 'source' }, { ...value, path: '../outside' }, { ...value, path: '/absolute' }, { ...value, path: '.dsh-super-code/index/self.ts' }, { ...value, symbols: [{ ...value.symbols[0], offset: -1 }] }, { ...value, key: undefined }]) {
    await assert.rejects(files.storeIndex('demo', [invalid], signal))
  }
  await writeFile(join(root, 'main.ts'), 'export const updated = 2')
  const latest = await metadata(files, 'main.ts')
  await Promise.all([files.storeIndex('demo', [latest], signal), files.storeIndex('demo', [value], signal)])
  assert.deepEqual((await create().project('demo', signal)).cached?.['main.ts']?.symbols.map(item => item.name), ['updated'])
  const abort = new AbortController(); abort.abort()
  await assert.rejects(files.storeIndex('demo', [latest], abort.signal), { name: 'AbortError' })
})

test('容量预算淘汰缓存但不截断项目；并发写入结果可冷启动读取', async t => {
  const { root, ctx, options } = await fixture(t), index = await ProjectIndex.open(ctx.fs, options, signal)
  const filter = Array<number>(64).fill(0xffffffff)
  for (let i = 0; i < 5000; i++) index.set({ path: `${'x'.repeat(3500)}${i}.ts`, version: 'v1', filter })
  assert.equal(index.get('x'.repeat(3500) + '0.ts', 'v1'), undefined)
  assert.ok(index.get('x'.repeat(3500) + '4999.ts', 'v1'))
  await Promise.all([index.flush(options, signal), index.flush(options, signal)])
  assert.ok((await stat(join(root, cachePath))).size <= INDEX_BYTES)
  const cold = await ProjectIndex.open(ctx.fs, options, signal)
  assert.ok(cold.get('x'.repeat(3500) + '4999.ts', 'v1'))
})

test('缓存满时重复补交符号不会把已缓存的符号淘汰', async t => {
  const { root, ctx, options } = await fixture(t)
  const index = await ProjectIndex.open(ctx.fs, options, signal)
  const name = '符'.repeat(400_000)
  const entry: IndexEntry = { path: 'first.ts', version: 'v1', filter: Array<number>(64).fill(0), key: 'js:' + 'a'.repeat(64),
    symbols: Array.from({ length: 8 }, (_, offset) => ({ name, offset, line: 1, character: offset, kind: 'variable' })) }
  const overflow = { ...entry, path: 'overflow.ts' }
  index.set(entry)
  assert.equal(await index.flush(options, signal), true)
  const before = await stat(join(root, cachePath))
  for (let retry = 0; retry < 2; retry++) {
    const cold = await ProjectIndex.open(ctx.fs, options, signal)
    cold.set(overflow)
    assert.ok(cold.get(entry.path, entry.version))
    assert.equal(cold.get(overflow.path, overflow.version), undefined)
    assert.equal(await cold.flush(options, signal), true)
    assert.equal((await stat(join(root, cachePath))).mtimeMs, before.mtimeMs)
  }
})

test('远程文件系统使用远端目标和原子写入，不把项目地址当成本机路径', async t => {
  const { root, ctx, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const remoteValue = 1')
  const value = await metadata(create(), 'main.ts'), writes: string[] = []
  const remoteRoot = 'ssh://fixture/workspace'
  const remote = Object.create(ctx.fs)
  remote.resolve = (path: string, options: any = {}) => ctx.fs.resolve(path === remoteRoot ? root : path, { ...options, cwd: options.cwd === remoteRoot ? root : options.cwd })
  remote.processPath = () => remoteRoot
  remote.writeText = async (...args: any[]) => { writes.push(args[0].targetKey); return ctx.fs.writeText(...args) }
  const options = { cwd: remoteRoot }, index = await ProjectIndex.open(remote, options, signal)
  index.set(value)
  assert.equal(await index.flush(options, signal), true)
  assert.deepEqual(writes, [join(root, cachePath)])
  assert.deepEqual((await ProjectIndex.open(remote, options, signal)).get('main.ts', value.version), value)
})

test('写入失败和取消不破坏旧缓存，另一宿主写入不被覆盖', async t => {
  const { root, ctx, options, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const value = await metadata(create(), 'main.ts'), first = await ProjectIndex.open(ctx.fs, options, signal), second = await ProjectIndex.open(ctx.fs, options, signal)
  first.set(value); second.set({ ...value, symbols: [] })
  assert.equal(await first.flush(options, signal), true)
  const before = await readFile(join(root, cachePath), 'utf8')
  assert.equal(await second.flush(options, signal), false)
  assert.equal(await readFile(join(root, cachePath), 'utf8'), before)
  const writing = ctx.fs.writeText.bind(ctx.fs)
  ctx.fs.writeText = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) }
  first.set({ ...value, symbols: [] })
  assert.equal(await first.flush(options, signal), false)
  ctx.fs.writeText = writing
  assert.equal(await readFile(join(root, cachePath), 'utf8'), before)
  const abort = new AbortController(); abort.abort()
  await assert.rejects(first.flush(options, abort.signal), { name: 'AbortError' })
  assert.equal(await readFile(join(root, cachePath), 'utf8'), before)
  assert.equal(await first.flush(options, signal), true)
})

test('重开时继续使用内存里的有效符号，并重试之前失败的缓存写入', { timeout: 3000 }, async t => {
  const { root, ctx, create } = await fixture(t), files = create()
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const value = await metadata(files, 'main.ts'), write = ctx.fs.writeText.bind(ctx.fs)
  ctx.fs.writeText = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) }
  assert.deepEqual(await files.storeIndex('demo', [value], signal), { persisted: false })
  const written = Promise.withResolvers<void>()
  ctx.fs.writeText = async (...args) => {
    try { const result = await write(...args); written.resolve(); return result }
    catch (error) { written.reject(error); throw error }
  }
  assert.deepEqual((await files.project('demo', signal)).cached?.['main.ts'], value)
  await written.promise
  assert.deepEqual((await create().project('demo', signal)).cached?.['main.ts'], value)
})

test('变更记录支持删除、冲突与中断，合并后的快照可以独立恢复', async t => {
  const { root, ctx, options } = await fixture(t)
  const cache = join(root, cachePath), delta = cache + '.delta'
  const reopen = () => ProjectIndex.open(ctx.fs, options, signal)
  const entry = (index: number, name: string): IndexEntry => ({
    path: `source-${index}.ts`, version: 'same-source-version', filter: Array(64).fill(0),
    key: 'ts:' + '0'.repeat(64), symbols: [{ name, offset: 0, line: 0, character: 0, kind: 'variable' }],
  })
  const initial = await reopen()
  for (let index = 0; index < 6; index++) initial.set(entry(index, 'original'.repeat(3000)))
  assert.equal(await initial.flush(options, signal), true)
  const snapshot = await readFile(cache, 'utf8')
  const stale = await reopen(), active = await reopen()
  const beforeCompaction = entry(0, 'small update')
  active.set(beforeCompaction)
  active.forgetVersion('source-1.ts', beforeCompaction.version)
  assert.equal(await active.flush(options, signal), true)
  const savedDelta = await readFile(delta, 'utf8')
  assert.equal(await readFile(cache, 'utf8'), snapshot)
  const withDelta = await reopen()
  assert.deepEqual(withDelta.get(beforeCompaction.path, beforeCompaction.version), beforeCompaction)
  assert.equal(withDelta.get('source-1.ts', beforeCompaction.version), undefined)
  stale.set(entry(2, 'another host'))
  assert.equal(await stale.flush(options, signal), false)
  assert.equal(await readFile(delta, 'utf8'), savedDelta)

  const compacted = entry(0, 'compacted'.repeat(8000))
  active.set(compacted)
  const abort = new AbortController(), write = ctx.fs.writeText.bind(ctx.fs)
  t.mock.method(ctx.fs, 'writeText', (...args: Parameters<typeof write>) => {
    if (args[3] === abort.signal) {
      assert.equal(ctx.fs.processPath(args[0]), cache)
      abort.abort()
      abort.signal.throwIfAborted()
    }
    return write(...args)
  })
  await assert.rejects(active.flush(options, abort.signal), { name: 'AbortError' })
  assert.equal(await readFile(cache, 'utf8'), snapshot)
  assert.equal(await readFile(delta, 'utf8'), savedDelta)
  assert.equal(await active.flush(options, signal), true)
  assert.notEqual(await readFile(cache, 'utf8'), snapshot)
  assert.equal(await readFile(delta, 'utf8'), savedDelta)
  const restored = await reopen()
  assert.deepEqual(restored.get(compacted.path, compacted.version), compacted)
  assert.equal(restored.get('source-1.ts', compacted.version), undefined)
  const afterCompaction = entry(3, 'new delta')
  restored.set(afterCompaction)
  assert.equal(await restored.flush(options, signal), true)
  assert.deepEqual((await reopen()).get(afterCompaction.path, afterCompaction.version), afterCompaction)

  await writeFile(delta, 'user-owned contents')
  const invalidDelta = await reopen()
  assert.deepEqual(invalidDelta.get(compacted.path, compacted.version), compacted)
  invalidDelta.set(afterCompaction)
  assert.equal(await invalidDelta.flush(options, signal), true)
  assert.equal(await readFile(delta, 'utf8'), 'user-owned contents')
  assert.deepEqual((await reopen()).get(afterCompaction.path, afterCompaction.version), afterCompaction)
})

test('取消索引上传后，下次扫描复用并落盘先前校验通过的批次', { timeout: 3000 }, async t => {
  const { root, ctx, create } = await fixture(t), files = create()
  await writeFile(join(root, 'main.ts'), 'export const queued = 1')
  const value = await metadata(files, 'main.ts'), upload = new AbortController()
  assert.deepEqual(await files.storeIndex('demo', [value], upload.signal, 'defer'), { persisted: false })
  upload.abort()
  await assert.rejects(files.storeIndex('demo', [], upload.signal), { name: 'AbortError' })
  assert.equal((await create().project('demo', signal)).cached, undefined)
  const written = Promise.withResolvers<void>(), write = ctx.fs.writeText.bind(ctx.fs)
  ctx.fs.writeText = async (...args) => {
    const result = await write(...args)
    written.resolve()
    return result
  }
  assert.deepEqual((await files.project('demo', signal)).cached?.['main.ts'], value)
  await written.promise
  assert.deepEqual((await create().project('demo', signal)).cached?.['main.ts'], value)
})

test('校验和不符和其他项目的缓存均不复用，仍可完整搜索', async t => {
  const { root, ctx, options, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const files = create(), value = await metadata(files, 'main.ts')
  await files.storeIndex('demo', [value], signal)
  const original = await readFile(join(root, cachePath), 'utf8'), altered = JSON.parse(original)
  altered.entries[0][2].fill(0)
  await writeFile(join(root, cachePath), JSON.stringify(altered))
  assert.equal((await create().project('demo', signal)).cached, undefined)
  const result = await Array.fromAsync(searchProject(ctx.fs, create(), options, 'demo', { search: 'value', replace: '', caseSensitive: true }, signal))
  assert.equal(result.filter(event => event.kind === 'file').length, 1)
  const other = await mkdtemp(join(validationRoot, 'other-cache-'))
  t.after(() => rm(other, { recursive: true, force: true }))
  await mkdir(join(other, '.dsh-super-code/index'), { recursive: true }); await writeFile(join(other, cachePath), original)
  assert.equal((await ProjectIndex.open(ctx.fs, { cwd: other }, signal)).get('main.ts', value.version), undefined)
})


test('磁盘缓存即使校验和有效也拒绝损坏的位图、符号及顺序', async t => {
  const { root, ctx, options, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const first = 1;\nexport const second = 2;\n')
  const files = create(), value = await metadata(files, 'main.ts'), cache = join(root, cachePath)
  assert.equal((await files.storeIndex('demo', [value], signal)).persisted, true)
  const original = await readFile(cache, 'utf8')
  assert.equal(value.symbols.length, 2)
  const invalid = [
    { label: '位图长度不足', filter: value.filter.slice(1) },
    { label: '位图数字越界', filter: [0x100000000, ...value.filter.slice(1)] },
    { label: '位图包含小数', filter: [0.5, ...value.filter.slice(1)] },
    { label: '符号顺序颠倒', symbols: [["b", 2, 0, 0, "variable"], ["a", 1, 0, 0, "variable"]] },
    { label: '符号类型未知', symbols: [["bad", 0, 0, 0, "unknown"]] },
    { label: '符号坐标非法', symbols: [["bad", 0, -1, 0, "variable"]] },
    { label: '符号名称为空', symbols: [["", 0, 0, 0, "variable"]] },
    { label: '符号元组含多余元素', symbols: [["bad", 0, 0, 0, "variable", "extra"]] },
    { label: '符号与缓存键不成对', symbols: null },
  ]
  for (const item of invalid) {
    const envelope = JSON.parse(original)
    const entry = envelope.entries[0]
    if ('filter' in item) entry[2] = item.filter
    if ('symbols' in item) entry[4] = item.symbols
    envelope.checksum = createHash('sha256').update(JSON.stringify(envelope.entries)).digest('hex')
    const contents = JSON.stringify(envelope)
    await writeFile(cache, contents)
    const cold = await ProjectIndex.open(ctx.fs, options, signal)
    assert.equal(cold.get(value.path, value.version), undefined, item.label)
    cold.set(value)
    assert.equal(await cold.flush(options, signal), false, item.label)
    assert.equal(await readFile(cache, 'utf8'), contents)
  }
  await writeFile(cache, original)
  assert.deepEqual((await ProjectIndex.open(ctx.fs, options, signal)).get(value.path, value.version), value)
})

test('缓存读取返回时检查取消，另一次读取和重试仍可复用符号', async t => {
  const { root, ctx, options, create } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'export const value = 1')
  const files = create(), value = await metadata(files, 'main.ts')
  assert.equal((await files.storeIndex('demo', [value], signal)).persisted, true)
  const abort = new AbortController(), read = ctx.fs.readBytes.bind(ctx.fs)
  ctx.fs.readBytes = async (...args) => {
    const bytes = await read(...args)
    if (args[1] === abort.signal) abort.abort()
    return bytes
  }
  const stopped = assert.rejects(ProjectIndex.open(ctx.fs, options, abort.signal), { name: 'AbortError' })
  const independent = ProjectIndex.open(ctx.fs, options, signal)
  await stopped
  assert.deepEqual((await independent).get(value.path, value.version), value)
  assert.deepEqual((await ProjectIndex.open(ctx.fs, options, signal)).get(value.path, value.version), value)
})

for (const reason of [undefined, new Error('stop first index request')]) {
  test(`首个读取取消后仍在等待的请求共用一次缓存重读（${reason ? '自定义理由' : '默认理由'}）`, { timeout: 5000 }, async t => {
    const { root, ctx, options, create } = await fixture(t)
    await writeFile(join(root, 'main.ts'), 'export const value = 1')
    const value = await metadata(create(), 'main.ts')
    assert.equal((await create().storeIndex('demo', [value], signal)).persisted, true)
    const files = create(), first = new AbortController()
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    const read = ctx.fs.readBytes.bind(ctx.fs)
    let reads = 0
    ctx.fs.readBytes = async (...args) => {
      reads++
      if (args[1] === first.signal) {
        entered.resolve()
        await resume.promise
      }
      return read(...args)
    }
    const cancelled = assert.rejects(files.index(options, first.signal), reason ? { message: reason.message } : { name: 'AbortError' })
    await entered.promise
    const waiters = Array.from({ length: 4 }, () => new AbortController().signal)
    const waiting = new Set(waiters)
    const resolved = Promise.withResolvers<void>(), resolve = ctx.fs.resolve.bind(ctx.fs)
    ctx.fs.resolve = async (...args) => {
      const target = await resolve(...args)
      if (args[1]?.signal && waiting.delete(args[1].signal) && !waiting.size) resolved.resolve()
      return target
    }
    const active = Promise.all(waiters.map(signal => files.index(options, signal)))
    // 等并发调用拿到项目路径后，再取消最先开始读盘的请求。
    await resolved.promise
    first.abort(reason)
    resume.resolve()
    const indexes = await active
    await cancelled
    assert.equal(reads, 2)
    for (const index of indexes) {
      assert.equal(index, indexes[0])
      assert.deepEqual(index.get(value.path, value.version), value)
    }
    assert.equal(await files.index(options, signal), indexes[0])
    assert.equal(reads, 2)
  })
}
