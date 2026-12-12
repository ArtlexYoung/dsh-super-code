import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkflowDrafts, isRestoredDraft } from '../../../builtin/workflows/drafts.js';

function browser(storage = new Map<string, string>(), entry = 'original') {
  let sequence = 0;
  const pending = new Map<number, () => void>();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const host = Object.assign(new EventTarget(), {
    document, writes: 0, blocked: false, storage, pending,
    navigation: { currentEntry: { key: entry }, entries: () => [{ key: entry }] },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem(key: string, value: string) {
        if (host.blocked) throw new Error('quota exceeded');
        host.writes++;
        storage.set(key, value);
      },
      removeItem: (key: string) => storage.delete(key),
    },
    setTimeout(callback: () => void) { pending.set(++sequence, callback); return sequence; },
    clearTimeout(id: number) { pending.delete(id); },
    idle() { for (const callback of [...pending.values()]) callback(); },
    hide() { document.visibilityState = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); },
    leave() { host.dispatchEvent(new Event('pagehide')); },
  });
  return host;
}

const note = (result: string, previous = '') => ({ base: { result: previous }, values: { result } });
const goal = (text: string, previous = '') => ({ base: { goal: previous }, values: { goal: text } });

test('输入期间合并写入，快速刷新只补写最后一版，保留原始字段和关联文件', () => {
  const tab = browser();
  const page = () => createWorkflowDrafts('one', 'mattpocock', tab);
  const state = page();
  for (let index = 1; index <= 100; index++) {
    state.change('drafts', { 'matt-feature': { 'grill-with-docs': note('第' + index + '版') } });
  }
  assert.equal(tab.writes, 0);
  assert.equal(tab.pending.size, 1);
  tab.idle();
  assert.equal(tab.writes, 1);
  const edit = { base: { result: '初稿', blocker: '', files: ['a.md'] },
    values: { result: '修订稿', blocker: '还缺检查', files: ['b.md'] } };
  state.change('drafts', { 'matt-feature': { 'task-new': edit } });
  tab.leave();
  tab.hide();
  tab.idle();
  assert.equal(tab.writes, 2);
  assert.equal(tab.pending.size, 0);
  const recovered = page().read('drafts')['matt-feature']['task-new'];
  assert.deepEqual(recovered, edit);
  assert.equal(isRestoredDraft(recovered), true);
  assert.equal(isRestoredDraft({ ...recovered, values: { result: '新编辑' } }), false);
  assert.equal(isRestoredDraft(undefined), false);
});

test('不同流程的同名主题与目标互不覆盖，保存一项或撤销全部会立即清理对应副本', () => {
  const tab = browser();
  const page = () => createWorkflowDrafts('one', 'pstack', tab);
  const state = page();
  const notes = { 'pstack-feature/shape': note('功能设计'), 'pstack-refactor/shape': note('', '旧意见') };
  const drafts = { 'pstack-feature': { goal: goal('新目标', '原目标') } };
  state.change('notes', notes);
  state.change('drafts', drafts);
  tab.hide();
  assert.equal(tab.writes, 1);
  const recovered = page();
  assert.deepEqual(recovered.read('notes'), notes);
  assert.deepEqual(recovered.read('drafts'), drafts);
  recovered.change('notes', { 'pstack-refactor/shape': notes['pstack-refactor/shape'] });
  assert.deepEqual(page().read('notes'), { 'pstack-refactor/shape': notes['pstack-refactor/shape'] });
  recovered.change('drafts', { 'pstack-feature': { goal: undefined } });
  assert.deepEqual(page().read('drafts'), {});
  recovered.change('notes', {});
  tab.idle();
  assert.equal(tab.storage.size, 0);
});

test('相同来源的新标签页即使复制了临时存储，也不会恢复原标签页或其他会话的草稿', () => {
  const tab = browser();
  const drafts = { 'openspec-change': { goal: goal('一号会话的目标') } };
  createWorkflowDrafts('one', 'openspec', tab).change('drafts', drafts);
  tab.leave();
  assert.deepEqual(createWorkflowDrafts('two', 'openspec', tab).read('drafts'), {});
  assert.deepEqual(createWorkflowDrafts('one', 'mattpocock', tab).read('drafts'), {});
  const popup = browser(new Map(tab.storage), 'popup');
  assert.deepEqual(createWorkflowDrafts('one', 'openspec', popup).read('drafts'), {});
  assert.deepEqual(createWorkflowDrafts('one', 'openspec', tab).read('drafts'), drafts);
  assert.equal(tab.storage.size, 1);
});

