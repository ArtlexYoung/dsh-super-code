import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm, open, stat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { WorkbenchFiles, MAX_FILE_BYTES } from '../../src/workbench/files.js'
import { decodeFile, encodeFile, type FileEncoding } from '../../src/workbench/text-encoding.js'
import { validationRoot } from '../validation-root.js'

async function fixture(t: TestContext, parent = validationRoot) {
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'workbench-')), root = join(directory, 'project')
  const ctx = new Context()
  t.after(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(directory, { recursive: true, force: true }) }
  })
  await mkdir(root)
  await ctx.plugin(LocalFileSystem, { cwd: root, diffBasisMaxBytes: 10 * 1024 * 1024 })
  const files = new WorkbenchFiles(ctx.fs, async id => { if (id !== 'session') throw new Error('WORKBENCH_SESSION'); return { cwd: root } })
  return { files, root, directory, ctx }
}

test('工作台精确保留空文件、中文路径、CRLF 和末尾换行', async t => {
  const { files, root } = await fixture(t)
  for (const [path, text] of [['空 文件.ts', 'const 金额 = 1;\r\n\r\n'], ['empty.py', '']]) {
    await writeFile(join(root, path!), text!)
    const original = await files.read('session', path!)
    assert.equal(original.text, text)
    const saved = await files.save('session', { path, version: original.version, text: text + '// updated\r\n' })
    assert.equal(await readFile(join(root, path!), 'utf8'), saved.text)
  }
})

test('打开普通文件只解析一次项目目录并检查读前读后的文件版本', async t => {
  const { files, root, ctx } = await fixture(t)
  const path = '普通文件.ts', text = 'const value = 1;\r\n'
  await writeFile(join(root, path), text)
  const resolve = t.mock.method(ctx.fs, 'resolve')
  const stat = t.mock.method(ctx.fs, 'stat')
  const opened = await files.open('session', path)
  assert.ok('text' in opened)
  assert.equal(opened.text, text)
  assert.equal(resolve.mock.callCount(), 2)
  assert.equal(stat.mock.callCount(), 2)
})

test('工作台读取、原样保存和编辑保留 UTF-8 BOM，不吞掉连续的标记字符', async t => {
  const { files, root } = await fixture(t)
  for (const [index, text] of ['\uFEFFconst value = 1;\r\n', '\uFEFF\uFEFFvalue\n', '\uFEFF'].entries()) {
    const path = `bom-${index}.ts`
    await writeFile(join(root, path), text)
    const original = await files.read('session', path)
    assert.equal(original.text, text)
    const saved = await files.save('session', original)
    assert.deepEqual(await readFile(join(root, path)), Buffer.from(text))
    await files.save('session', { ...saved, text: saved.text + '// updated\r\n' })
    assert.deepEqual(await readFile(join(root, path)), Buffer.from(text + '// updated\r\n'))
  }
})

test('工作台正确解码跨块字符，拒绝非法 UTF-8 和采样范围之外的 NUL', async t => {
  const { files, root } = await fixture(t)
  const text = 'a'.repeat(65535) + '中文🧪\n'
  await writeFile(join(root, 'unicode.ts'), text)
  assert.equal((await files.read('session', 'unicode.ts')).text, text)
  for (const bytes of [Buffer.from([0xff]), Buffer.from([0xef, 0xbb, 0xbf, 0xe2, 0x82]), Buffer.concat([Buffer.alloc(9000, 65), Buffer.from([0])])]) {
    await writeFile(join(root, 'invalid.ts'), bytes)
    await assert.rejects(files.read('session', 'invalid.ts'))
    assert.deepEqual(await readFile(join(root, 'invalid.ts')), bytes)
  }
})

