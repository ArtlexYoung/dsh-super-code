import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import { fixture } from './fixture.mjs';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const bundle = await build({ absWorkingDir: repo, stdin: { contents: fixture, resolveDir: repo, loader: 'jsx' },
  bundle: true, write: false, loader: { '.css': 'text', '.woff2': 'dataurl' } });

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
.fixture-transcript {flex:1;min-height:0;overflow:auto}
.fixture-user,.fixture-input {font-size:var(--dsh-content-font-size,14px)}
.fixture-status {font-size:var(--dsh-content-font-size-secondary,13px)}
.fixture-markdown {font:var(--dsw-font-markdown-base)}
.fixture-markdown h2 {font:var(--dsw-font-markdown-h2)}
.fixture-markdown td {font:var(--dsw-font-markdown-table)}
.fixture-markdown pre {font:var(--dsh-code-font-size,11px) monospace;overflow:auto}
</style><p class="fixture-markdown" id="main-chat">主会话</p><div id="root"></div><script src="/app.js"></script>`;
const server = createServer((request, response) => {
  if (request.url === '/app.js') {
    response.setHeader('content-type', 'text/javascript');
    response.end(bundle.outputFiles[0].contents);
    return;
  }
  response.setHeader('content-type', 'text/html');
  response.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

try {
  const engine = process.env.SC_TEST_BROWSER === 'webkit' ? webkit : chromium;
  const browser = await engine.launch({ headless: true });
  try {
    await test('宿主会话随侧栏宽度调整字号，并保留正常的输入和滚动', async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?host-chat`);
      const chat = page.locator('.sc-wb-host-chat');
      const composer = chat.getByRole('textbox', { name: '宿主输入框' });
      await composer.fill('切换宽度时保留输入');

      for (const [width, hostSize, bodySize, secondarySize, codeSize] of [
        [320, 14, 12, 11, 11], [420, 14, 13, 12, 11], [560, 14, 14, 13, 11], [320, 20, 18, 17, 16], [320, 12, 12, 11, 11],
      ]) {
        await page.evaluate(({ width, hostSize, codeSize }) => {
          window.test.controller.layout.change({ reading: width });
          document.body.style.setProperty('--dsh-content-font-size', `${hostSize}px`);
          document.body.style.setProperty('--dsh-code-font-size', `${codeSize}px`);
        }, { width, hostSize, codeSize });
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
            overflow: transcript.scrollWidth - transcript.clientWidth,
            scroll: transcript.scrollTop, codeScroll: code.scrollLeft,
          };
        });
        assert.equal(layout.width, width);
        assert.equal(layout.main, hostSize);
        assert.deepEqual([layout.user, layout.answer, layout.input], [bodySize, bodySize, bodySize]);
        assert.deepEqual([layout.status, layout.table], [secondarySize, secondarySize]);
        assert.ok(layout.heading > bodySize);
        assert.equal(layout.code, codeSize);
        assert.ok(layout.overflow <= 1, JSON.stringify(layout));
        assert.equal(layout.scroll, 100);
        assert.equal(layout.codeScroll, 50);
        assert.equal(await composer.inputValue(), '切换宽度时保留输入');
      }
      assert.deepEqual(errors, []);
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
