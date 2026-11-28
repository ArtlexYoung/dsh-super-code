import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toolUsageExamples } from '../../src/dsh/tool-usage.js'

const string = { type: 'string' }
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties })
const schema = (name: string, output: unknown, properties: Record<string, unknown> = {}) => ({ name, description: name, parameters: object(properties), output })
const read = schema('read', object({ lines: { type: 'array', items: object({ number: { type: 'integer' }, text: string }) } }), { file_path: string })
const bash = schema('bash', { oneOf: [object({ kind: { const: 'background' } }), object({ exitCode: { type: 'integer' }, stdout: object({ text: string }), stderr: object({ text: string }) })] })
function program(name: string, output: unknown) {
  return toolUsageExamples([schema(name, output)], 'typescript').split('```js\n')[1]?.split('\n```')[0] ?? ''
}

test('SDK examples read three files and write/edit exact bytes without echoing source returns', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-sdk-shapes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const paths = ['a.txt', 'b.txt', 'c.txt'].map(name => join(root, name))
  const source = '中文 `backtick` ${literal}\n"JSON": {"value": "a,b"}\n'
  await Promise.all(paths.map(path => writeFile(path, source)))
  const code = toolUsageExamples([read], 'typescript').split('```js\n')[1]!.split('\n```')[0]!
  const run = new Function('tools', 'path', 'console', `return (async()=>{${code}})()`)
  const output: unknown[] = []
  const tools = { read: async ({ file_path }: { file_path: string }) => ({ path: file_path, lines: (await readFile(file_path, 'utf8')).split('\n').map((text, number) => ({ number: number + 1, text })) }) }
  const result = await Promise.allSettled(paths.map(path => run(tools, path, { log: (text: unknown) => output.push(text) })))
  assert.ok(result.every(row => row.status === 'fulfilled'))
  assert.deepEqual(output, [source, source, source])
  for (const name of ['write', 'edit']) {
    const code = program(name, object({ path: string, after: string }))
    const run = new Function('tools', 'args', 'path', 'console', `return (async()=>{${code}})()`)
    const printed: unknown[] = [], path = join(root, 'written.txt')
    await run({ [name]: async () => { await writeFile(path, source); return { path, after: source } } }, {}, path, { log: (value: unknown) => printed.push(value) })
    assert.equal(await readFile(path, 'utf8'), source)
    assert.deepEqual(printed, [{ path, status: name === 'write' ? 'written' : 'edited' }])
    assert.ok(!JSON.stringify(printed).includes(source))
    await assert.rejects(run({ [name]: async () => { throw new Error('file has not been read') } }, {}, path, { log() {} }), /file has not been read/)
  }
})

test('shell example retains exit, timeout, cancellation, signal and nested text independently of dispatch success', async () => {
  const code = toolUsageExamples([bash], 'typescript').split('```js\n')[1]!.split('\n```')[0]!
  const run = new Function('tools', 'args', 'console', `return (async()=>{${code}})()`)
  for (const status of [{ exitCode: 7, timedOut: false, signal: null, aborted: false }, { exitCode: 0, timedOut: false, signal: null, aborted: false },
    { exitCode: null, timedOut: true, signal: 'SIGTERM', aborted: false }, { exitCode: null, timedOut: false, signal: 'SIGTERM', aborted: true }]) {
    const printed: unknown[] = []
    await run({ bash: async () => ({ ...status, stdout: { text: '' }, stderr: { text: 'specific error' } }) }, {}, { log: (value: unknown) => printed.push(value) })
    assert.deepEqual(printed, [{ ...status, stdout: '', stderr: 'specific error' }])
  }
  const printed: unknown[] = []
  await run({ bash: async () => ({kind:'promoted',jobId:'pending-job'}) }, {}, {log:(value:unknown)=>printed.push(value)})
  assert.deepEqual(printed,[{kind:'promoted',jobId:'pending-job'}])
})

test('examples use declared fields only and match the runtime language', () => {
  assert.equal(toolUsageExamples([], 'typescript'), '')
  assert.equal(toolUsageExamples([schema('bash', string), schema('read', string)], 'typescript'), '')
  assert.match(toolUsageExamples([read, bash], 'python'), /r\["stdout"\]\["text"\]/)
  assert.doesNotMatch(toolUsageExamples([read, bash], 'python'), /console\.log|const r/)
  assert.doesNotMatch(toolUsageExamples([schema('hidden_tool', string)], 'typescript'), /hidden_tool/)
})
