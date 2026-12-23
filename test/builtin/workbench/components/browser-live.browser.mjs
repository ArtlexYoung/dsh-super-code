import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { Context } from '@deepseek-ai/cordis';
import { fixture } from './fixture.mjs';

const { WorkbenchBrowser } = await tsImport('../../../../src/dsh/workbench-browser.ts', import.meta.url);
const { WorkbenchWindows } = await tsImport('../../../../src/workbench/window.ts', import.meta.url);
const windows = new WorkbenchWindows(undefined, () => readFile(join(repo, 'dist/window.js')));
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const browser = await chromium.launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
let target = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const ctx = new Context(), agent = { id: 'demo' };
ctx.provide('browserUse', { providerName: 'playwright-mcp' });
ctx.provide('agents', { get: id => id === 'demo' ? agent : undefined });
ctx.provide('tools', { get: name => name === 'run_code' ? undefined : ({}), execute: async request => {
  await runInNewContext(`(${request.arguments.code})`)(target);
  return { isError: false, value: null, content: [] };
} });
const service = new WorkbenchBrowser(ctx, '0.1.7-rc.2'), legacy = new WorkbenchBrowser(ctx, '0.1.6-alpha.2');
const bridge = `
import{workspaceApi}from'./builtin/workbench/remote.js';
const remote={
 browserAvailability:()=>request('/browser/availability',{legacy:query.has('old')}),
 browserConnect:()=>request('/browser/connect',{legacy:query.has('old')}),
 browserCommand:(_session,id,content,signal)=>request('/browser/command',{id,content},signal),
 async *browserFrames(_session,id,signal){const response=await fetch('/browser/frames?id='+id,{signal});let pending='';const decoder=new TextDecoder();for await(const chunk of response.body){pending+=decoder.decode(chunk,{stream:true});let end;while((end=pending.indexOf('\\n'))>=0){yield JSON.parse(pending.slice(0,end));pending=pending.slice(end+1)}}}
};
api.browser=workspaceApi(remote,'demo').browser;
window.browserDraft='已有草稿';const browserDraftListeners=new Set();
function useBrowserInput(select){const[draft,setDraft]=React.useState(window.browserDraft);React.useEffect(()=>{browserDraftListeners.add(setDraft);return()=>browserDraftListeners.delete(setDraft)},[]);const[extra,setExtra]=React.useState({});window.setExtra=setExtra;return select({draft,phase:'plain',...extra})}
const browserInputActions={setDraft(value){if(window.failBrowserDraft)throw Error('draft unavailable');window.browserDraft=value;browserDraftListeners.forEach(listener=>listener(value))}};
function BrowserTestConversation(){return <div className="sc-wb-conversation" style={{padding:18}}><p>选中网页元素，写下你希望修改的地方。</p><p style={{color:'var(--wb-muted)',lineHeight:1.8}}>说明会追加到当前对话草稿。检查后再发送，原有文字会保留。</p></div>}
`;
const source = fixture.replace('Conversation={Conversation}', 'Conversation={BrowserTestConversation}').replace("locale:()=>{language='en';render()}", "locale:(value='en')=>{language=value;render()}").replace('const controller=createWorkbench', bridge + '\nconst controller=createWorkbench')
  .replace("sessionId='demo'", "sessionId='demo' useInput={useBrowserInput} inputActions={browserInputActions}");
