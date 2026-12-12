import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { taskFeedbackProjection as feedback, type TaskFeedbackView } from '../../src/task-feedback-projection.js'

const source = buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
    contents: "export { SingleAgent } from './builtin/sidebar/single-agent.js'; export { zh, en } from './builtin/ui/locale.js'" },
  bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external',
}).outputFiles[0]!.text
const load = runInNewContext(`(function(require, module) { ${source}\n})`)

function panel(facts: TaskFeedbackView, enabled = true, language: 'zh' | 'en' = 'zh') {
  const clicks = new Map<string, () => Promise<void>>(), opened: unknown[][] = []
  const react = { ...React, createElement(type: unknown, props: Record<string, unknown>, ...children: unknown[]) {
    if (type === 'button' && typeof props.onClick === 'function')
      clicks.set(String(props['data-tooltip-name']), props.onClick as () => Promise<void>)
    return React.createElement(type, props, ...children)
  } }
  const module = { exports: {} as { SingleAgent: React.ComponentType, zh: Record<string, string>, en: Record<string, string> } }
  load((name: string) => name === 'react' ? react : {}, module)
  const strings = module.exports[language]
  const node = { id: 'main', projectionValues: { agentTeam: { enabled, tasks: [] }, superCodeFeedback: facts } }
  const html = renderToStaticMarkup(React.createElement(module.exports.SingleAgent, {
    node, visible: true, t: (key: string) => strings[key] ?? key,
    openDetail: (target: typeof node, seq?: number) => opened.push([target.id, seq]),
  }))
  return { html, opened, clicks }
}

function journal() {
  let state = feedback.init({ cwd: '/project' } as SessionHeader, 0 as SessionLogOffset), seq = 0
  const add = (type: string, data: object) => {
    state = feedback.apply(state, { type, data, seq: ++seq, time: 1000 * seq } as SessionEvent)
    return seq
  }
  const call = (name: string) => add('tool/call', { turn: 1, step: 1, callId: name, name, arguments: '{}' })
  const result = (name: string, code?: string) => add('tool/result', { turn: 1, step: 1,
    message: { role: 'tool', toolCallId: name, isError: Boolean(code), content: [] }, error: code && { code } })
  add('turn/start', { turn: 1 })
  return { add, call, result, view: () => feedback.wire.view(state) }
}

test('本轮委派失败后仍能看到其他操作并跳到委派记录，关闭团队不抹掉事实', async () => {
  const log = journal()
  const seq = log.call('subagent')
  log.result('subagent', 'TOOL_ERROR')
  log.call('read')
  for (const enabled of [true, false]) {
    const { html, clicks, opened } = panel(log.view(), enabled)
    assert.match(html, /本轮最近一次委派失败/)
    assert.match(html, enabled ? /团队协作已开启/ : /团队协作未开启/)
    assert.match(html, /读取文件/)
    assert.doesNotMatch(html, /暂时无法确认当前会话能否委派|可以在对话中指定要委派的工作/)
    await clicks.get('查看委派记录')!()
    await clicks.get('查看执行记录')!()
    assert.deepEqual(opened, [['main', seq], ['main', undefined]])
  }
})

test('外层代码返回不等于子 Agent 已就绪，委派按钮指向嵌套调用而非外层', async () => {
  const log = journal()
  log.call('run_code')
  const data = { rootCallId: 'run_code', parentCallId: 'run_code', subCallId: 'run_code:ptc:1', name: 'subagent_fork', arguments: {} }
  const seq = log.add('tool/ptc-dispatch-start', data)
  const pending = panel(log.view())
  assert.match(pending.html, /正在委派/)
  assert.doesNotMatch(pending.html, /委派子任务|执行代码/)
  log.add('tool/ptc-dispatch', { ...data, content: [], isError: false })
  log.result('run_code')
  const { html, clicks, opened } = panel(log.view())
  assert.match(html, /委派工具已返回/)
  assert.doesNotMatch(html, /委派子任务|执行成功|已启动子 Agent/)
  await clicks.get('查看委派记录')!()
  assert.deepEqual(opened, [['main', seq]])
})

test('中断与失败分开显示，进行中的并行委派优先，结束后定位最后发起的一次', async () => {
  const log = journal()
  const first = log.call('subagent'), last = log.call('subagent_fork')
  log.result('subagent_fork', 'ABORTED_BEFORE_DISPATCH')
  const running = panel(log.view())
  assert.match(running.html, /正在委派/)
  await running.clicks.get('查看委派记录')!()
  assert.deepEqual(running.opened, [['main', first]])
  log.result('subagent', 'TOOL_ERROR')
  const interrupted = panel(log.view())
  assert.match(interrupted.html, /委派已中断/)
  assert.doesNotMatch(interrupted.html, /委派失败|用户取消/)
  await interrupted.clicks.get('查看委派记录')!()
  assert.deepEqual(interrupted.opened, [['main', last]])
  assert.match(panel(log.view(), false, 'en').html, /delegation was interrupted/i)
})

test('共享任务、工具发现、原文提及和上一轮的尝试都不证明本轮发生委派', () => {
  const log = journal()
  log.call('subagent')
  log.add('turn/end', { turn: 1, reason: { kind: 'aborted' } })
  log.add('turn/start', { turn: 2 })
  log.add('assistant/message', { turn: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'subagent_fork' }] } })
  for (const name of ['team_task_create', 'list_subagent_models', 'list_agents', 'wait_agent', 'send_message']) {
    log.add('tool/call', { turn: 2, step: 1, callId: name, name, arguments: '{}' })
  }
  assert.doesNotMatch(panel(log.view()).html, /查看委派记录|data-delegation-state|委派已中断/)
  const legacy = journal()
  legacy.call('subagent_fork')
  assert.doesNotMatch(panel({ ...legacy.view(), progress: null }).html, /查看委派记录|data-delegation-state/)
})
