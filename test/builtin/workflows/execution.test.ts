import test from 'node:test';
import assert from 'node:assert/strict';
import { executionFacts } from '../../../builtin/workflows/execution.js';

test('execution facts use only the selected conversation and preserve host todo status', () => {
  const state = { byId: {
    selected: { cwd: '/repo', projectionValues: {
      superCodeTasks: { current: { kind: 'task', title: 'Fix export', status: 'active', goal: 'Preserve leading zeros', next: 'Verify sample data' } },
      superCodeFeedback: { phase: 'running', progress: { turn: 1, seq: 4, startedAt: 1000, updatedAt: 2000, message: { seq: 5, text: 'Inspecting export' } }, request: 'Old request', todos: [{ content: 'Inspect export', status: 'completed' }],
        activities: [{ callId: 'tool-1', tool: 'read', status: 'succeeded' }] },
    } },
    other: { projectionValues: { superCodeFeedback: { request: 'Private other task', todos: [{ content: 'Other task', status: 'pending' }] } } },
  } };
  const facts = executionFacts(state, 'selected');
  assert.equal(facts.goal, 'Preserve leading zeros');
  assert.equal(facts.title, 'Fix export');
  assert.equal(facts.taskStatus, 'active');
  assert.equal(facts.next, 'Verify sample data');
  assert.equal(facts.cwd, '/repo');
  assert.equal(facts.phase, 'running');
  assert.equal(facts.progress?.message?.text, 'Inspecting export');
  assert.equal(executionFacts(state, 'other').progress, null);
  assert.deepEqual(facts.todos, [{ content: 'Inspect export', status: 'completed' }]);
  assert.equal(facts.activities[0].callId, 'tool-1');
  assert.equal(JSON.stringify(facts).includes('Private other task'), false);
  assert.deepEqual(executionFacts(state, 'missing').todos, []);
});

test('legacy public projection shape works, and file activity keeps the latest operation per path', () => {
  const facts = executionFacts({ projectionsBySession: { sample: { values: {
    workingDirectory: 'C:\\repo', superCodeFeedback: {
      goal: { kind: 'recorded', text: 'Document export behavior' },
      files: [{ path: 'docs/export.md', operation: 'create', seq: 1 }, { path: 'src/export.ts', operation: 'edit', seq: 2 }, { path: 'docs/export.md', operation: 'edit', seq: 3 }],
      omittedFiles: 2,
    },
  } } } }, 'sample');
  assert.equal(facts.goal, 'Document export behavior');
  assert.equal(facts.cwd, 'C:\\repo');
  assert.equal(facts.partial, true);
  assert.deepEqual(facts.files, [{ path: 'docs/export.md', operation: 'edit', seq: 3 }, { path: 'src/export.ts', operation: 'edit', seq: 2 }]);
});

test('native todos are usable before feedback arrives; a new empty feedback plan clears old todos', () => {
  const values = { todos: [{ content: 'Native task', status: 'in_progress' }] };
  assert.equal(executionFacts({ byId: { sample: { projectionValues: values } } }, 'sample').todos.length, 1);
  const facts = executionFacts({ byId: { sample: { projectionValues: { ...values, superCodeFeedback: { todos: [], request: 'New request' } } } } }, 'sample');
  assert.deepEqual(facts.todos, []);
  assert.equal(facts.goal, 'New request');
});

test('换题后不把上一轮仍活跃的目标、标题和下一步写进工作流，明确续做时沿用', () => {
  const task = { kind: 'task', title: '导出 CSV', status: 'active', goal: '保留前导零', next: '复查样例' };
  const view = (latestRequest: string) => executionFacts({ byId: { demo: { projectionValues: {
    superCodeTasks: { current: task, previous: true }, superCodeFeedback: { request: '导出表格', latestRequest },
  } } } }, 'demo');
  for (const request of ['检查设置页面', '继续检查设置页面', 'Check the settings']) {
    const current = view(request);
    assert.deepEqual([current.goal, current.title, current.next, current.taskStatus], [request, '', '', '']);
  }
  for (const request of ['继续', '请继续。', 'Continue!', 'keep going', '请接着上次的任务做', '继续上次的任务', '继续处理这个问题', 'Resume the previous task']) {
    const current = view(request);
    assert.deepEqual([current.goal, current.title, current.next], [task.goal, task.title, task.next]);
  }
});