test('工作台拒绝绝对路径、越界、目录、二进制和不存在的文件', async t => {
  const { files, root } = await fixture(t)
  await writeFile(join(root, 'binary.ts'), Buffer.from([0, 1, 2]))
  for (const path of ['../outside.ts', '/etc/passwd', 'C:/private.ts', 'a/../outside.ts', 'a\\b.ts', '.', 'a\0b']) {
    await assert.rejects(files.read('session', path))
    await assert.rejects(files.list('session', path))
  }
  for (const path of ['', 'missing.ts', 'binary.ts']) await assert.rejects(files.read('session', path))
  await assert.rejects(files.list('unknown', ''))
  await writeFile(join(root, 'text.ts'), 'original')
  const text = await files.read('session', 'text.ts')
  await assert.rejects(files.save('session', { ...text, text: 'binary\0text' }), /WORKBENCH_NOT_TEXT/)
  assert.equal(await readFile(join(root, 'text.ts'), 'utf8'), 'original')
})

test('工作台不读取或保存指向工作目录之外的符号链接', async t => {
  const { files, root, directory } = await fixture(t)
  await writeFile(join(directory, 'outside.ts'), 'private')
  await symlink(join(directory, 'outside.ts'), join(root, 'link.ts'))
  await assert.rejects(files.read('session', 'link.ts'), /WORKBENCH_PATH/)
  assert.deepEqual((await files.list('session', '')).entries, [])
})

test('磁盘内容变化或两个窗口同时保存时，不覆盖新内容', async t => {
  const { files, root } = await fixture(t)
  await writeFile(join(root, 'main.ts'), 'original')
  const first = await files.read('session', 'main.ts')
  await writeFile(join(root, 'main.ts'), 'external edit')
  await assert.rejects(files.save('session', { ...first, text: 'stale edit' }), /WORKBENCH_CONFLICT/)
  assert.equal(await readFile(join(root, 'main.ts'), 'utf8'), 'external edit')
  const current = await files.read('session', 'main.ts')
  const results = await Promise.allSettled(['one', 'two'].map(text => files.save('session', { ...current, text })))
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
})

test('索引跳过依赖和循环链接，保留中文源文件并限制大文件', async t => {
  const { files, root } = await fixture(t)
  await mkdir(join(root, '中文 目录'))
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, '中文 目录', 'main.swift'), 'func hello() {}')
  await writeFile(join(root, 'node_modules', 'ignored.ts'), 'const privateDependency = 1')
  await writeFile(join(root, 'big.ts'), 'x'.repeat(MAX_FILE_BYTES + 1))
  await symlink(root, join(root, 'loop'))
  assert.deepEqual(await files.project('session'), { files: ['中文 目录/main.swift'], truncated: false })
  await assert.rejects(files.read('session', 'big.ts'), /WORKBENCH_FILE_SIZE/)
  const abort = new AbortController(); abort.abort()
  await assert.rejects(files.project('session', abort.signal))
})


