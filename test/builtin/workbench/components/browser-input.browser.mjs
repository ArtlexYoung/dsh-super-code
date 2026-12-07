import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const source = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserScreen } from './builtin/workbench/browser/Screen.jsx';
const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
const frame = { url: 'https://example.test/first', width: 320, height: 240, data: canvas.toDataURL('image/jpeg').split(',')[1] };
window.actions = [];
function Probe() {
  const [state, setState] = useState({ frame, live: true, picking: false });
  window.updateScreen = changes => setState(previous => ({ ...previous, ...changes }));
  window.nextFrame = url => window.updateScreen({ frame: { ...frame, url } });
  return <BrowserScreen {...state} resizing={false} focusEpoch={0}
    command={async action => window.actions.push(action)} select={async point => window.actions.push({ action: 'select', ...point })} t={key => key} />;
}
createRoot(document.getElementById('root')).render(<Probe />);`;
const bundle = await build({ stdin: { contents: source, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser' });
const server = createServer((request, response) => {
  if (request.url === '/app.js') { response.setHeader('content-type', 'text/javascript'); response.end(bundle.outputFiles[0].contents); return; }
  response.end('<div id="root"></div><style>.sc-browser-viewport{width:640px;height:480px}.sc-browser-screen{position:relative}canvas{width:100%;height:100%}.sc-browser-keyboard{position:absolute;width:1px;height:1px;opacity:0;bottom:0;left:0}</style><script type="module" src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });

async function open(t) {
  const page = await browser.newPage(); t.after(() => page.close()); page.setDefaultTimeout(5000);
  // Hold only image delivery; real Chromium still decodes images and dispatches input/IME events.
  await page.addInitScript(() => {
    window.pendingFrames = [];
    const NativeImage = window.Image;
    window.Image = class extends NativeImage {
      set onload(callback) { super.onload = callback && (event => window.pendingFrames.push(() => callback.call(this, event))); }
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => window.pendingFrames.length === 1);
  await paint(page); await page.locator('canvas').click();
  await page.evaluate(() => { window.actions = []; });
  return page;
}

async function refresh(page, samePage = false) {
  await page.evaluate(same => window.nextFrame(same ? 'https://example.test/first' : 'https://example.test/second'), samePage);
  await page.waitForFunction(() => window.pendingFrames.length === 1);
  assert.equal(await page.locator('.sc-browser-viewport').getAttribute('data-ready'), String(samePage));
}

async function paint(page) {
  await page.evaluate(() => window.pendingFrames.shift()());
  await page.locator('[data-ready=true]').waitFor();
}

try {
  await test('同一网址和视口刷新期间，点击继续使用已绘制画面的坐标', async t => {
    const page = await open(t); await refresh(page, true);
    await page.locator('canvas').click();
    const [action] = await page.evaluate(() => window.actions);
    assert.equal(action.action, 'click');
    assert.deepEqual(action.viewport, { width: 320, height: 240 });
    await paint(page);
  });
  await test('新画面尚未绘制时中文输入仍传给页面，坐标点击等待绘制', async t => {
    const page = await open(t); await refresh(page);
    await page.keyboard.insertText('中文说明');
    assert.deepEqual(await page.evaluate(() => window.actions), [{ action: 'text', text: '中文说明' }]);
    await page.locator('canvas').click();
    assert.deepEqual(await page.evaluate(() => window.actions), [{ action: 'text', text: '中文说明' }]);
    await paint(page);
  });
  await test('新画面绘制后保留焦点并继续转发普通按键', async t => {
    const page = await open(t); await refresh(page); await paint(page);
    await page.keyboard.type('abc'); await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.actions), [
      ...['a', 'b', 'c'].map(text => ({ action: 'text', text })), { action: 'key', key: 'Enter' },
    ]);
    assert.equal(await page.locator('textarea').evaluate(node => document.activeElement === node), true);
  });
  await test('中文组合输入跨画面刷新只提交一次完整文字', async t => {
    const page = await open(t), session = await page.context().newCDPSession(page);
    await session.send('Input.imeSetComposition', { text: '中文', selectionStart: 2, selectionEnd: 2 });
    assert.deepEqual(await page.evaluate(() => window.actions), []);
    await refresh(page);
    await session.send('Input.insertText', { text: '中文说明' });
    await paint(page);
    assert.deepEqual(await page.evaluate(() => window.actions), [{ action: 'text', text: '中文说明' }]);
    await session.detach();
  });
  await test('关闭连接、缺少画面和选取元素时仍禁止键盘输入', async t => {
    const page = await open(t);
    for (const changes of [{ live: false }, { live: true, picking: true }, { picking: false, frame: null }]) {
      await page.evaluate(changes => window.updateScreen(changes), changes);
      await page.waitForFunction(() => document.querySelector('textarea').disabled);
      await page.keyboard.insertText('不应转发'); await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.actions), []);
    }
  });
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