test('workflow uses the latest request, current turn actions and only verified checklist totals', () => {
  const feedback = { request: 'Old request', latestRequest: 'Export the table', progress: { seq: 10 },
    todos: [{ content: 'Inspect export', status: 'completed' }], omittedTodos: 1,
    activities: [
      { seq: 7, callId: 'prior', tool: 'read', status: 'running' },
      { seq: 10, callId: 'reused', tool: 'run_code', status: 'succeeded' },
      { seq: 11, callId: 'part', parent: 'reused', tool: 'read', status: 'succeeded' },
      { seq: 12, callId: 'reused', tool: 'run_code', status: 'failed' },
      { seq: 13, callId: 'last', parent: 'reused', tool: 'pwsh', status: 'succeeded', description: 'Get-Content raw.txt' },
    ] };
  const facts = executionFacts({ byId: { sample: { projectionValues: { superCodeFeedback: feedback } } } }, 'sample');
  assert.equal(facts.goal, 'Export the table');
  assert.deepEqual(facts.activities.map((action: { seq: number }) => action.seq), [11, 12, 13]);
  assert.equal(facts.activities.at(-1).description, '');
  assert.equal(feedback.activities.at(-1)?.description, 'Get-Content raw.txt');
  assert.equal(facts.done, 1);
  assert.equal(facts.complete, false);
  assert.equal(facts.partial, true);
});

test('工作流和侧栏不沿用上一条要求已经结束的目标，仍保留新完成的任务', async () => {
  const { taskMemoryProjection: tasks } = await import('../../../src/task-memory-projection.js');
  const { taskFeedbackProjection: feedback } = await import('../../../src/task-feedback-projection.js');
  let ledger = tasks.init({} as never, 0 as never), facts = feedback.init({} as never, 0 as never);
  const append = (seq: number, type: string, data: object) => {
    const input = { seq, type, time: seq, data } as Parameters<typeof tasks.apply>[1];
    ledger = tasks.apply(ledger, input);
    facts = feedback.apply(facts, input);
  };
  const read = () => executionFacts({ byId: { root: { projectionValues: {
    superCodeTasks: tasks.wire.view(ledger), superCodeFeedback: feedback.wire.view(facts),
  } } } }, 'root');
  const task = (status: string, next = '') => ({ name: 'super_code_task', subCallId: 'ledger', isError: false,
    content: [{ type: 'text', text: JSON.stringify({ taskView: { tasks: [{ id: 't', status, title: '修复导出' }],
      current: { id: 't', status, title: '修复导出', kind: 'task', goal: '导出 CSV', next } } }) }] });
  const request = (text: string) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] });
  append(1, 'tool/ptc-dispatch', task('active'));
  append(2, 'user/message', request('继续'));
  assert.equal(read().goal, '导出 CSV');
  append(3, 'tool/ptc-dispatch', task('completed'));
  assert.equal(read().taskStatus, 'completed');
  append(4, 'user/message', request('检查设置页'));
  append(5, 'tool/ptc-dispatch', task('completed'));
  assert.equal(read().goal, '检查设置页');
  assert.equal(read().taskStatus, '');
  assert.equal(tasks.wire.view(ledger).tasks[0]?.status, 'completed');
  append(6, 'tool/ptc-dispatch', task('active'));
  assert.equal(read().taskStatus, 'active');
  append(7, 'user/message', request('修改设置页面'));
  append(8, 'user/message', request('继续'));
  assert.equal(read().title, '');
  append(9, 'tool/ptc-dispatch', task('active', '核对最新文件'));
  assert.equal(read().next, '核对最新文件');
  append(10, 'user/message', request('请接着上次的任务做'));
  append(11, 'user/message', request('继续处理这个问题'));
  assert.equal(read().next, '核对最新文件');
  append(12, 'tool/ptc-dispatch', task('completed', '不应再显示'));
  assert.equal(read().next, '');
});

test('shell actions retain explicit descriptions and suppress raw commands in both projection shapes', async () => {
  const { taskFeedbackProjection: feedback } = await import('../../../src/task-feedback-projection.js');
  let state = feedback.init({} as never, 0 as never);
  for (const name of ['bash', 'pwsh', 'remote_bash']) {
    for (const description of ['运行设置页测试', undefined]) {
      const seq = state.cursor + 1;
      state = feedback.apply(state, { seq, type: 'tool/ptc-dispatch', time: seq, data: { subCallId: String(seq), name,
        arguments: { description, command: 'not for the sidebar' }, isError: false } } as unknown as Parameters<typeof feedback.apply>[1]);
    }
  }
  const values = { superCodeFeedback: feedback.wire.view(state) };
  const rows = executionFacts({ projectionsBySession: { demo: { values } } }, 'demo').activities;
  assert.deepEqual(rows.map((row: { description: string }) => row.description), Array(3).fill(['运行设置页测试', '']).flat());
  assert.doesNotMatch(JSON.stringify(values), /not for the sidebar/);
});
