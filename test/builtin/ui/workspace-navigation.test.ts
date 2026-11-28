import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceNavigation, workspacePages } from '../../../builtin/ui/workspace-navigation.js';

test('公共导航跟随启用状态；oil-ui 不会成为工作流页面', () => {
  const store = createWorkspaceNavigation();
  let changes = 0;
  const unsubscribe = store.subscribe(() => { changes++; });
  const enabled = ['mattpocock', 'pstack', 'openspec', 'oil-ui'];
  store.update(enabled);
  enabled.pop();
  assert.deepEqual(store.snapshot(), ['mattpocock', 'pstack', 'openspec', 'oil-ui']);
  assert.deepEqual(workspacePages(store.snapshot()).map(page => page.id), ['workbench', 'mattpocock', 'pstack', 'openspec', 'skills']);
  const snapshot = store.snapshot();
  store.update([...snapshot]);
  assert.equal(store.snapshot(), snapshot);
  assert.equal(changes, 1);
  store.update(['openspec']);
  assert.deepEqual(workspacePages(store.snapshot(), false).map(page => page.id), ['openspec', 'skills']);
  unsubscribe();
  store.update([]);
  assert.equal(changes, 2);
  assert.deepEqual(workspacePages(store.snapshot()).map(page => page.id), ['workbench']);
});

test('工作台开关单独变化时，已打开的工作流导航也收到更新', () => {
  const store = createWorkspaceNavigation();
  store.update(['pstack']);
  let changes = 0;
  store.subscribe(() => { changes++; });
  store.setWorkbench(false);
  assert.deepEqual(workspacePages(store.snapshot(), store.hasWorkbench()).map(page => page.id), ['pstack', 'skills']);
  store.setWorkbench(false);
  assert.equal(changes, 1);
  store.setWorkbench(true);
  assert.equal(changes, 2);
  assert.equal(workspacePages(store.snapshot(), store.hasWorkbench())[0].id, 'workbench');
});
