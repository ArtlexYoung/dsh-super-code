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
const searchFixture = fixture.replace('function Button({children,...p})', `
const searchProject = api.searchProject, read = api.read;
let interruption, contextRead;
api.searchProject = async function* (input, signal) {
  const interrupt = input.locations && interruption;
  if (interrupt) interruption = null;
  for await (const event of searchProject(input, signal)) {
    yield event;
    if (interrupt && event.kind === 'matches') await interrupt.promise;
  }
};
api.read = async (path, signal) => {
  if (contextRead?.path === path) { const blocked = contextRead; contextRead = null; window.contextReadStarted = true; window.contextReadSignal = signal; await blocked.promise; }
  return read(path, signal);
};
window.holdSearch = () => { interruption = Promise.withResolvers(); return interruption.reject; };
window.holdContext = path => { window.contextReadStarted = false; contextRead = { path, ...Promise.withResolvers() }; return contextRead.reject; };
window.holdSearchResult = path => { window.holdContext(path); return contextRead.resolve; };
window.resultRenders = 0;
function Button({children,...p})`).replace("return <button type='button' {...p}>", "if (p.role === 'option' && p.title?.includes(':')) window.resultRenders++; return <button type='button' {...p}>");
const app = await build({ stdin: { contents: searchFixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text', '.woff2': 'dataurl' } });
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
  await test('全局查找和替换共享选项', { timeout: 60000 }, async t => {
    let page, errors;
    const search = target => target.locator('.sc-wb-locations');
    const replace = target => target.locator('.sc-wb-replace');
    const openReplace = async () => {
      await page.keyboard.press('Escape'); await page.locator('[data-toolbar-action=commandPalette]').click();
      await page.getByRole('combobox', { name: '快速导航', exact: true }).fill('>全局替换');
      await page.getByRole('option', { name: /全局替换/ }).click();
    };
    const expand = async target => { const detail = target.locator('.sc-wb-search-options details'); if (await detail.getAttribute('open') === null) await detail.locator('summary').click(); };
    t.beforeEach(async () => {
      page = await browser.newPage({ viewport: { width: 1280, height: 920 } }); errors = [];
      page.setDefaultTimeout(5000); page.on('pageerror', error => errors.push(error.stack || error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.test && !window.test.controller.snapshot().indexing);
      await page.evaluate(async () => {
        for (const path of ['src/main.ts', 'src/skip.test.ts', 'src/nested/other.ts', 'outside.ts']) window.test.external(path, 'Token12 token34 tokenLong');
        await window.test.controller.visit({ file: 'src/main.ts' });
      });
      await page.locator('[data-toolbar-action=project]').click();
    });
    t.afterEach(async () => { await page.evaluate(() => window.test?.dispose()); await page.close(); assert.deepEqual(errors, []); });

    await t.test('多处引用合并重叠行，磁盘变化后拒绝追加旧内容', async () => {
      const panel = search(page), input = panel.getByRole('combobox');
      await page.evaluate(() => {
        window.test.external('excerpts.ts', 'context before\nneedle_a\nshared\nneedle_b\ncontext after');
        window.draft = 'original';
        window.test.controller.browser = { appendDraft: value => { window.draft += '\n' + value; } };
      });
      await input.fill('needle_');
      await panel.getByRole('option').nth(1).waitFor();
      const collect = panel.getByRole('button',{name:/收集此处/});
      await collect.click(); await input.press('ArrowDown'); await collect.click();
      await panel.getByText('预览引用').click();
      const preview = await panel.locator('.sc-wb-excerpts').textContent();
      assert.equal(preview.split('shared').length, 2);
      assert.match(preview,/needle_a[\s\S]*needle_b/);
      await page.evaluate(() => window.test.external('excerpts.ts', 'changed'));
      await panel.getByText('加入对话草稿').click();
      await panel.getByText(/内容已变化/).waitFor();
      assert.equal(await page.evaluate(()=>window.draft),'original');
    });
    await t.test('编辑器光标更新时不重复渲染搜索结果', async t => {
      const panel = search(page);
      await page.evaluate(() => window.test.external('many.txt', 'value\n'.repeat(1200)));
      await panel.getByRole('combobox').fill('value');
      await panel.getByRole('listbox').and(panel.locator('[aria-busy="false"]')).waitFor();
      await panel.getByRole('option').first().waitFor();
      const evidence = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const { controller } = window.test, before = window.resultRenders;
        const editor = controller.view();
        const snapshots = [];
        const unsubscribe = controller.subscribe(() => snapshots.push(controller.snapshot().cursor.character));
        for (let head = 1; head <= 6; head++) {
          editor.dispatch({ selection: { anchor: head } });
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        unsubscribe();
        return { snapshots, extraRows: window.resultRenders - before };
      });
      assert.ok(new Set(evidence.snapshots).size >= 3, JSON.stringify(evidence));
      assert.equal(evidence.extraRows, 0, JSON.stringify(evidence));
      t.diagnostic(JSON.stringify(evidence));
    });

    await t.test('全局搜索中断时保留部分结果，原地重试后恢复', async () => {
      const panel = search(page), input = panel.getByRole('combobox'), rows = panel.getByRole('option');
      await page.evaluate(() => { window.rejectSearch = window.holdSearch(); });
      await input.fill('value');
      await rows.first().waitFor();
      const count = await rows.first().getAttribute('aria-setsize');
      await page.evaluate(() => window.rejectSearch(new Error('WORKBENCH_REMOTE')));
      await panel.getByRole('alert').waitFor();
      assert.equal(await rows.first().getAttribute('aria-setsize', { timeout: 2000 }), count);
      await panel.getByRole('button', { name: '重试', exact: true }).click();
      assert.equal(await input.inputValue(), 'value');
      assert.equal(await input.evaluate(node => node === document.activeElement), true);
      await panel.getByRole('listbox').and(panel.locator('[aria-busy="false"]')).waitFor();
      assert.ok(Number(await rows.first().getAttribute('aria-setsize')) > Number(count));
    });

    await t.test('上下文读取失败可重试，点击搜索结果时就地显示正在跳转', async () => {
      const panel = search(page), input = panel.getByRole('combobox');
      await input.fill('token34');
      await panel.getByRole('option').filter({ hasText: 'outside.ts' }).waitFor();
      await page.evaluate(() => { window.rejectRead = window.holdContext('outside.ts'); });
      await panel.getByRole('listbox').press('End');
      await panel.getByRole('button', { name: '上下文', exact: true }).click();
      const context = panel.getByRole('region', { name: '上下文' });
      await context.getByRole('status').filter({ hasText: '正在读取' }).waitFor();
      await page.waitForFunction(() => window.contextReadStarted);
      await page.evaluate(() => window.rejectRead(new Error('WORKBENCH_REMOTE')));
      await context.getByRole('alert').waitFor();
      await capture(page, 'search-context-retry');
      await context.getByRole('button', { name: '重试', exact: true }).click({ timeout: 2000 });
      await context.locator('pre mark').getByText('token34').waitFor();
      const row = panel.getByRole('option', { selected: true });
      await page.evaluate(() => { window.rejectRead = window.holdContext('outside.ts'); });
      await row.click();
      await panel.getByRole('status').filter({ hasText: '正在打开 outside.ts' }).waitFor();
      await capture(page, 'search-result-opening');
      await page.waitForFunction(() => window.contextReadStarted);
      await page.evaluate(() => window.rejectRead(new Error('WORKBENCH_REMOTE')));
      await panel.getByRole('alert').waitFor();
      await row.click();
      await page.waitForFunction(() => window.test.controller.snapshot().file === 'outside.ts');
      await panel.getByRole('alert').waitFor({ state: 'detached' });
    });

    await t.test('输入新的搜索关键词会取消尚未完成的文件跳转', async () => {
      const panel = search(page), input = panel.getByRole('combobox');
      await input.fill('token34');
      const row = panel.getByRole('option').filter({ hasText: 'outside.ts' });
      await row.waitFor();
      await page.evaluate(() => { window.releaseResult = window.holdSearchResult('outside.ts'); });
      await row.click();
      await page.waitForFunction(() => window.contextReadStarted);
      await input.fill('no result');
      await page.waitForFunction(() => window.contextReadSignal?.aborted);
      await page.evaluate(() => window.releaseResult());
      assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'src/main.ts');
      await panel.getByRole('status').filter({ hasText: '正在打开' }).waitFor({ state: 'detached' });
    });

    await t.test('1201 处命中可定位并查看上下文，独立搜索支持按文件折叠', async () => {
      await page.evaluate(() => {
        window.test.external('many.txt', Array.from({ length: 1200 }, (_, i) => `row ${i} amber`).join('\n'));
        window.test.external('last.txt', 'before line\n' + 'x'.repeat(420) + 'amber\nafter line');
      });
      const panel = search(page), results = panel.getByRole('listbox');
      await panel.getByRole('combobox').fill('amber');
      const sidebar = page.locator('.sc-wb-search-sidebar');
      const inSidebar = await sidebar.isVisible();
      if (inSidebar) {
        await results.getByRole('option', { selected: true }).filter({ hasText: 'many.txt' }).waitFor();
        assert.equal(await results.getByRole('option').first().getAttribute('aria-setsize'), '1201');
        assert.ok(await results.getByRole('option').count() < 100);
        await results.press('End');
      }
      if (!inSidebar) await panel.getByRole('button', { name: '折叠 many.txt', exact: true }).click();
      await results.getByRole('option', { selected: true }).filter({ hasText: 'last.txt' }).waitFor();
      assert.equal(await results.getByRole('option', { selected: true }).locator('mark').innerText(), 'amber');
      await panel.getByRole('button', { name: '上下文', exact: true }).click();
      const context = panel.getByRole('region', { name: '上下文' });
      await context.getByText('after line', { exact: true }).waitFor();
      assert.match(await context.innerText(), /before line/);
      if (!inSidebar) await page.getByRole('button', { name: '与编辑器并排' }).click();
      await results.getByRole('option', { selected: true }).click();
      await page.waitForFunction(() => window.test.controller.snapshot().file === 'last.txt');
      const tool = await (inSidebar ? sidebar : page.locator('.sc-wb-dialog[data-mode=docked]')).boundingBox();
      const code = await page.locator('.sc-wb-editor-group:visible .cm-editor').boundingBox();
      assert.ok(tool.x + tool.width <= code.x + 1);
      await page.locator('.sc-wb-editor-group:visible .cm-content').click();
      assert.equal(await panel.isVisible(), true);
      if (inSidebar) {
        const opened = page.waitForEvent('popup');
        await sidebar.getByRole('button', { name: '独立窗口', exact: true }).click();
        const peer = await opened;
        try {
          await search(peer).getByRole('button', { name: '折叠 many.txt', exact: true }).click();
          await search(peer).getByRole('option', { selected: true }).filter({ hasText: 'last.txt' }).waitFor();
        } finally { await peer.close(); }
      }
      if (!inSidebar) await panel.getByRole('button', { name: 'many.txt (1200)', exact: true }).click();
      await results.focus(); await results.press('End');
      await results.locator('[aria-selected=true][aria-posinset="1201"]').waitFor();
      assert.ok(await results.getByRole('option').count() < 40);
      await capture(page, 'search-beside-editor');
      if (!inSidebar) await page.getByRole('button', { name: '恢复浮动窗口' }).click();
      assert.equal(await panel.getByRole('combobox').inputValue(), 'amber');
    });
    await t.test('目录范围、大小写和正则全词一致传给替换，预览与写入使用相同捕获组', async () => {
      await search(page).getByRole('combobox', { name: '全局搜索', exact: true }).fill('token(\\d+)');
      await search(page).getByRole('checkbox', { name: '正则表达式', exact: true }).check();
      await search(page).getByRole('checkbox', { name: '全词匹配', exact: true }).check();
      await expand(search(page));
      await search(page).getByRole('button', { name: '当前文件目录', exact: true }).click();
      await search(page).getByRole('textbox', { name: '包含文件', exact: true }).fill('*.ts');
      await search(page).getByRole('textbox', { name: '排除文件', exact: true }).fill('*.test.ts');
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-locations [role=option]').length === 4);
      await search(page).getByRole('checkbox', { name: '区分大小写', exact: true }).check();
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-locations [role=option]').length === 2);
      await capture(page, 'search-options-light');
      await page.evaluate(() => window.test.theme('idea', true)); await capture(page, 'search-options-dark');
      await openReplace();
      await replace(page).waitFor();
      assert.equal(await replace(page).getByRole('textbox', { name: '查找文本', exact: true }).inputValue(), 'token(\\d+)');
      assert.equal(await replace(page).getByRole('checkbox', { name: '区分大小写', exact: true }).isChecked(), true);
      await replace(page).getByRole('textbox', { name: '替换为', exact: true }).fill('item$1');
      await replace(page).getByRole('button', { name: '预览匹配', exact: true }).click();
      await replace(page).getByRole('button', { name: '查看 src/main.ts 的替换预览', exact: true }).click();
      await replace(page).getByRole('textbox', { name: '修改后 src/main.ts', exact: true }).waitFor();
      await capture(page, 'search-regex-replacement');
      await replace(page).getByRole('button', { name: '替换 2 个文件', exact: true }).click();
      await page.waitForFunction(() => window.test.texts['src/main.ts'] === 'Token12 item34 tokenLong');
      assert.equal(await page.evaluate(() => window.test.texts['src/skip.test.ts']), 'Token12 token34 tokenLong');
      assert.equal(await page.evaluate(() => window.test.texts['outside.ts']), 'Token12 token34 tokenLong');
    });

    await t.test('无效正则显示错误，改正后恢复；新范围立即清除旧结果', async () => {
      await search(page).getByRole('checkbox', { name: '正则表达式', exact: true }).check();
      await search(page).getByRole('combobox', { name: '全局搜索', exact: true }).fill('[');
      await search(page).getByRole('alert').filter({ hasText: '正则表达式无效' }).waitFor();
      await search(page).getByRole('combobox', { name: '全局搜索', exact: true }).fill('Token12');
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-locations [role=option]').length === 4);
      await expand(search(page)); await search(page).getByRole('textbox', { name: '目录', exact: true }).fill('missing');
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-locations [role=option]').length === 0);
      assert.equal(await search(page).getByRole('alert').count(), 0);
    });

    await t.test('搜索可停止并保留已收到的匹配，迟到结果不会混入重试', async () => {
      await page.evaluate(() => {
        const controller = window.test.controller, original = controller.searchProject;
        controller.searchProject = async function* (query, signal) {
          controller.searchProject = original;
          for await (const event of original(query, signal)) {
            yield event;
            if (event.kind !== 'matches') continue;
            await new Promise(resolve => { window.test.releaseSearch = resolve; });
            throw new Error('late failure');
          }
        };
      });
      const panel = search(page), query = panel.getByRole('combobox', { name: '全局搜索', exact: true });
      await query.fill('Token12');
      await panel.getByRole('option').first().waitFor();
      await panel.getByRole('button', { name: '停止', exact: true }).click();
      await panel.getByRole('status').filter({ hasText: '搜索已停止' }).waitFor();
      assert.ok(await panel.getByRole('option').count() > 0);
      assert.equal(await query.evaluate(element => element === document.activeElement), true);
      await capture(page, 'search-stopped');
      await panel.getByRole('button', { name: '重试', exact: true }).click();
      await page.evaluate(() => window.test.releaseSearch());
      await page.waitForFunction(() => document.querySelectorAll('.sc-wb-locations [role=option]').length === 4);
      assert.equal(await panel.getByRole('alert').count(), 0);
    });

    await t.test('英文和两倍显示下范围控件可操作，收起范围可继续阅读结果', async () => {
      await page.evaluate(() => { window.test.locale(); document.body.style.zoom = '2'; });
      await search(page).getByRole('combobox', { name: 'Project search', exact: true }).fill('Token12');
      await expand(search(page));
      await search(page).getByRole('textbox', { name: 'Include files', exact: true }).fill('*.ts');
      await search(page).getByRole('textbox', { name: 'Directory', exact: true }).fill('src/nested');
      await capture(page, 'search-options-english-zoom');
      await search(page).locator('summary').click();
      await search(page).getByRole('option').first().waitFor();
      assert.equal(await search(page).getByRole('option').count(), 1);
      await capture(page, 'search-options-english-collapsed');
    });

    await t.test('独立工具窗更新范围同步原页面并废弃过期替换预览', async () => {
      await openReplace();
      await replace(page).getByRole('textbox', { name: '查找文本', exact: true }).fill('Token12');
      await replace(page).getByRole('textbox', { name: '替换为', exact: true }).fill('new');
      await replace(page).getByRole('button', { name: '预览匹配', exact: true }).click();
      await replace(page).getByRole('button', { name: '替换 4 个文件', exact: true }).waitFor();
      const opened = page.waitForEvent('popup'); await page.locator('.sc-wb-dialog-heading, .sc-wb-search-sidebar .sc-wb-view-heading').getByRole('button', { name: '独立窗口', exact: true }).click(); const popup = await opened;
      popup.on('pageerror', error => errors.push(error.message));
      try {
        await replace(popup).waitFor(); await expand(replace(popup));
        await replace(popup).getByRole('textbox', { name: '目录', exact: true }).fill('src/nested');
        await page.waitForFunction(() => window.test.controller.snapshot().searchQuery.directory === 'src/nested');
        assert.equal(await replace(popup).locator('.sc-wb-replace-row').count(), 0);
        await replace(popup).getByRole('button', { name: '预览匹配', exact: true }).click();
        await replace(popup).getByRole('button', { name: '替换 1 个文件', exact: true }).click();
        await page.waitForFunction(() => window.test.texts['src/nested/other.ts'].startsWith('new'));
        assert.equal(await page.evaluate(() => window.test.texts['src/main.ts']), 'Token12 token34 tokenLong');
        await capture(popup, 'search-options-window');
      } finally { if (!popup.isClosed()) await popup.close(); }
    });
  });
} finally { await browser.close(); await windows.dispose(); await new Promise(resolve => server.close(resolve)); }
