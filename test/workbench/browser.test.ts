import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { installToolRuntime } from '../../src/dsh/tool-access.js'
import { builtinToolProfiles } from '../../src/dsh/tool-profiles.js'
import { BrowserRelay } from '../../src/workbench/browser/relay.js'
import { browserDriverCode } from '../../src/workbench/browser/driver.js'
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


test('连续导航后保留新页面的最后一帧，即使它到达时还在限帧间隔内', async () => {
  const sent: { url: string; data: string }[] = []
  const acknowledgements: number[] = []
  let url = 'http://127.0.0.1/next'
  let clock = 1000
  let onFrame: (frame: { sessionId: number; data: string; metadata: { deviceWidth: number; deviceHeight: number } }) => void = () => assert.fail('画面未订阅')
  const cdp = {
    on: (_name: string, listener: typeof onFrame) => { onFrame = listener },
    send: async (method: string, args?: { sessionId: number }) => {
      if (method === 'Page.screencastFrameAck') acknowledgements.push(args!.sessionId)
    },
    detach: async () => {},
  }
  const context = { newCDPSession: async () => cdp, __superCodeLiveBrowser: undefined as (() => Promise<void>) | undefined }
  const poll = Promise.withResolvers<{ ok: () => boolean; dispose: () => Promise<void> }>()
  const pendingWaits: (() => void)[] = []
  const page = {
    context: () => context,
    url: () => url,
    once: () => {},
    off: () => {},
    waitForTimeout: () => new Promise<void>(resolve => { pendingWaits.push(resolve) }),
    request: {
      get: () => poll.promise,
      post: async (path: string, { data }: { data: { url: string; data: string } }) => {
        if (path.endsWith('/frame')) sent.push({ url: data.url, data: data.data })
        return { ok: () => true, dispose: async () => {} }
      },
    },
  }
  const start: (target: typeof page) => Promise<unknown> = runInNewContext(browserDriverCode('http://127.0.0.1:3000', 'fixture'), { Date: { now: () => clock } })
  const frame = (sequence: number, data: string): void => onFrame({ sessionId: sequence, data, metadata: { deviceWidth: 800, deviceHeight: 600 } })
  await start(page)
  try {
    frame(1, 'first')
    await new Promise<void>(resolve => setImmediate(resolve))
    clock += 20
    url = 'http://127.0.0.1/'
    frame(2, 'intermediate')
    frame(3, 'final')
    assert.equal(sent.length, 1)
    assert.deepEqual(acknowledgements, [1, 2, 3])
    clock += 60
    assert.equal(pendingWaits.length, 1)
    pendingWaits.shift()!()
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.deepEqual(sent, [{ url: 'http://127.0.0.1/next', data: 'first' }, { url, data: 'final' }])
    clock += 20
    frame(4, 'queued before closing')
    assert.equal(pendingWaits.length, 1)
  } finally {
    await context.__superCodeLiveBrowser?.()
    poll.resolve({ ok: () => false, dispose: async () => {} })
  }
  pendingWaits.shift()!()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(sent.length, 2)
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

test('alpha.2 通过宿主批量执行器连接，仅使用会话外可执行的工具', async () => {
  const ctx = new Context(), agent = { id: 'alpha2' }, presetKey = {}
  const preset = createScope(ctx, presetKey)
  const agentScope = createScope(preset.ctx, agent, { parent: presetKey })
  const service = new WorkbenchBrowser(ctx, '0.2.3-alpha.2')
  const name = 'mcp__playwright-mcp__browser_run_code_unsafe'
  const definition = { name }
  const signal = new AbortController().signal
  let executable = true, refused = false
  let profile = builtinToolProfiles[1]!
  const executions: string[] = []
  ctx.provide('browserUse', { providerName: 'playwright-mcp' })
  ctx.provide('agents', { get: () => agent })
  ctx.provide('ptcRuntime', { programFormat: 'function-body' })
  installToolRuntime(preset.ctx, { profile: () => profile, allows: () => true, refresh: () => {}, status: () => [] })
  ctx.provide('tools', {
    get: (tool: string) => tool === name ? definition : undefined,
    resolve: () => assert.fail('Connecting the workbench is outside a model step'),
    executable: (tool: string, scope: unknown) => executable && tool === name && scope === agent ? definition : undefined,
    execute: async (input: { calls: { id: string; name: string; arguments: string }[]; agent: unknown; signal: AbortSignal; toolSet?: unknown }) => {
      assert.equal(input.agent, agent)
      assert.equal(input.signal, signal)
      assert.equal(input.toolSet, undefined)
      assert.ok(Array.isArray(input.calls), 'The alpha.2 host requires a batch')
      assert.equal(input.calls.length, 1)
      const [call] = input.calls
      const { code } = JSON.parse(call!.arguments)
      assert.equal(typeof code, 'string')
      if (call!.name === 'run_code') assert.ok(code.startsWith(`return await tools[${JSON.stringify(name)}](`))
      executions.push(call!.name)
      return { results: [{ callId: call!.id, result: { isError: refused } }] }
    },
  })
  try {
    refused = true
    await assert.rejects(service.connect(agent.id, signal), /WORKBENCH_BROWSER_CONNECT/)
    refused = false
    const id = await service.connect(agent.id, signal)
    await service.disconnect(agent.id, id)
    profile = builtinToolProfiles[0]!
    const ptcId = await service.connect(agent.id, signal)
    await service.disconnect(agent.id, ptcId)
    executable = false
    assert.equal(service.availability(agent.id).reason, 'tool')
    await assert.rejects(service.connect(agent.id, signal), /WORKBENCH_BROWSER_TOOL/)
    assert.deepEqual(executions, [name, name, 'run_code'])
  } finally { await agentScope.dispose(); await ctx.fiber.dispose() }
})

test('alpha.3 从当前会话的原始注册表发现 PTC 浏览器工具，并尊重停用设置', async () => {
  const owner = new Context(), agent = { id: 'ptc' }, other = { id: 'other' }, presetKey = {}
  const preset = createScope(owner, presetKey)
  const agentScope = createScope(preset.ctx, agent, { parent: presetKey })
  const browserTool = 'mcp__playwright-mcp__browser_run_code_unsafe'
  const definition = { name: browserTool, description: 'Playwright', parameters: {} } as ToolDefinition
  const calls: string[] = []
  let allowed = true
  owner.provide('browserUse', { providerName: 'playwright-mcp' })
  owner.provide('agents', { get: (id: string) => id === agent.id ? agent : other })
  owner.provide('tools', {
    get: (name: string) => name === 'run_code' ? {} : undefined,
    registered: (name: string, scope: unknown) => name === browserTool && scope === agent ? definition : undefined,
    execute: async ({ calls: batch, agent: owner, signal }: { calls: { id: string; name: string; arguments: string }[]; agent: unknown; signal: AbortSignal }) => {
      assert.equal(owner, agent)
      assert.equal(signal.aborted, false)
      assert.equal(batch.length, 1)
      const [call] = batch
      calls.push(call!.name)
      assert.match(JSON.parse(call!.arguments).code, /^await tools\["mcp__playwright-mcp__browser_run_code_unsafe"\]/)
      return { results: [{ callId: call!.id, result: { isError: false } }] }
    },
  })
  installToolRuntime(preset.ctx, { profile: () => builtinToolProfiles[0]!, allows: () => allowed, refresh: () => {}, status: () => [] })
  const service = new WorkbenchBrowser(owner, '0.2.3-alpha.3')
  try {
    assert.equal(service.availability(agent.id).available, true)
    assert.equal(service.availability(other.id).reason, 'tool')
    const signal = new AbortController().signal
    const id = await service.connect(agent.id, signal)
    assert.deepEqual(calls, ['run_code'])
    await service.disconnect(agent.id, id)
    allowed = false
    assert.equal(service.availability(agent.id).reason, 'tool')
    await assert.rejects(service.connect(agent.id, signal), /WORKBENCH_BROWSER_TOOL/)
    assert.deepEqual(calls, ['run_code'])
  } finally { await agentScope.dispose(); await owner.fiber.dispose() }
})
