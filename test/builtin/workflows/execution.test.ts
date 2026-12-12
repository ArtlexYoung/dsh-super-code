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
