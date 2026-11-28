import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { fixture } from './fixture.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const { WorkbenchWindows } = await tsImport('../../../../src/workbench/window.ts', import.meta.url);
const windows = new WorkbenchWindows(undefined, () => readFile(join(repo, 'dist/window.js')));
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text', '.woff2': 'dataurl' } });
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    if (url.pathname === '/app.js') { res.setHeader('content-type', 'text/javascript'); res.end(app.outputFiles[0].contents); return; }
    if (url.pathname === '/events') {
      const abort = new AbortController(); res.on('close', () => abort.abort()); res.setHeader('content-type', 'application/x-ndjson'); res.flushHeaders();
      for await (const event of windows.events('demo', url.searchParams.get('id'), abort.signal)) res.write(JSON.stringify(event) + '\n');
      res.end(); return;
    }
    const reply = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
    if (url.pathname === '/open') { reply(await windows.open('demo', false)); return; }
    if (url.pathname === '/send') { windows.send('demo', body.id, body.content); reply({}); return; }
    if (url.pathname === '/close') { windows.close('demo', body.id); reply({}); return; }
    res.end('<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.writeHead(500); res.end(error.message); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await (process.env.SC_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
const evidence = process.env.SC_TEST_ARTIFACTS;
const capture = async (page, name) => { if (evidence) { await mkdir(evidence, { recursive: true }); await page.mouse.move(0, 0); await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' }); } };
try {
  await test('顶部标签内的工作台与二级窗口使用真实组件', { timeout: 60000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } }), errors = [];
    page.setDefaultTimeout(5000); page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
    await t.test('只使用宿主顶部标签，内容占满宽度并保留文件与编辑器', async () => {
      assert.equal(await page.locator('[data-workspace-page],.sc-workspace-navigation,.sc-wb-toolbar-title').count(), 0);
      assert.equal(await page.locator('.sc-workspace-surface').evaluate(node => Math.abs(node.getBoundingClientRect().width - node.closest('.sc-workspace-frame').getBoundingClientRect().width) < 1), true);
      assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
      await page.locator('.cm-editor:visible').waitFor();
      await capture(page, 'workspace-light');
    });
    await t.test('右侧工具入口竖向排列，收起内容后仍可打开且不遮挡编辑器', async () => {
      const nav = page.locator('.sc-wb-side-rail-right');
      const bounds = await nav.boundingBox(), panel = page.locator('.sc-wb-right');
      const layout = await nav.locator('button').evaluateAll(nodes => nodes.map(node => {
        const {x,y,width,height}=node.getBoundingClientRect(); return {x,y,width,height};
      }));
      assert.ok(bounds.width<=48,JSON.stringify(bounds));
      assert.equal(new Set(layout.map(button=>button.x)).size,1);
      assert.equal(new Set(layout.map(button=>button.y)).size,4);
      assert.ok((await panel.boundingBox()).x+(await panel.boundingBox()).width<=bounds.x+1);
      await nav.getByRole('button', { name: '对话', exact: true }).click();
      assert.equal(await panel.isVisible(), false);
      assert.equal(await nav.isVisible(), true);
      const closed = await nav.boundingBox(), editor = await page.locator('.sc-wb-code').boundingBox();
      assert.ok(editor.x+editor.width<=closed.x+1);
      assert.ok(Math.abs(editor.y-closed.y)<=1);
      await nav.getByRole('button', { name: '学习', exact: true }).click();
      await page.getByRole('textbox', { name: '阅读目标', exact: true }).fill('保留收起前的阅读目标');
      await nav.getByRole('button', { name: '学习', exact: true }).click();
      await nav.getByRole('button', { name: '学习', exact: true }).click();
      assert.equal(await page.getByRole('textbox', { name: '阅读目标', exact: true }).inputValue(), '保留收起前的阅读目标');
      await capture(page, 'workspace-right-vertical');
      await nav.getByRole('button', { name: '学习', exact: true }).click();
      await nav.getByRole('button', { name: '对话', exact: true }).click();
    });
    await t.test('设置修改可以保存，关闭后仍保留当前文件', async () => {
      await page.locator('[data-toolbar-action=settings]').click();
      await page.getByRole('searchbox', { name: '搜索设置', exact: true }).fill('代码字号');
      await page.getByRole('combobox', { name: '代码字号', exact: true }).selectOption('16');
      await page.waitForFunction(() => window.test.controller.snapshot().preferences.fontSize === 16);
      const alignment=await page.locator('.sc-wb-settings-content').evaluate(node=>{
        const title=node.querySelector('h1').getBoundingClientRect(),group=node.querySelector('.sc-wb-settings-group:not([hidden])').getBoundingClientRect(),label=node.querySelector('.sc-wb-setting:not([hidden]) .sc-wb-setting-label').getBoundingClientRect();
        return {title:title.x,group:group.x,label:label.x};
      });
      assert.ok(Math.abs(alignment.title-alignment.group)<1,JSON.stringify(alignment));
      assert.ok(Math.abs(alignment.label-alignment.group-17)<1,JSON.stringify(alignment));
      await capture(page, 'workspace-settings');
      await page.locator('.sc-wb-dialog-heading').getByRole('button', { name: '关闭', exact: true }).click();
      assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
    });
    await t.test('布局随实际容器宽度收缩，覆盖中英文与明暗主题', async () => {
      await page.evaluate(() => { document.getElementById('root').style.width = '900px'; });
      assert.equal(await page.locator('.sc-workspace-surface').evaluate(node => Math.round(node.getBoundingClientRect().width)), 900);
      await page.evaluate(() => { document.getElementById('root').style.width = ''; return window.test.theme('idea', true); });
      await capture(page, 'workspace-dark');
      await page.evaluate(() => window.test.locale());
      await page.locator('.sc-wb-main[aria-label="Code workbench"]').waitFor();
      await page.setViewportSize({ width: 1024, height: 800 }); await capture(page, 'workspace-en-1024');
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
      assert.ok(await page.locator('.sc-wb-code').evaluate(node => node.getBoundingClientRect().width) > 300);
      const stored = await page.evaluate(() => window.test.controller.layout.snapshot());
      await page.locator('.sc-wb-side-rail').getByRole('button', { name: 'Files', exact: true }).click();
      await page.locator('.sc-wb-body[data-compact-view=explorer]').waitFor();
      await page.getByRole('button', { name: 'Back to editor', exact: true }).click();
      await page.locator('.sc-wb-side-rail-right').getByRole('button', { name: 'Conversation', exact: true }).click();
      await page.locator('.sc-wb-body[data-compact-view=conversation]').waitFor();
      await page.getByRole('button', { name: 'Back to editor', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.test.controller.layout.snapshot()), stored);
      await capture(page, 'workspace-en-mobile');
      await page.locator('.sc-wb-side-rail').getByRole('button', { name: 'Files', exact: true }).click();
      await page.locator('.sc-wb-body[data-compact-view=explorer]').waitFor();
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.locator('.sc-wb-body:not([data-compact-view])').waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
      assert.equal(await page.locator('.sc-wb-code').isVisible(), true);
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.evaluate(() => { document.body.style.zoom = '2'; });
      assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await capture(page, 'workspace-en-200-percent');
      await page.evaluate(() => { document.body.style.zoom = ''; });
      await page.setViewportSize({ width: 1440, height: 960 });
    });
    await t.test('独立文件窗口内工具原位切换，返回编辑器不再打开窗口', async () => {
      const opened = page.waitForEvent('popup');
      await page.evaluate(() => { void window.test.controller.openWindow({ kind: 'file', file: 'a.ts' }); });
      const popup = await opened; popup.setDefaultTimeout(5000); popup.on('pageerror', error => errors.push(error.message));
      try {
        await popup.locator('.cm-editor').waitFor();
        await popup.locator('.cm-content').click();
        await popup.keyboard.press('Meta+Shift+p');
        await popup.getByRole('option', { name: /编辑器设置|Editor settings/ }).click();
        await popup.getByRole('searchbox', { name: /搜索设置|Search settings/, exact: true }).waitFor();
        assert.equal(await popup.locator('.sc-wb-window-layer .sc-wb-dialog').count(), 0);
        assert.equal(await popup.getByRole('button', { name: /独立窗口|Open window/, exact: true }).count(), 0);
        await capture(popup, 'workspace-file-settings-inline');
        await popup.getByRole('button', { name: /返回编辑器|Back to editor/, exact: true }).click();
        await popup.locator('.cm-editor:visible').waitFor();
        assert.equal(await popup.locator('.sc-wb-focused-panel').count(), 0);
        await popup.locator('.cm-content').click();
        await popup.keyboard.press('Meta+Shift+f');
        await popup.locator('[data-workbench-dialog]').waitFor();
        await popup.keyboard.press('Escape');
        await popup.locator('.cm-editor:visible').waitFor();
        assert.equal(popup.isClosed(), false);
        assert.equal(browser.contexts()[0].pages().length, 2);
        await popup.locator('.cm-content').click();
        await popup.keyboard.press('Meta+End'); await popup.keyboard.type('// keep this draft');
        await popup.locator('.sc-wb-tab i').waitFor();
        await popup.locator('.sc-wb-tab-close').click();
        await popup.getByRole('dialog', { name: /关闭文件|Close file/, exact: true }).waitFor();
        assert.equal(await popup.locator('.sc-wb-window-layer .sc-wb-dialog').count(), 0);
        await popup.keyboard.press('Escape');
        await popup.getByRole('dialog', { name: /关闭文件|Close file/, exact: true }).waitFor({ state: 'detached' });
        await popup.locator('.cm-editor:visible').waitFor();
        assert.match(await popup.locator('.cm-content').innerText(), /keep this draft/);
      } finally { if (!popup.isClosed()) await popup.close(); }
    });
    await page.evaluate(() => window.test.dispose()); await page.close(); assert.deepEqual(errors, []);
  });
} finally { await browser.close(); await windows.dispose(); await new Promise(resolve => server.close(resolve)); }
