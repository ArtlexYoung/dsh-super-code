import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fixture } from './fixture.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text', '.woff2': 'dataurl' } });
const server = createServer((request, response) => {
  response.setHeader('content-type', request.url === '/app.js' ? 'text/javascript' : 'text/html');
  response.end(request.url === '/app.js' ? app.outputFiles[0].contents : '<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
const capture = async (page, name) => {
  if (!process.env.SC_TEST_ARTIFACTS) return;
  await mkdir(process.env.SC_TEST_ARTIFACTS, { recursive: true });
  await page.screenshot({ path: join(process.env.SC_TEST_ARTIFACTS, `${name}.png`), animations: 'disabled' });
};
try {
  await test('直接开始工作、保存强调和操作面板', { timeout: 30000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.locator('.sc-wb-start-actions').waitFor();
      await t.test('空白页直接搜索文件或项目，不增加中间页', async () => {
        const start = page.locator('.sc-wb-start');
        assert.equal(await start.getByRole('button', { name: '浏览器', exact: true }).count(), 0);
        await capture(page, 'start-light');
        await start.getByRole('button', { name: '全局搜索', exact: true }).click();
        await page.waitForFunction(() => window.test.controller.snapshot().panel?.kind === 'search');
        assert.equal(await page.locator('[role=dialog]').count(), 1);
        await page.keyboard.press('Escape');
        await start.getByRole('button', { name: '快速打开文件', exact: true }).click();
        const search = page.getByRole('combobox', { name: '快速导航', exact: true });
        await search.fill('a.ts');
        await page.getByRole('option', { name: /a\.ts/ }).waitFor();
        await search.press('Enter');
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'a.ts');
        assert.equal(await page.locator('[role=dialog]').count(), 0);
      });
      await t.test('工具栏标出当前打开的窗口，关闭后恢复', async () => {
        const settings = page.locator('[data-toolbar-action=settings]');
        assert.equal(await settings.getAttribute('aria-expanded'), 'false');
        await settings.click();
        await page.locator('.sc-wb-settings').waitFor();
        assert.equal(await settings.getAttribute('aria-expanded'), 'true');
        assert.equal(await page.locator('[role=dialog]').count(), 1);
        await page.keyboard.press('Escape');
        await page.locator('.sc-wb-settings').waitFor({ state: 'detached' });
        assert.equal(await settings.getAttribute('aria-expanded'), 'false');
      });
      await t.test('再次点击当前工具直接收起，键盘和切换工具同样可用', async () => {
        const settings = page.locator('[data-toolbar-action=settings]');
        await settings.click();
        await page.locator('.sc-wb-settings').waitFor();
        await settings.click();
        await page.locator('.sc-wb-settings').waitFor({ state: 'detached' });
        assert.equal(await settings.getAttribute('aria-expanded'), 'false');
        await settings.focus(); await settings.press('Enter');
        await page.locator('.sc-wb-settings').waitFor();
        const project = page.locator('[data-toolbar-action=project]');
        await project.click();
        await page.waitForFunction(() => window.test.controller.snapshot().panel?.kind === 'search');
        assert.equal(await page.locator('[role=dialog]').count(), 1);
        assert.equal(await settings.getAttribute('aria-expanded'), 'false');
        await project.click();
        await page.waitForFunction(() => !window.test.controller.snapshot().panel);
        await settings.click();
        await page.locator('.sc-wb-settings').waitFor();
        await page.locator('.sc-wb-status').click();
        await page.locator('.sc-wb-settings').waitFor({ state: 'detached' });
      });
      await t.test('快速对话输入保留快捷发送、运行状态与停止入口', async () => {
        await page.evaluate(() => {
          const controller = window.test.controller, view = controller.view();
          view.dispatch({ selection: { anchor: 0, head: 6 } });
          controller.assistant.select();
        });
        const dialog = page.getByRole('dialog', { name: '所选代码', exact: true });
        const input = dialog.getByRole('textbox');
        await input.fill('解释这段代码');
        assert.match(await dialog.getByRole('button', { name: '发送', exact: true }).getAttribute('title'), /Enter/);
        await capture(page, 'composer-light');
        await input.press('ControlOrMeta+Enter');
        await dialog.getByText('正在回答', { exact: true }).waitFor();
        await dialog.getByRole('button', { name: '停止', exact: true }).waitFor();
        await page.evaluate(() => window.test.answer());
        await dialog.getByText('已完成', { exact: true }).waitFor();
        await page.evaluate(() => window.test.theme('idea', true));
        await capture(page, 'composer-dark');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.test.theme('idea', false));
      });
      await t.test('保存强调只跟随真实的未保存状态，保存后撤去强调', async () => {
        const save = page.locator('[data-toolbar-action=save]');
        assert.equal(await save.getAttribute('data-emphasis'), 'false');
        await page.locator('.cm-content:visible').click();
        await page.keyboard.press('End');
        await page.keyboard.type(' // edited');
        await page.locator('[data-toolbar-action=save][data-emphasis=true]').waitFor();
        await capture(page, 'save-edited');
        await save.click();
        await page.waitForFunction(() => !window.test.controller.snapshot().tabs.find(tab => tab.path === 'a.ts').dirty);
        assert.match(await page.evaluate(() => window.test.texts['a.ts']), /edited/);
        assert.equal(await save.getAttribute('data-emphasis'), 'false');
      });
      await t.test('所有操作默认选中可执行项，回车直接打开文件搜索', async () => {
        await page.evaluate(() => window.test.controller.panel({ kind: 'navigate', query: '>' }));
        const search = page.getByRole('combobox', { name: '快速导航', exact: true });
        await page.locator('[role=option][aria-selected=true][aria-disabled=false]').waitFor();
        await search.fill('>快速打开文件');
        await page.getByRole('option', { name: /快速打开文件/ }).waitFor();
        await search.press('Enter');
        await page.waitForFunction(() => window.test.controller.snapshot().panel?.query === '');
        await page.keyboard.press('Escape');
      });
      await t.test('明暗主题的启动标题和主操作都有清楚的文字对比', async () => {
        await page.locator('[data-file-tab="a.ts"] .sc-wb-tab-close').click();
        for (const dark of [false, true]) {
          await page.evaluate(dark => window.test.theme('idea', dark), dark);
          const contrast = await page.locator('.sc-wb-start-content').evaluate(node => {
            const luminance = color => {
              const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
              return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
            };
            return [node.querySelector('strong'), node.querySelector('.sc-wb-primary')].map(element => {
              const style = getComputedStyle(element), background = element.tagName === 'STRONG' ? getComputedStyle(node).backgroundColor : style.backgroundColor;
              const text = luminance(style.color), surface = luminance(background);
              return { ratio: (Math.max(text, surface) + .05) / (Math.min(text, surface) + .05), opacity: style.opacity };
            });
          });
          for (const value of contrast) {
            assert.ok(value.ratio >= 4.5, JSON.stringify({ dark, ...value }));
            assert.equal(value.opacity, '1');
          }
          await capture(page, dark ? 'start-dark' : 'start-light');
        }
      });
      await t.test('深色、中英文、窄屏与减少动态效果保持入口可用', async () => {
        await page.evaluate(() => window.test.theme('idea', true));
        await page.locator('.sc-wb-start').waitFor();
        await capture(page, 'start-dark');
        await page.evaluate(() => window.test.locale());
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => { document.body.style.zoom = '2'; });
        assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
        const open = page.locator('.sc-wb-start').getByRole('button', { name: 'Open file', exact: true });
        await open.scrollIntoViewIfNeeded();
        assert.equal(await open.isVisible(), true);
        await page.evaluate(() => { document.body.style.zoom = ''; });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await open.click();
        assert.equal(await page.locator('.sc-wb-dialog').evaluate(node => getComputedStyle(node).animationDuration), '0s');
        await capture(page, 'navigation-narrow');
      });
      await t.test('输入命令后立刻回车可以直接执行，不用等列表刷新', async () => {
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.locator('.sc-wb-main').focus();
        await page.keyboard.press('ControlOrMeta+Shift+p');
        const search = page.getByRole('combobox', { name: 'Quick navigation', exact: true });
        await search.fill('>settings');
        await search.press('Enter');
        await page.getByRole('dialog', { name: 'Editor settings', exact: true }).waitFor();
        assert.equal(await page.locator('[role=dialog]').count(), 1);
        await page.keyboard.press('Escape');
      });
      assert.deepEqual(errors, []);
    } finally { await page.evaluate(() => window.test?.dispose()); await page.close(); }
  });
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
