import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Context, Service } from '@deepseek-ai/cordis';
import { waitFor } from '../../wait-for.js';
import { workflows, skillPage } from '../../../builtin/workflows/definitions.js';

test('enabled workflow tabs recover after failed configuration reads and follow settings and reconnects', async t => {
  const result = await build({ entryPoints: [new URL('../../../builtin/workflows/apply.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', loader: { '.css': 'text' } });
  const module = { exports: {} as { applyWorkflows: (ctx: Context, hasWorkbench: () => boolean, conversation: string) => void } };
  runInNewContext(`(function(require,module,exports){${result.outputFiles[0].text}\n})`, { AbortController, setTimeout, clearTimeout })(createRequire(import.meta.url), module, module.exports);
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  type Contribution = { name: string; order: number; id: string; label: () => string; inject: () => { conversationRemote: { session: { page: () => string } }; Conversation: string; agentActions: { watch: (id: string, open: boolean) => void; refresh: (id: string) => Promise<void> } } };
  const active = new Map<string, Contribution>();
  class Slots extends Service {
    constructor() { super(ctx, 'slots'); }
    inject(_name: string, run: () => () => void) { this.ctx.effect(run); }
    register(contribution: Contribution) { active.set(contribution.id, contribution); return () => { active.delete(contribution.id); }; }
  }
  const settingsListeners = new Set<() => void>();
  let configuration: Record<string, boolean> = { mattpocockSkills: true }, language = 'en';
  let failures = 1, reads = 0;
  const updateSettings = (next: Record<string, boolean>) => { configuration = next; for (const listener of settingsListeners) listener(); };
  class Remote extends Service {
    constructor() { super(ctx, 'remote'); }
    get session() { return Reflect.get(this.ctx, 'remote.session'); }
    get skills() { return Reflect.get(this.ctx, 'remote.skills'); }
    get superCodeBudgets() { return Reflect.get(this.ctx, 'remote.superCodeBudgets'); }
    get superCodeWorkbench() { return Reflect.get(this.ctx, 'remote.superCodeWorkbench'); }
    $on(event: string, listener: () => void) { assert.equal(event, 'settings/document-updated'); settingsListeners.add(listener); return () => { settingsListeners.delete(listener); }; }
  }
  new Slots(); new Remote();
  ctx.provide('locale', { register: () => () => {}, bind: () => (key: string) => key === 'language' ? language : key });
  ctx.provide('remote.skills', {});
  ctx.provide('remote.superCodeWorkbench', {});
  ctx.provide('remote.superCodeBudgets', { async readConfig() {
    reads++;
    if (failures > 0) { failures--; return { ok: false }; }
    return { ok: true, value: { configuration } };
  } });
  const catalogCalls: unknown[][] = [];
  const sessions = ctx.plugin({ apply(owner: Context) { owner.provide('sessions', {
    list: {},
    setSubagentCatalogOpen: (id: string, open: boolean) => catalogCalls.push([id, open]),
    refreshSubagents: async (id: string) => { catalogCalls.push([id]); },
  }); } });
  await sessions;
  const mountSession = () => ctx.plugin({ apply(owner: Context) { owner.provide('remote.session', { page: () => 'history' }); } });
  const session = mountSession(); await session;
  await ctx.plugin({ inject: ['slots', 'remote', 'locale'], apply(owner) { module.exports.applyWorkflows(owner, () => false, 'native-conversation'); } });
  await waitFor(() => active.has('super-code-mattpocock'));
  assert.equal(reads, 2, 'A single transient failure needs one retry even without a settings or connection event');
  assert.equal(active.get('super-code-mattpocock')!.inject().conversationRemote.session.page(), 'history');
  assert.equal(active.get('super-code-mattpocock')!.inject().Conversation, 'native-conversation');
  assert.equal(active.get('super-code-mattpocock')!.label(), 'Matt Workflows');
  const actions = active.get('super-code-mattpocock')!.inject().agentActions;
  actions.watch('root', true); actions.watch('root', false); await actions.refresh('root');
  assert.deepEqual(catalogCalls, [['root', true], ['root', false], ['root']]);
  assert.deepEqual([...active.keys()].sort(), ['super-code-mattpocock', 'super-code-skills']);
  updateSettings(Object.fromEntries([...workflows.map(workflow => [workflow.setting, true]), ['oilUiSkill', true]]));
  await waitFor(() => active.size === workflows.length + 1);
  assert.deepEqual([...active.keys()].sort(), [...workflows, skillPage].map(page => page.view).sort());
  for (const [index, page] of [...workflows, skillPage].entries()) {
    const contribution = active.get(page.view)!;
    assert.equal(contribution.name, 'conversation.view');
    assert.equal(contribution.order, 30 + index);
    language = 'zh'; assert.equal(contribution.label(), page.label[0]);
    language = 'en'; assert.equal(contribution.label(), page.label[1]);
  }
  failures = 1;
  updateSettings({ openspecSkills: true });
  assert.ok(active.has('super-code-mattpocock'), 'Keep known tabs while refreshing settings');
  await waitFor(() => active.has('super-code-openspec') && active.size === 2);
  assert.deepEqual([...active.keys()].sort(), ['super-code-openspec', 'super-code-skills']);
  updateSettings({ oilUiSkill: true });
  await waitFor(() => active.size === 1);
  assert.deepEqual([...active.keys()], ['super-code-skills'], 'oil-ui is a Skill package, not a workflow tab');
  updateSettings({});
  await waitFor(() => active.size === 0);
  updateSettings({ mattpocockSkills: true });
  await waitFor(() => active.has('super-code-mattpocock'));
  await session.dispose();
  assert.equal(active.has('super-code-mattpocock'), false);
  await mountSession(); await waitFor(() => active.has('super-code-mattpocock'));
  assert.equal(active.get('super-code-mattpocock')!.inject().conversationRemote.session.page(), 'history');
  await sessions.dispose();
  assert.equal(active.has('super-code-mattpocock'), false);
});