test('工作台以 64 KiB 块打开和编辑 1 GiB 文件，保留跨界 Unicode、CRLF 和未修改的内容', { timeout: 120_000 }, async t => {
  const { files, root, ctx } = await fixture(t, tmpdir())
  const path = 'large.txt', bytes = 1024 ** 3, disk = join(root, path)
  const pattern = Buffer.from('abcdefgh0123456\n'.repeat(65_536))
  const output = await open(disk, 'w')
  try {
    for (let offset = 0; offset < bytes; offset += pattern.length) await output.writeFile(pattern)
    await output.write(Buffer.from('🧪'), 0, 4, 65_534)
    await output.write(Buffer.from('\r\n'), 0, 2, 131_071)
  } finally { await output.close() }
  const file = await files.open('session', path)
  assert.ok('large' in file)
  assert.deepEqual(file.large, { size: bytes, blockBytes: 65_536, writable: true })
  const first = await files.largeBlock('session', path, { offset: 0, version: file.version })
  const second = await files.largeBlock('session', path, { offset: 65_536, version: file.version })
  const third = await files.largeBlock('session', path, { offset: 131_072, version: file.version })
  const last = await files.largeBlock('session', path, { offset: bytes - 65_536, version: file.version })
  assert.equal(first.end, second.start)
  assert.equal(second.end, third.start)
  assert.ok(first.text.endsWith('🧪'))
  assert.ok(second.text.endsWith('\r\n'))
  const readRange = ctx.fs.readByteRange.bind(ctx.fs)
  let rangeReads = 0
  t.mock.method(ctx.fs, 'readByteRange', (...args: Parameters<typeof readRange>) => { rangeReads++; return readRange(...args) })
  const locate = (line: number, edits: { offset: number; breaks: number }[] = []) => files.largeLine('session', path, { version: file.version, line, edits })
  assert.deepEqual(await locate(bytes / 16), { block: bytes / 65_536 - 1, line: 4096 })
  const afterScan = rangeReads
  assert.equal(afterScan, 512)
  assert.deepEqual(await locate(2), { block: 0, line: 1 })
  assert.deepEqual(await locate(8191), { block: 1, line: 4095 })
  assert.deepEqual(await locate(2, [{ offset: 0, breaks: 0 }]), { block: 1, line: 1 })
  assert.deepEqual(await files.largeLine('session', path, { version: file.version, line: 3, edits: [
    { offset: 0, breaks: 1, endsWithCR: true }, { offset: 65_536, breaks: 0, empty: true },
    { offset: 131_072, breaks: 2, startsWithLF: true },
  ] }), { block: 2, line: 2 })
  await assert.rejects(locate(bytes / 16 + 1), /WORKBENCH_LARGE_LINE_RANGE/)
  assert.equal(rangeReads, afterScan)
  const changes = [{ offset: first.offset, text: '#' + first.text.slice(1) }, { offset: last.offset, text: last.text.slice(0, -1) + '!' }]
  const saved = await files.saveLarge('session', path, { version: file.version, changes })
  assert.notEqual(saved.version, file.version)
  assert.equal((await stat(disk)).size, bytes)
  for (const change of changes) assert.equal((await files.largeBlock('session', path, { offset: change.offset, version: saved.version })).text, change.text)
  assert.equal((await files.largeBlock('session', path, { offset: second.offset, version: saved.version })).text, second.text)
  await assert.rejects(files.saveLarge('session', path, { version: file.version, changes }), /WORKBENCH_CONFLICT/)
  await assert.rejects(locate(2), /WORKBENCH_CONFLICT/)
  assert.deepEqual(await readdir(root), [path])
})

test('工作台长 JSON 分块格式化保留数字和重复键，语法错误时保留原文件', async t => {
  const { files, root } = await fixture(t)
  const path = 'long.json', disk = join(root, path)
  const item = '{"value":12345678901234567890,"value":"🧪"}'
  const content = '[' + (item + ',').repeat(60_000) + item + ']'
  await writeFile(disk, content)
  const file = await files.open('session', path)
  assert.ok('large' in file)
  const formatted = await files.formatJson('session', path, { kind: 'file', version: file.version, style: 'idea' })
  assert.ok('version' in formatted)
  const result = await readFile(disk, 'utf8')
  assert.ok(result.startsWith('[\n  {\n    "value": 12345678901234567890,\n    "value": "🧪"'))
  assert.equal(result.match(/🧪/gu)?.length, 60_001)
  const invalid = content.slice(0, -1) + ',]'
  await writeFile(disk, invalid)
  const latest = await files.open('session', path)
  await assert.rejects(files.formatJson('session', path, { kind: 'file', version: latest.version, style: 'compact' }), /WORKBENCH_JSON_INVALID/)
  assert.equal(await readFile(disk, 'utf8'), invalid)
  assert.deepEqual(await readdir(root), [path])
})

test('IntelliJ IDEA JSON 格式保留换行符和文件末尾的空行', async t => {
  const { files, root } = await fixture(t)
  const path = 'style.json', disk = join(root, path)
  for (const [input, expected] of [
    ['{"a":1}', '{\n  "a": 1\n}'],
    ['{"a":1,\r\n "b": 2}\r\n\r\n', '{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n\r\n'],
    ['123 ', '123'],
  ] as const) {
    await writeFile(disk, input)
    const file = await files.open('session', path)
    assert.deepEqual(await files.formatJson('session', path, { kind: 'buffer', text: input, style: 'idea' }), { text: expected })
    await files.formatJson('session', path, { kind: 'file', version: file.version, style: 'idea' })
    assert.equal(await readFile(disk, 'utf8'), expected)
  }
})

