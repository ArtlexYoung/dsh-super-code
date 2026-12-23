import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { applyShellLifecycle } from '../../src/dsh/windows-shell-lifecycle.js'

function makeAgent(ctx: Context, cwd: string, publication: Promise<void>): Agent {
  return { ctx, session: { header: { cwd } }, whenIdle: () => publication } as unknown as Agent
}

test('已登记的 Windows 工作区等待串行创建通知完成后再准备 Shell', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const scope = ctx.isolate('tools')
  // Shell 插件的隔离代理没有执行器方法，Agent 仍可访问宿主工具服务。
  ctx.provide('tools', { setExecutor() {} } as never)
  scope.provide('tools', {} as never)
  ctx.provide('workspaceRegistry', {
    list: () => [{ defaultEnvironmentId: 'remote' }, { defaultEnvironmentId: 'local' }],
    environments: { mainDirectory: (id: string) => `D:/projects/${id}` },
  } as never)
  const publications = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const remote = makeAgent(ctx, 'D:\\projects\\remote\\nested', publications[0]!.promise)
  const local = makeAgent(ctx, 'D:\\projects\\local', publications[1]!.promise)
  const queued = makeAgent(ctx, 'D:\\projects\\local\\queued', publications[2]!.promise)
  const unlisted = makeAgent(ctx, 'D:\\projects\\remote-other', Promise.resolve())
  const remoteTools = new Set<Agent>(), localShell: Agent[] = [], publishedProfiles: Agent[] = []
  applyShellLifecycle(scope, agent => { if (!remoteTools.has(agent)) localShell.push(agent) })
  applyShellLifecycle(scope, agent => { publishedProfiles.push(agent) }, { waitForWorkspaceTools: false })
  ctx.on('agent/created', ({ agent }) => { if (agent === remote) remoteTools.add(agent) })

  await ctx.serial('agent/created', { agent: remote })
  assert.deepEqual(publishedProfiles, [remote])
  assert.ok(remoteTools.has(remote))
  publications[0]!.resolve()
  await publications[0]!.promise
  assert.deepEqual(localShell, [])

  await ctx.serial('agent/created', { agent: local })
  assert.deepEqual(publishedProfiles, [remote, local])
  assert.deepEqual(localShell, [])
  publications[1]!.resolve()
  await publications[1]!.promise
  assert.deepEqual(localShell, [local])

  await ctx.serial('agent/created', { agent: queued })
  ctx.emit('agent/status', { agent: queued, status: 'running' })
  assert.deepEqual(localShell, [local, queued])
  publications[2]!.resolve()
  await publications[2]!.promise
  assert.deepEqual(localShell, [local, queued])

  await ctx.serial('agent/created', { agent: unlisted })
  assert.deepEqual(localShell, [local, queued, unlisted])
})

test('旧宿主维持 Windows Shell 创建监听器的执行顺序', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const agent = makeAgent(ctx, 'D:\\projects\\legacy', Promise.resolve())
  ctx.provide('tools', { presentAs() {} } as never)
  ctx.provide('workspaceRegistry', { list: () => [{ path: 'D:/projects/legacy' }] } as never)
  const calls: string[] = []
  applyShellLifecycle(ctx, () => { calls.push('prepare') })
  ctx.on('agent/created', () => { calls.push('later listener') })
  await ctx.serial('agent/created', { agent })
  assert.deepEqual(calls, ['prepare', 'later listener'])
})
