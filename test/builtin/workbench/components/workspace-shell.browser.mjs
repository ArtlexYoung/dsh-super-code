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
  await test('三套工作台主题分别展示搜索、快速导航、设置与 Git 改动', { timeout: 40000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const toolbar = id => page.locator(`[data-toolbar-action=${id}]`);
    const left = page.locator('.sc-wb-tools-left nav');
    const search = () => page.getByRole('combobox', { name: '全局搜索', exact: true });
    const dialog = page.locator('.sc-wb-dialog');
    const switchTheme = async (theme, dark = false) => {
      await page.evaluate(([theme, dark]) => window.test.theme(theme, dark), [theme, dark]);
      await page.locator(`.sc-wb-main[data-palette=${theme}]`).waitFor();
    };
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/?themeComparison`);
      await page.waitForFunction(() => window.test);
      await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      await page.locator('.cm-editor').waitFor();
      for (const [theme, edge] of [['idea', 'bottom'], ['idea-new', 'bottom'], ['vscode', 'top']]) {
        await switchTheme(theme);
        const geometry = await page.locator('.sc-wb-body').evaluate(node => ({
          padding: getComputedStyle(node).padding,
          gradient: getComputedStyle(node.closest('.sc-wb-main'), '::before').backgroundImage,
          radius: getComputedStyle(node.querySelector('.sc-wb-code')).borderRadius,
          mark: getComputedStyle(node.querySelector('.sc-wb-tab[data-active=true]'), '::before').top,
        }));
        assert.equal(geometry.padding, theme === 'idea-new' ? '4px' : '0px', theme);
        assert.equal(geometry.radius === '0px', theme !== 'idea-new', theme);
        assert.equal(geometry.gradient.includes('gradient('), theme === 'idea-new', theme);
        assert.equal(geometry.mark === '0px', edge === 'top', theme);
        await capture(page, `theme-${theme}-light`);
        await switchTheme(theme, true);
        assert.equal(await page.locator('.sc-wb-main').evaluate(node => getComputedStyle(node, '::before').backgroundImage.includes('gradient(')), theme === 'idea-new', theme);
        await capture(page, `theme-${theme}-dark`);
        await switchTheme(theme);
      }
      await t.test('实时切换主题保留文件、查询和对话宽度，搜索换到对应位置', async () => {
        await switchTheme('idea');
        await toolbar('project').click();
        await dialog.locator('[role=combobox]').fill('Another add');
        const pane = page.locator('.sc-wb-right');
        const conversation = page.locator('.sc-wb-conversation');
        await conversation.waitFor();
        const originalWidth = (await pane.boundingBox()).width;
        for (const theme of ['idea-new', 'vscode', 'idea']) {
          await switchTheme(theme);
          const searchPanel = theme === 'vscode' ? page.locator('.sc-wb-search-sidebar') : dialog;
          assert.equal(await searchPanel.locator('[role=combobox]').inputValue(), 'Another add');
          assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
          assert.equal(await conversation.isVisible(), true);
          assert.ok(Math.abs((await pane.boundingBox()).width - originalWidth) <= 1);
          const log = await conversation.locator('.dsh-super-code-detail-log').evaluate(node => [node.clientWidth, node.scrollWidth]);
          assert.ok(log[1] <= log[0] + 1, `${theme}: ${log}`);
          assert.equal(await toolbar('project').getAttribute('aria-haspopup'), theme === 'vscode' ? null : 'dialog');
        }
        await toolbar('project').click();
      });
      await t.test('经典 IDEA 在侧栏收起和展开时都保留分隔线', async () => {
        const sidebar = page.locator('.sc-wb-side-rail-right');
        for (const dark of [false, true]) {
          await switchTheme('idea', dark);
          for (const open of [true, false]) {
            const toggle = sidebar.getByRole('button', { name: '对话', exact: true });
            if ((await toggle.getAttribute('aria-pressed')) !== String(open)) await toggle.click();
            const dividers = await page.locator('.sc-wb-body').evaluate(body => ({
              rails: [...body.querySelectorAll('.sc-wb-side-rail')].map(rail => getComputedStyle(rail).boxShadow),
              splitters: [...body.querySelectorAll(':scope>.sc-wb-splitter')].map(splitter => {
                const css = getComputedStyle(splitter);
                return [css.borderInlineStartWidth, css.borderInlineStartColor, css.getPropertyValue('--wb-line').trim()];
              }),
            }));
            assert.match(dividers.rails[0], /-1px 0px 0px 0px inset/);
            assert.match(dividers.rails[1], / 1px 0px 0px 0px inset/);
            assert.equal(dividers.splitters.length, open ? 2 : 1);
            for (const [width, color, token] of dividers.splitters) {
              assert.equal(width, '1px');
              assert.notEqual(color, 'rgba(0, 0, 0, 0)', token);
            }
            await capture(page, `theme-idea-dividers-${dark ? 'dark' : 'light'}-${open ? 'open' : 'closed'}`);
          }
        }
        await sidebar.getByRole('button', { name: '对话', exact: true }).click();
        await switchTheme('vscode');
      });
      await t.test('VS Code 将文件结构放在资源管理器里', async () => {
        const outline = page.locator('.sc-wb-explorer-outline');
        assert.equal(await left.getByRole('button', { name: '文件结构', exact: true }).count(), 0);
        const toggle = outline.getByRole('button', { name: '文件结构', exact: true });
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      });
      await t.test('VS Code 侧栏搜索、替换和结果跳转', async () => {
        await left.getByRole('button', { name: '全局搜索', exact: true }).click();
        const side = page.locator('.sc-wb-search-sidebar');
        await side.waitFor();
        assert.equal(await search().evaluate(node => document.activeElement === node), true);
        await search().fill('Another add');
        await side.getByRole('option').first().click();
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'b.ts');
        assert.equal(await side.isVisible(), true);
        assert.equal(await dialog.count(), 0);
        await capture(page, 'theme-vscode-search');
        await side.getByRole('button', { name: '全局替换', exact: true }).click();
        assert.equal(await side.getByRole('textbox', { name: '查找文本', exact: true }).inputValue(), 'Another add');
        await side.getByRole('textbox', { name: '替换为', exact: true }).fill('An example');
        await side.locator('button[type=submit]').click();
        await side.locator('.sc-wb-replace-row').waitFor();
        await capture(page, 'theme-vscode-replace');
        await side.getByRole('button', { name: '关闭', exact: true }).click();
      });
      await t.test('VS Code 快速输入在顶部，文件与命令可从键盘使用', async () => {
        await toolbar('navigateFiles').click();
        const quick = dialog.locator('[aria-label="快速导航"][role=combobox]');
        await quick.waitFor();
        assert.equal(await quick.evaluate(node => document.activeElement === node), true);
        assert.ok((await dialog.boundingBox()).y < 24);
        assert.equal(await dialog.locator('header button').count(), 1);
        await quick.fill('a.ts');
        await dialog.getByRole('option').filter({ hasText: 'a.ts' }).first().waitFor();
        await capture(page, 'theme-vscode-quick-input');
        await quick.press('Enter');
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'a.ts');
        await dialog.waitFor({ state: 'hidden' });
        await toolbar('navigateFiles').click();
        await quick.fill('>save');
        await dialog.getByRole('option').first().waitFor();
        await quick.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
      });
      await t.test('VS Code 用左侧查看 Git 变更，设置与差异使用编辑区标签', async () => {
        await left.getByRole('button', { name: '修改文件', exact: true }).click();
        await page.locator('.sc-wb-source-control .sc-wb-change').click();
        await page.locator('.sc-wb-diff-editor').getByText('return value + 1;', { exact: false }).first().waitFor();
        assert.equal(await dialog.count(), 0);
        assert.equal(await page.locator('.sc-wb-tool-tab [aria-current=page]').innerText(), 'a.ts');
        await capture(page, 'theme-vscode-source-control');
        for (const theme of ['idea', 'idea-new', 'vscode']) {
          await switchTheme(theme);
          const changes = theme === 'vscode' ? left : page.locator('.sc-wb-side-rail-right');
          assert.equal(await changes.getByRole('button', { name: '修改文件', exact: true }).getAttribute('aria-pressed'), 'true');
          const diff = theme === 'vscode' ? page.locator('.sc-wb-diff-editor') : dialog;
          await diff.getByText('return value + 1;', { exact: false }).first().waitFor();
        }
        await toolbar('settings').click();
        const tab = page.locator('.sc-wb-tool-tab');
        const settings = page.locator('.sc-wb-settings-editor');
        const theme = settings.getByRole('combobox', { name: '工作台主题', exact: true });
        await theme.waitFor();
        assert.match(await tab.innerText(), /编辑器设置/);
        assert.equal(await dialog.count(), 0);
        assert.deepEqual(await theme.locator('option').allTextContents(), ['IntelliJ IDEA New', 'IntelliJ IDEA', 'VS Code']);
        await capture(page, 'theme-vscode-settings');
        await page.locator('[data-file-tab="a.ts"]>button').first().click();
        await settings.waitFor({ state: 'hidden' });
        await toolbar('settings').click();
        await theme.selectOption('idea');
        await dialog.waitFor();
        assert.equal(await dialog.getAttribute('data-palette'), 'idea');
        await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      });
      await t.test('两套 IDEA 保留项目搜索浮窗和并排结果', async () => {
        for (const theme of ['idea', 'idea-new']) {
          await switchTheme(theme);
          await toolbar('project').click();
          await dialog.waitFor();
          assert.equal(await dialog.getAttribute('data-palette'), theme);
          assert.equal(await left.getByRole('button', { name: '全局搜索', exact: true }).count(), 0);
          await search().fill('add');
          await dialog.locator('.sc-wb-result-files').waitFor();
          assert.ok((await dialog.boundingBox()).y > 24);
          await capture(page, `theme-${theme}-search`);
          await search().press('Escape');
          await dialog.waitFor({ state: 'hidden' });
        }
      });
      await t.test('窄屏搜索结果打开文件后返回编辑区', async () => {
        await switchTheme('vscode');
        await page.setViewportSize({ width: 450, height: 760 });
        await page.locator('.sc-wb-body[data-compact-view]').waitFor();
        await left.getByRole('button', { name: '全局搜索', exact: true }).click();
        await search().fill('Another add');
        await page.locator('.sc-wb-search-sidebar').getByRole('option').filter({ hasText: 'Another add' }).click();
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'b.ts');
        await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'b.ts');
      });
    } finally {
      await page.close();
      assert.deepEqual(errors, []);
    }
  });

  await test('IDEA New 从设置开启顶部工具栏自动收起', { timeout: 25000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const address = `http://127.0.0.1:${server.address().port}/`;
    const toolbar = page.locator('.sc-wb-toolbar');
    const toggle = page.locator('.sc-wb-toolbar-toggle');
    const settings = page.locator('.sc-wb-dialog');
    const preference = settings.getByRole('checkbox', { name: '自动收起顶部工具栏', exact: true });
    const workArea = page.locator('.sc-wb-body');
    const area = page.locator('.sc-wb-toolbar-area');
    const reveal = page.locator('.sc-wb-toolbar-reveal');
    const shot = async name => {
      if (!evidence) return;
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: join(evidence, `${name}.png`) });
    };
    const settle = () => reveal.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    const editorTop = () => workArea.evaluate(node => node.getBoundingClientRect().top);
    try {
      await page.goto(address);
      await workArea.waitFor();
      await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      await page.evaluate(() => window.test.theme('idea', false));
      await page.locator('[data-toolbar-action=settings]').click();
      await settings.waitFor();
      assert.equal(await preference.count(), 0);
      const theme = settings.getByRole('combobox', { name: '工作台主题', exact: true });
      await theme.selectOption('idea-new');
      await preference.waitFor();
      assert.equal(await preference.isChecked(), false);
      await settings.getByRole('searchbox').fill('自动收起');
      await preference.check();
      const delay = settings.getByRole('combobox', { name: '顶部工具栏防误触时间' });
      assert.equal(await delay.inputValue(), '500');
      await delay.selectOption('1000');
      await capture(page, 'toolbar-autohide-setting');
      await settings.getByRole('button', { name: '关闭', exact: true }).click();
      await settings.waitFor({ state: 'hidden' });
      await page.mouse.move(450, 350);
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await toolbar.evaluate(node => node.inert), true);
      const collapsedTop = await editorTop();
      const topEdge = await area.evaluate(node => {
        const { x, top, height } = node.getBoundingClientRect();
        return { x, top, height };
      });
      assert.equal(topEdge.height, 0, '收起时浮动按钮不占行高');
      assert.equal(collapsedTop, topEdge.top, '工作区紧贴浮动按钮所在的顶部');
      assert.equal(collapsedTop, await workArea.evaluate(node => node.closest('.sc-wb-main').getBoundingClientRect().top));
      assert.ok(await toggle.isVisible());
      await shot('toolbar-autohide-collapsed');
      await page.mouse.move(topEdge.x + 80, topEdge.top + 7);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', '离顶边七像素时不展开');
      await toggle.hover();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', '经过按钮中间不触发自动展开');
      await page.mouse.move(topEdge.x + 80, topEdge.top + 5);
      await page.waitForTimeout(600);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', '短暂停留不会展开');
      await page.mouse.move(topEdge.x + 80, topEdge.top + 25);
      await page.waitForTimeout(450);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', '移出后取消本次展开');
      await page.mouse.move(topEdge.x + 80, topEdge.top + 5);
      await page.waitForFunction(() => document.querySelector('.sc-wb-toolbar-area')?.dataset.expanded === 'true', undefined, { polling: 'raf' });
      const inMotion = await reveal.evaluate(node => {
        const animation = node.getAnimations().find(item => item.transitionProperty === 'grid-template-rows');
        if (!animation) return null;
        animation.currentTime = animation.effect.getTiming().duration / 3;
        return document.querySelector('.sc-wb-body').getBoundingClientRect().top;
      });
      await settle();
      const expandedTop = await editorTop();
      assert.ok(expandedTop >= collapsedTop + 40, '展开工具栏应把工作区向下推');
      assert.ok(inMotion > collapsedTop && inMotion < expandedTop, '展开途中工作区应位于收起和展开位置之间');
      assert.equal(await toolbar.evaluate(node => node.inert), false);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      const reads = await area.evaluate(node => {
        const toolbar = node.querySelector('.sc-wb-toolbar');
        const measureArea = node.getBoundingClientRect.bind(node), measureToolbar = toolbar.getBoundingClientRect.bind(toolbar);
        const { left, top } = measureArea();
        const calls = { area: 0, toolbar: 0 };
        node.getBoundingClientRect = () => { calls.area++; return measureArea(); };
        toolbar.getBoundingClientRect = () => { calls.toolbar++; return measureToolbar(); };
        try {
          for (let i = 0; i < 24; i++) window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: left + 80 + i, clientY: top + 5 }));
          return calls;
        } finally {
          delete node.getBoundingClientRect;
          delete toolbar.getBoundingClientRect;
        }
      });
      assert.deepEqual(reads, { area: 1, toolbar: 1 });
      await shot('toolbar-autohide-hover');
      await page.mouse.move(topEdge.x + 80, expandedTop + 15);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '离开工具栏十五像素时保持展开');
      assert.ok(await workArea.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), { x: topEdge.x + 80, y: expandedTop + 15 }), '缓冲区内仍可操作工作区');
      await page.mouse.move(topEdge.x + 80, expandedTop + 17);
      await page.waitForTimeout(600);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '短暂移出不会收起');
      await page.mouse.move(topEdge.x + 80, expandedTop + 12);
      await page.waitForTimeout(450);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '移回缓冲区会取消本次收起');
      await page.mouse.move(topEdge.x + 80, expandedTop + 17);
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await editorTop(), collapsedTop);
      await page.mouse.move(topEdge.x + 80, topEdge.top + 5);
      await toolbar.waitFor();
      await page.locator('[data-toolbar-action=settings]').click();
      await settings.waitFor();
      await settings.getByRole('button', { name: '关闭', exact: true }).click();
      await page.mouse.move(450, 350);
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await editorTop(), collapsedTop);
      await toggle.click();
      await page.mouse.move(580, 390);
      await settle();
      assert.equal(await editorTop(), expandedTop);
      await toggle.click();
      await page.mouse.move(580, 390);
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await editorTop(), collapsedTop);
      await toggle.focus();
      await toggle.press('Enter');
      await page.mouse.move(580, 390);
      await settle();
      assert.equal(await toolbar.isVisible(), true);
      assert.equal(await editorTop(), expandedTop);
      await shot('toolbar-autohide-pinned');
      await toggle.press('Enter');
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await editorTop(), collapsedTop);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

      for (const palette of ['idea', 'vscode', 'idea-new']) {
        await page.evaluate(theme => window.test.theme(theme, false), palette);
        await page.locator(`.sc-wb-main[data-palette=${palette}]`).waitFor();
        assert.equal(await toggle.count(), palette === 'idea-new' ? 1 : 0);
        await toolbar.waitFor({ state: palette === 'idea-new' ? 'hidden' : 'visible' });
      }
      await page.mouse.move(450, 350);
      await page.reload();
      await toggle.waitFor();
      await toolbar.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.test.controller.snapshot().preferences.autoHideToolbar), true);

      assert.equal(await page.evaluate(() => window.test.controller.snapshot().preferences.toolbarHoverDelay), 1000);

      const touch = await browser.newPage({ viewport: { width: 430, height: 760 }, hasTouch: true, reducedMotion: 'reduce' });
      try {
        const saved = await page.evaluate(() => localStorage.getItem('dsh-super-code-workbench'));
        await touch.addInitScript(value => localStorage.setItem('dsh-super-code-workbench', value), saved);
        await touch.goto(address);
        const touchArea = touch.locator('.sc-wb-body');
        await touchArea.waitFor();
        const initialTop = (await touchArea.boundingBox()).y;
        assert.equal(await touch.locator('.sc-wb-toolbar-area').evaluate(node => node.getBoundingClientRect().height), 0);
        await touch.getByRole('button', { name: '展开并固定工具栏', exact: true }).tap();
        assert.ok((await touchArea.boundingBox()).y > initialTop);
        assert.equal(await touch.locator('.sc-wb-toolbar-reveal').evaluate(node => getComputedStyle(node).transitionDuration), '0s');
        await touch.locator('[data-toolbar-action=settings]').tap();
        const row = touch.locator('[data-setting=autoHideToolbar]');
        await row.getByRole('button', { name: '恢复默认：自动收起顶部工具栏', exact: true }).tap();
        assert.equal(await row.getByRole('checkbox').isChecked(), false);
        assert.equal(await touch.locator('.sc-wb-toolbar-toggle').count(), 0);
      } finally { await touch.close(); }
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });

  await test('IDEA New 极光贯穿工作台，空编辑区和提示卡没有描边', { timeout: 20000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    const workspace = page.locator('.sc-wb-main');
    const card = page.locator('.sc-wb-start-content');
    const editorFrame = page.locator('.sc-wb-code');
    const frame = element => element.evaluate(node => {
      const { borderTopColor, boxShadow } = getComputedStyle(node);
      return { borderTopColor, boxShadow };
    });
    const checkEdgeless = async () => {
      for (const element of [editorFrame, card]) {
        assert.deepEqual(await frame(element), { borderTopColor: 'rgba(0, 0, 0, 0)', boxShadow: 'none' });
      }
      assert.deepEqual(await card.evaluate(node => {
        const { borderTopWidth, backgroundImage, boxShadow } = getComputedStyle(node, '::after');
        return { borderTopWidth, backgroundImage, boxShadow };
      }), { borderTopWidth: '0px', backgroundImage: 'none', boxShadow: 'none' });
    };
    const sample = time => workspace.evaluate(async (node, time) => {
      const styles = getComputedStyle(node, '::before');
      for (const animation of node.getAnimations({ subtree: true }).filter(item => item.animationName?.startsWith('sc-wb-aurora-'))) {
        animation.pause();
        animation.currentTime = time;
      }
      await new Promise(requestAnimationFrame);
      return { name: styles.animationName, transform: styles.transform, palette: styles.getPropertyValue('--wb-aurora-teal').trim() };
    }, time);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await card.waitFor();
      await page.evaluate(() => window.test.theme('idea', false));
      await page.locator('.sc-wb-main[data-palette=idea]').waitFor();
      assert.equal((await sample(0)).name, 'none');
      await page.evaluate(() => window.test.theme('idea-new', false));
      await page.locator('.sc-wb-main[data-palette=idea-new]').waitFor();
      const start = await sample(0), later = await sample(6500);
      assert.equal(start.name, 'sc-wb-aurora-drift');
      assert.notEqual(start.transform, later.transform);
      assert.equal(await card.evaluate(node => getComputedStyle(node, '::before').animationName), 'sc-wb-aurora-glow');
      await checkEdgeless();
      if (evidence) {
        await mkdir(evidence, { recursive: true });
        await page.screenshot({ path: join(evidence, 'welcome-aurora-light.png') });
        await sample(0);
        await page.screenshot({ path: join(evidence, 'welcome-aurora-light-start.png') });
      }
      await page.evaluate(() => window.test.theme('idea-new', true));
      assert.notEqual((await sample(4800)).palette, start.palette);
      await checkEdgeless();
      if (evidence) await page.screenshot({ path: join(evidence, 'welcome-aurora-dark.png') });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal((await sample(0)).name, 'none');
      assert.equal(await card.evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      await page.locator('.cm-editor').waitFor();
      assert.notEqual((await frame(editorFrame)).borderTopColor, 'rgba(0, 0, 0, 0)');
      assert.equal(await card.count(), 0);
      const fileStart = await sample(0), fileLater = await sample(6500);
      assert.equal(fileStart.name, 'sc-wb-aurora-drift');
      assert.notEqual(fileStart.transform, fileLater.transform);
      if (evidence) await page.screenshot({ path: join(evidence, 'editor-aurora-dark.png') });
      await page.evaluate(() => window.test.theme('idea-new', false));
      await sample(6500);
      if (evidence) await page.screenshot({ path: join(evidence, 'editor-aurora-light.png') });
      await page.evaluate(() => window.test.theme('vscode', false));
      await page.locator('.sc-wb-main[data-palette=vscode]').waitFor();
      assert.equal((await sample(0)).name, 'none');
    } finally { await page.close(); }
  });

  await test('IDEA New 极光在离屏及窗口隐藏时停在原位置，返回继续', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    const getAurora = () => page.evaluate(() => document.getAnimations().filter(animation => animation.animationName?.startsWith('sc-wb-aurora-'))
      .map(animation => [animation.animationName, animation.playState, animation.currentTime]).sort());
    const waitForState = state => page.waitForFunction(state => {
      const animations = document.getAnimations().filter(animation => animation.animationName?.startsWith('sc-wb-aurora-'));
      return animations.length === 2 && animations.every(animation => animation.playState === state);
    }, state, { timeout: 1200 });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('.sc-wb-start-content').waitFor();
      await page.evaluate(() => window.test.theme('idea-new', false));
      await waitForState('running');
      await page.locator('#root').evaluate(node => { node.style.transform = 'translateY(200vh)'; });
      await waitForState('paused');
      const paused = await getAurora();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.deepEqual(await getAurora(), paused);
      await page.locator('#root').evaluate(node => { node.style.transform = ''; });
      await waitForState('running');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await waitForState('paused');
      await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await waitForState('running');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.deepEqual(await getAurora(), []);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await waitForState('running');
    } finally { await page.close(); }
  });

  await test('后台打开文件时不播放编辑区淡入，返回后可正常切换', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    const editor = page.locator('.sc-wb-editor-area');
    const visit = file => page.evaluate(file => window.test.controller.visit({ file }), file);
    const visibility = hidden => page.evaluate(hidden => {
      if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      if (!hidden) delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    const fadeCount = () => editor.evaluate(node => node.getAnimations().filter(animation => !animation.animationName && !animation.transitionProperty).length);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await editor.evaluate(node => node.style.setProperty('--sc-duration-content', '10000ms'));
      await visit('a.ts');
      await page.locator('.sc-wb-tab[data-file-tab="a.ts"][data-active=true]').waitFor();
      assert.equal(await fadeCount(), 1);
      await visibility(true);
      assert.equal(await fadeCount(), 0);
      await visit('b.ts');
      await page.locator('.sc-wb-tab[data-file-tab="b.ts"][data-active=true]').waitFor();
      assert.equal(await fadeCount(), 0);
      await visibility(false);
      assert.equal(await fadeCount(), 0);
      await visit('a.ts');
      await page.locator('.sc-wb-tab[data-file-tab="a.ts"][data-active=true]').waitFor();
      assert.equal(await fadeCount(), 1);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => !document.querySelector('.sc-wb-editor-area').getAnimations().length);
      await visit('b.ts');
      await page.locator('.sc-wb-tab[data-file-tab="b.ts"][data-active=true]').waitFor();
      assert.equal(await fadeCount(), 0);
    } finally { await page.close(); }
  });

  await test('快速拖动侧栏时每帧最多更新一次，松手保存最后位置', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const splitter = page.locator('.sc-wb-splitter-explorer');
      await splitter.waitFor();
      await splitter.evaluate(node => node.addEventListener('pointerdown', event => { node.testPointer = event.pointerId; }, { once: true }));
      const { x, y, width, height } = await splitter.boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      const observed = await splitter.evaluate(async (node, { x, y }) => {
        const layout = window.test.controller.layout;
        const initial = layout.snapshot().explorer;
        const minimum = Number(node.getAttribute('aria-valuemin'));
        const pointer = (type, delta, pointerId = node.testPointer) => node.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerId, clientX: x + delta, clientY: y, buttons: type === 'pointermove' ? 1 : 0,
        }));
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const widths = [];
        const unsubscribe = layout.subscribe(() => widths.push(layout.snapshot().explorer));
        try {
          for (let delta = 1; delta <= 24; delta++) pointer('pointermove', delta);
          pointer('pointermove', 52, node.testPointer + 1);
          const beforeFrame = widths.length;
          await nextFrame();
          const firstFrame = widths.splice(0);
          for (let delta = -101; delta >= -124; delta--) pointer('pointermove', delta);
          await nextFrame();
          const boundaryFrame = widths.splice(0);
          pointer('pointermove', -150);
          await nextFrame();
          const repeatedBoundary = widths.splice(0);
          pointer('pointermove', 31);
          pointer('pointerup', 41);
          await Promise.resolve();
          const saved = JSON.parse(localStorage.getItem('dsh-super-code-workbench-layout'))?.explorer;
          await nextFrame();
          return { initial, minimum, beforeFrame, firstFrame, boundaryFrame, repeatedBoundary, saved, release: widths };
        } finally { unsubscribe(); }
      }, { x: x + width / 2, y: y + height / 2 });
      await page.mouse.up();
      const { initial, minimum } = observed;
      assert.deepEqual(observed, { initial, minimum, beforeFrame: 0, firstFrame: [initial + 24], boundaryFrame: [minimum], repeatedBoundary: [], saved: initial + 41, release: [initial + 41] });

      // A platform cancellation can report (0, 0). Keep the last usable move
      // and leave the next gesture free to capture the pointer.
      await splitter.evaluate(node => node.addEventListener('pointerdown', event => { node.testPointer = event.pointerId; }, { once: true }));
      await splitter.hover();
      await page.mouse.down();
      const canceled = await splitter.evaluate(async node => {
        const layout = window.test.controller.layout;
        const start = layout.snapshot().explorer;
        const { left, top, width, height } = node.getBoundingClientRect();
        const clientX = left + width / 2 + 19, clientY = top + height / 2;
        node.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: node.testPointer, clientX, clientY, buttons: 1 }));
        node.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: node.testPointer }));
        await new Promise(resolve => requestAnimationFrame(() => resolve()));
        return { delta: layout.snapshot().explorer - start, dragging: node.hasAttribute('data-dragging'), captured: node.hasPointerCapture(node.testPointer) };
      });
      await page.mouse.up();
      assert.deepEqual(canceled, { delta: 19, dragging: false, captured: false });
      await splitter.press('ArrowRight');
      assert.equal(await page.evaluate(() => window.test.controller.layout.snapshot().explorer), initial + 41 + 19 + 10);
    } finally { await page.close(); }
  });
  await test('侧栏的尺寸只作用于布局所在的元素，三个分隔线仍可用键盘调整', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.test);
      await page.evaluate(async () => {
        const controller = window.test.controller;
        await controller.visit({ file: 'a.ts' });
        controller.layout.change({ explorer: 190, reading: 280, files: 210, explorerOpen: true, filesOpen: true, outlineOpen: true, panes: { conversation: true } });
      });
      const geometry = () => page.evaluate(() => {
        const main = document.querySelector('.sc-wb-main');
        const body = main.querySelector('.sc-wb-body');
        const files = body.querySelector('.sc-wb-explorer-files');
        const layoutProperties = ['--wb-explorer-width', '--wb-reading-width', '--wb-files-height', '--wb-left-request', '--wb-right-request', '--wb-left-track', '--wb-right-track'];
        const style = getComputedStyle(body.querySelector('.cm-content'));
        return {
          inlineOnMain: layoutProperties.filter(property => main.style.getPropertyValue(property)),
          inheritedByEditor: typeof CSS.registerProperty === 'function' ? layoutProperties.filter(property => style.getPropertyValue(property)) : [],
          inheritedByFileList: typeof CSS.registerProperty === 'function' ? getComputedStyle(files.firstElementChild).getPropertyValue('--wb-files-height') : '',
          explorer: body.querySelector('.sc-wb-explorer').offsetWidth,
          reading: body.querySelector('.sc-wb-right').offsetWidth,
          files: files.offsetHeight,
        };
      });
      await page.locator('.cm-content').waitFor();
      const before = await geometry();
      assert.deepEqual(before.inlineOnMain, []);
      assert.deepEqual(before.inheritedByEditor, []);
      assert.equal(before.inheritedByFileList, '');
      await page.locator('.sc-wb-splitter-explorer').press('ArrowRight');
      await page.locator('.sc-wb-splitter-reading').press('ArrowLeft');
      await page.locator('.sc-wb-splitter-files').press('ArrowDown');
      assert.deepEqual(await geometry(), { ...before, explorer: before.explorer + 10, reading: before.reading + 10, files: before.files + 10 });
    } finally { await page.close(); }
  });
  await test('右侧区域高度、搜索浮窗位置与大小随指针调整', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    async function drag(handle, deltaX, deltaY, active, done) {
      const { x, y, width, height } = await handle.boundingBox();
      const start = { x: x + width / 2, y: y + height / 2 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      try {
        await active?.();
        await page.mouse.move(start.x + deltaX, start.y + deltaY, { steps: 3 });
      } finally { await page.mouse.up(); }
      await done?.();
    }
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('.sc-wb-main').waitFor();
      await page.locator('.sc-wb-side-rail-right').getByRole('button', { name: '快速对话', exact: true }).click();
      const separator = page.getByRole('separator', { name: '调整区域高度 · 对话' });
      const height = Number(await separator.getAttribute('aria-valuenow'));
      await drag(separator, 0, -45, async () => assert.notEqual(await separator.getAttribute('data-dragging'), null), async () => {
        assert.equal(await separator.getAttribute('data-dragging'), null);
        assert.ok(Number(await separator.getAttribute('aria-valuenow')) < height);
        const { value, saved } = await page.evaluate(() => ({ value: window.test.controller.layout.snapshot().right, saved: JSON.parse(localStorage.getItem('dsh-super-code-workbench-layout')).right }));
        assert.deepEqual(value, saved);
      });
      await page.evaluate(() => window.test.theme('idea', false));
      await page.locator('[data-toolbar-action=project]').click();
      const dialog = page.locator('.sc-wb-dialog');
      const heading = dialog.locator('.sc-wb-dialog-heading strong');
      const first = await dialog.boundingBox();
      await drag(heading, 38, 27, async () => assert.equal(await dialog.getAttribute('data-gesture'), 'move'));
      const moved = await dialog.boundingBox();
      assert.ok(Math.abs(moved.x - first.x - 38) <= 1 && Math.abs(moved.y - first.y - 27) <= 1);
      await drag(dialog.locator('[data-resize=se]'), -45, -36, async () => assert.equal(await dialog.getAttribute('data-gesture'), 'resize'));
      const resized = await dialog.boundingBox();
      assert.ok(Math.abs(resized.width - moved.width + 45) <= 1 && Math.abs(resized.height - moved.height + 36) <= 1);
      assert.equal(await dialog.getAttribute('data-gesture'), null);
      await dialog.getByRole('combobox').fill('add');
      await dialog.getByRole('combobox').press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    } finally { await page.close(); }
  });
  await test('工作台圆角面板保持四周等距并保留侧栏内部分隔线', { timeout: 30000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.locator('.sc-wb-body').waitFor();
      await t.test('接管对话区域时去掉宿主的2px预留并在退出后恢复', async () => {
        await page.evaluate(() => {
          const style = document.createElement('style');
          style.textContent = '[data-test-conversation-root]{display:flex;height:100%}[data-conversation-scroll]{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;margin-right:2px;overflow-y:auto;scrollbar-gutter:stable}';
          document.head.append(style);
          const host = document.createElement('div'), scroll = document.createElement('div');
          host.dataset.testConversationRoot = ''; scroll.dataset.conversationScroll = '';
          document.body.append(host); host.append(scroll); scroll.append(document.getElementById('root'));
        });
        const measured = await page.locator('[data-conversation-scroll]').evaluate(node => ({
          edge: node.parentElement.getBoundingClientRect().right - node.getBoundingClientRect().right,
          gutter: node.offsetWidth - node.clientWidth,
          scrollbarGutter: getComputedStyle(node).scrollbarGutter,
        }));
        assert.equal(measured.edge, 0, JSON.stringify(measured));
        assert.equal(measured.gutter, 0, JSON.stringify(measured));
        assert.equal(measured.scrollbarGutter, 'auto');
        const restored = await page.evaluate(() => {
          const root = document.getElementById('root'), scroll = root.parentElement;
          document.body.append(root);
          const style = getComputedStyle(scroll), result = { margin: style.marginRight, gutter: style.scrollbarGutter };
          scroll.parentElement.remove();
          return result;
        });
        assert.deepEqual(restored, { margin: '2px', gutter: 'stable' });
      });
      await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      await page.locator('.cm-editor:visible').waitFor();
      const geometry = () => page.locator('.sc-wb-body').evaluate(body => {
        const rect = node => { const { left, right, top, bottom } = node.getBoundingClientRect(), zoom = Number(getComputedStyle(document.documentElement).zoom); return { left: left / zoom, right: right / zoom, top: top / zoom, bottom: bottom / zoom }; };
        const compact = Boolean(body.dataset.compactView), view = body.dataset.compactView;
        const left = body.querySelector(compact && view !== 'explorer' ? '.sc-wb-tools-left>.sc-wb-side-rail' : '.sc-wb-tools-left');
        const right = body.querySelector(compact && view !== 'conversation' ? '.sc-wb-tools-right>.sc-wb-side-rail' : '.sc-wb-tools-right');
        const panels = [left, body.querySelector('.sc-wb-code'), right].filter(node => node.getBoundingClientRect().width > 0).map(rect);
        const bounds = rect(body);
        return {
          edges: [panels[0].left - bounds.left, bounds.right - panels.at(-1).right, panels[0].top - bounds.top, bounds.bottom - panels[0].bottom],
          gaps: panels.slice(1).map((panel, index) => panel.left - panels[index].right),
          dividers: [...body.querySelectorAll('.sc-wb-side-rail')].map(node => getComputedStyle(node).boxShadow),
          overflow: body.scrollWidth > body.clientWidth || body.scrollHeight > body.clientHeight,
        };
      });
      const verify = async (name, open) => {
        const measured = await geometry();
        assert.ok(measured.edges.every(value => Math.abs(value - 4) < .1), `${name}: ${JSON.stringify(measured)}`);
        assert.ok(measured.gaps.every(value => Math.abs(value - 4) < .1), `${name}: ${JSON.stringify(measured)}`);
        assert.equal(measured.overflow, false, name);
        if (open) assert.deepEqual(measured.dividers.map(value => value !== 'none'), open, name);
      };
      for (const language of ['zh', 'en']) {
        if (language === 'en') await page.evaluate(() => window.test.locale());
        for (const dark of [false, true]) {
          await page.evaluate(dark => window.test.theme('idea-new', dark), dark);
          if (!dark) {
            const colors = await page.locator('.sc-wb-window-content').evaluate(workspace => {
              const toolbar = workspace.querySelector('.sc-wb-toolbar');
              const { left, right, top, bottom } = toolbar.getBoundingClientRect();
              const { left: workspaceLeft, right: workspaceRight, top: workspaceTop } = workspace.getBoundingClientRect();
              return {
                canvas: getComputedStyle(workspace.closest('.sc-wb-main'), '::before').backgroundImage,
                toolbar: getComputedStyle(toolbar).backgroundColor,
                fixed: getComputedStyle(workspace.querySelector('.sc-wb-toolbar-fixed')).backgroundColor,
                editor: getComputedStyle(workspace.querySelector('.sc-wb-editor-group')).backgroundColor,
                code: getComputedStyle(workspace.querySelector('.cm-editor')).backgroundColor,
                tools: getComputedStyle(workspace.querySelector('.sc-wb-tools-left')).backgroundColor,
                margins: [left - workspaceLeft, workspaceRight - right, top - workspaceTop, workspace.querySelector('.sc-wb-code').getBoundingClientRect().top - bottom],
              };
            });
            for (const surface of ['toolbar', 'editor', 'code', 'tools']) assert.equal(colors[surface], 'rgb(255, 255, 255)', surface);
            assert.equal(colors.fixed, 'rgba(0, 0, 0, 0)');
            assert.deepEqual(colors.margins, [4, 4, 4, 4]);
            assert.match(colors.canvas, /^radial-gradient.*rgb\(114, 220, 203\).*rgb\(139, 174, 255\)/);
          }
          await t.test(`${language}-${dark ? 'dark' : 'light'}：四种侧栏组合`, async () => {
            for (const [left, right] of [[true, true], [false, true], [false, false], [true, false]]) {
              for (const [selector, open] of [['.sc-wb-tools-left', left], ['.sc-wb-tools-right', right]]) {
                const rail = page.locator(`${selector}>.sc-wb-side-rail`);
                for (const button of await rail.locator('button').all()) if (await button.getAttribute('aria-pressed') === 'true') await button.click();
                if (open) await rail.locator('button').first().click();
              }
              await verify(`${language}/${dark}/${left}/${right}`, [left, right]);
              if (language === 'zh' && !left && !right) await capture(page, `workspace-spacing-closed-${dark ? 'dark' : 'light'}`);
            }
            await page.locator('.sc-wb-tools-right>.sc-wb-side-rail button').first().click();
            await verify(`${language}/${dark}/both open`, [true, true]);
            if (!dark) {
              const conversation = await page.locator('.sc-wb-conversation .dsh-super-code-detail-log').evaluate(log => getComputedStyle(log).backgroundColor);
              assert.equal(conversation, 'rgb(255, 255, 255)');
            }
            await capture(page, `workspace-spacing-${language}-${dark ? 'dark' : 'light'}`);
          });
        }
      }
      for (const [side, direction] of [['explorer', 1], ['reading', -1]]) {
        await t.test(`${side}：拖动侧栏时分隔线跟随鼠标`, async () => {
          const splitter = page.locator(`.sc-wb-splitter-${side}`);
          for (const zoom of [1, 1.5]) {
            await page.evaluate(zoom => { document.documentElement.style.zoom = zoom; }, zoom);
            await page.setViewportSize({ width: 1280 * zoom, height: 900 });
            const { x, y, width, height } = await splitter.boundingBox();
            const start = x + width / 2, pointerY = y + height / 2;
            await page.mouse.move(start, pointerY);
            await page.mouse.down();
            try {
              for (const delta of [24, 12, -12]) {
                const pointer = start + delta * direction;
                await page.mouse.move(pointer, pointerY);
                const divider = await splitter.evaluate(node => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
                  const { left, width } = node.getBoundingClientRect();
                  resolve(left + width / 2);
                }))));
                assert.ok(Math.abs(pointer - divider) <= 1.5, `${side} ${zoom}×: mouse ${pointer}, divider ${divider}`);
              }
            } finally {
              await page.mouse.up();
              await page.evaluate(() => { document.documentElement.style.zoom = ''; });
              await page.setViewportSize({ width: 1280, height: 900 });
            }
          }
        });
      }
      await t.test('窄屏在编辑器、文件与对话之间切换仍保留间距', async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
        await verify('compact editor');
        for (const [selector, view] of [['.sc-wb-tools-left', 'explorer'], ['.sc-wb-tools-right', 'conversation']]) {
          const button = page.locator(`${selector}>.sc-wb-side-rail button`).first();
          await button.click();
          await page.locator(`.sc-wb-body[data-compact-view=${view}]`).waitFor();
          await verify(`compact ${view}`);
          await capture(page, `workspace-spacing-compact-${view}`);
          await button.click();
          await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
        }
      });
      await t.test('窄容器与放大模式不产生外层溢出', async () => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.evaluate(() => { document.getElementById('root').style.width = '900px'; });
        await page.locator('.sc-wb-body:not([data-compact-view])').waitFor();
        await verify('900px container');
        await page.evaluate(() => { document.getElementById('root').style.width = ''; document.documentElement.style.zoom = '2'; });
        await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
        await verify('200% zoom');
        assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth), true);
      });
    } finally { await page.close(); }
  });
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
      const isVscode = await page.locator('.sc-wb-main').getAttribute('data-palette') === 'vscode';
      assert.equal(new Set(layout.map(button=>button.y)).size, isVscode ? 3 : 4);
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
      const windowButtons = await page.locator('.sc-wb-dialog-heading>nav>button').evaluateAll(buttons => buttons.map(button => ({
        label: button.getAttribute('aria-label'), width: button.offsetWidth, height: button.offsetHeight, top: button.offsetTop,
      })));
      const isVscode = await page.locator('.sc-wb-main').getAttribute('data-palette') === 'vscode';
      assert.ok(isVscode ? windowButtons.length === 0 : windowButtons.length >= 4);
      for (const button of windowButtons) {
        assert.deepEqual([button.width, button.height, button.top], [32, 32, windowButtons[0].top], button.label);
      }
      await page.getByRole('combobox', { name: '代码字号', exact: true }).selectOption('16');
      await page.waitForFunction(() => window.test.controller.snapshot().preferences.fontSize === 16);
      const alignment=await page.locator('.sc-wb-settings-content').evaluate(node=>{
        const title=node.querySelector('h1').getBoundingClientRect(),group=node.querySelector('.sc-wb-settings-group:not([hidden])').getBoundingClientRect(),label=node.querySelector('.sc-wb-setting:not([hidden]) .sc-wb-setting-label').getBoundingClientRect();
        return {title:title.x,group:group.x,label:label.x};
      });
      assert.ok(Math.abs(alignment.title-alignment.group)<1,JSON.stringify(alignment));
      assert.ok(Math.abs(alignment.label-alignment.group-17)<1,JSON.stringify(alignment));
      await capture(page, 'workspace-settings');
      const close = isVscode ? page.locator('.sc-wb-tool-tab .sc-wb-tab-close') : page.locator('.sc-wb-dialog-heading').getByRole('button', { name: '关闭', exact: true });
      await close.click();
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
      let releaseWindow;
      const windowGate = new Promise(resolve => { releaseWindow = resolve; });
      const holdWindow = async route => { await windowGate; await route.continue(); };
      await page.route('**/open', holdWindow);
      const opened = page.waitForEvent('popup');
      try {
        await page.evaluate(() => { void window.test.controller.openWindow({ kind: 'file', file: 'a.ts' }); });
        await page.locator('.sc-wb-status .sc-action-wait').filter({hasText:/正在打开独立窗口|Opening a separate window/}).waitFor();
      } finally { releaseWindow(); }
      const popup = await opened; popup.setDefaultTimeout(5000); popup.on('pageerror', error => errors.push(error.message));
      try {
        await popup.locator('.cm-editor').waitFor();
        await page.unroute('**/open', holdWindow);
        await page.locator('.sc-wb-status .sc-action-wait').filter({hasText:/正在打开独立窗口|Opening a separate window/}).waitFor({state:'hidden'});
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