test('紧凑 JSON 的格式化结果超过普通编辑上限时可流式转换并打开分块', async t => {
  const { files, root } = await fixture(t)
  const path = 'compact.json', disk = join(root, path)
  const content = '[' + '0,'.repeat(500_000) + '0]'
  await writeFile(disk, content)
  const file = await files.open('session', path)
  assert.ok('text' in file)
  await assert.rejects(files.formatJson('session', path, { kind: 'buffer', text: content, style: 'idea' }), /WORKBENCH_FILE_SIZE/)
  assert.equal(await readFile(disk, 'utf8'), content)
  const result = await files.formatJson('session', path, { kind: 'file', version: file.version, style: 'idea' })
  assert.ok('large' in result && result.large?.writable)
  const reopened = await files.open('session', path)
  assert.ok('large' in reopened)
  assert.deepEqual(result.large, reopened.large)
  assert.equal((await readFile(disk, 'utf8')).match(/\n  0/g)?.length, 500_001)
})

for (const encoding of ['utf16le', 'utf16be', 'gbk'] as const) {
  test(`大文件 ${encoding} 支持跨块字符、换行、跳行和局部保存`, async t => {
    const { files, root } = await fixture(t)
    const path = 'large.txt', block = 65_536
    const prefix = encoding === 'gbk' ? '中文' + 'x'.repeat(block - 5) : 'x'.repeat(block / 2 - 2)
    const character = encoding === 'gbk' ? '档' : '🧪'
    const first = prefix + character
    const firstBytes = encodeFile(first, encoding).length
    const width = encoding === 'gbk' ? 1 : 2
    const second = 'y'.repeat((2 * block - width - firstBytes) / width) + '\r\n'
    const body = first + second + '第三行\r\n' + '其他内容\n'.repeat(350_000)
    const bytes = encodeFile(body, encoding)
    await writeFile(join(root, path), bytes)
    const opened = await files.open('session', path)
    assert.ok('large' in opened)
    assert.equal(opened.large.encoding, encoding)
    const read = (offset: number) => files.largeBlock('session', path, { offset, version: opened.version })
    const [one, two, three] = await Promise.all([read(0), read(block), read(2 * block)])
    assert.equal(one.text, first)
    assert.equal(two.text, second)
    assert.ok(three.text.startsWith('第三行\r\n'))
    assert.equal(one.end, two.start)
    assert.equal(two.end, three.start)
    assert.deepEqual(await files.largeLine('session', path, { version: opened.version, line: 2, edits: [] }), { block: 1, line: 1 })
    await files.saveLarge('session', path, { version: opened.version, changes: [{ offset: block, text: '修改\r\n' }] })
    const saved = await readFile(join(root, path))
    assert.deepEqual(saved.subarray(0, one.end), bytes.subarray(0, one.end))
    assert.deepEqual(saved.subarray(one.end), Buffer.concat([encodeFile('修改\r\n', encoding, false), bytes.subarray(two.end)]))
  })
}

test('GBK 自动检测、按编码重开和原编码保存均不替换无法表示的字符', async t => {
  const { files, root } = await fixture(t)
  const path = '中文.txt', disk = join(root, path)
  const original = Buffer.from('d6d0cec40d0a', 'hex')
  await writeFile(disk, original)
  const opened = await files.read('session', path)
  assert.equal(opened.encoding, 'gbk')
  assert.equal(opened.text, '中文\r\n')
  await assert.rejects(files.save('session', { ...opened, text: '中文🧪' }), /WORKBENCH_ENCODING_LOSS/)
  assert.deepEqual(await readFile(disk), original)
  await files.save('session', { ...opened, text: '中文\r\n测试' })
  assert.deepEqual(await readFile(disk), Buffer.from('d6d0cec40d0ab2e2cad4', 'hex'))
  await writeFile(disk, Buffer.concat([Buffer.alloc(MAX_FILE_BYTES + 1, 65), original]))
  const forced = await files.open('session', path, undefined, 'gbk')
  assert.ok('large' in forced && forced.large.encoding === 'gbk')
  const result = await files.largeBlock('session', path, { offset: MAX_FILE_BYTES, version: forced.version, encoding: 'gbk' })
  assert.equal(result.text, 'A中文\r\n')
})