test('浏览器没有 Navigation API 时，首访的窗口不会在二次刷新后套用复制来的记录', () => {
  const tab = browser();
  createWorkflowDrafts('one', 'pstack', tab).change('notes', { 'pstack-feature/shape': note('原稿') });
  tab.leave();
  const popup = browser(new Map(tab.storage), 'popup');
  let type = 'navigate';
  Object.assign(popup, { navigation: undefined, performance: { getEntriesByType: () => [{ type }] } });
  const page = () => createWorkflowDrafts('one', 'pstack', popup);
  assert.deepEqual(page().read('notes'), {});
  type = 'reload';
  assert.deepEqual(page().read('notes'), {});
  page().change('notes', { 'pstack-feature/shape': note('新窗口的笔记') });
  popup.leave();
  assert.deepEqual(page().read('notes'), { 'pstack-feature/shape': note('新窗口的笔记') });
});

test('临时存储不可读、配额不足时仍能编辑，恢复可写后通知页面移除提示', () => {
  const restricted = browser();
  Object.defineProperty(restricted, 'sessionStorage', { get() { throw new Error('disabled'); } });
  const locked = createWorkflowDrafts('one', 'pstack', restricted);
  const notes = { 'pstack-feature/shape': note('仍可编辑') };
  assert.equal(locked.failed(), true);
  locked.change('notes', notes);
  restricted.leave();
  assert.deepEqual(locked.read('notes'), notes);
  const tab = browser();
  const state = createWorkflowDrafts('one', 'pstack', tab);
  const errors: boolean[] = [];
  const unsubscribe = state.subscribe(() => errors.push(state.failed()));
  tab.blocked = true;
  state.change('notes', notes);
  tab.idle();
  assert.deepEqual(errors, [true]);
  assert.deepEqual(state.read('notes'), notes);
  tab.blocked = false;
  state.change('notes', { 'pstack-feature/shape': note('恢复可写') });
  tab.idle();
  assert.deepEqual(errors, [true, false]);
  assert.equal(tab.writes, 1);
  unsubscribe();
});

test('恢复只接受关联流程中的可编辑字段，损坏的记录不影响其他草稿', () => {
  const tab = browser();
  const page = () => createWorkflowDrafts('one', 'mattpocock', tab);
  const valid = note('可用的成果');
  page().change('drafts', { 'matt-feature': { 'grill-with-docs': valid } });
  tab.leave();
  const [key] = tab.storage.keys();
  assert.ok(key);
  const payload = JSON.parse(tab.storage.get(key)!);
  payload.drafts['matt-feature'] = {
    ...payload.drafts['matt-feature'],
    'to-spec': { base: { status: 'pending' }, values: { status: 'completed' } },
    retro: { base: {}, values: { result: '缺少原值' } },
    implement: { base: { files: [] }, values: { files: Array(17).fill('a') } },
    'to-tickets': note('没有变化', '没有变化'),
    goal: goal('a'.repeat(4001)),
  };
  payload.drafts['pstack-feature'] = { goal: goal('其他流程') };
  tab.storage.set(key, JSON.stringify(payload));
  assert.deepEqual(page().read('drafts'), { 'matt-feature': { 'grill-with-docs': valid } });
  tab.storage.set(key, '{');
  assert.deepEqual(page().read('drafts'), {});
});

test('会话原目标超过输入框长度仍可恢复修订前的基线，过大的副本不占用存储', () => {
  const tab = browser();
  const page = () => createWorkflowDrafts('one', 'openspec', tab);
  const state = page();
  const drafts = { 'openspec-change': { goal: goal('梳理验收条件', '原'.repeat(4100)) } };
  state.change('drafts', drafts);
  tab.idle();
  assert.deepEqual(page().read('drafts'), drafts);
  const large = { 'openspec-change': { goal: goal('限定检查范围', '原'.repeat(1024 * 1024)) } };
  state.change('drafts', large);
  tab.idle();
  assert.equal(state.failed(), true);
  assert.equal(tab.writes, 1);
  assert.deepEqual(state.read('drafts'), large);
  state.change('drafts', { 'openspec-change': {} });
  assert.equal(tab.storage.size, 0);
  assert.equal(state.failed(), false);
});
