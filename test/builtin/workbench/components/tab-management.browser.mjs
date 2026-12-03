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
const capture = async (page, name) => { if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' }); } };
try {
  await test('标签管理入口', { timeout: 90000 }, async t => {
    let page, errors;
    const tab = (target, path, kind = 'file') => target.locator(`[data-file-tab="${path}"][data-kind="${kind}"]`);
    const menu = async (target, path, action, kind) => {
      await tab(target, path, kind).click({ button: 'right' });
      await target.locator('.sc-wb-file-menu').getByRole('menuitem', { name: action, exact: true }).click();
    };
    const open = paths => page.evaluate(async paths => {
      const c = window.test.controller;
      for (const file of paths) await c.visit({ file });
    }, paths);
    t.beforeEach(async () => {
      page = await browser.newPage({ viewport: { width: 1200, height: 900 } }); errors = [];
      page.setDefaultTimeout(5000); page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.test && !window.test.controller.snapshot().indexing);
      await page.evaluate(() => { const c = window.test.controller; return c.settings({ ...c.snapshot().preferences, previewTabs: false }); });
    });
    t.afterEach(async () => { await page.evaluate(() => window.test?.dispose()); await page.close(); assert.deepEqual(errors, []); });

    const selectFileTab = path => tab(page, path).locator('> button').first().click();
    const editor = () => page.locator('.cm-content:visible');
    const status = () => page.locator('.sc-wb-status:visible');
    const holdFileCheck = (path = 'a.ts') => page.evaluate(path => window.test.holdRead(path), path);
    const releaseFileChecks = () => page.evaluate(() => window.test.releaseReads());
    const waitForFileCheck = path => page.waitForFunction(path => window.test.controller.snapshot().diskCheck?.file === path, path);
    const waitForFileCheckEnd = () => page.waitForFunction(() => !window.test.controller.snapshot().diskCheck);

    await t.test('Ctrl+Tab 和独立窗口命令面板切换现有标签时先显示文件缓冲', async () => {
      await open(['a.ts', 'b.ts']);
      await holdFileCheck();
      try {
        await page.keyboard.press('Control+Tab');
        await tab(page, 'a.ts').locator('[aria-current="page"]').waitFor({ timeout: 2000 });
        await waitForFileCheck('a.ts');
      } finally { await releaseFileChecks(); }
      await waitForFileCheckEnd();
      await selectFileTab('b.ts');
      const popupEvent = page.waitForEvent('popup');
      await page.locator('[data-toolbar-action="window"]').click();
      const popup = await popupEvent;
      try {
        await tab(popup, 'b.ts').locator('[aria-current="page"]').waitFor();
        await popup.locator('[data-toolbar-action="commandPalette"]').click();
        const input = popup.getByRole('combobox', { name: '快速导航', exact: true });
        await input.fill('>a.ts');
        await holdFileCheck();
        try {
          await popup.getByRole('option', { name: /a\.ts/ }).click();
          await tab(popup, 'a.ts').locator('[aria-current="page"]').waitFor({ timeout: 2500 });
          await popup.locator('.cm-content:visible').getByText('Adds an amount.', { exact: false }).waitFor();
        } finally { await releaseFileChecks(); }
      } finally { await popup.close(); }
    });

    await t.test('后台核对时保留新编辑并直接打开磁盘变更比较', async () => {
      await open(['a.ts', 'b.ts']);
      await holdFileCheck();
      await page.evaluate(() => window.test.external('a.ts', 'export const diskChange = 7;'));
      await selectFileTab('a.ts');
      await waitForFileCheck('a.ts');
      await editor().focus();
      await page.keyboard.press('End');
      await page.keyboard.insertText(' // my draft');
      await releaseFileChecks();
      await waitForFileCheckEnd();
      assert.match(await editor().innerText(), /my draft/);
      assert.equal(await page.evaluate(() => window.test.texts['a.ts']), 'export const diskChange = 7;');
      const comparison = status().locator('.sc-wb-conflict-link');
      await comparison.waitFor();
      await page.evaluate(async () => {
        try { await window.test.controller.save('a.ts'); }
        catch (error) { if (error.message.includes('WORKBENCH_CONFLICT')) return; throw error; }
        throw new Error('Save replaced a different disk version');
      });
      await comparison.click();
      await page.getByRole('dialog').filter({ hasText: 'export const diskChange = 7;' }).waitFor();
      assert.equal(await page.evaluate(() => window.test.texts['a.ts']), 'export const diskChange = 7;');
    });
    await t.test('文件消失时提示保留已打开的内容，文件恢复后可以就地重试', async () => {
      await open(['a.ts', 'b.ts']);
      await holdFileCheck();
      await page.evaluate(() => { delete window.test.texts['a.ts']; });
      await selectFileTab('a.ts');
      await waitForFileCheck('a.ts');
      await releaseFileChecks();
      const retry = status().getByRole('button', { name: '重试', exact: true });
      await retry.waitFor();
      assert.match(await status().innerText(), /仍在显示已打开的内容/);
      assert.match(await editor().innerText(), /export function add/);
      await page.evaluate(() => window.test.external('a.ts', 'export const restored = 9;'));
      await retry.click();
      await waitForFileCheckEnd();
      assert.equal((await editor().innerText()).trim(), 'export const restored = 9;');
    });
    await t.test('快速切回另一标签会取消上一个磁盘核对', async () => {
      await open(['a.ts', 'b.ts']);
      await holdFileCheck();
      await selectFileTab('a.ts');
      await waitForFileCheck('a.ts');
      await page.evaluate(() => { delete window.test.texts['a.ts']; });
      await selectFileTab('b.ts');
      await page.waitForFunction(() => window.test.readAborted('a.ts') && window.test.controller.snapshot().file === 'b.ts');
      await releaseFileChecks();
      await waitForFileCheckEnd();
      assert.equal(await status().getByRole('button', { name: '重试', exact: true }).count(), 0);
      assert.match(await editor().innerText(), /Another add/);
    });

    for (const palette of ['vscode', 'idea', 'idea-new']) {
      await t.test(`${palette} 已打开的代码在慢读结束前可见可编辑，磁盘改动会更新干净的编辑器`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['a.ts', 'b.ts']);
        await holdFileCheck();
        await page.evaluate(() => window.test.external('a.ts', 'export const fromDisk = 4;'));
        await selectFileTab('a.ts');
        await waitForFileCheck('a.ts');
        assert.equal(await tab(page, 'a.ts').locator('> button').first().getAttribute('aria-current'), 'page');
        assert.equal(await editor().getAttribute('contenteditable'), 'true');
        assert.match(await editor().innerText(), /export function add/);
        assert.match(await status().innerText(), /正在核对磁盘上的文件/);
        await releaseFileChecks();
        await waitForFileCheckEnd();
        assert.equal((await editor().innerText()).trim(), 'export const fromDisk = 4;');
      });
      await t.test(`${palette} 按行列定位并保留取消前的选区`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['a.ts']);
        await page.keyboard.press('Control+g');
        const dialog = page.getByRole('dialog', { name: '跳转到行' });
        const input = dialog.getByRole('textbox');
        await input.fill('2:9999');
        assert.equal(await dialog.getByRole('button', { name: '跳转', exact: true }).isDisabled(), true);
        await input.fill('2:5');
        await capture(page, `go-line-${palette}`);
        await input.press('Enter');
        await dialog.waitFor({ state: 'detached' });
        const cursor = () => page.evaluate(() => window.test.controller.snapshot().cursor);
        assert.equal((await cursor()).line, 1);
        assert.equal((await cursor()).character, 4);
        await page.locator('.sc-wb-position').click();
        await input.fill('1');
        await input.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.equal((await cursor()).character, 4);
        assert.equal(await page.locator('.cm-content:focus').count(), 1);
      });
      await t.test(`${palette} 收起全部目录后可直接用键盘继续浏览`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['folder/test.py']);
        const folder = page.locator('[data-tree-path="folder"] button');
        const child = page.locator('[data-tree-path="folder/test.py"]');
        await child.waitFor();
        const collapse = page.getByRole('button', { name: '收起所有目录', exact: true });
        await collapse.click();
        await child.waitFor({ state: 'detached' });
        assert.equal(await collapse.isDisabled(), true);
        assert.equal(await folder.evaluate(el => el === document.activeElement), true);
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'folder/test.py');
        await capture(page, `collapse-${palette}`);
        await page.keyboard.press('ArrowRight');
        await child.waitFor();
        assert.equal(await collapse.isEnabled(), true);
        const filter = page.locator('.sc-wb-files:visible input');
        await filter.fill('test');
        assert.equal(await collapse.count(), 0);
        await filter.press('Escape');
        await collapse.waitFor();
      });
      await t.test(`${palette} 用方向键浏览目录并按回车打开文件`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['a.ts']);
        const folder = page.locator('[data-tree-path="folder"] button');
        await folder.focus();
        await page.keyboard.press('ArrowRight');
        await page.locator('[data-tree-path="folder/test.py"]').waitFor();
        await page.keyboard.press('ArrowRight');
        const focused = page.locator('.sc-wb-file-tree button:focus');
        assert.equal(await focused.getAttribute('title'), 'folder/test.py');
        await page.keyboard.press('ArrowLeft');
        assert.equal(await focused.getAttribute('title'), 'folder');
        await page.keyboard.press('ArrowLeft');
        assert.equal(await folder.getAttribute('aria-expanded'), 'false');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowUp');
        assert.equal(await focused.getAttribute('title'), 'a.ts');
        await page.keyboard.press('End');
        assert.equal(await focused.getAttribute('title'), 'b.ts');
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
        await capture(page, `tree-keys-${palette}`);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'b.ts' && document.activeElement.classList.contains('cm-content'));
      });
      await t.test(`${palette} 从标签定位到文件树并保留当前编辑器`, async () => {
        await page.evaluate(async palette => {
          await window.test.theme(palette, false);
          const c = window.test.controller;
          await c.settings({ ...c.snapshot().preferences, followFile: false });
        }, palette);
        await open(['folder/test.py', 'a.ts']);
        const search = page.locator('.sc-wb-files:visible input');
        await search.fill('b.ts');
        await menu(page, 'folder/test.py', '在文件树中定位');
        const focused = page.locator('[data-tree-path] button:focus');
        await page.waitForFunction(() => document.activeElement.title === 'folder/test.py');
        assert.equal(await search.inputValue(), '');
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
        await capture(page, `reveal-${palette}`);
        if (palette !== 'vscode') {
          await page.getByRole('button', { name: '在文件树中定位', exact: true }).click();
          assert.equal(await focused.getAttribute('title'), 'a.ts');
        }
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().preferences.followFile), false);
      });
      await t.test(`${palette} 按访问顺序切回文件并可取消`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['a.ts', 'b.ts', 'folder/test.py', 'a.ts']);
        const switcher = page.getByRole('listbox', { name: '切换已打开的标签' });
        const selected = switcher.getByRole('option', { selected: true });
        await page.keyboard.down('Control');
        await page.keyboard.press('Tab');
        assert.match(await selected.textContent(), /test.py/);
        await capture(page, `switcher-${palette}`);
        await page.keyboard.press('Tab');
        assert.match(await selected.textContent(), /b.ts/);
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.up('Control');
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'folder/test.py');
        await page.keyboard.down('Control');
        await page.keyboard.press('Tab');
        assert.match(await selected.textContent(), /a.ts/);
        await page.keyboard.press('Escape');
        await page.keyboard.up('Control');
        assert.equal(await switcher.count(), 0);
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'folder/test.py');
        assert.equal(await page.locator('.cm-content:focus').count(), 1);
      });
      await t.test(`${palette} 标签溢出时可直接切换文件`, async () => {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await open(['a.ts']);
        const picker = page.getByRole('combobox', { name: '切换已打开的标签' });
        assert.equal(await picker.count(), 0);
        const files = Array.from({ length: 14 }, (_, i) => `folder-${i}/example.ts`);
        await page.evaluate(files => files.forEach(path => window.test.external(path, path)), files);
        await open(files);
        await picker.selectOption({ label: files[0] });
        await page.waitForFunction(file => window.test.controller.snapshot().file === file, files[0]);
        const strip = page.locator('.sc-wb-tabs').first();
        await strip.hover();
        await page.mouse.wheel(180, 180);
        const geometry = await strip.evaluate(async node => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const style = getComputedStyle(node);
          return [style.overflowX, style.overflowY, node.scrollLeft, node.scrollTop];
        });
        assert.deepEqual(geometry, ['clip', 'clip', 0, 0]);
        await capture(page, `overflow-${palette}`);
        await menu(page, files[0], '关闭其他标签');
        await picker.waitFor({ state: 'detached' });
      });
    }

    await t.test('右键批量关闭保留固定项，逐个确认草稿，取消后快捷键恢复', async () => {
      await open(['a.ts', 'b.ts', 'folder/test.py']);
      await page.evaluate(async () => {
        const c = window.test.controller; await c.pinFile('a.ts');
        for (const file of ['b.ts', 'folder/test.py']) { await c.visit({ file }); c.view().dispatch({ changes: { from: 0, insert: '// draft ' } }); }
      });
      await menu(page, 'a.ts', '关闭其他标签');
      const dialog = page.locator('.sc-wb-close-file');
      await dialog.getByText(/b.ts.*未保存/).waitFor();
      await dialog.getByRole('button', { name: '保留修改并关闭', exact: true }).click();
      await dialog.getByText(/folder\/test.py.*未保存/).waitFor();
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await tab(page, 'a.ts').count(), 1); assert.equal(await tab(page, 'b.ts').count(), 0);
      assert.equal(await tab(page, 'folder/test.py').count(), 1);
      await page.locator('.sc-wb-editor .cm-content').click(); await page.keyboard.press('Control+Shift+t');
      await tab(page, 'b.ts').waitFor();
      assert.equal(await tab(page, 'b.ts').getAttribute('data-preview'), 'false');
      assert.match(await page.locator('.sc-wb-editor .cm-content').textContent(), /draft/);
      assert.doesNotMatch(await page.evaluate(() => window.test.texts['b.ts']), /draft/);
    });

    await t.test('同名目录、关闭右侧与空工作台命令恢复', async () => {
      await page.evaluate(() => { for (const path of ['src/a.ts', 'test/a.ts']) window.test.external(path, 'export const named = 1;'); });
      await open(['a.ts', 'src/a.ts', 'test/a.ts']);
      assert.equal(await tab(page, 'a.ts').locator('.sc-wb-tab-directory').textContent(), '.');
      assert.equal(await tab(page, 'src/a.ts').locator('.sc-wb-tab-directory').textContent(), 'src');
      assert.equal(await tab(page, 'test/a.ts').locator('.sc-wb-tab-directory').textContent(), 'test');
      await capture(page, 'tab-directories-light');
      await page.evaluate(() => window.test.theme('idea', true));
      await tab(page, 'src/a.ts').click({ button: 'right' }); await capture(page, 'tab-menu-dark'); await page.keyboard.press('Escape');
      await menu(page, 'src/a.ts', '关闭右侧标签'); assert.equal(await tab(page, 'test/a.ts').count(), 0);
      await menu(page, 'a.ts', '关闭已保存标签'); await page.locator('.sc-wb-tab').waitFor({ state: 'detached' });
      await page.locator('[data-toolbar-action=commandPalette]').click();
      await page.getByRole('combobox', { name: '快速导航', exact: true }).fill('>恢复刚关闭');
      await page.getByRole('option', { name: /恢复刚关闭的标签/ }).click();
      await tab(page, 'src/a.ts').waitFor();
      assert.equal(await page.locator('.sc-wb-tab').count(), 1);
    });

    await t.test('Markdown 预览恢复不额外打开源码，分栏收起后仍能恢复', async () => {
      await page.evaluate(() => window.test.external('guide.md', '# Guide'));
      await open(['a.ts', 'guide.md']);
      await page.getByRole('button', { name: '预览模式', exact: true }).click();
      await menu(page, 'guide.md', '关闭其他标签', 'markdown');
      await menu(page, 'guide.md', '关闭文件', 'markdown');
      await page.locator('.sc-wb-tab').waitFor({ state: 'detached' });
      await page.evaluate(() => window.test.controller.reopenTab());
      await tab(page, 'guide.md', 'markdown').waitFor(); assert.equal(await tab(page, 'guide.md', 'file').count(), 0);
      await menu(page, 'guide.md', '向右分栏', 'markdown');
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-editor-group:not([hidden])').length === 2);
      const right = page.locator('.sc-wb-editor-group:not([hidden])').last();
      await tab(right, 'guide.md', 'markdown').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '关闭已保存标签', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-editor-group:not([hidden])').length === 1);
      await page.evaluate(() => window.test.controller.reopenTab());
      await tab(page, 'guide.md', 'markdown').waitFor();
    });

    await t.test('独立窗口可批量关闭与恢复，原窗口标签保留', async () => {
      await open(['a.ts', 'b.ts', 'folder/test.py']);
      const opened = page.waitForEvent('popup'); await page.locator('[data-toolbar-action=window]').click(); const popup = await opened;
      popup.on('pageerror', error => errors.push(error.message));
      try {
        await tab(popup, 'b.ts').waitFor();
        await menu(popup, 'a.ts', '关闭右侧标签');
        await tab(popup, 'b.ts').waitFor({ state: 'detached' });
        await menu(popup, 'a.ts', '恢复刚关闭的标签');
        await tab(popup, 'folder/test.py').waitFor();
        assert.equal(await page.locator('.sc-wb-tab').count(), 3);
        await capture(popup, 'tab-window');
      } finally { if (!popup.isClosed()) await popup.close(); }
    });

    await t.test('英文及 200% 显示下菜单可滚动且关闭操作可用', async () => {
      await open(['a.ts', 'b.ts']);
      await page.evaluate(() => { window.test.locale(); document.body.style.zoom = '2'; });
      await tab(page, 'a.ts').click({ button: 'right' });
      const menuBox = page.locator('.sc-wb-file-menu');
      await menuBox.getByRole('menuitem', { name: 'Close saved tabs', exact: true }).waitFor();
      const bounds = await menuBox.boundingBox();
      assert.ok(bounds.y + bounds.height <= 900);
      await menuBox.getByRole('menuitem', { name: 'Move to trash', exact: true }).scrollIntoViewIfNeeded();
      await menuBox.getByRole('menuitem', { name: 'Close saved tabs', exact: true }).scrollIntoViewIfNeeded();
      await capture(page, 'tab-menu-english-zoom');
      await menuBox.getByRole('menuitem', { name: 'Close saved tabs', exact: true }).click();
      await page.locator('.sc-wb-tab').waitFor({ state: 'detached' });
    });
  });
} finally { await browser.close(); await windows.dispose(); await new Promise(resolve => server.close(resolve)); }