const bundle = await build({ stdin: { contents: source, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text', '.woff2': 'dataurl' } });
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/app.js') { response.setHeader('content-type', 'text/javascript'); response.end(bundle.outputFiles[0].contents); return; }
    if (url.pathname === '/target') {
      response.end(`<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#f8f9fc;color:#172233;font:20px system-ui"><header style="padding:22px 44px;background:#fff;border-bottom:1px solid #dde2ea">Northstar <span style="float:right;color:#66758b">Product studio</span></header><main style="padding:44px"><span style="color:#6074a7;font-size:14px">WORKSPACE PREVIEW</span><h1 style="font-size:42px;margin:16px 0">Build something useful.</h1><p style="color:#66758b">Choose an element and tell your agent what to change.</p><button id="counter" style="font:18px system-ui;padding:12px 24px;border:0;border-radius:9px;color:white;background:#526dc0" onclick="this.textContent=Number(this.textContent)+1">0</button><input id="name" aria-label="Name" placeholder="Type here" style="margin-left:16px;padding:12px;border:1px solid #cbd3e1;border-radius:8px;font:18px system-ui"><p style="margin-top:40px">Live updates: <span id="tick">0</span></p><div style="height:1200px"></div></main><script>setInterval(()=>{const node=document.getElementById('tick');node.textContent=Number(node.textContent)+1},150)</script></body></html>`); return;
    }
    if (url.pathname === '/events') {
      const abort = new AbortController(); response.on('close', () => abort.abort()); response.setHeader('content-type', 'application/x-ndjson'); response.flushHeaders();
      for await (const event of windows.events('demo', url.searchParams.get('id'), abort.signal)) response.write(JSON.stringify(event) + '\n');
      response.end(); return;
    }
    if (url.pathname === '/browser/frames') {
      const abort = new AbortController(); response.on('close', () => abort.abort());
      response.setHeader('content-type', 'application/x-ndjson'); response.flushHeaders();
      for await (const event of service.frames('demo', url.searchParams.get('id'), abort.signal)) response.write(JSON.stringify(event) + '\n');
      response.end(); return;
    }
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const api = body.legacy ? legacy : service;
    if (url.pathname === '/open') { response.end(JSON.stringify(await windows.open('demo', false))); return; }
    if (url.pathname === '/send') { windows.send('demo', body.id, body.content); response.end('{}'); return; }
    if (url.pathname === '/close') { windows.close('demo', body.id); response.end('{}'); return; }
    const reply = value => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ ok: true, value })); };
    if (url.pathname === '/browser/availability') { reply(api.availability('demo')); return; }
    if (url.pathname === '/browser/connect') { reply(await api.connect('demo', new AbortController().signal)); return; }
    if (url.pathname === '/browser/command') { reply(await api.command('demo', body.id, JSON.parse(body.content), new AbortController().signal)); return; }
    response.end('<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
  } catch (error) { if (!response.headersSent) { response.writeHead(500); response.end(error.message); } else response.destroy(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const artifacts = process.env.SC_TEST_ARTIFACTS;
const capture = async (page, name) => { if (artifacts) { await mkdir(artifacts, { recursive: true }); await page.screenshot({ path: join(artifacts, name + '.png'), animations: 'disabled' }); } };
try {
  await target.goto(base + '/target');
  await test('工作台浏览器使用真实连续画面和输入桥接', { timeout: 60000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } }), errors = [];
    page.setDefaultTimeout(5000); target.setDefaultTimeout(5000); page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/'); await page.evaluate(async () => { const c = window.test.controller; await c.visit({ file: 'a.ts' }); const view = c.view(); view.dispatch({ changes: { from: view.state.doc.length, insert: '\n// unsaved browser tab test' } }); });
    await page.locator('[data-toolbar-action=browser]').click();
    await t.test('显式开启后收到连续变化的网页；不增加页面层级', async () => {
      assert.equal(await page.locator('[data-kind=browser]').count(), 1);
      assert.equal(await page.locator('[data-file-tab="a.ts"]').count(), 1);
      await page.getByRole('checkbox', { name: '开启浏览器操作', exact: true }).check();
      await page.locator('.sc-browser-viewport[data-ready=true]').waitFor();
      const first = await page.locator('.sc-browser-screen canvas').evaluate(canvas => canvas.toDataURL());
      await page.waitForFunction(value => document.querySelector('.sc-browser-screen canvas').toDataURL() !== value, first);
      assert.equal(await page.locator('.sc-wb-dialog').count(), 0);
      await capture(page, 'browser-live-light');
    });
    await t.test('在缩放画面上框选区域，取消后丢弃预览', async () => {
      await page.getByRole('button', { name: '截取区域' }).click();
      const dialog = page.locator('dialog.sc-capture');
      await dialog.waitFor();
      const image = dialog.locator('img');
      await image.evaluate(async node => { await node.decode(); node.style.width = '380px'; });
      const box = await image.boundingBox();
      await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * .7, box.y + box.height * .7);
      await page.mouse.up();
      await dialog.locator('canvas').waitFor();
      const ratio = await dialog.evaluate(node => {
        const canvas = node.querySelector('canvas'), image = node.querySelector('img');
        return [canvas.width / image.naturalWidth, canvas.height / image.naturalHeight];
      });
      assert.ok(ratio.every(value => Math.abs(value - .5) < .02), String(ratio));
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    });
    const clickTarget = async selector => {
      try { await page.locator('.sc-browser-viewport[data-ready=true]').waitFor(); }
      catch (error) { console.log('viewport mismatch', target.viewportSize(), await page.locator('.sc-browser-viewport').evaluate(node => ({ width: node.clientWidth, height: node.clientHeight, canvas: node.querySelector('canvas')?.dataset, status: document.querySelector('.sc-browser-status')?.textContent, error: document.querySelector('.sc-browser-error')?.textContent }))); throw error; }
      const box = await target.locator(selector).boundingBox(), screen = await page.locator('.sc-browser-screen canvas').boundingBox();
      const viewport = target.viewportSize();
      await page.waitForFunction(size => { const canvas = document.querySelector('.sc-browser-screen canvas'); return Number(canvas?.dataset.viewportWidth) === size.width && Number(canvas?.dataset.viewportHeight) === size.height; }, viewport);
      await page.mouse.click(screen.x + (box.x + box.width / 2) / viewport.width * screen.width, screen.y + (box.y + box.height / 2) / viewport.height * screen.height);
    };
    await t.test('网页点击和中文输入传给同一页面', async () => {
      await clickTarget('#counter'); await target.waitForFunction(() => document.querySelector('#counter').textContent === '1');
      await page.evaluate(() => {
        const input = document.querySelector('.sc-browser-keyboard'); window.browserInputTrace = [];
        const record = event => { window.browserInputTrace.push({ event, disabled: input.disabled, focused: document.activeElement === input }); window.browserInputTrace = window.browserInputTrace.slice(-12); };
        new MutationObserver(() => record('disabled-change')).observe(input, { attributes: true, attributeFilter: ['disabled'] });
        for (const name of ['blur', 'focus', 'input']) input.addEventListener(name, () => record(name));
      });
      await clickTarget('#name'); await page.keyboard.insertText('中文说明');
      try { await target.waitForFunction(() => document.querySelector('#name').value === '中文说明'); }
      catch (error) {
        console.log('browser-input-diagnostic', JSON.stringify({ client: await page.evaluate(() => ({ active: document.activeElement?.className, trace: window.browserInputTrace })), target: await target.evaluate(() => ({ active: document.activeElement?.id, value: document.querySelector('#name').value })) }));
        throw error;
      }
    });
    await t.test('选取不会激活按钮，说明附加到原有草稿', async () => {
      await page.getByRole('button', { name: '选取元素', exact: true }).click(); await clickTarget('#counter');
      await page.getByRole('textbox', { name: '我的说明', exact: true }).fill('把这个按钮改成蓝色，文字改为“开始使用”');
      assert.equal(await target.locator('#counter').innerText(), '1');
      await capture(page, 'browser-live-note');
      await page.evaluate(() => window.setExtra({phase:'sending'}));
      await page.getByRole('button', { name: '添加到对话草稿', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '完整对话' }).waitFor();
      assert.equal(await page.evaluate(() => window.browserDraft), '已有草稿');
      await page.evaluate(() => { window.setExtra({}); window.failBrowserDraft = true; });
      await page.getByRole('button', { name: '添加到对话草稿', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '没能添加到草稿' }).waitFor();
      assert.equal(await page.getByRole('textbox', { name: '我的说明', exact: true }).inputValue(), '把这个按钮改成蓝色，文字改为“开始使用”');
      assert.equal(await page.evaluate(() => window.browserDraft), '已有草稿');
      await page.evaluate(() => { window.failBrowserDraft = false; });
      await page.getByRole('button', { name: '添加到对话草稿', exact: true }).click();
      await page.locator('.sc-browser-note').waitFor({ state: 'detached' });
      await page.getByText('已添加 1 条说明', { exact: true }).waitFor();
      const draft = await page.evaluate(() => window.browserDraft);
      assert(draft.startsWith('已有草稿\n\n网页元素说明')); assert(draft.includes('定位线索')); assert(!draft.includes('browserNote')); assert(draft.includes('#counter')); assert(draft.includes('开始使用')); assert(draft.includes(base + '/target'));
    });
    await t.test('明暗、英文、窄屏与放大后坐标不偏移', async () => {
      await page.evaluate(() => window.test.theme('idea', true)); await capture(page, 'browser-live-dark');
      await page.evaluate(() => window.test.locale()); await page.getByRole('button', { name: 'Select element', exact: true }).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator('.sc-wb-browser').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await capture(page, 'browser-live-narrow');
      await page.setViewportSize({ width: 1440, height: 960 }); await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
      await page.waitForFunction(() => document.querySelector('.sc-browser-screen canvas').getBoundingClientRect().width > 0);
      await page.locator('.sc-browser-viewport[data-ready=true]').waitFor();
      const beforeScroll = await page.locator('.sc-browser-screen canvas').evaluate(canvas => canvas.toDataURL());
      await page.locator('.sc-browser-screen').hover(); await page.mouse.wheel(0, 180);
      await target.waitForFunction(() => scrollY > 0);
      await page.waitForFunction(value => document.querySelector('.sc-browser-screen canvas').toDataURL() !== value, beforeScroll);
      await page.getByRole('button', { name: 'Select element', exact: true }).click(); await clickTarget('#counter');
      await page.getByRole('textbox', { name: 'Your note', exact: true }).waitFor();
      assert.equal(await page.locator('.sc-browser-note>code').innerText(), '#counter'); await capture(page, 'browser-live-zoom');
      await page.evaluate(() => { document.documentElement.style.zoom = ''; });
    });
    await t.test('文件和浏览器共享标签栏，固定、排序、关闭恢复保留代码内容', async () => {
      await page.evaluate(() => window.test.locale('zh'));
      const tab = page.locator('[data-kind=browser]');
      await tab.click({ button: 'right' });
      assert.equal(await page.getByRole('menuitem', { name: '重命名', exact: true }).count(), 0);
      await page.getByRole('menuitem', { name: '固定到标签栏顶部', exact: true }).click();
      assert.equal(await page.locator('[data-file-tab]').first().getAttribute('data-kind'), 'browser');
      await tab.click({ button: 'right' }); await page.getByRole('menuitem', { name: '取消固定', exact: true }).click();
      const source = await tab.boundingBox(), file = await page.locator('[data-file-tab="a.ts"]').boundingBox();
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2); await page.mouse.down();
      await page.mouse.move(file.x + 4, file.y + file.height / 2, { steps: 10 }); await page.mouse.up();
      assert.equal(await page.locator('[data-file-tab]').first().getAttribute('data-kind'), 'browser');
      await page.locator('[data-file-tab="a.ts"]>button').first().click();
      await page.locator('.sc-wb-browser').waitFor({ state: 'hidden' });
      assert.match(await page.evaluate(() => window.test.controller.view().state.doc.toString()), /unsaved browser tab test/);
      assert.equal(target.isClosed(), false); assert.equal(await target.locator('#name').inputValue(), '中文说明');
      await page.locator('[data-kind=browser]>button').first().click();
      await page.waitForFunction(() => document.querySelector('.sc-browser-screen canvas')?.width > 1 && document.querySelector('.sc-browser-status')?.dataset.live === 'true');
      await page.locator('[data-kind=browser] .sc-wb-tab-close').click();
      await page.locator('[data-kind=browser]').waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
      await page.locator('[data-file-tab="a.ts"]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '恢复刚关闭的标签', exact: true }).click();
      await page.locator('[data-kind=browser]').waitFor();
      await page.getByRole('button', { name: '选取元素', exact: true }).waitFor();
      await page.locator('.sc-browser-viewport[data-ready=true]').waitFor();
    });
    await t.test('浏览器拆分后共享网页，移动到代码分栏后只保留一份标签', async () => {
      await page.locator('[data-kind=browser]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '向右分栏', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-kind=browser]').length === 2);
      await page.waitForFunction(() => [...document.querySelectorAll('.sc-browser-status')].filter(node => node.dataset.live === 'true').length === 2);
      await capture(page, 'browser-tabs-split');
      await page.locator('[data-file-tab="a.ts"]>button').first().click();
      await page.locator('[data-editor-group]').first().locator('.sc-wb-browser').waitFor({ state: 'hidden' });
      await capture(page, 'browser-tabs-code-and-page');
      await page.locator('[data-kind=browser]>button').first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('.sc-browser-status')].filter(node => node.dataset.live === 'true').length === 2);
      const groups = page.locator('[data-editor-group]'), source = await groups.nth(1).locator('[data-kind=browser]').boundingBox(), destination = await groups.nth(0).locator('.sc-wb-tabs').boundingBox();
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2); await page.mouse.down();
      await page.mouse.move(destination.x + destination.width - 8, destination.y + destination.height / 2, { steps: 12 }); await page.mouse.up();
      await page.waitForFunction(() => document.querySelectorAll('[data-kind=browser]').length === 1);
      assert.equal(target.isClosed(), false);
    });
    await t.test('浏览器独立窗口沿用同一网页，关闭窗口不关闭原网页', async () => {
      await page.locator('[data-kind=browser]').click({ button: 'right' });
      const opened = page.waitForEvent('popup'); await page.getByRole('menuitem', { name: '在独立窗口打开', exact: true }).click();
      const popup = await opened; popup.setDefaultTimeout(5000); popup.on('pageerror', error => errors.push(error.message));
      await popup.locator('.sc-browser-viewport[data-ready=true]').waitFor();
      await popup.getByRole('button', { name: '选取元素', exact: true }).click();
      const box = await target.locator('#counter').boundingBox(), screen = await popup.locator('canvas[aria-label]').boundingBox(), viewport = target.viewportSize();
      await popup.mouse.click(screen.x + (box.x + box.width / 2) / viewport.width * screen.width, screen.y + (box.y + box.height / 2) / viewport.height * screen.height);
      await popup.getByRole('textbox', { name: '我的说明', exact: true }).waitFor();
      assert.equal(await popup.locator('.sc-browser-note>code').innerText(), '#counter');
      assert.equal(await popup.locator('.sc-wb-dialog').count(), 0);
      await popup.getByRole('textbox', { name: '我的说明', exact: true }).fill('独立窗口补充说明');
      await page.evaluate(() => window.setExtra({occurrences:[{id:'ref'}]}));
      const add = popup.getByRole('button', { name: '添加到对话草稿', exact: true });
      await add.click();
      await popup.getByRole('alert').filter({hasText:'完整对话'}).waitFor();
      assert.equal(await popup.getByRole('textbox',{name:'我的说明'}).inputValue(),'独立窗口补充说明');
      assert.equal(await page.evaluate(() => window.browserDraft.includes('独立窗口补充说明')),false);
      await page.evaluate(() => window.setExtra({}));
      await add.click();
      await page.waitForFunction(() => window.browserDraft.includes('独立窗口补充说明'));
      assert((await page.evaluate(() => window.browserDraft)).includes('开始使用'));
      await capture(popup, 'browser-tabs-window');
      await popup.close(); assert.equal(target.isClosed(), false);
      await page.close();
    });
    assert.deepEqual(errors, []);
    await t.test('地址栏访问、前进后退和刷新沿用当前网页', async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } }); page.setDefaultTimeout(5000); await page.goto(base + '/');
      await page.locator('[data-toolbar-action=browser]').click(); await page.getByRole('checkbox', { name: '开启浏览器操作', exact: true }).check();
      await page.locator('.sc-browser-viewport[data-ready=true]').waitFor();
      await page.getByRole('textbox', { name: '网页地址', exact: true }).fill(base + '/target?next');
      let releaseNavigation;
      const holdNavigation = new Promise(resolve => { releaseNavigation = resolve; });
      await page.route('**/browser/command', async route => {
        if (JSON.parse(route.request().postDataJSON().content).action === 'navigate') await holdNavigation;
        await route.continue();
      });
      try {
        await page.getByRole('button', { name: '访问', exact: true }).click();
        await page.getByRole('status').filter({ hasText: '正在加载网页…' }).waitFor();
        assert.equal(await page.getByRole('button', { name: '访问', exact: true }).isDisabled(), true);
        assert.equal(await page.getByRole('textbox', { name: '网页地址', exact: true }).isEditable(), true);
      } finally { releaseNavigation(); }
      await target.waitForURL(base + '/target?next');
      await page.getByRole('status').filter({ hasText: '实时连接' }).waitFor();
      await page.locator('.sc-browser-navigation').getByRole('button', { name: '后退', exact: true }).click(); await target.waitForURL(base + '/target');
      await page.locator('.sc-browser-navigation').getByRole('button', { name: '前进', exact: true }).click(); await target.waitForURL(base + '/target?next');
      await target.locator('#name').fill('reload check');
      await page.locator('.sc-browser-navigation').getByRole('button', { name: '刷新网页', exact: true }).click();
      await target.waitForFunction(() => document.querySelector('#name').value === '');
      await target.close();
      await page.getByRole('alert').filter({ hasText: '浏览器连接已断开' }).waitFor();
      assert.equal(await page.getByRole('checkbox', { name: '开启浏览器操作', exact: true }).isChecked(), true);
      target = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await target.goto(base + '/target');
      await page.getByRole('button', { name: '重新连接浏览器', exact: true }).click();
      await page.locator('.sc-browser-viewport[data-ready=true]').waitFor();
      await page.close();
    });
    await t.test('不兼容版本的开关禁用，显示最低版本', async () => {
      const old = await browser.newPage({ viewport: { width: 1200, height: 800 } }); await old.goto(base + '/?old');
      await old.locator('[data-toolbar-action=browser]').click();
      await old.getByText(/浏览器操作需要 DSH 0\.1\.7-alpha\.1/).waitFor();
      assert.equal(await old.getByRole('checkbox', { name: '开启浏览器操作', exact: true }).isDisabled(), true);
      await capture(old, 'browser-incompatible'); await old.close();
    });
  });
} finally { windows.dispose(); await ctx.fiber.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(()=>resolve())); await browser.close(); }
