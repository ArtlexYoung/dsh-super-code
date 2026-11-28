import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { BrowserRelay } from '../../src/workbench/browser/relay.js'
import { browserVersionSupported, browserActionSchema } from '../../src/workbench/browser/types.js'
import { WorkbenchBrowser } from '../../src/dsh/workbench-browser.js'

test('浏览器版本从 0.1.7-alpha.1 开始；未知版本和旧版本无法绕过后端开启', async () => {
  for (const version of ['', 'unknown', '0.1.5-rc.3', '0.1.6', '0.1.7-alpha', '0.1.7-alpha.0']) assert.equal(browserVersionSupported(version), false, version)
  for (const version of ['0.1.7-alpha.1', '0.1.7-alpha.2', '0.1.7-alpha.10', '0.1.7-beta.1', '0.1.7-rc.2', '0.1.7', '0.2.0-rc.1', '0.2.3-alpha.2', '1.0.0']) assert.equal(browserVersionSupported(version), true, version)
  const ctx = new Context(), service = new WorkbenchBrowser(ctx, '0.1.5-rc.3')
  assert.deepEqual(service.availability('demo'), { version: '0.1.5-rc.3', minimumVersion: '0.1.7-alpha.1', available: false, reason: 'version' })
  await assert.rejects(service.connect('demo', new AbortController().signal), /WORKBENCH_BROWSER_VERSION/)
  await ctx.fiber.dispose()
})

test('版本满足后仍检查提供方、当前 Agent 和浏览器工具，不能借用另一会话', async () => {
  const ctx = new Context(), service = new WorkbenchBrowser(ctx, '0.1.7-alpha.1')
  assert.equal(service.availability('demo').reason, 'provider')
  ctx.provide('browserUse', { providerName: 'playwright-mcp' })
  assert.equal(service.availability('demo').reason, 'session')
  const agent = { id: 'demo' }
  ctx.provide('agents', { get: (id: string) => id === 'demo' ? agent : undefined })
  ctx.provide('tools', { get: () => undefined })
  assert.equal(service.availability('demo').reason, 'tool')
  ctx.set('tools', { get: (_name: string, owner: unknown) => owner === agent ? {} : undefined, execute: async () => ({ isError: false, value: null, content: [] }) })
  assert.equal(service.availability('demo').available, true)
  assert.equal(service.availability('another').reason, 'session')
  const id = await service.connect('demo', new AbortController().signal)
  await assert.rejects(service.connect('demo', new AbortController().signal), /WORKBENCH_BROWSER_BUSY/)
  await assert.rejects(service.command('demo', 'wrong', { action: 'key', key: 'Enter' }, new AbortController().signal), /WORKBENCH_BROWSER_CLOSED/)
  await service.disconnect('demo', 'stale-id')
  await assert.rejects(service.connect('demo', new AbortController().signal), /WORKBENCH_BROWSER_BUSY/)
  await service.disconnect('demo', id)
  const next = await service.connect('demo', new AbortController().signal)
  assert.notEqual(id, next)
  await service.disconnect('demo', id)
  await assert.rejects(service.connect('demo', new AbortController().signal), /WORKBENCH_BROWSER_BUSY/)
  await ctx.fiber.dispose()
})

test('前端不能提交任意代码、CDP 地址、危险网址或越界输入', () => {
  for (const request of [{ action: 'code', code: 'process.exit()' }, { action: 'navigate', url: 'file:///etc/passwd' },
    { action: 'navigate', url: 'javascript:alert(1)' }, { action: 'text', text: 'x'.repeat(16001) },
    { action: 'select', x: -1, y: 0 }, { action: 'click', x: 1, y: 2, code: 'evil' }, { action: 'key', key: 'Enter;alert(1)' }]) {
    assert.equal(browserActionSchema.safeParse(request).success, false)
  }
  for (const request of [{ action: 'navigate', url: 'http://localhost:3000' }, { action: 'select', x: 12.5, y: 18, viewport: { width: 1280, height: 720 } }, { action: 'key', key: 'Control+Shift+A' }, { action: 'text', text: '中文输入' }]) assert.equal(browserActionSchema.safeParse(request).success, true)
})

test('画面桥接只接受鉴权请求，只保留最新画面，取消的操作不会继续排入队列', async t => {
  const relay = new BrowserRelay(), endpoint = await relay.open(), headers = { authorization: `Bearer ${relay.token}`, 'content-type': 'application/json' }
  t.after(() => relay.close())
  assert.equal((await fetch(endpoint + '/command')).status, 403)
  assert.equal((await fetch(endpoint + '/frame', { method: 'POST', headers, body: JSON.stringify({ data: 'invalid' }) })).status, 400)
  for (let sequence = 1; sequence <= 3; sequence++) assert.equal((await fetch(endpoint + '/frame', { method: 'POST', headers, body: JSON.stringify({ kind: 'frame', sequence, data: 'YQ==', width: 1280, height: 720, url: 'http://localhost' }) })).status, 200)
  const abort = new AbortController(), frames = relay.frames(abort.signal)
  const latest = (await frames.next()).value
  assert.equal(latest?.kind === 'frame' && latest.sequence, 3)
  const cancelled = new AbortController(), pending = relay.command({ action: 'text', text: 'cancelled' }, cancelled.signal)
  cancelled.abort(); await assert.rejects(pending, /WORKBENCH_BROWSER_CANCELLED/)
  const command = relay.command({ action: 'key', key: 'Tab' }, abort.signal), request = await fetch(endpoint + '/command', { headers })
  const body = await request.json(); assert.equal(body.action, 'key')
  await fetch(endpoint + '/result', { method: 'POST', headers, body: JSON.stringify({ id: body.id, result: {} }) })
  assert.deepEqual(await command, {})
  abort.abort(); await frames.return(undefined)
})


test('PTC 模式通过宿主 run_code 连接原工具，保留 Agent 和权限执行边界', async () => {
  const ctx = new Context(), service = new WorkbenchBrowser(ctx, '0.1.7-alpha.1'), agent = { id: 'ptc' }
  ctx.provide('browserUse', { providerName: 'playwright-mcp' })
  ctx.provide('agents', { get: () => agent })
  const calls: { name: string; arguments: { code: string; description?: string }; agent: unknown }[] = []
  ctx.provide('tools', { get: () => ({}), execute: async (request: typeof calls[number]) => { calls.push(request); return { isError: false } } })
  try {
    await service.connect('ptc', new AbortController().signal)
    assert.equal(calls[0]?.name, 'run_code')
    assert.equal(calls[0]?.agent, agent)
    assert.match(calls[0]!.arguments.code, /^return await tools\["mcp__playwright-mcp__browser_run_code_unsafe"\]\(/)
    assert.match(calls[0]!.arguments.description!, /current browser/)
  } finally { await ctx.fiber.dispose() }
})
