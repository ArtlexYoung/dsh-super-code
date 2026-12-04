import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fixture } from './fixture.mjs';
import { buttonContrast } from '../../../button-contrast.js';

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
  await test('三种主题里正在读取的代码标签原处显示反馈，可继续切回其他文件', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.locator('.sc-wb-start-actions').waitFor();
      await page.evaluate(async () => {
        const controller = window.test.controller;
        await controller.settings({ ...controller.snapshot().preferences, previewTabs: false });
        await controller.visit({ file: 'b.ts' });
        await controller.visit({ file: 'a.ts' });
      });
      const first = page.locator('[data-file-tab="a.ts"]>button').first();
      const second = page.locator('[data-file-tab="b.ts"]>button').first();
      for (const palette of ['idea', 'idea-new', 'vscode']) {
        await page.evaluate(palette => window.test.theme(palette, false), palette);
        await page.emulateMedia({ reducedMotion: palette === 'vscode' ? 'reduce' : 'no-preference' });
        await page.evaluate(() => window.test.holdRead('b.ts'));
        await page.locator('[data-tree-path="b.ts"] button').click();
        await second.locator('.sc-wb-tab-loading').waitFor();
        assert.equal(await first.getAttribute('aria-current'), 'page');
        assert.equal(await second.getAttribute('aria-busy'), 'true');
        assert.equal(await second.locator('.sc-wb-tab-loading').evaluate(node => getComputedStyle(node, '::before').animationName), palette === 'vscode' ? 'none' : 'sc-action-spin');
        await first.click();
        await second.locator('.sc-wb-tab-loading').waitFor({ state: 'detached' });
        await page.evaluate(() => window.test.releaseReads());
        assert.equal(await second.getAttribute('aria-busy'), null);
        assert.equal(await first.getAttribute('aria-current'), 'page');
      }
    } finally { await page.close(); }
  });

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
        const projectQuery = page.getByRole('combobox', { name: '全局搜索', exact: true });
        await projectQuery.waitFor();
        assert.equal(await page.locator('[role=dialog], .sc-wb-search-sidebar').count(), 1);
        await projectQuery.press('Escape');
        await start.getByRole('button', { name: '快速打开文件', exact: true }).click();
        const search = page.getByRole('combobox', { name: '快速导航', exact: true });
        await search.fill('a.ts');
        await page.getByRole('option', { name: /a\.ts/ }).waitFor();
        await search.press('Enter');
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'a.ts');
        assert.equal(await page.locator('[role=dialog]').count(), 0);
      });
      await t.test('连续切换工具不阻塞操作，收起后草稿和布局仍保留', async () => {
        const saved = await page.evaluate(() => window.test.controller.layout.snapshot());
        const rail = page.locator('.sc-wb-side-rail-right');
        await rail.getByRole('button', { name: '学习', exact: true }).click();
        const goal = page.getByRole('textbox', { name: '阅读目标', exact: true });
        assert.deepEqual(await page.locator('.sc-wb-right-pane[data-pane=learning]').evaluate(node => ({ name: getComputedStyle(node).animationName, duration: getComputedStyle(node).animationDuration })), { name: 'sc-tool-enter', duration: '0.16s' });
        await goal.fill('动效期间也保留草稿');
        for (let index = 0; index < 6; index++) await rail.getByRole('button', { name: '学习', exact: true }).click();
        assert.equal(await goal.inputValue(), '动效期间也保留草稿');
        await goal.focus();
        await page.keyboard.press('End'); await page.keyboard.type('。');
        assert.equal(await goal.inputValue(), '动效期间也保留草稿。');
        assert.equal(await goal.evaluate(node => node === document.activeElement), true);
        await page.evaluate(saved => window.test.controller.layout.change(saved), saved);
      });
      await t.test('切换代码文件只淡入内容，输入不重播也不重建编辑器', async () => {
        const result = await page.evaluate(async () => {
          const controller = window.test.controller;
          const area = document.querySelector('.sc-wb-editor-area');
          const before = controller.view();
          await controller.visit({ file: 'b.ts' });
          await new Promise(requestAnimationFrame);
          const animation = area.getAnimations()[0];
          const frames = animation?.effect.getKeyframes();
          controller.view().dispatch({ selection: { anchor: 3 } });
          const sameAnimation = !animation || area.getAnimations().every(item => item === animation);
          return { sameArea: area === document.querySelector('.sc-wb-editor-area'), sameView: before === controller.view(),
            duration: animation?.effect.getTiming().duration, frames, sameAnimation, cursor: controller.view().state.selection.main.head };
        });
        assert.equal(result.sameArea, true); assert.equal(result.sameView, true);
        assert.equal(result.duration, 160); assert.equal(result.cursor, 3); assert.equal(result.sameAnimation, true);
        assert.equal(result.frames.length, 2); assert.equal(result.frames.every(frame => !('filter' in frame) && !('transform' in frame)), true);
        await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      });
      await t.test('减少动态效果立即停止过渡，编辑和工具操作仍可用', async () => {
        const saved = await page.evaluate(() => window.test.controller.layout.snapshot());
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => window.test.controller.visit({ file: 'b.ts' }));
        await page.locator('[data-file-tab="b.ts"][data-active=true]').waitFor();
        assert.equal(await page.locator('.sc-wb-editor-area').evaluate(node => node.getAnimations().length), 0);
        await page.locator('.sc-wb-side-rail-right').getByRole('button', { name: '学习', exact: true }).click();
        assert.equal(await page.locator('.sc-wb-right-pane[data-pane=learning]').evaluate(node => node.getAnimations().length), 0);
        await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
        await page.evaluate(saved => window.test.controller.layout.change(saved), saved);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      });
      await t.test('三套主题的工具标题线与编辑标签对齐，只有 IDEA New 使用圆角外框', async () => {
        const saved = await page.evaluate(() => window.test.controller.layout.snapshot());
        for (const palette of ['idea', 'idea-new', 'vscode']) for (const dark of [false, true]) {
          await page.evaluate(async ({ palette, dark }) => {
            await window.test.theme(palette, dark);
            window.test.controller.layout.change({ explorerOpen: true, filesOpen: true, outlineOpen: false,
              panes: { conversation: true, quick: false, changes: false, learning: false } });
          }, { palette, dark });
          const panes = palette === 'vscode' ? ['conversation', 'quick', 'learning'] : ['conversation', 'quick', 'changes', 'learning'];
          for (const pane of panes) {
            await page.evaluate(pane => window.test.controller.layout.change({ panes: Object.fromEntries(['conversation', 'quick', 'changes', 'learning'].map(key => [key, key === pane])) }), pane);
            const header = page.locator(`.sc-wb-right-pane[data-pane=${pane}] .sc-wb-section`).first();
            await header.waitFor();
            const lines = await page.evaluate(pane => {
              const bottom = selector => document.querySelector(selector).getBoundingClientRect().bottom;
              const title = pane === 'conversation' ? '.sc-wb-conversation-heading' : '.sc-wb-section';
              return [bottom('.sc-wb-tabs'), bottom('.sc-wb-explorer-files>.sc-wb-section'), bottom(`.sc-wb-right-pane[data-pane=${pane}] ${title}`)];
            }, pane);
            assert.ok(Math.max(...lines) - Math.min(...lines) < 1, JSON.stringify({ palette, dark, pane, lines }));
          }
          const groups = await page.locator('.sc-wb-tools').evaluateAll(nodes => nodes.map(node => {
            const rail = node.querySelector('.sc-wb-side-rail'), panel = node.querySelector('aside');
            const outer = node.getBoundingClientRect(), bar = rail.getBoundingClientRect(), content = panel.getBoundingClientRect();
            return { radius: parseFloat(getComputedStyle(node).borderRadius), railShadow: getComputedStyle(rail).boxShadow,
              panelBorder: getComputedStyle(panel).borderTopWidth, adjacent: Math.min(Math.abs(bar.right - content.left), Math.abs(content.right - bar.left)),
              top: Math.abs(bar.top - content.top), outer: outer.height, rail: bar.height, panel: content.height };
          }));
          for (const group of groups) {
            assert.equal(group.radius > 0, palette === 'idea-new');
            assert.match(group.railShadow, /inset/); assert.equal(group.panelBorder, '0px');
            const outerBorder = palette === 'idea-new' ? 2 : 0;
            assert.ok(group.adjacent < 1 && group.top < 1 && Math.abs(group.outer - group.panel - outerBorder) < 1, JSON.stringify(group));
          }
          await capture(page, `unified-tools-${palette}-${dark ? 'dark' : 'light'}`);
        }
        await page.evaluate(async () => {
          await window.test.theme('idea', false);
          window.test.controller.layout.change({ explorerOpen: false, panes: { conversation: false, quick: false, changes: false, learning: false } });
        });
        await page.locator('.sc-wb-main[data-palette=idea]').waitFor();
        for (const shadow of await page.locator('.sc-wb-side-rail').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).boxShadow))) assert.match(shadow, /inset/);
        await page.evaluate(async saved => { window.test.controller.layout.change(saved); await window.test.theme('idea', false); }, saved);
      });
      await t.test('窄屏展开工具时继续共用外框，返回编辑器后恢复按钮栏', async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
        try { for (const [side, label, mode] of [['left', '文件', 'explorer'], ['right', '对话', 'conversation']]) {
          await page.locator(`.sc-wb-tools-${side} .sc-wb-side-rail`).getByRole('button', { name: label, exact: true }).click();
          await page.locator(`.sc-wb-body[data-compact-view=${mode}]`).waitFor();
          const group = page.locator(`.sc-wb-tools-${side}`);
          const size = await group.boundingBox();
          assert.ok(size.width > 300 && size.x >= 0 && size.x + size.width <= 391, JSON.stringify(size));
          assert.equal(await group.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
          await capture(page, `unified-tools-mobile-${side}`);
          await page.getByRole('button', { name: '返回编辑器', exact: true }).click();
          await page.locator('.sc-wb-body[data-compact-view=editor]').waitFor();
          assert.equal(await page.locator('.sc-wb-code').isVisible(), true);
        }
        } finally { await page.setViewportSize({ width: 1280, height: 900 }); }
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
      await t.test('收起和展开窗口立即切换内容，动效可关闭，输入保留', async () => {
        const settings = page.locator('[data-toolbar-action=settings]');
        await settings.click();
        const dialog = page.getByRole('dialog').filter({has:page.locator('.sc-wb-settings')});
        const search = dialog.getByRole('searchbox',{name:'搜索设置',exact:true});
        await search.fill('字体');
        for (const reducedMotion of ['no-preference','reduce']) {
          await page.emulateMedia({reducedMotion});
          await dialog.getByRole('button',{name:'收起',exact:true}).click();
          assert.equal(await search.isVisible(),false);
          const animations = await dialog.evaluate(async dialog => {
            const body = dialog.querySelector('.sc-wb-dialog-body'), animate = body.animate.bind(body);
            const calls = [];
            body.animate = (frames, options) => { calls.push(frames); return animate(frames, options); };
            dialog.querySelector('button[aria-label="展开"]').click();
            await new Promise(requestAnimationFrame);
            body.animate = animate;
            return calls;
          });
          assert.equal(await search.isVisible(),true);
          assert.equal(await search.inputValue(),'字体');
          assert.equal(animations.length,reducedMotion === 'reduce' ? 0 : 1);
        }
        await page.emulateMedia({reducedMotion:'no-preference'});
        await dialog.getByRole('button',{name:'关闭',exact:true}).click();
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
        for (const dark of [false, true]) {
          await page.evaluate(dark => window.test.theme('idea', dark), dark);
          const send = dialog.getByRole('button', { name: '发送', exact: true });
          await send.hover();
          await send.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
          for (const text of (await send.evaluate(buttonContrast)).text) assert.ok(text.ratio >= 4.5, JSON.stringify({dark, state:'composer-hover', ...text}));
        }
        await page.evaluate(() => window.test.theme('idea', false));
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
        await page.evaluate(() => window.test.holdSave());
        try {
          await save.click();
          await page.waitForFunction(() => window.test.saveStarted());
          await page.getByRole('status').getByText('正在保存…', { exact: true }).waitFor();
          assert.equal(await save.getAttribute('aria-busy'), 'true');
          assert.equal(await save.isDisabled(), true);
          assert.equal(await page.locator('.cm-content:visible').isEditable(), true);
        } finally { await page.evaluate(() => window.test.releaseSave()); }
        await page.waitForFunction(() => !window.test.controller.snapshot().tabs.find(tab => tab.path === 'a.ts').dirty);
        await page.getByRole('status').getByText('已保存', { exact: true }).waitFor();
        assert.match(await page.evaluate(() => window.test.texts['a.ts']), /edited/);
        assert.equal(await save.getAttribute('data-emphasis'), 'false');
      });
      await t.test('文件菜单复制路径有等待和成功反馈，剪贴板失败时可手动复制', async () => {
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: path => new Promise((resolve, reject) => {
            window.test.finishCopy = fail => { if (fail) reject(Error('clipboard unavailable')); else { window.test.copiedPath = path; resolve(); } };
          }) } });
        });
        const open = async () => {
          await page.locator('[data-file-tab="a.ts"][data-kind="file"]').click({ button: 'right' });
          await page.getByRole('menuitem', { name: '拷贝相对路径', exact: true }).click();
          await page.locator('.sc-wb-status').getByText('正在复制路径…', { exact: true }).waitFor();
        };
        await open();
        await page.evaluate(() => window.test.finishCopy(false));
        await page.locator('.sc-wb-status').getByText('路径已复制', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.test.copiedPath), 'a.ts');
        await open();
        await page.evaluate(() => window.test.finishCopy(true));
        const dialog = page.getByRole('dialog', { name: '复制路径', exact: true });
        await dialog.getByRole('alert').getByText(/请手动复制/).waitFor();
        const path = dialog.getByRole('textbox', { name: '复制路径', exact: true });
        assert.equal(await path.inputValue(), 'a.ts');
        assert.equal(await path.evaluate(node => node.selectionEnd - node.selectionStart), 4);
        await page.keyboard.press('Escape');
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
          const action = page.locator('.sc-wb-start-content .sc-wb-primary');
          await action.hover();
          await action.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
          for (const text of (await action.evaluate(buttonContrast)).text) assert.ok(text.ratio >= 4.5, JSON.stringify({dark, state:'hover', ...text}));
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
