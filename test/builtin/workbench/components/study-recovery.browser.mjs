import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fixture } from './fixture.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text', '.woff2': 'dataurl' } });
const server = createServer((request, response) => {
  if (request.url === '/app.js') {
    response.setHeader('content-type', 'text/javascript');
    response.end(app.outputFiles[0].contents);
    return;
  }
  response.setHeader('content-type', 'text/html');
  response.end('<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.SC_TEST_EXECUTABLE });

async function ready(page, url) {
  if (url) await page.goto(url);
  await page.locator('.sc-wb-status').waitFor();
  await page.evaluate(() => window.test.controller.visit({ file: 'b.ts' }));
}

async function panel(page, name) {
  const button = page.locator('.sc-wb-side-rail-right').getByRole('button', { name, exact: true });
  if (await button.getAttribute('aria-pressed') === 'false') await button.click();
}

async function ask(page, text, pinned, replacement) {
  await page.evaluate(async () => {
    const controller = window.test.controller;
    await controller.visit({ file: 'a.ts' });
    controller.view().dispatch({ selection: { anchor: 17, head: 23 } });
  });
  await page.locator('.selection-actions').getByRole('button', { name: '提问 / 修改' }).click();
  const dialog = page.locator('.sc-wb-assistant');
  if (replacement) await dialog.getByRole('button', { name: '修改', exact: true }).click();
  await dialog.getByRole('textbox', { name: '输入问题或修改要求…' }).fill(text);
  const requests = await page.evaluate(() => window.studyTest.requests);
  await dialog.getByRole('button', { name: '发送', exact: true }).click();
  await page.waitForFunction(requests => window.studyTest.requests > requests, requests);
  await page.evaluate(replacement => window.test.answer(replacement ? { kind: 'edit', replacement } : undefined), replacement);
  if (replacement) await dialog.getByRole('button', { name: '应用修改', exact: true }).waitFor();
  else await dialog.getByText('选区返回加法的结果。', { exact: true }).waitFor();
  if (pinned) await dialog.getByRole('button', { name: '固定对话', exact: true }).click();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
}

async function saved(page, kind, revision = 1) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const record = await page.evaluate(kind => window.studyTest.store('/demo', kind).read(), kind);
    if (record?.revision >= revision) return record.data;
    await delay(25);
  }
  assert.fail(`Missing study record ${kind} at revision ${revision}: ${await page.locator('.sc-wb-status').innerText()}`);
}

try {
  await test('工作台保存前版本和当前行书签可重开，恢复只改编辑器，重复行不跳转', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      await ready(page, origin + '/?study=versions');
      await page.evaluate(async () => {
        const work = window.test.controller;
        await work.savedVersions().configure(true);
        const write = async insert => {
          const view = work.view();
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert } });
          await work.save('b.ts');
        };
        await write('B\nnext'); await write('C\nnext');
        await work.savedVersions().list();
      });
      await ready(page, origin + '/?study=versions');
      const result = await page.evaluate(async () => {
        const work = window.test.controller, history = await work.savedVersions().list();
        const old = history.rows[0], disk = window.test.texts['b.ts'];
        const prior = await work.versionPreview('b.ts', old.text);
        await work.restoreVersion('b.ts', prior, 'B\nretained');
        const actual = work.view().state.doc.toString();
        work.view().dispatch({ selection: { anchor: 0 } });
        work.panel({ kind: 'navigate' });
        return [old.text, actual, disk === window.test.texts['b.ts']];
      });
      assert.deepEqual(result, ['B\nnext', 'B\nretained', true]);
      await page.locator('.sc-bookmarks summary').click();
      await page.getByRole('button', { name: '标记当前行' }).click();
      await page.locator('.sc-bookmarks').getByText(/b\.ts:1/).waitFor();
      await ready(page, origin + '/?study=versions');
      const moved = await page.evaluate(async () => {
        const work = window.test.controller, view = work.view();
        const [mark] = (await work.bookmarkStore().read()).data;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'added\nB\nretained' } });
        const first = await work.resolveBookmark(mark);
        view.dispatch({ changes: { from: 0, insert: 'B\n' } });
        return [first.line, await work.resolveBookmark(mark).then(() => 'wrong', error => error.message)];
      });
      assert.deepEqual(moved, [1, 'bookmarkMoved']);
    } finally { await page.close(); }
  });
  await test('快速对话按需查找未渲染的记录，退出恢复列表位置，编辑器仍查找文件正文', async () => {
    const page = await browser.newPage({viewport:{width:1180,height:770}});
    page.setDefaultTimeout(5000);
    try {
      await ready(page, origin + '/?study=lookup');
      await page.evaluate(async () => {
        const pins = Array.from({length:100}, (_,i) => ({
          id:'pin'+i, file:'src/test'+i+'.ts', kind:'code', line:i, character:0, from:0,to:1,original:'a',stale:false,
          messages:[{role:'user',text:(i===98 || i===23 ? '核对金额 ' : '历史问题 ') + i},{role:'assistant',text:'不查回答'}],
        }));
        await window.studyTest.store('/demo','pins').save(JSON.stringify(pins),0);
      });
      await page.reload(); await ready(page);
      await panel(page, '快速对话');
      const quick = page.locator('.sc-wb-quick'), list = quick.locator('.sc-wb-git-file-list');
      const search = quick.getByRole('searchbox',{name:'查找文件或问题摘要'});
      const header = quick.locator('.sc-wb-section');
      const count = quick.getByRole('button',{name:/查找文件或问题摘要.*100/});
      await count.waitFor();
      assert.equal(await search.count(),0);
      await list.evaluate(node=>{node.scrollTop=2400});
      await quick.getByText('历史问题 41',{exact:true}).waitFor();
      assert.equal(await quick.getByText('核对金额 98',{exact:true}).count(),0);
      await header.focus(); await page.keyboard.press('ControlOrMeta+f');
      await search.fill('核对金额');
      assert.deepEqual(await quick.locator('.sc-wb-quick-row button:first-child>span:first-child').allTextContents(),['核对金额 23','核对金额 98']);
      await search.fill('不查回答');
      await quick.getByText('无匹配').waitFor();
      await page.keyboard.press('Escape');
      await search.waitFor({state:'detached'});
      await quick.getByText('历史问题 41',{exact:true}).waitFor();
      assert.equal(await list.evaluate(node=>node.scrollTop),2400);
      await count.click();
      await search.fill(' SRC/TEST98.TS ');
      await quick.getByText('核对金额 98',{exact:true}).waitFor();
      assert.equal(await quick.locator('.sc-wb-quick-row').count(),1);
      await quick.getByRole('button',{name:'关闭',exact:true}).click();
      await page.evaluate(()=>window.test.controller.view().focus());
      await page.keyboard.press('ControlOrMeta+f');
      await page.locator('.cm-search').waitFor();
      assert.equal(await search.count(),0);
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        const c = window.test.controller, prefs = c.snapshot().preferences;
        return c.settings({...prefs,shortcuts:{...prefs.shortcuts,find:'Ctrl-Shift-k'}});
      });
      await header.focus(); await page.keyboard.press('Control+Shift+k');
      await search.fill('核对金额');
      await search.press('Enter');
      await page.waitForFunction(()=>window.test.controller.snapshot().assistant.thread?.id==='pin23');
      assert.equal(await page.evaluate(()=>window.studyTest.requests),0);
    } finally { await page.close(); }
  });
  await test('恢复固定对话与学习进度（真实 IndexedDB）', { timeout: 60000 }, async t => {
    const context = await browser.newContext({ viewport: { width: 1380, height: 920 } });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    const url = `${origin}/?study=demo`;
    const quick = page.locator('.sc-wb-quick');
    const reading = page.locator('.sc-reading-panel');
    const dialog = page.locator('.sc-wb-assistant');
    try {
      await ready(page, url);
      await t.test('重开后恢复已固定问答和已读步骤，原地切换步骤不重新请求模型', async () => {
        await ask(page, '需要保存的问题', true);
        await page.evaluate(async () => {
          const { controller } = window.test;
          await controller.visit({ file: 'b.ts' });
          controller.view().dispatch({ selection: { anchor: 4, head: 11 } });
          await controller.assistant.select();
          controller.assistant.draft('临时问题');
        });
        await dialog.getByRole('button', { name: '发送', exact: true }).click();
        await page.waitForFunction(() => window.studyTest.requests === 2);
        await page.evaluate(() => window.test.answer());
        await dialog.getByText('选区返回加法的结果。', { exact: true }).waitFor();
        await dialog.getByRole('button', { name: '关闭', exact: true }).click();
        await panel(page, '学习');
        await reading.getByRole('textbox', { name: '阅读目标' }).fill('了解项目入口');
        await reading.getByRole('button', { name: '生成阅读路径', exact: true }).click();
        await saved(page, 'reading');
        await reading.getByRole('button', { name: /入口/ }).click();
        await reading.getByText('入口为 add 函数。', { exact: true }).waitFor();
        const records = await saved(page, 'pins');
        assert.equal(records.length, 1);
        assert.equal(records[0].messages[0].text, '需要保存的问题');
        assert.deepEqual((await saved(page, 'reading', 2)).completed, [0]);
        await page.reload(); await ready(page);
        await panel(page, '快速对话'); await panel(page, '学习');
        await reading.getByText('入口为 add 函数。', { exact: true }).waitFor();
        assert.equal(await reading.getByRole('textbox', { name: '阅读目标' }).inputValue(), '了解项目入口');
        assert.equal(await reading.getByText('已读', { exact: true }).count(), 1);
        assert.equal(await quick.getByText('临时问题', { exact: true }).count(), 0);
        assert.equal(await quick.getByLabel('已固定').count(), 1);
        await quick.getByText('需要保存的问题', { exact: true }).click();
        await dialog.getByText('选区返回加法的结果。', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.test.controller.view().state.selection.main.to - window.test.controller.view().state.selection.main.from), 6);
        await dialog.getByRole('button', { name: '关闭', exact: true }).click();
        await reading.getByRole('button', { name: /入口 已读/ }).click();
        await reading.getByText('入口为 add 函数。', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.studyTest.requests), 0);
        if (process.env.SC_TEST_ARTIFACTS) {
          await mkdir(process.env.SC_TEST_ARTIFACTS, { recursive: true });
          await page.screenshot({ path: join(process.env.SC_TEST_ARTIFACTS, 'restored-conversation-and-reading.png') });
        }
      });
      await t.test('源码引用立即反馈，减少动效、键盘停止和错误重试保留说明', async () => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await ready(page);
        await reading.evaluate(panel => { panel.style.maxBlockSize = '190px'; });
        await page.evaluate(() => window.test.controller.reading.verify());
        const reference = reading.locator('.sc-reading-sources button').first();
        const notice = reading.locator('.sc-reading-reference-notice');
        await page.evaluate(() => window.test.holdRead('a.ts'));
        await reference.press('Enter');
        await reading.getByText('正在打开 a.ts 的代码引用…', { exact: true }).waitFor({ timeout: 1500 });
        assert.equal(await notice.locator('i').evaluate(element => getComputedStyle(element).animationName), 'none');
        await notice.getByRole('button', { name: '停止', exact: true }).press('Enter');
        await notice.getByText('已停止打开 a.ts 的代码引用。', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.test.readAborted('a.ts')), true);
        const retry = notice.getByRole('button', { name: '重试打开引用' });
        assert.equal(await retry.evaluate(button => button === document.activeElement), true);
        const original = await page.evaluate(() => {
          const { texts, releaseReads } = window.test;
          const original = texts['a.ts']; delete texts['a.ts']; releaseReads(); return original;
        });
        await page.keyboard.press('Enter');
        await notice.getByRole('alert').filter({ hasText: '该路径不是可编辑文件' }).waitFor();
        assert.equal(await retry.evaluate(button => button === document.activeElement), true);
        assert.equal(await retry.evaluate(button => {
          const content = button.closest('.sc-reading-content');
          const bounds = button.getBoundingClientRect(), clip = content.getBoundingClientRect();
          return bounds.top >= clip.top && bounds.bottom <= clip.bottom;
        }), true);
        await reading.getByText('入口为 add 函数。', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'b.ts');
        await page.evaluate(original => window.test.external('a.ts', original), original);
        await page.keyboard.press('Enter');
        await notice.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
        assert.equal(await page.evaluate(() => window.studyTest.requests), 0);
        await reading.evaluate(panel => { panel.style.maxBlockSize = ''; });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      });
      await t.test('同客户端的其他会话与项目没有原记录', async () => {
        for (const location of ['?study=other', '?study=demo&root=/other']) {
          await ready(page, origin + '/' + location);
          await panel(page, '快速对话'); await panel(page, '学习');
          await quick.getByText('暂无快速对话', { exact: true }).waitFor();
          assert.equal(await reading.getByRole('textbox', { name: '阅读目标' }).inputValue(), '');
          assert.equal(await page.evaluate(() => window.studyTest.requests), 0);
        }
      });
      await t.test('源码缩短或删除后仍可打开历史，旧引用显示过期', async () => {
        await ready(page, url);
        for (const text of ['// new', null]) {
          await page.evaluate(text => sessionStorage.setItem('study-test-disk', JSON.stringify({ 'a.ts': text })), text);
          await page.reload(); await ready(page);
          await panel(page, '快速对话'); await panel(page, '学习');
          await reading.getByText(/引用的代码已变化/).waitFor();
          await reading.getByText('入口为 add 函数。', { exact: true }).waitFor();
          await quick.getByText('需要保存的问题', { exact: true }).click();
          await dialog.getByText('原选区已变化，请重新选择代码', { exact: true }).waitFor();
          const previous = quick.getByTitle(/打开文件，原位置为第 \d+ 行/);
          await previous.getByText('原选区已变化', { exact: true }).waitFor();
          assert.doesNotMatch(await previous.innerText(),/a\.ts:\d+/);
          await quick.getByText('已完成', { exact: true }).waitFor();
          await dialog.getByText('选区返回加法的结果。', { exact: true }).waitFor();
          await dialog.getByRole('button', { name: '关闭', exact: true }).click();
          if (text) await page.evaluate(() => window.test.controller.view().dispatch({ changes: { from: 0, insert: ' ' } }));
          assert.equal(await page.evaluate(() => window.studyTest.requests), 0);
        }
        await page.evaluate(() => sessionStorage.removeItem('study-test-disk'));
      });
      await t.test('取消固定不会复活；保存的历史不包含待应用提案', async () => {
        await page.reload(); await ready(page);
        await panel(page, '快速对话');
        await quick.getByText('需要保存的问题', { exact: true }).click();
        const revision = await page.evaluate(async () => (await window.studyTest.store('/demo', 'pins').read()).revision);
        await dialog.getByRole('button', { name: '取消固定对话', exact: true }).click();
        assert.deepEqual(await saved(page, 'pins', revision + 1), []);
        await page.reload(); await ready(page);
        await panel(page, '快速对话');
        await quick.getByText('暂无快速对话', { exact: true }).waitFor();
        await ask(page, '请修改固定选区', true, 'privateReplacement');
        const [record] = await saved(page, 'pins', revision + 2);
        assert.deepEqual(record.messages.map(item => item.role), ['user']);
        assert.equal(JSON.stringify(record).includes('privateReplacement'), false);
      });
      await t.test('同一记录的旧窗口无法覆盖新版本，底栏保留冲突提示', async () => {
        const other = await context.newPage();
        other.setDefaultTimeout(5000);
        await ready(other, url);
        const before = await page.evaluate(async () => (await window.studyTest.store('/demo', 'pins').read()).revision);
        await panel(other, '快速对话');
        await other.locator('.sc-wb-quick').getByText('请修改固定选区', { exact: true }).click();
        await other.locator('.sc-wb-assistant').getByRole('button', { name: '取消固定对话', exact: true }).click();
        assert.deepEqual(await saved(other, 'pins', before + 1), []);
        await quick.getByText('请修改固定选区', { exact: true }).click();
        await dialog.getByRole('button', { name: '取消固定对话', exact: true }).click();
        await page.locator('.sc-wb-status').getByText(/另一窗口已更新本地记录/).waitFor();
        assert.deepEqual(await saved(page, 'pins', before + 1), []);
        await page.evaluate(() => {
          const { groups } = window.test.controller;
          groups.activate(groups.split(groups.snapshot().active, 'right'));
        });
        await page.locator('.sc-wb-status').getByText(/另一窗口已更新本地记录/).waitFor();
        await other.close();
      });
    } finally { await context.close(); assert.deepEqual(errors, []); }
  });
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
