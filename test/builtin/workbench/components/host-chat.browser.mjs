import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { extname, relative } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import { fixture } from './fixture.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const baseline = process.env.SC_TEST_RENDER_BASELINE;
const source = baseline ? [{
  name: 'workbench-baseline',
  setup(builder) {
    const changed = new Set(execFileSync('git', ['diff', '--name-only', baseline, '--', 'builtin'], { cwd: repo, encoding: 'utf8' }).trim().split('\n'));
    builder.onLoad({ filter: /\.(?:js|jsx)$/ }, args => {
      const file = relative(repo, args.path);
      if (!changed.has(file)) return;
      return { contents: execFileSync('git', ['show', `${baseline}:${file}`], { cwd: repo, encoding: 'utf8' }),
        loader: extname(file).slice(1) };
    });
  },
}] : [];
const bundle = await build({ absWorkingDir: repo, stdin: { contents: fixture, resolveDir: repo, loader: 'jsx' },
  bundle: true, write: false, plugins: source, loader: { '.css': 'text', '.woff2': 'dataurl' } });
const controlsStyles = await Promise.all(['theme.css', 'style.css'].map(name =>
  readFile(new URL(`../../../../builtin/ui/${name}`, import.meta.url), 'utf8'),
));
const workbenchStyle = baseline
  ? execFileSync('git', ['show', `${baseline}:builtin/workbench/style.css`], { cwd: repo, encoding: 'utf8' })
  : await readFile(new URL('../../../../builtin/workbench/style.css', import.meta.url), 'utf8');

// DSH publishes text settings on body and uses both raw sizes and precomputed Markdown shorthands.
const html = `<!doctype html><meta charset="utf-8"><style>
html,body,#root {height:100%;margin:0}
body {
  --dsh-content-font-size:14px;
  --dsh-content-font-size-secondary:calc(var(--dsh-content-font-size) - 1px);
  --dsw-font-markdown-base:var(--dsh-content-font-size)/1.7 sans-serif;
  --dsw-font-markdown-h2:700 calc(var(--dsh-content-font-size) + 5px)/1.5 sans-serif;
  --dsw-font-markdown-table:var(--dsh-content-font-size-secondary)/1.7 sans-serif;
}
.fixture-chat {display:flex;flex-direction:column}
.fixture-transcript {flex:1;min-height:0;overflow:auto;scrollbar-width:none;padding-inline:24px}
.fixture-transcript > [data-chat-flow] {width:100%;max-width:448px;margin-inline:auto}
.fixture-input {box-sizing:border-box;align-self:center;width:calc(100% - 16px);max-width:480px}
.fixture-chat[data-fixture-rail] {container-type:inline-size;position:relative;--dsh-composer-side-clearance:8px}
.fixture-rail-slot {height:0;z-index:1;pointer-events:none}
[data-fixture-rail=inside] .fixture-rail-slot {position:sticky;top:0}
[data-fixture-rail=outside] .fixture-rail-slot {position:absolute;inset:0 0 auto}
.fixture-turn-rail {--turn-rail-band:200px;position:absolute;top:60px;right:12px;width:28px;pointer-events:auto}
.fixture-turn-rail button {display:block;width:100%;padding:0}
@container (max-width:900px){
  [data-fixture-rail=inside] .fixture-rail-slot,[data-fixture-rail=outside] .fixture-turn-rail {display:none}
}
.fixture-user,.fixture-input {font-size:var(--dsh-content-font-size,14px)}
.fixture-status {font-size:var(--dsh-content-font-size-secondary,13px)}
.fixture-markdown {font:var(--dsw-font-markdown-base)}
.fixture-markdown h2 {font:var(--dsw-font-markdown-h2)}
.fixture-markdown td {font:var(--dsw-font-markdown-table)}
.fixture-markdown pre {font:var(--dsh-code-font-size,11px) monospace;overflow:auto}
.fixture-markdown pre:has(code), [data-message-bubble] {white-space:pre-wrap;word-break:break-all}
[data-conversation-content],#conversation-frame {height:100%}
</style><style>${controlsStyles.join('\n')}</style><p class="fixture-markdown" id="main-chat">主会话</p><div id="conversation-frame"><main data-conversation-content><div id="root"></div></main></div><script src="/app.js"></script>`;
const server = createServer((request, response) => {
  if (request.url === '/app.js') {
    response.setHeader('content-type', 'text/javascript');
    response.end(bundle.outputFiles[0].contents);
    return;
  }
  response.setHeader('content-type', 'text/html');
  response.end(html);
});
const chatSettings = page => page.getByRole('button', { name: '对话显示设置', exact: true });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

