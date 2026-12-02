import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { applyShellLifecycle } from '../../src/dsh/windows-shell-lifecycle.js'

function makeAgent(cwd: string): Agent {
  return { session: { header: { cwd } } } as Agent
}

test('已登记的 Windows 工作区等待同一轮创建通知注册的远程 Shell', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const remote = makeAgent('D:\\projects\\remote')
  const local = makeAgent('D:\\projects\\local')
  const unlisted = makeAgent('D:\\projects\\unknown')
  ctx.provide('agents', { isOwnedBy: () => false } as never)
  ctx.provide('workspaceRegistry', { list: () => [
    { path: 'D:/projects/remote' }, { path: 'D:/projects/local' },
  ] } as never)
  const remoteTools = new Set<Agent>(), localShell: Agent[] = [], publishedProfiles: Agent[] = []
  applyShellLifecycle(ctx, agent => { if (!remoteTools.has(agent)) localShell.push(agent) })
  applyShellLifecycle(ctx, agent => { publishedProfiles.push(agent) }, { waitForWorkspaceTools: false })
  ctx.on('agent/created', ({ agent }) => { if (agent === remote) remoteTools.add(agent) })

  await ctx.parallel('agent/created', { agent: remote })
  assert.deepEqual(localShell, [])

  const localCreated = ctx.parallel('agent/created', { agent: local })
  assert.deepEqual(localShell, [])
  assert.deepEqual(publishedProfiles, [remote, local])
  await localCreated
  assert.deepEqual(localShell, [local])

  const unlistedCreated = ctx.parallel('agent/created', { agent: unlisted })
  assert.deepEqual(localShell, [local, unlisted])
  await unlistedCreated
})

test('旧宿主维持 Windows Shell 创建监听器的执行顺序', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const agent = makeAgent('D:\\projects\\legacy')
  ctx.provide('workspaceRegistry', { list: () => [{ path: 'D:/projects/legacy' }] } as never)
  const calls: string[] = []
  applyShellLifecycle(ctx, () => { calls.push('prepare') })
  ctx.on('agent/created', () => { calls.push('later listener') })
  await ctx.serial('agent/created', { agent })
  assert.deepEqual(calls, ['prepare', 'later listener'])
})