test('JSON 按原编码判定格式化大小，并以文件模式保留 UTF-16 BOM、GBK 和 CRLF', async t => {
  const { files, root } = await fixture(t)
  for (const encoding of ['utf16le', 'utf16be', 'gbk'] satisfies FileEncoding[]) {
    const path = `${encoding}.json`, disk = join(root, path)
    const content = '[\r\n' + '"中文",'.repeat(125_000) + '"结束"]\r\n'
    const bytes = encodeFile(content, encoding)
    await writeFile(disk, bytes)
    const opened = await files.open('session', path)
    assert.ok('text' in opened)
    if (encoding !== 'gbk') {
      await assert.rejects(files.formatJson('session', path, { kind: 'buffer', text: content, encoding, style: 'idea' }), /WORKBENCH_FILE_SIZE/)
      assert.deepEqual(await readFile(disk), bytes)
    }
    const abort = new AbortController(); abort.abort()
    await assert.rejects(files.formatJson('session', path, { kind: 'file', version: opened.version, style: 'idea' }, abort.signal), { name: 'AbortError' })
    assert.deepEqual(await readFile(disk), bytes)
    await files.formatJson('session', path, { kind: 'file', version: opened.version, style: 'idea' })
    const output = decodeFile(await readFile(disk))
    assert.equal(output.encoding, encoding)
    assert.ok(output.text.startsWith('[\r\n  "中文",\r\n'))
    assert.ok(output.text.endsWith('  "结束"\r\n]\r\n'))
    assert.deepEqual(JSON.parse(output.text), JSON.parse(content))
    await assert.rejects(files.formatJson('session', path, { kind: 'file', version: opened.version, style: 'idea' }), /WORKBENCH_CONFLICT/)
  }
})

test('版本一致的标签核对和重复打开不再读正文，外部修改仍会加载', async t => {
  const { files, root, ctx } = await fixture(t)
  const path = 'cache.txt', absolute = join(root, path)
  await writeFile(absolute, 'original')
  const first = await files.open('session', path)
  const read = t.mock.method(ctx.fs, 'readBytes')
  assert.equal(await files.openIfChanged('session', path, first.version), null)
  assert.deepEqual(await files.open('session', path), first)
  assert.equal(read.mock.callCount(), 0)
  await writeFile(absolute, 'external')
  const edited = await files.openIfChanged('session', path, first.version)
  assert.equal(edited && 'text' in edited && edited.text, 'external')
  assert.equal(read.mock.callCount(), 1)
})

test('两个视图合用大文件分块和并发跳行读取，原样保存跳过整文件替换', async t => {
  const { files, root, ctx } = await fixture(t)
  const path = 'large.txt', absolute = join(root, path)
  await writeFile(absolute, 'line of text\n'.repeat(204800))
  const original = await files.open('session', path)
  assert.ok('large' in original)
  const read = t.mock.method(ctx.fs, 'readByteRange')
  const one = await files.largeBlock('session', path, { offset: 0, version: original.version })
  assert.deepEqual(await files.largeBlock('session', path, { offset: 0, version: original.version }), one)
  assert.equal(read.mock.callCount(), 1)
  const locate = () => files.largeLine('session', path, { version: original.version, line: 132000, edits: [] })
  const [left, right] = await Promise.all([locate(), locate()])
  assert.deepEqual(left, right)
  assert.equal(read.mock.callCount(), 2)
  const before = await stat(absolute)
  assert.equal((await files.saveLarge('session', path, { version: original.version, changes: [{ offset: 0, text: one.text }] })).version, original.version)
  assert.equal((await stat(absolute)).ino, before.ino)
  assert.equal(read.mock.callCount(), 2)
})