try {
  const engine = process.env.SC_TEST_BROWSER === 'webkit' ? webkit : chromium;
  const browser = await engine.launch({ headless: true, executablePath: process.env.SC_TEST_EXECUTABLE || undefined });
  try {
    await test('长对话滚动历史时，几何查询不会随历史长度线性增加', { timeout: 12_000 }, async t => {
      const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&rail=outside&performance`);
        await page.locator('[data-chat-anchor-key=perf-649]').waitFor({ state: 'attached' });
        const sample = await page.evaluate(async () => {
          const transcript = document.querySelector('.fixture-transcript');
          const nextFrame = () => new Promise(requestAnimationFrame);
          await nextFrame();
          await nextFrame();
          const original = Element.prototype.getBoundingClientRect;
          let reads = 0;
          Element.prototype.getBoundingClientRect = function () {
            if (this.matches('[data-chat-flow-kind=user]')) reads++;
            return original.call(this);
          };
          const times = [];
          try {
            let previous = await nextFrame();
            for (let step = 1; step <= 24; step++) {
              transcript.scrollTop = 220 * step;
              const now = await nextFrame();
              times.push(now - previous); previous = now;
            }
            await nextFrame();
            return { reads, longestMs: Math.max(...times), longFrames: times.filter(ms => ms > 25).length };
          } finally { Element.prototype.getBoundingClientRect = original; }
        });
        t.diagnostic(JSON.stringify(sample));
        assert.ok(sample.reads < 300, '24 帧只在历史列表中定位当前轮次');
      } finally { await page.close(); }
    });
    await test('快速提问在帧内合并增量，只更新回答面板，完成后显示完整内容', { timeout: 12_000 }, async t => {
      const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&performance`);
        await page.waitForFunction(() => window.test && !window.test.controller.snapshot().indexing);
        await page.evaluate(async () => {
          const controller = window.test.controller;
          await controller.visit({ file: 'a.ts' });
          controller.view().dispatch({ selection: { anchor: 4, head: 12 } });
        });
        await page.locator('.selection-actions').getByRole('button', { name: '提问 / 修改', exact: true }).click();
        const dialog = page.locator('.sc-wb-assistant');
        await dialog.getByRole('textbox', { name: '输入问题或修改要求…', exact: true }).fill('解释这段代码');
        await dialog.getByRole('button', { name: '发送', exact: true }).click();
        await page.waitForFunction(() => window.test.answerRequests.length === 1);
        const sample = await page.evaluate(async () => {
          const { controller, answerRequests } = window.test, request = answerRequests[0];
          const first = window.toolbarRenders, initial = controller.editorSnapshot();
          let publishes = 0;
          const unsubscribe = controller.subscribe(() => { publishes++; });
          try {
            const nextFrame = () => new Promise(requestAnimationFrame);
            const frameGaps = [];
            let previous = await nextFrame();
            for (let burst = 0; burst < 18; burst++) {
              for (let index = 0; index < 32; index++) request.progress({ kind: 'delta', text: '字' });
              const now = await nextFrame();
              frameGaps.push(now - previous); previous = now;
            }
            await nextFrame();
            return { publishes, toolbarRenders: window.toolbarRenders - first, sameEditorSnapshot: controller.editorSnapshot() === initial,
              longestMs: Math.max(...frameGaps), longFrames: frameGaps.filter(ms => ms > 25).length, partial: controller.snapshot().assistant.thread.partial.length };
          } finally { unsubscribe(); }
        });
        t.diagnostic(JSON.stringify(sample));
        assert.equal(sample.partial, 576);
        assert.ok(sample.publishes <= 19);
        assert.equal(sample.toolbarRenders, 0);
        assert.equal(sample.sameEditorSnapshot, true);
        await page.evaluate(() => window.test.answer({ kind: 'ask', text: '完整回答' }));
        await dialog.getByText('完整回答', { exact: true }).waitFor();
        await dialog.getByRole('button', { name: '关闭', exact: true }).click();
        const selectionUpdates = await page.evaluate(async () => {
          const { controller } = window.test, view = controller.view();
          let updates = 0;
          const unsubscribe = controller.subscribe(() => { updates++; });
          try {
            for (let head = 13; head <= 40; head++) {
              view.dispatch({ selection: { anchor: 4, head }, userEvent: 'select.pointer' });
            }
            await new Promise(requestAnimationFrame);
            return { updates, selectedLength: controller.snapshot().cursor.length };
          } finally { unsubscribe(); }
        });
        assert.equal(selectionUpdates.selectedLength, 36);
        assert.ok(selectionUpdates.updates <= 2, JSON.stringify(selectionUpdates));
      } finally { await page.close(); }
    });
    await test('长对话滚动、拖右栏和切标签期间保持可操作', { timeout: 30_000 }, async t => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&rail=outside&diagram&performance`);
        await page.waitForFunction(() => window.test && !window.test.controller.snapshot().indexing);
        await page.evaluate(async () => {
          const { controller } = window.test;
          await controller.visit({ file: 'a.ts', keep: true });
          await controller.visit({ file: 'b.ts', keep: true });
        });
        const client = engine === chromium ? await page.context().newCDPSession(page) : null;
        await client?.send('Performance.enable');
        if (process.env.SC_TEST_RENDER_STRESS) await client?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        const split = page.getByRole('separator', { name: '调整右侧栏宽度', exact: true });
        await split.evaluate(node => node.addEventListener('pointerdown', event => { node.renderTestPointer = event.pointerId; }, { once: true }));
        const box = await split.boundingBox(), start = box.x + box.width / 2, y = box.y + 80;
        const before = await client?.send('Performance.getMetrics');
        await page.mouse.move(start, y);
        await page.mouse.down();
        const sample = await split.evaluate(async (node, { start, y }) => {
          const pane = document.querySelector('.sc-wb-conversation-pane'), transcript = document.querySelector('.fixture-transcript');
          const reply = document.querySelector('.fixture-markdown p'), original = reply.textContent;
          const initial = pane.clientWidth, nextFrame = () => new Promise(requestAnimationFrame), gaps = [];
          let previous = await nextFrame();
          for (let step = 1; step <= 40; step++) {
            const pointerId = node.renderTestPointer;
            node.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId, clientX: start - step * 2.5, clientY: y }));
            transcript.scrollTop += 110;
            reply.firstChild.appendData(' 一段新的回答');
            const now = await nextFrame();
            gaps.push(now - previous); previous = now;
          }
          await nextFrame();
          reply.textContent = original;
          const sorted = [...gaps].sort((a, b) => a - b);
          const moved = start - node.getBoundingClientRect().left - node.getBoundingClientRect().width / 2;
          return { widthChange: pane.clientWidth - initial, dividerMoved: Math.round(moved), longestMs: sorted.at(-1), p95Ms: sorted[37], longFrames: gaps.filter(ms => ms > 25).length };
        }, { start, y });
        await page.mouse.move(start - 100, y);
        await page.mouse.up();
        await page.locator('[data-file-tab="a.ts"] button').first().click();
        await page.waitForFunction(() => window.test.controller.snapshot().file === 'a.ts');
        assert.match(await page.locator('.cm-content').innerText(), /return value \+ 1/);
        assert.ok(sample.dividerMoved >= 85, '拖动期间分隔线跟随鼠标');
        assert.equal(sample.widthChange, baseline ? 100 : 0, '长对话只在松手后重新排版');
        assert.equal(await page.evaluate(() => window.test.controller.layout.snapshot().reading), 480);
        const after = await client?.send('Performance.getMetrics');
        const metric = name => {
          const get = data => data?.metrics.find(item => item.name === name)?.value;
          return after ? Math.round((get(after) - get(before)) * 1000) : undefined;
        };
        t.diagnostic(JSON.stringify({ ...sample, layoutMs: metric('LayoutDuration'), scriptMs: metric('ScriptDuration'), taskMs: metric('TaskDuration') }));

        if (baseline) return;
        await page.setViewportSize({ width: 1000, height: 840 });
        await page.waitForFunction(() => document.querySelector('.sc-wb-body').clientWidth <= 1000);
        const tight = await split.boundingBox();
        const tightX = tight.x + tight.width / 2, tightY = tight.y + 80;
        await page.mouse.move(tightX, tightY);
        await page.mouse.down();
        await page.mouse.move(tightX - 100, tightY);
        await split.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const bounded = await split.boundingBox();
        await page.mouse.up();
        const released = await split.boundingBox();
        assert.ok(Math.abs(bounded.x - released.x) <= 1, '分隔线预览遵守窄窗口的实际侧栏宽度上限');
        assert.equal(await page.evaluate(() => window.test.controller.layout.snapshot().reading), 480, '已经达到上限时保留宽窗口的偏好');
      } finally { await page.close(); }
    });
    await test('连续输出时，用量气泡跟随贴底输入框且保持在视口内', async t => {
      const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
      try {
        if (!await page.evaluate(() => CSS.supports('position-area: top span-right'))) {
          t.skip('浏览器不支持宿主使用的 CSS 锚点定位');
          return;
        }
        await page.setContent(`<!doctype html><meta charset="utf-8"><style>
          [data-conversation-scroll] { display:flex; flex-direction:column; position:relative; overflow:auto;
            height:580px; width:410px; margin:20px auto; }
          [data-chat-flow] { flex:1 0 auto; min-height:1100px }
          [data-composer-seat] { flex:none; position:sticky; bottom:0; margin-top:auto; will-change:transform;
            overflow-anchor:none; background:white; }
          [data-composer-card] { display:block; width:90% }
          [data-composer-dock] { display:flex }
          [data-composer-dock] > span { display:inline-flex; anchor-name:--dsh-context-fixture }
          .host-usage { position:fixed; position-area:none; align-self:end; justify-self:start; height:fit-content;
            box-sizing:border-box; width:min(264px,calc(100vw - 24px)); padding:12px; background:white;
            top:12px; bottom:max(12px,calc(anchor(top) + 8px)); left:max(12px,anchor(left)); right:12px; }
        </style><style>${workbenchStyle}</style>
        <div data-conversation-scroll><div data-chat-flow></div><div data-composer-seat>
        <textarea data-composer-card></textarea><div data-composer-dock><span>
        <button aria-haspopup="dialog" aria-expanded="false">上下文已用 12%</button></span></div></div></div>`);
        const trigger = page.getByRole('button', { name: '上下文已用 12%' });
        await trigger.evaluate(node => {
          node.onclick = () => {
            document.body.insertAdjacentHTML('beforeend',
              '<div role="dialog" aria-label="上下文用量" class="host-usage" style="position-anchor:--dsh-context-fixture">用量详情</div>');
            node.setAttribute('aria-expanded', 'true');
          };
          const transcript = node.closest('[data-conversation-scroll]');
          transcript.scrollTop = transcript.scrollHeight;
        });
        await trigger.click();
        const panel = page.getByRole('dialog', { name: '上下文用量' });
        const gap = () => panel.evaluate(async node => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const trigger = document.querySelector('[data-composer-dock] button').getBoundingClientRect();
          const bounds = node.getBoundingClientRect();
          return { gap: Math.round(trigger.top - bounds.bottom), left: bounds.left, right: bounds.right };
        });
        const transcript = page.locator('[data-conversation-scroll]');
        for (const follow of [true, true, false, false, true]) {
          await transcript.evaluate((node, follow) => {
            const answer = node.querySelector('[data-chat-flow]');
            answer.style.minHeight = `${answer.offsetHeight + 78}px`;
            if (follow) node.scrollTop = node.scrollHeight;
          }, follow);
          const bounds = await gap();
          assert.equal(bounds.gap, 8, '气泡与用量按钮上边缘保持 8 像素');
          assert.ok(bounds.left >= 12 && bounds.right <= 948);
        }
        await page.setViewportSize({ width: 640, height: 560 });
        await transcript.evaluate(node => {
          Object.assign(node.style, { width: '260px', height: '450px', marginRight: '0' });
          node.querySelector('[data-composer-dock]').style.justifyContent = 'flex-end';
          node.scrollTop = node.scrollHeight;
        });
        const narrow = await gap();
        assert.equal(narrow.gap, 8);
        assert.ok(narrow.left >= 12 && narrow.right <= 628);
      } finally { await page.close(); }
    });
    for (const placement of ['outside', 'inside']) {
      await test(`对话记录可搜索，宿主轮次导航可在窄栏跳转（${placement}）`, async () => {
        const page = await browser.newPage({ viewport: { width: 1400, height: 750 }, reducedMotion: 'reduce' });
        try {
          await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&rail=${placement}`);
          const chat = page.locator('.sc-wb-host-chat');
          const transcript = chat.locator('.fixture-transcript');
          const history = page.getByRole('combobox', { name: '对话记录' });
          const rail = chat.getByRole('navigation', { name: '轮次导航' });
          await page.locator('.sc-wb-conversation-heading').getByRole('combobox', { name: '对话记录' }).waitFor();
          for (const width of [420, 260]) {
            await page.evaluate(width => window.test.controller.layout.change({ reading: width, conversationText: { answerInset: 0 } }), width);
            await page.waitForFunction(width => document.querySelector('.sc-wb-host-chat').clientWidth === width &&
              document.querySelector('.sc-wb-conversation-pane').hasAttribute('data-wb-inset-aligned'), width);
            const bounds = await chat.evaluate(node => {
              const flow = node.querySelector('[data-chat-flow]').getBoundingClientRect();
              const input = node.querySelector('textarea').getBoundingClientRect();
              const rail = node.querySelector('nav').getBoundingClientRect();
              const scrollport = node.querySelector('.fixture-transcript');
              return { left: flow.left - input.left, right: flow.right - input.right,
                clearance: node.getBoundingClientRect().right - rail.right, width: rail.width,
                overflow: scrollport.scrollWidth - scrollport.clientWidth };
            });
            assert.deepEqual(bounds, { left: 0, right: 0, clearance: 1, width: 14, overflow: 0 });
            const [historyBounds, settingsBounds] = await Promise.all([history.boundingBox(), chatSettings(page).boundingBox()]);
            assert.ok(historyBounds.width > 40 && historyBounds.x + historyBounds.width < settingsBounds.x);
            assert.ok(Math.abs(historyBounds.y - settingsBounds.y) < 4);
          }
          await history.click();
          const filter = page.getByRole('searchbox', { name: '搜索已载入的提问' });
          await filter.fill('找不到的提问');
          await page.getByText('没有找到匹配的提问').waitFor();
          await filter.fill('末尾关键词');
          assert.equal(await page.getByRole('option').count(), 1);
          await filter.press('Enter');
          assert.equal(await history.getAttribute('data-value'), 'history-2');
          const offset = key => transcript.evaluate((node, key) =>
            node.querySelector(`[data-chat-anchor-key="${key}"]`).getBoundingClientRect().top - node.getBoundingClientRect().top, key);
          assert.ok(Math.abs(await offset('history-2') - 24) <= 1);
          await page.getByRole('button', { name: '查看回复', exact: true }).click();
          assert.ok(Math.abs(await offset('reply-2') - 24) <= 1);
          await rail.getByRole('button', { name: '第 1 轮' }).click();
          await page.waitForFunction(() => document.querySelector('.sc-wb-question-nav [role=combobox]').dataset.value === 'history-1');
          assert.ok(Math.abs(await offset('history-1') - 24) <= 1);
        } finally {
          await page.close();
        }
      });
    }
    await test('回答不断追加时，历史提问不重复测量，新的提问仍加入下拉框', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 750 }, reducedMotion: 'reduce' });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&rail=inside`);
        const history = page.getByRole('combobox', { name: '对话记录' });
        await history.waitFor();
        const measured = await page.locator('[data-chat-anchor-key="reply-2"]').evaluate(async reply => {
          const row = reply.parentElement.querySelector('[data-chat-anchor-key="history-2"]');
          const rectangle = row.getBoundingClientRect;
          let calls = 0;
          row.getBoundingClientRect = () => { calls++; return rectangle.call(row); };
          try {
            for (let index = 0; index < 8; index++) {
              reply.append(document.createTextNode(' 流式回答'));
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            }
            return calls;
          } finally { row.getBoundingClientRect = rectangle; }
        });
        assert.equal(measured, 0, '连续输出不应反复测量历史提问的位置');
        await page.locator('[data-chat-flow]').first().evaluate(node => node.insertAdjacentHTML('beforeend',
          '<p data-chat-flow-kind="user" data-chat-anchor-key="history-3">最新提问</p>'));
        await history.click();
        await page.getByRole('option', { name: '最新提问' }).waitFor();
      } finally { await page.close(); }
    });
    await test('宿主会话随侧栏宽度调整字号，并保留正常的输入和滚动', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      const chat = page.locator('.sc-wb-host-chat');
      const composer = chat.getByRole('textbox', { name: '宿主输入框' });
      await composer.fill('切换宽度时保留输入');

      for (const [width, referenceWidth, hostSize, bodySize, secondarySize, codeSize] of [
        [320, 480, 14, 12, 11, 11], [420, 448, 14, 13.125, 12.1875, 11], [560, 480, 14, 14, 13, 11],
        [320, 400, 20, 16, 15.2, 16], [320, 480, 12, 12, 11, 11], [260, 480, 11, 11, 10, 11],
      ]) {
        await page.evaluate(({ width, referenceWidth, hostSize, codeSize }) => {
          window.test.controller.layout.change({ reading: width });
          document.body.style.setProperty('--dsh-content-font-size', `${hostSize}px`);
          document.body.style.setProperty('--dsh-code-font-size', `${codeSize}px`);
          document.querySelector('#conversation-frame').style.setProperty('--dsh-chat-user-width', `${referenceWidth}px`);
        }, { width, referenceWidth, hostSize, codeSize });
        await page.waitForFunction(({ width, referenceWidth }) =>
          Number(document.querySelector('.sc-wb-conversation-pane').style.getPropertyValue('--wb-conversation-scale')) === Math.min(1, width / referenceWidth),
        { width, referenceWidth });
        const layout = await chat.evaluate(node => {
          const font = target => parseFloat(getComputedStyle(node.querySelector(target)).fontSize);
          const transcript = node.querySelector('.fixture-transcript');
          const code = node.querySelector('pre');
          transcript.scrollTop = 100;
          code.scrollLeft = 50;
          return {
            width: node.clientWidth, main: parseFloat(getComputedStyle(document.querySelector('#main-chat')).fontSize),
            user: font('.fixture-user'), answer: font('.fixture-markdown p'), heading: font('h2'), status: font('.fixture-status'),
            table: font('td'), input: font('textarea'), code: font('pre'),
            answerLine: parseFloat(getComputedStyle(node.querySelector('.fixture-markdown p')).lineHeight),
            overflow: transcript.scrollWidth - transcript.clientWidth,
            scroll: transcript.scrollTop, codeScroll: code.scrollLeft,
          };
        });
        assert.equal(layout.width, width);
        assert.equal(layout.main, hostSize);
        for (const measured of [layout.user, layout.answer, layout.input]) assert.ok(Math.abs(measured - bodySize) <= .02, JSON.stringify(layout));
        for (const measured of [layout.status, layout.table]) assert.ok(Math.abs(measured - secondarySize) <= .02, JSON.stringify(layout));
        assert.ok(layout.heading > bodySize);
        assert.equal(layout.code, codeSize);
        assert.ok(Math.abs(layout.answerLine / layout.answer - (1.4 + .3 * Math.min(1, width / referenceWidth))) < .01, JSON.stringify(layout));
        assert.ok(layout.overflow <= 1, JSON.stringify(layout));
        assert.equal(layout.scroll, 100);
        assert.equal(layout.codeScroll, 50);
        assert.equal(await composer.inputValue(), '切换宽度时保留输入');
      }
      assert.deepEqual(errors, []);
      await page.close();
    });
    await test('框线图完整适配宽度，保留原行、空格和相对位置', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&diagram`);
      let previous = [];
      for (const [width, referenceWidth] of [[650, 480], [420, 480], [260, 480], [260, 660]]) {
        await page.evaluate(({ width, referenceWidth }) => {
          window.test.controller.layout.change({ reading: width });
          document.querySelector('#conversation-frame').style.setProperty('--dsh-chat-user-width', `${referenceWidth}px`);
        }, { width, referenceWidth });
        await page.waitForFunction(({ width, referenceWidth }) => {
          const pane = document.querySelector('.sc-wb-conversation-pane');
          return pane?.querySelectorAll('[data-wb-diagram]').length === 3 &&
            Number(pane.style.getPropertyValue('--wb-conversation-scale')) === Math.min(1, width / referenceWidth);
        }, { width, referenceWidth });
        const diagrams = await page.locator('[data-wb-diagram]').evaluateAll(nodes => nodes.map(node => {
          const content = node.querySelector('code') ?? node;
          const range = document.createRange();
          range.selectNodeContents(content);
          const style = getComputedStyle(node);
          const rows = new Set([...range.getClientRects()].filter(rect => rect.width > 0).map(rect => rect.top));
          return { text: content.textContent, rows: rows.size, size: parseFloat(style.fontSize), wrap: style.whiteSpace,
            overflow: range.getBoundingClientRect().right - node.getBoundingClientRect().right, scroll: style.overflowX };
        }));
        for (const [index, diagram] of diagrams.entries()) {
          assert.match(diagram.text, /\[PLE 注入\?\] {34}│/);
          assert.equal(diagram.rows, 12, JSON.stringify(diagram));
          assert.equal(diagram.wrap, 'pre');
          assert.equal(diagram.scroll, 'clip');
          assert.ok(diagram.overflow <= 1, JSON.stringify(diagram));
          if (previous.length) assert.ok(diagram.size <= previous[index].size + .01, JSON.stringify(diagrams));
        }
        previous = diagrams;
      }
      const code = page.locator('pre[data-wb-diagram] > code');
      await code.evaluate(node => {
        node.textContent = node.textContent.replace('[PLE 注入?]', '[PLE 注入?]' + '━'.repeat(180));
      });
      await page.waitForFunction(previousSize =>
        parseFloat(getComputedStyle(document.querySelector('pre[data-wb-diagram]')).fontSize) < previousSize,
      previous[1].size);
      const fits = await code.evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().right <= node.parentElement.getBoundingClientRect().right;
      });
      assert.equal(fits, true);
      await page.close();
    });
    await test('拖动右栏时实时调整宽度，松开后只提交一次布局设置', async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat&diagram`);
        await page.waitForFunction(() => window.test?.controller && document.querySelectorAll('[data-wb-diagram]').length === 3);
        const split = page.getByRole('separator', { name: '调整右侧栏宽度', exact: true });
        const box = await split.boundingBox();
        const start = await page.evaluate(() => {
          const { layout } = window.test.controller;
          window.widthCommits = 0;
          layout.subscribe(() => { window.widthCommits++; });
          return layout.snapshot().reading;
        });
        await page.mouse.move(box.x + box.width / 2, box.y + 80);
        await page.mouse.down();
        await page.mouse.move(box.x - 100, box.y + 80, { steps: 10 });
        await page.waitForFunction(start => document.querySelector('.sc-wb-conversation-pane').clientWidth > start + 80, start);
        assert.equal(await page.evaluate(() => window.widthCommits), 0);
        await page.mouse.up();
        await page.waitForFunction(start => window.test.controller.layout.snapshot().reading > start + 80, start);
        assert.equal(await page.evaluate(() => window.widthCommits), 1);
        const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('dsh-super-code-workbench-layout')).reading);
        assert.equal(persisted, Number(await split.getAttribute('aria-valuenow')));
      } finally { await page.close(); }
    });
    await test('对话设置可折叠，支持点击、滚动和输入，刷新后恢复展开与折叠状态', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      const heading = page.locator('.sc-wb-conversation-heading');
      const collapse = heading.getByRole('button', { name: '对话', exact: true });
      const settings = chatSettings(page);
      const controls = page.getByRole('group', { name: '对话显示设置', exact: true });
      const font = controls.getByRole('textbox', { name: '字号' });
      const spacing = controls.getByRole('textbox', { name: '行距' });
      const reset = controls.getByRole('button', { name: '重置字号行距' });
      assert.equal(await settings.getAttribute('aria-expanded'), 'false');
      assert.equal(await controls.count(), 0);
      await settings.click();
      await font.waitFor();
      assert.equal(await reset.getAttribute('title'), null);
      assert.equal(await reset.isDisabled(), true);
      assert.equal(await font.getAttribute('placeholder'), '自动');
      assert.equal(await font.inputValue(), '');
      assert.equal(await spacing.inputValue(), '');
      await controls.getByRole('button', { name: '增大字号' }).click();
      assert.equal(await font.inputValue(), '10');
      await controls.getByRole('button', { name: '减小字号' }).click();
      assert.equal(await font.inputValue(), '');
      const wheelValue = async (field, index, delta, value) => {
        await field.hover();
        await page.mouse.wheel(0, delta);
        await page.waitForFunction(({ index, value }) =>
          document.querySelectorAll('.sc-wb-conversation-adjustment input')[index].value === value, { index, value });
      };
      await wheelValue(font, 0, -120, '10');
      await wheelValue(font, 0, -120, '11');
      await wheelValue(font, 0, 120, '10');
      await wheelValue(font, 0, 120, '');
      await wheelValue(font, 0, 120, '32');
      await wheelValue(font, 0, -120, '');
      await wheelValue(spacing, 1, 120, '2.4');
      await wheelValue(spacing, 1, -120, '');
      await wheelValue(spacing, 1, -120, '1');
      const answer = page.locator('.fixture-markdown p').filter({ hasText: '回答正文' });
      await page.waitForFunction(() => {
        const style = getComputedStyle(document.querySelector('.fixture-chat .fixture-markdown p'));
        return parseFloat(style.lineHeight) === parseFloat(style.fontSize);
      });
      await page.reload();
      await spacing.waitFor();
      assert.equal(await spacing.inputValue(), '1');
      await wheelValue(spacing, 1, 120, '');
      await spacing.press('ArrowUp');
      assert.equal(await spacing.inputValue(), '1');
      await spacing.press('ArrowDown');
      assert.equal(await spacing.inputValue(), '');
      await font.fill('14');
      await font.press('Enter');
      await spacing.fill('1.9');
      await spacing.press('Enter');
      await wheelValue(spacing, 1, 120, '1.8');
      await answer.evaluate(node => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const computed = await answer.evaluate(node => ({ font: getComputedStyle(node).fontSize, line: parseFloat(getComputedStyle(node).lineHeight) }));
      assert.equal(computed.font, '14px');
      assert.ok(Math.abs(computed.line - 25.2) < .02);
      assert.equal(await collapse.getAttribute('aria-expanded'), 'true');
      await page.evaluate(() => window.test.controller.layout.change({ reading: 260, panes: { learning: true } }));
      await page.waitForFunction(() => document.querySelector('.sc-wb-conversation-heading').clientWidth === 260);
      const [headingBounds, controlsBounds, settingsBounds] = await Promise.all([heading.boundingBox(), controls.boundingBox(), settings.boundingBox()]);
      assert.ok(controlsBounds.y >= headingBounds.y + headingBounds.height);
      assert.ok(headingBounds.x + headingBounds.width - settingsBounds.x - settingsBounds.width <= 8);
      await page.reload();
      await font.waitFor();
      assert.equal(await font.inputValue(), '14');
      assert.equal(await spacing.inputValue(), '1.8');
      await page.locator('[data-toolbar-action=settings]').click();
      const pageSettings = page.locator('.sc-wb-settings');
      await pageSettings.getByRole('searchbox', { name: '搜索设置' }).fill('对话显示设置');
      const settingsFont = pageSettings.getByRole('textbox', { name: '字号', exact: true });
      assert.equal(await settingsFont.inputValue(), '14');
      await settingsFont.fill('16'); await settingsFont.press('Enter');
      assert.equal(await font.inputValue(), '16');
      await page.evaluate(() => window.test.controller.panel(null));
      const controlBounds = () => controls.evaluate(node => Array.from(
        node.querySelectorAll('.sc-wb-conversation-auto, .sc-wb-conversation-adjustment input'),
        control => ({ left: control.offsetLeft, width: control.offsetWidth }),
      ));
      const manualBounds = await controlBounds();
      assert.equal(manualBounds.length, 4);
      assert.ok(manualBounds[0].left + manualBounds[0].width <= manualBounds[1].left);
      assert.ok(manualBounds[1].left + manualBounds[1].width <= manualBounds[2].left);
      await reset.click();
      assert.equal(await font.inputValue(), '');
      assert.equal(await spacing.inputValue(), '');
      assert.equal(await reset.isDisabled(), true);
      assert.deepEqual(await controlBounds(), manualBounds);
      await settings.click();
      await page.reload();
      assert.equal(await settings.getAttribute('aria-expanded'), 'false');
      assert.equal(await controls.count(), 0);
      await page.close();
    });
    await test('重置气泡在指针进入时即时出现，显示在按钮上方', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      await chatSettings(page).click();
      const reset = page.getByRole('button', { name: '重置字号行距' });
      const bubble = page.getByRole('tooltip').filter({ hasText: '重置字号行距' });
      for (const dark of [false, true]) {
        await page.evaluate(dark => window.test.theme('idea-new', dark), dark);
        const immediate = await reset.evaluate(node => {
          node.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }));
          const hint = document.getElementById(node.getAttribute('aria-describedby'));
          return hint?.textContent;
        });
        assert.equal(immediate, '重置字号行距');
        const bounds = await reset.boundingBox();
        const hintBounds = await bubble.boundingBox();
        assert.ok(hintBounds.y + hintBounds.height <= bounds.y - 4);
        const style = await bubble.evaluate(node => {
          const style = getComputedStyle(node);
          return { position: style.position, background: style.backgroundColor, radius: style.borderTopLeftRadius,
            arrow: getComputedStyle(node, '::after').bottom };
        });
        assert.equal(style.position, 'fixed');
        assert.equal(style.arrow, '-4px');
        assert.ok(parseFloat(style.radius) > 0);
        assert.notEqual(style.background, 'rgba(0, 0, 0, 0)');
        await page.keyboard.press('Escape');
        assert.equal(await bubble.count(), 0);
      }
      await reset.hover();
      assert.equal(await bubble.isVisible(), true);
      await page.getByRole('textbox', { name: '字号' }).hover();
      assert.equal(await bubble.count(), 0);
      await page.close();
    });
    await test('留白相对宿主输入框的实际边缘调整，保存并恢复自动', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      await chatSettings(page).click();
      const input = page.getByRole('textbox', { name: '留白' });
      const waitForInset = expected => page.waitForFunction(expected => {
        const composer = document.querySelector('[data-composer-card]')?.getBoundingClientRect();
        const flow = document.querySelector('[data-chat-flow]')?.getBoundingClientRect();
        return composer && flow && Math.abs(flow.left - composer.left - expected) <= 1 &&
          Math.abs(composer.right - flow.right - expected) <= 1;
      }, expected);
      await input.waitFor();
      assert.equal(await input.getAttribute('placeholder'), '自动');
      await waitForInset(16);
      await page.getByRole('button', { name: '增大留白' }).click();
      await waitForInset(0);
      await input.hover();
      await page.mouse.wheel(0, -120);
      await waitForInset(1);
      await input.fill('12');
      await input.press('Enter');
      await waitForInset(12);
      await page.evaluate(() => window.test.controller.layout.change({ reading: 650 }));
      await page.waitForFunction(() => document.querySelector('.sc-wb-conversation-pane').clientWidth >= 640);
      await waitForInset(12);
      await page.evaluate(() => window.test.controller.layout.change({ reading: 260, panes: { learning: true } }));
      await page.waitForFunction(() => document.querySelector('.sc-wb-conversation-pane').clientWidth <= 262);
      await waitForInset(12);
      const narrowed = await input.boundingBox();
      const heading = await page.locator('.sc-wb-conversation-heading').boundingBox();
      assert.ok(narrowed.x >= heading.x && narrowed.x + narrowed.width <= heading.x + heading.width);
      await page.reload();
      await input.waitFor();
      assert.equal(await input.inputValue(), '12');
      await waitForInset(12);
      await input.fill('');
      await input.press('Enter');
      await waitForInset(16);
      assert.equal(await page.locator('[data-wb-inset-aligned]').count(), 0);
      await page.close();
    });
    await test('新一轮过程组与回答共用留白，展开工具后也只计算一次', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      await chatSettings(page).click();
      const input = page.getByRole('textbox', { name: '留白' });
      await input.fill('0');
      await input.press('Enter');
      await page.locator('[data-wb-inset-aligned]').waitFor();
      const transcript = page.locator('.fixture-transcript > [data-chat-flow]');
      await transcript.evaluate(node => node.insertAdjacentHTML('beforeend', `
        <div data-chat-group-key="new-turn" data-step-process>
          <div data-step-process-body><div data-step-process-content data-chat-flow>
            <div data-chat-flow-key="context"><button>上下文注入</button></div>
            <div data-chat-flow-key="reasoning"><button>思考</button></div>
            <div data-chat-flow-key="tool"><details><summary>工具调用</summary><div>工具输出</div></details></div>
            <div data-chat-flow-key="command"><button>运行命令</button></div>
          </div></div>
        </div>
        <div data-chat-flow-key="answer" data-chat-group-part="response">正在生成的回答</div>
      `));
      await page.getByText('工具调用', { exact: true }).click();
      assert.equal(await page.getByText('工具输出').isVisible(), true);
      const measure = () => transcript.evaluate(node => {
        const left = node.getBoundingClientRect().left;
        const composer = document.querySelector('[data-composer-card]').getBoundingClientRect();
        return {
          inset: Math.round(left - composer.left),
          rows: Array.from(node.querySelectorAll('[data-chat-flow-key]'),
            row => Math.round(row.getBoundingClientRect().left - left)),
        };
      });
      assert.deepEqual(await measure(), { inset: 0, rows: [0, 0, 0, 0, 0] });
      await input.fill('20');
      await input.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-wb-inset-aligned]').style.getPropertyValue('--wb-conversation-inset') === '20px');
      assert.deepEqual(await measure(), { inset: 20, rows: [0, 0, 0, 0, 0] });
      await input.fill('');
      await input.press('Enter');
      await page.locator('[data-wb-inset-aligned]').waitFor({ state: 'detached' });
      assert.deepEqual(await measure(), { inset: 16, rows: [0, 0, 0, 0, 0] });
      await page.close();
    });
    await test('没有宿主会话插槽时，工作台仍能显示原有备用会话', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const fallback = page.locator('.sc-wb-conversation').getByText('三、你现在该做什么');
      await fallback.waitFor({ state: 'visible' });
      assert.equal(await page.locator('.sc-wb-host-chat').count(), 0);
      await page.close();
    });
  } finally { await browser.close(); }
} finally { await new Promise(resolve => server.close(resolve)); }
