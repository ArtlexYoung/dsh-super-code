import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { recipes } from '../../../builtin/workflows/recipes.js';
import { workflows } from '../../../builtin/workflows/definitions.js';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { buttonContrast } from '../../button-contrast.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = `import React,{useSyncExternalStore} from 'react';import{createRoot}from'react-dom/client';
import{WorkflowLibrary}from'./builtin/workflows/Library.jsx';import{WorkflowWorkspace}from'./builtin/workflows/Workspace.jsx';import{zh,en}from'./builtin/workflows/locales.js';import catalog from './builtin/workflows/catalog.json';
import workbenchStyle from './builtin/workbench/style.css';import uiStyle from './builtin/ui/style.css';for(const content of [uiStyle,workbenchStyle]){const style=document.createElement('style');style.textContent=content;document.head.appendChild(style)}import{AgentMessage,detailRecord}from'./builtin/sidebar/messages.js';import{icons}from'./builtin/ui/controls.js';import{zh as detailZh}from'./builtin/ui/locale.js';import{SafeMarkdown}from'./builtin/workbench/windows/markdown.jsx';icons.MarkdownText=SafeMarkdown;import{fixtureFileApi,specFixtureFiles}from'./test/builtin/workflows/fixture-files.js';const files={...specFixtureFiles},baseFilesApi=fixtureFileApi(files);let fileFailure=false;const filesApi={list:async(...args)=>{if(fileFailure)throw Error('offline');return baseFilesApi.list(...args)},read:async(...args)=>{if(fileFailure)throw Error('offline');return baseFilesApi.read(...args)}};
import themeStyle from './builtin/ui/theme.css';
const theme=document.createElement('style');theme.textContent=themeStyle;document.head.appendChild(theme);
let specGate;
const listSpecFiles=filesApi.list;
filesApi.list=async(...args)=>{if(specGate)await specGate;return listSpecFiles(...args)};
window.holdSpec=()=>{let release;specGate=new Promise(resolve=>{release=resolve});window.releaseSpec=()=>{specGate=null;release()}};
const listWorkingSpec = filesApi.list;
window.specLists = [];
const specFailures = new Set();
window.failSpecPath = (path, fail) => fail ? specFailures.add(path) : specFailures.delete(path);
filesApi.list = async (path, signal) => {
  window.specLists.push(path);
  if (specFailures.has(path)) throw new Error('offline');
  return listWorkingSpec(path, signal);
};
const readSpecDocument = filesApi.read;
let documentGate;
window.specDocumentReads = [];
filesApi.read = async (path, signal) => {
  window.specDocumentReads.push({ path, signal });
  if (specFailures.has(path)) throw new Error('offline');
  if (documentGate?.path === path) await documentGate.promise;
  return readSpecDocument(path, signal);
};
window.holdSpecDocument = path => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  documentGate = { path, promise };
  window.releaseSpecDocument = () => { documentGate = null; release(); };
};
const root=createRoot(document.getElementById('root'));let inline=false;let replyText='编号 007 保留为文本。金额按数值排序。',draftFailure=false;const replySaved={open:new Set()};function Conversation({useInput,inputActions,sessionId,agent,replyActions}){const input=useInput(value=>value);return <section className='sc-wb-conversation' data-conversation-agent={agent.id}><div className='dsh-super-code-detail-log'>{[17,18].map(seq=><AgentMessage key={seq} record={detailRecord({event:{type:'assistant/message',seq,time:1,data:{message:{content:[{type:'text',text:seq===17?replyText:'另外一条回复。'}]}}}})} saved={replySaved} t={key=>detailZh[key]||key} compact replyActions={replyActions}/>)}</div>{agent.id===sessionId&&<form className='sc-wb-conversation-input' onSubmit={event=>{event.preventDefault();window.sentDraft=input.draft;inputActions.setDraft('')}}><textarea aria-label='本页对话输入' value={input.draft} onChange={event=>inputActions.setDraft(event.target.value)}/><button type='submit'>发送</button></form>}</section>}let workflowPage=localStorage.getItem('fixture-page')||'mattpocock',enabled=['mattpocock','pstack','openspec','oil-ui'];const packageListeners=new Set();const packageState={snapshot:()=>enabled,subscribe:fn=>{packageListeners.add(fn);return()=>packageListeners.delete(fn)}};let language='zh',sessionId='sample',count=0,fail=false,failWrites=false,notify=()=>{},draft={draft:'修复订单金额',phase:'plain',attachmentIds:[],occurrences:[]};const listeners=new Set();
const source=catalog.flatMap(pack=>pack.skills).filter(skill=>skill.id!=='pstack/tdd'&&skill.id!=='pstack/teach').map(skill=>({...skill,path:'/demo/builtin/skills/'+skill.path}));let skills=source;
let holdNextList=false,releaseList=null;const api={async list(){count++;if(holdNextList){holdNextList=false;await new Promise(resolve=>{releaseList=resolve})}if(fail)throw Error('offline');return{ok:true,value:{skills}}}};const subscribe=fn=>{notify=fn;return()=>{notify=()=>{}}};
const useInput=select=>select(useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>draft));
let sessions={byId:{sample:{cwd:'/demo',projectionValues:{superCodeFeedback:{phase:'running',request:'让订单导出保留编号前导零，并验证金额排序',todos:[{content:'复现编号 007 导出后变成 7',status:'completed'},{content:'修改 CSV 导出的字段处理',status:'in_progress'},{content:'验证编号与金额的导出结果',status:'pending'}],activities:[{callId:'edit-1',tool:'edit',description:'修改导出字段的格式',status:'succeeded'}],files:[{path:'/demo/src/export.ts',operation:'edit',seq:1}]} }}}};const sessionListeners=new Set();let workbench=true;
const useSessions=select=>select(useSyncExternalStore(fn=>{sessionListeners.add(fn);return()=>sessionListeners.delete(fn)},()=>sessions));
const inputActions={setDraft(value){if(draftFailure)throw Error('draft unavailable');draft={...draft,draft:value};listeners.forEach(fn=>fn())}};
let agentRefreshProbe;
window.agentRefreshProbe = () => { agentRefreshProbe = []; render(); };
const agentActions = { watch: () => () => {}, refresh: id => new Promise((resolve, reject) => agentRefreshProbe.push({ id, resolve, reject })) };
window.agentRefreshes = () => agentRefreshProbe;
function render(){const Component=inline?WorkflowWorkspace:WorkflowLibrary;root.render(<Component Conversation={Conversation} agentActions={agentRefreshProbe ? agentActions : undefined} filesApi={filesApi} MarkdownText={SafeMarkdown} key={language+'-'+sessionId+'-'+workflowPage} packageState={packageState} page={workflowPage} sessionId={sessionId} api={api} subscribe={subscribe} useSessions={useSessions} useInput={useInput} inputActions={inputActions} openView={(view,request)=>{window.lastView=view;window.lastRequest=request}} inspectCall={id=>{window.lastCall=id}} hasWorkbench={()=>workbench} storage={location.search==='?native' ? undefined : {getItem:key=>localStorage.getItem(key),setItem:(key,value)=>{if(failWrites)throw Error('quota');localStorage.setItem(key,value)}}} t={key=>(language==='zh'?zh:en)[key]||key}/>)}render();
window.fixture={reply:value=>{replyText=value;render()},draftFailure:value=>{draftFailure=value},input:value=>{draft={...draft,...value};listeners.forEach(fn=>fn())},agents:value=>{sessions=value;sessionListeners.forEach(fn=>fn())},inline:value=>{inline=value;render()},hold:()=>{holdNextList=true},pending:()=>Boolean(releaseList),release:()=>{releaseList?.();releaseList=null},leave:()=>root.render(null),files,filesFail:value=>{fileFailure=value},page:value=>{workflowPage=value;localStorage.setItem('fixture-page',value);render()},enabled:value=>{enabled=value;packageListeners.forEach(fn=>fn())},feedback:value=>{sessions={byId:{...sessions.byId,[sessionId]:{...sessions.byId[sessionId],projectionValues:{superCodeFeedback:value}}}};sessionListeners.forEach(fn=>fn())},workbench:value=>{workbench=value},count:()=>count,draft:()=>draft,disable:()=>{skills=[];notify()},restore:()=>{skills=source;notify()},offline:()=>{fail=true;notify()},online:()=>{fail=false;notify()},locale:value=>{language=value;render()},session:value=>{sessionId=value;render()},rich:()=>{draft={...draft,attachmentIds:['file']};listeners.forEach(fn=>fn())},plain:()=>{draft={...draft,attachmentIds:[]};listeners.forEach(fn=>fn())},failWrites:value=>{failWrites=value},store:()=>JSON.parse(localStorage.getItem('dsh-super-code.workflows.v4'))};`;
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'browser', minify: true, loader: { '.css': 'text' }, define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer((req, res) => {
  if (req.url === '/app.js') { res.setHeader('content-type', 'text/javascript'); res.end(app.outputFiles[0].contents); return; }
  res.end('<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
const artifacts = process.env.SC_TEST_ARTIFACTS;
const fixtureUrl = () => `http://127.0.0.1:${server.address().port}`;
async function sharedWorkflowPages(context, pageId) {
  context.setDefaultTimeout(5000);
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all(pages.map(async page => {
    await page.goto(fixtureUrl() + '?native');
    await page.evaluate(id => {
      window.fixture.page(id);
      window.workflowChanges = 0;
      window.addEventListener('storage', event => {
        if (event.storageArea === localStorage && event.key === 'dsh-super-code.workflows.v4') window.workflowChanges++;
      });
    }, pageId);
    await page.locator(`.sc-flows[data-page="${pageId}"]`).waitFor();
  }));
  return pages;
}
try {
  await test('同一流程的目标在两页修改后保留两份文字，恢复草稿仍可比较和取舍', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const [first, second] = await sharedWorkflowPages(context, 'mattpocock');
      const goal = page => page.locator('.sc-flow-goal');
      const input = page => goal(page).locator('textarea');
      const latest = () => second.evaluate(() => window.fixture.store().runs.sample.routes['matt-feature'].goal);
      for (const page of [first, second]) await goal(page).locator('summary').click();
      await input(first).fill('第一版目标');
      await input(second).fill('第二页草稿');
      await input(first).press('Control+Enter');
      await second.waitForFunction(() => window.workflowChanges > 0);
      await input(second).press('Control+Enter');
      assert.equal(await latest(), '第一版目标');
      assert.equal(await input(second).inputValue(), '第二页草稿');
      await second.reload();
      await goal(second).getByText(/已恢复草稿/).waitFor();
      await goal(second).locator('summary').click();
      const conflict = goal(second).getByRole('alert');
      await conflict.getByText('第一版目标', { exact: true }).waitFor();
      assert.equal(await input(second).inputValue(), '第二页草稿');
      await conflict.getByRole('button', { name: '保留我的修改' }).click();
      assert.equal(await latest(), '第一版目标', '选择保留草稿不会立即覆盖已保存的文字');
      await input(second).press('Meta+Enter');
      assert.equal(await latest(), '第二页草稿');
      await goal(first).getByRole('heading', { name: '第二页草稿' }).waitFor();
      await goal(first).locator('summary').click();
      await input(first).fill('第三版目标');
      await goal(second).locator('summary').click();
      await input(second).fill('暂不采用的修改');
      await input(first).press('Control+Enter');
      await conflict.getByRole('button', { name: '载入最新目标' }).click();
      assert.equal(await input(second).inputValue(), '第三版目标');
      await second.reload();
      assert.equal(await goal(second).locator('h2').innerText(), '第三版目标');
      assert.equal(await goal(second).getByText(/已恢复草稿/).count(), 0);
    } finally { await context.close(); }
  });
  await test('PStack 双页冲突阻止整批写入和准备指令，只处理冲突字段并保留其他主题', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const [first, second] = await sharedWorkflowPages(context, 'pstack');
      const note = page => page.locator('.sc-pstack-note textarea');
      const topics = second.getByRole('navigation', { name: '笔记主题' }).getByRole('button');
      const stages = () => second.evaluate(() => window.fixture.store().runs.sample.routes['pstack-feature'].stages);
      const prepare = second.getByRole('button', { name: '保存并准备指令', exact: true });
      const batch = second.getByRole('button', { name: '保存全部笔记（2）' });
      await note(first).fill('另一页的调查结果');
      await note(second).fill('当前页的调查草稿');
      await second.getByRole('button', { name: '关联到当前笔记 /demo/src/export.ts' }).click();
      await topics.nth(1).click();
      await note(second).fill('还未保存的方案');
      await note(first).press('Meta+Enter');
      await second.waitForFunction(() => window.workflowChanges > 0);
      await batch.click();
      assert.equal((await stages()).understand.result, '另一页的调查结果');
      assert.equal((await stages()).shape, undefined);
      assert.equal(await note(second).inputValue(), '当前页的调查草稿');
      await second.reload();
      await second.locator('.sc-pstack-note').getByText(/已恢复草稿/).waitFor();
      await topics.nth(1).click();
      await prepare.click();
      const conflict = second.locator('.sc-pstack-note').getByRole('alert');
      await conflict.getByText('另一页的调查结果', { exact: true }).waitFor();
      assert.equal(await second.evaluate(() => window.fixture.draft().draft), '修复订单金额');
      assert.equal(await second.evaluate(() => window.lastView), undefined);
      assert.equal(await second.getByText('记录已保存。', { exact: true }).count(), 0);
      assert.equal(await topics.filter({ hasText: '尚未保存' }).count(), 2);
      assert.equal((await stages()).shape, undefined);
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await second.locator('.sc-pstack-note').screenshot({ path: join(artifacts, 'PStack-比较两页笔记.png') });
      }
      await conflict.getByRole('button', { name: '载入最新笔记' }).click();
      assert.equal(await note(second).inputValue(), '另一页的调查结果');
      assert.equal(await second.locator('.sc-pstack-note .sc-flow-attachments li').count(), 1);
      await prepare.click();
      await second.waitForFunction(() => window.lastView === 'chat');
      const draft = await second.evaluate(() => window.fixture.draft().draft);
      assert.match(draft, /另一页的调查结果[\s\S]*export\.ts[\s\S]*还未保存的方案/);
      assert.doesNotMatch(draft, /当前页的调查草稿/);
      assert.deepEqual((await stages()).understand.files, ['/demo/src/export.ts']);
      assert.equal((await stages()).shape.result, '还未保存的方案');
    } finally { await context.close(); }
  });
  await test('PStack 只改文字时保留另一页刚加的附件，准备指令使用最终保存的内容', async () => {
    const context = await browser.newContext();
    try {
      const [first, second] = await sharedWorkflowPages(context, 'pstack');
      await second.locator('.sc-pstack-note textarea').fill('第二页改了笔记正文');
      await first.getByRole('button', { name: '关联到当前笔记 /demo/src/export.ts' }).click();
      await first.getByRole('button', { name: '保存笔记', exact: true }).click();
      await second.waitForFunction(() => window.workflowChanges > 0);
      await second.getByRole('button', { name: '保存并准备指令', exact: true }).click();
      await second.waitForFunction(() => window.lastView === 'chat');
      const record = await second.evaluate(() => window.fixture.store().runs.sample.routes['pstack-feature'].stages.understand);
      assert.deepEqual(record.files, ['/demo/src/export.ts']);
      assert.equal(record.result, '第二页改了笔记正文');
      assert.match(await second.evaluate(() => window.fixture.draft().draft), /第二页改了笔记正文[\s\S]*export\.ts/);
    } finally { await context.close(); }
  });
  await test('工作流读取失败只显示状态未知，重新读取后显示 Skill 的真实状态', async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: '1. 澄清需求', exact: true }).click();
      const badge = page.locator('.sc-flow-availability');
      assert.equal(await badge.textContent(), '可使用');
      await page.evaluate(() => window.fixture.offline());
      await page.getByText('未能读取当前会话的 Skill，请刷新重试。').waitFor();
      assert.equal(await badge.textContent(), '可用状态未知');
      assert.equal(await page.getByRole('button', { name: '准备指令' }).isDisabled(), true);
      await page.evaluate(() => window.fixture.online());
      await page.getByText('可使用', { exact: true }).waitFor();
      await page.evaluate(() => window.fixture.disable());
      await page.getByText('未启用或当前预设不可用', { exact: true }).waitFor();
    } finally { await page.close(); }
  });
  await test('Matt 路线切换立即生效，完整模式轻微回弹，减少动态效果只保留平稳短滑动', async () => {
    const page = await browser.newPage({ viewport: { width: 1080, height: 780 }, reducedMotion: 'no-preference' });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const routes = page.locator('.sc-flow-routes[data-selection-ready]');
      const current = routes.locator('[aria-current=page]');
      await routes.waitFor();
      const first = routes.getByRole('button').first(), last = routes.getByRole('button').last();
      await first.click();
      await last.press('Enter');
      assert.equal(await current.textContent(), await last.textContent());
      assert.equal(await last.evaluate(node => node === document.activeElement), true);
      const sample = await routes.evaluate(node => {
        const indicator = getComputedStyle(node, '::before');
        const motion = node.getAnimations({ subtree: true }).find(item => item.transitionProperty === 'transform');
        const x = () => new DOMMatrix(indicator.transform).m41;
        motion.pause();
        const duration = motion.effect.getTiming().duration;
        motion.currentTime = duration * .54; const peak = x();
        motion.finish();
        for (const remaining of node.getAnimations({ subtree: true })) remaining.finish();
        const end = x(), button = node.querySelector('[aria-current=page]');
        return { peak, end, duration, left: button.offsetLeft, indicatorWidth: parseFloat(indicator.width), buttonWidth: button.offsetWidth };
      });
      assert.equal(sample.duration, 390);
      assert.ok(sample.peak > sample.end, JSON.stringify(sample));
      assert.ok(Math.abs(sample.end - sample.left) < 1, JSON.stringify(sample));
      assert.equal(sample.indicatorWidth, sample.buttonWidth);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await first.press('Space');
      assert.equal(await current.textContent(), await first.textContent());
      const reduced = await routes.evaluate(node => {
        const moving = node.getAnimations({ subtree: true }).filter(item => item.transitionProperty === 'transform');
        const indicator = getComputedStyle(node, '::before');
        const motion = moving[0], duration = motion.effect.getTiming().duration;
        motion.pause(); motion.currentTime = duration * .54;
        const middle = new DOMMatrix(indicator.transform).m41;
        motion.finish();
        return { duration, middle, end: new DOMMatrix(indicator.transform).m41, target: node.querySelector('[aria-current=page]').offsetLeft };
      });
      assert.equal(reduced.duration, 160);
      assert.ok(reduced.middle > reduced.end, JSON.stringify(reduced));
      assert.ok(Math.abs(reduced.end - reduced.target) < 1, JSON.stringify(reduced));
      await page.setViewportSize({ width: 380, height: 780 });
      await last.press('Enter');
      await routes.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished)));
      assert.equal(await current.textContent(), await last.textContent());
      assert.equal(await routes.evaluate(node => Math.abs(new DOMMatrix(getComputedStyle(node, '::before').transform).m41 - node.querySelector('[aria-current=page]').offsetLeft) < 1), true);
    } finally { await page.close(); }
  });

  await test('OpenSpec 先显示文档，任务进度慢读时仍可切换并取消旧文档读取', async context => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.holdSpecDocument('openspec/changes/saved-search/tasks.md');
        window.fixture.page('openspec');
      });
      const document = page.locator('.sc-spec-document');
      await document.getByRole('heading', { name: '保存项目搜索条件', exact: true }).waitFor();
      await page.getByText('正在读取任务进度…', { exact: true }).waitFor();
      assert.equal(await page.getByRole('progressbar').count(), 0);
      await page.evaluate(() => window.releaseSpecDocument());
      await page.getByRole('progressbar').waitFor();

      const designPath = 'openspec/changes/saved-search/design.md';
      await page.evaluate(path => window.holdSpecDocument(path), designPath);
      const tabs = page.locator('.sc-spec-document-tabs[data-selection-ready]');
      const feedback = await tabs.evaluate(async node => {
        const design = [...node.querySelectorAll('button')].find(button => button.textContent === 'design.md');
        const start = performance.now();
        design.click();
        await new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (design.getAttribute('aria-pressed') !== 'true') return;
            observer.disconnect();
            requestAnimationFrame(resolve);
          });
          observer.observe(design, { attributes: true });
        });
        const motion = node.getAnimations({ subtree: true }).find(item => item.transitionProperty === 'transform');
        return { elapsed: performance.now() - start, duration: motion?.effect.getTiming().duration };
      });
      context.diagnostic(JSON.stringify({ openSpecDesignSelection: feedback }));
      assert.equal(feedback.duration, 390);
      await document.getByText('正在读取文档…', { exact: true }).waitFor();
      await tabs.getByRole('button', { name: 'proposal.md', exact: true }).click();
      await document.getByRole('heading', { name: '保存项目搜索条件', exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(path => window.specDocumentReads.filter(read => read.path === path).map(read => read.signal.aborted), designPath), [true]);
      await page.evaluate(() => window.releaseSpecDocument());
      assert.equal(await tabs.getByRole('button', { name: 'proposal.md', exact: true }).getAttribute('aria-pressed'), 'true');
    } finally { await page.close(); }
  });

  await test('刷新工作流 Agent 时仍可切换对话，等所有刷新结束后显示结果', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.fixture.inline(true);
        window.fixture.agents({ current: 'sample', byId: { sample: { id: 'sample', cwd: '/demo' } }, subagentsByParent: {
          sample: { state: 'ready', entries: [{ id: 'reviewer', label: '检查代码', mode: 'continuable', kind: 'child', activity: 'inactive', hasChildren: true }] },
          reviewer: { state: 'ready', entries: [] },
        }});
        window.agentRefreshProbe();
      });
      const section = page.locator('.sc-flow-agents'), refresh = section.getByRole('button', { name: '刷新', exact: true });
      await refresh.click();
      assert.equal(await refresh.getAttribute('aria-busy'), 'true');
      assert.equal(await section.getByRole('status').textContent(), '正在刷新 Agent 列表…');
      const agents = section.locator('nav[data-selection-ready]');
      await agents.getByRole('button', { name: /检查代码/ }).click();
      assert.equal(await page.locator('[data-conversation-agent=reviewer]').count(), 1);
      await page.evaluate(() => window.agentRefreshes()[0].reject(new Error('offline')));
      assert.equal(await refresh.isDisabled(), true);
      await page.evaluate(() => window.agentRefreshes()[1].resolve());
      await section.getByRole('alert').waitFor();
      await refresh.click();
      await page.evaluate(() => window.agentRefreshes().slice(2).forEach(operation => operation.resolve()));
      await section.getByText('Agent 列表已更新。', { exact: true }).waitFor();
      assert.equal(await refresh.textContent(), '✓');
    } finally { await page.close(); }
  });

  await test('归档读取失败时 OpenSpec 仍可查看进行中的变更', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => { window.failSpecPath('openspec/changes/archive', true); window.fixture.page('openspec'); });
      const index = page.locator('.sc-spec-index');
      await page.getByRole('heading', { name: '保存项目搜索条件', exact: true }).waitFor();
      assert.equal(await index.getByRole('alert').count(), 0);
      await index.getByRole('button', { name: '已归档', exact: true }).click();
      await index.getByRole('alert').filter({ hasText: '未能读取已归档的变更' }).waitFor();
      await page.evaluate(() => window.failSpecPath('openspec/changes/archive', false));
      await page.getByRole('button', { name: /刷新变更文件/ }).click();
      await page.getByRole('heading', { name: '金额排序', exact: true }).waitFor();
      assert.equal(await index.getByRole('alert').count(), 0);
    } finally { await page.close(); }
  });

  await test('OpenSpec 任务读取失败时可原地重试并保留当前文档', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => { window.failSpecPath('openspec/changes/saved-search/tasks.md', true); window.fixture.page('openspec'); });
      await page.getByRole('button', { name: 'design.md', exact: true }).click();
      await page.getByRole('heading', { name: '设计', exact: true }).waitFor();
      await page.getByRole('alert').filter({ hasText: '未能读取任务进度' }).waitFor();
      const roots = await page.evaluate(() => window.specLists.filter(path => path === '').length);
      await page.evaluate(() => window.failSpecPath('openspec/changes/saved-search/tasks.md', false));
      await page.getByRole('button', { name: '重试任务进度', exact: true }).click();
      await page.getByText('2 / 4 已勾选', { exact: true }).waitFor();
      assert.equal(await page.getByRole('heading', { name: '设计', exact: true }).isVisible(), true);
      assert.equal(await page.evaluate(() => window.specLists.filter(path => path === '').length), roots);
    } finally { await page.close(); }
  });

  await test('OpenSpec 文档读取失败后可以在原处重试', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => window.fixture.page('openspec'));
      await page.getByRole('heading', { name: '保存项目搜索条件', exact: true }).waitFor();
      const design = page.getByRole('button', { name: 'design.md', exact: true });
      await page.evaluate(() => window.fixture.filesFail(true));
      await design.click();
      const document = page.locator('.sc-spec-document');
      await document.getByRole('alert').waitFor();
      const retry = document.getByRole('button', { name: '重试读取', exact: true });
      await page.evaluate(() => {
        window.fixture.filesFail(false);
        window.holdSpecDocument('openspec/changes/saved-search/design.md');
      });
      try {
        await retry.press('Enter');
        await document.getByRole('status').filter({ hasText: '正在读取文档' }).waitFor();
        assert.equal(await design.getAttribute('aria-pressed'), 'true');
        assert.equal(await document.evaluate(node => node === node.ownerDocument.activeElement), true);
        assert.equal(await page.getByRole('button', { name: /刷新变更文件/ }).isDisabled(), false);
      } finally { await page.evaluate(() => window.releaseSpecDocument()); }
      await document.getByRole('heading', { name: '设计', exact: true }).waitFor();
      assert.equal(await document.getByRole('alert').count(), 0);
    } finally { await page.close(); }
  });
  await test('复制命令显示等待和结果，失败可直接选中完整内容', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      await page.addInitScript(() => {
        document.copyProbe = [];
        Object.defineProperty(navigator, 'clipboard', { value: { writeText(text) {
          return new Promise((resolve, reject) => document.copyProbe.push({ text, resolve, reject }));
        } } });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const copy = page.locator('.sc-flow-copy');
      await copy.click();
      assert.equal(await copy.getAttribute('aria-busy'), 'true');
      const loading = copy.locator('.sc-action-wait');
      assert.equal(await loading.evaluate(node => getComputedStyle(node, '::before').animationName), 'sc-action-spin');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await loading.evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
      assert.equal(await loading.innerText(), '正在复制…');
      await copy.press('Enter');
      assert.equal(await page.evaluate(() => document.copyProbe.length), 1);
      await page.evaluate(() => document.copyProbe[0].reject(new Error('Clipboard denied')));
      const fallback = page.getByRole('textbox', { name: '手动复制命令' });
      await fallback.waitFor();
      assert.equal(await fallback.inputValue(), await page.evaluate(() => document.copyProbe[0].text));
      assert.equal(await fallback.evaluate(node => node === document.activeElement && node.selectionStart === 0 && node.selectionEnd === node.value.length), true);
      await copy.click();
      await page.evaluate(() => document.copyProbe[1].resolve());
      await copy.getByText('已复制命令').waitFor();
      assert.equal(await fallback.count(), 0);
      await copy.click();
      await page.locator('.sc-flow-step').nth(1).click();
      await page.evaluate(() => document.copyProbe[2].reject(new Error('Old request')));
      await copy.getByText('复制命令', { exact: true }).waitFor();
      assert.equal(await fallback.count(), 0);
    } finally { await page.close(); }
  });
  await test('三个工作流支持在当前目标中间用中文输入法修改原文', async () => {
    const page = await browser.newPage();
    const ime = await page.context().newCDPSession(page);
    try {
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        await page.goto(`http://127.0.0.1:${server.address().port}`);
        await page.evaluate(author => window.fixture.page(author), author);
        const goal = page.locator('.sc-flow-goal'), input = goal.locator('textarea');
        const original = '让订单导出保留编号前导零，并验证金额排序';
        assert.equal(await goal.locator('h2').innerText(), original);
        await goal.locator('summary').click();
        assert.equal(await input.inputValue(), original);
        await input.focus();
        const start = original.indexOf('金额');
        await input.evaluate((el, start) => el.setSelectionRange(start, start + 2), start);
        await ime.send('Input.imeSetComposition', { text: 'riqi', selectionStart: 4, selectionEnd: 4 });
        await ime.send('Input.insertText', { text: '日期' });
        const revised = original.replace('金额', '日期');
        assert.equal(await input.inputValue(), revised);
        if (artifacts) {
          await mkdir(artifacts, { recursive: true });
          await goal.screenshot({ path: join(artifacts, `编辑原目标-${author}.png`), animations: 'disabled' });
        }
        await goal.locator('button[type=submit]').click();
        await page.reload();
        await page.evaluate(author => window.fixture.page(author), author);
        await goal.locator('summary').click();
        assert.equal(await input.inputValue(), revised);
        await input.fill('');
        assert.equal(await input.inputValue(), '');
        assert.notEqual(await input.getAttribute('placeholder'), original);
      }
    } finally { await page.close(); }
  });
  await test('PStack saves outstanding topics together and keeps drafts on failure', async () => {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(()=>window.fixture.page('pstack'));
      const topics = page.getByRole('navigation',{name:'笔记主题'}).getByRole('button');
      const field = page.getByLabel('想法、决定和检查结果',{exact:true});
      const batch = page.getByRole('button',{name:'保存全部笔记（2）'});
      await field.fill('临时意见'); await field.fill('');
      assert.equal(await topics.filter({hasText:'尚未保存'}).count(),0);
      await field.fill('入口已核对'); await topics.nth(1).click(); await field.fill('方案已讨论');
      await topics.nth(2).click();
      assert.equal(await topics.filter({hasText:'尚未保存'}).count(),2);
      assert.equal(await page.getByRole('button',{name:'保存笔记',exact:true}).isDisabled(),true);
      if (artifacts) {
        await mkdir(artifacts,{recursive:true});
        await page.locator('.sc-pstack-notebook').screenshot({path:join(artifacts,'PStack-保存全部笔记.png')});
      }
      const draft = await page.evaluate(()=>window.fixture.draft());
      await page.evaluate(()=>window.fixture.failWrites(true)); await batch.click();
      await page.getByRole('alert').filter({hasText:'记录未能保存'}).waitFor();
      assert.equal(await topics.filter({hasText:'尚未保存'}).count(),2);
      await page.evaluate(()=>window.fixture.failWrites(false)); await batch.click();
      await batch.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(()=>window.fixture.draft()),draft);
      await page.reload(); await page.evaluate(()=>window.fixture.page('pstack'));
      await topics.first().click(); assert.equal(await field.inputValue(),'入口已核对');
      await topics.nth(1).click(); assert.equal(await field.inputValue(),'方案已讨论');
    } finally { await page.close(); }
  });
  await test('Matt accepts and opens the named next task only after saving', async () => {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const next = page.getByRole('button',{name:/验收并打开 · 写需求说明/});
      const result = page.getByLabel('做了什么，如何检查的',{exact:true});
      await result.waitFor();
      assert.equal(await next.count(),0);
      await result.fill('已确认导出字段');
      await page.evaluate(()=>window.fixture.failWrites(true));
      await next.click();
      assert.equal(await result.inputValue(),'已确认导出字段');
      assert.equal(await page.locator('.sc-flow-detail > h2').innerText(),'澄清需求');
      await page.evaluate(()=>window.fixture.failWrites(false));
      if (artifacts) {
        await mkdir(artifacts,{recursive:true});
        await next.screenshot({path:join(artifacts,'Matt-验收并打开.png')});
      }
      await next.press('Enter');
      await page.waitForFunction(()=>document.activeElement?.matches('.sc-flow-detail > h2') && document.activeElement.textContent === '写需求说明');
      assert.equal(await page.evaluate(()=>window.fixture.store().runs.sample.routes['matt-feature'].stages['grill-with-docs'].result),'已确认导出字段');
      assert.equal(await page.locator('.sc-flow-task-card[data-complete=true]').count(),1);
    } finally { await page.close(); }
  });
  await test('Matt 编辑任务成果后立即撤下旧的保存提示，保存失败和切换任务时不误报', async () => {
    const page = await browser.newPage({ viewport: { width: 1080, height: 780 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const result = page.getByLabel('做了什么，如何检查的', { exact: true });
      const save = page.getByRole('button', { name: '保存记录', exact: true });
      const notice = page.locator('.sc-flow-route-result');
      const unsaved = page.locator('.sc-flow-record-heading').getByText('尚未保存', { exact: true });
      const checkDraft = async () => {
        await unsaved.waitFor();
        assert.equal(await notice.innerText(), '澄清需求 · 尚未保存');
      };
      await page.locator('.sc-flow-task-card').first().getByRole('button', { name: '处理这张任务', exact: true }).click();
      await page.locator('.sc-flow-task-card[data-state=active]').waitFor();
      await result.fill('确认订单编号保留 007，金额按数值从小到大排序。');
      await page.locator('.sc-flow-record').evaluate(section => section.scrollIntoView({ block: 'center' }));
      await checkDraft();
      assert.equal(await page.evaluate(() => window.fixture.store().runs.sample.routes['matt-feature'].stages['grill-with-docs'].result), '');
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await page.screenshot({ path: join(artifacts, 'workflow-unsaved.png'), animations: 'disabled' });
      }
      await save.click();
      await unsaved.waitFor({ state: 'hidden' });
      assert.equal(await notice.innerText(), '记录已保存。');
      await result.fill('尚待保存的修改');
      await page.evaluate(() => window.fixture.failWrites(true));
      await save.click();
      await page.getByRole('alert').filter({ hasText: '记录未能保存' }).waitFor();
      await checkDraft();
      await page.evaluate(() => window.fixture.failWrites(false));
      await page.getByRole('button', { name: '2. 写需求说明', exact: true }).click();
      await result.fill('第二张卡的成果');
      await save.click();
      await page.getByRole('button', { name: '1. 澄清需求', exact: true }).click();
      assert.equal(await result.inputValue(), '尚待保存的修改');
      await checkDraft();
      await save.click();
      assert.equal(await notice.innerText(), '记录已保存。');
    } finally { await page.close(); }
  });

  await test('Matt 第 33 个会话切换路线、保存和重试都保留前 32 个会话的成果', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const result = page.getByLabel('做了什么，如何检查的', { exact: true });
      const save = page.getByRole('button', { name: '保存记录', exact: true });
      await result.fill('第一份已验收的导出记录');
      await page.getByRole('button', { name: '关联到当前任务 /demo/src/export.ts', exact: true }).click();
      await page.locator('.sc-flow-complete').click();
      const previous = await page.evaluate(() => {
        const value = window.fixture.store();
        for (let index = 2; index <= 32; index++) {
          const copy = structuredClone(value.runs.sample);
          copy.routes['matt-feature'].stages['grill-with-docs'].result = '已验收的导出记录 ' + index;
          value.runs['saved-' + index] = copy;
        }
        localStorage.setItem('dsh-super-code.workflows.v4', JSON.stringify(value));
        window.fixture.session('session-33');
        return value.runs;
      });
      const checkPrevious = async () => {
        const runs = await page.evaluate(() => window.fixture.store().runs);
        delete runs['session-33'];
        assert.deepEqual(runs, previous);
      };
      await page.locator('.sc-flow-task-card[data-complete=true]').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '做一个小改动', exact: true }).click();
      await checkPrevious();
      await page.getByRole('button', { name: '开发完整功能', exact: true }).click();
      await result.fill('第 33 个会话的检查结果');
      await page.evaluate(() => window.fixture.failWrites(true));
      await save.click();
      await page.getByRole('alert').filter({ hasText: '记录未能保存' }).waitFor();
      assert.equal(await result.inputValue(), '第 33 个会话的检查结果');
      await checkPrevious();
      await page.evaluate(() => window.fixture.failWrites(false));
      await save.click();
      await page.getByRole('alert').waitFor({ state: 'hidden' });
      await checkPrevious();
      await page.reload();
      await page.getByRole('button', { name: '1. 澄清需求', exact: true }).click();
      assert.equal(await result.inputValue(), '第一份已验收的导出记录');
      assert.equal(await page.locator('.sc-flow-attachments [title]').getAttribute('title'), '/demo/src/export.ts');
      await page.evaluate(() => window.fixture.session('session-33'));
      await page.locator('.sc-flow-task-card[data-complete=true]').waitFor({ state: 'hidden' });
      assert.equal(await result.inputValue(), '第 33 个会话的检查结果');
    } finally { await page.close(); }
  });

  await test('Matt 修改上游目标后保留三张卡的成果，下游逐级复核后才能继续', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const result = page.getByLabel('做了什么，如何检查的', { exact: true });
      const detail = page.locator('.sc-flow-detail');
      const complete = detail.locator('.sc-flow-complete');
      const saveTask = page.getByRole('button', { name: '保存任务', exact: true });
      const tasks = ['澄清需求', '写需求说明', '拆分任务'];
      const select = index => page.getByRole('button', { name: `${index + 1}. ${tasks[index]}`, exact: true }).click();
      for (const [index, title] of tasks.entries()) {
        if (index) {
          await page.getByRole('button', { name: '编辑任务 ' + title, exact: true }).click();
          await page.getByLabel(tasks[index - 1], { exact: true }).check();
          await saveTask.click();
        }
        await result.fill(title + '的原始成果');
        if (index === 1) await page.getByRole('button', { name: '关联到当前任务 /demo/src/export.ts', exact: true }).click();
        await complete.click();
      }
      assert.equal(await page.locator('.sc-flow-task-card[data-complete=true]').count(), 3);
      await page.getByRole('button', { name: '编辑任务 澄清需求', exact: true }).click();
      await page.getByLabel('任务目标', { exact: true }).fill('导出编号必须保留前导零');
      await saveTask.click();
      await page.reload();
      await page.locator('.sc-flow-route').waitFor();
      assert.equal(await page.locator('.sc-flow-task-card').getByText('需复核', { exact: true }).count(), 3);
      assert.equal(await page.locator('.sc-flow-task-card[data-state=waiting]').count(), 2);
      assert.equal(await result.inputValue(), '澄清需求的原始成果');
      await complete.click();
      await select(2);
      assert.equal(await result.inputValue(), '拆分任务的原始成果');
      for (const action of ['primary', 'copy', 'focus', 'complete']) {
        assert.equal(await detail.locator('.sc-flow-' + action).isDisabled(), true, action);
      }
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await page.locator('.sc-flow-workspace').screenshot({ path: join(artifacts, 'Matt-等待逐级复核.png'), animations: 'disabled' });
      }
      await detail.locator('.sc-flow-dependency').click();
      assert.equal(await result.inputValue(), '写需求说明的原始成果');
      assert.equal(await detail.locator('.sc-flow-attachments [title]').getAttribute('title'), '/demo/src/export.ts');
      await result.fill('已复核编号 007 的导出规则');
      await complete.click();
      await select(2);
      assert.equal(await complete.isEnabled(), true);
      await detail.locator('.sc-flow-primary').click();
      const draft = await page.evaluate(() => window.fixture.draft().draft);
      assert.match(draft, /^\/to-tickets [\s\S]*已复核编号 007 的导出规则[\s\S]*export\.ts/);
      assert.doesNotMatch(draft, /写需求说明的原始成果/);
      await complete.click();
      assert.equal(await page.locator('.sc-flow-task-card[data-complete=true]').count(), 3);
      assert.equal(await page.locator('.sc-flow-task-card').getByText('需复核', { exact: true }).count(), 0);
    } finally { await page.close(); }
  });

  await test('Matt 两个页面同时编辑同一成果时保留冲突输入，载入最新记录不影响其他任务草稿', async () => {
    const context = await browser.newContext();
    context.setDefaultTimeout(5000);
    try {
      const first = await context.newPage(), second = await context.newPage();
      const url = `http://127.0.0.1:${server.address().port}`;
      await Promise.all([first.goto(url), second.goto(url)]);
      const result = page => page.getByLabel('做了什么，如何检查的', { exact: true });
      const save = page => page.getByRole('button', { name: '保存记录', exact: true }).click();
      await second.getByRole('button', { name: '2. 写需求说明', exact: true }).click();
      await result(second).fill('其他卡片的未保存草稿');
      await second.getByRole('button', { name: '1. 澄清需求', exact: true }).click();
      await result(second).fill('第二页的修改');
      await result(first).fill('第一页已保存的结果');
      await save(first);
      await save(second);
      const conflict = second.locator('.sc-flow-record').getByRole('alert');
      await conflict.getByText(/另一个页面已修改/).waitFor();
      assert.equal(await result(second).inputValue(), '第二页的修改');
      assert.equal(await second.evaluate(() => window.fixture.store().runs.sample.routes['matt-feature'].stages['grill-with-docs'].result), '第一页已保存的结果');
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await second.locator('.sc-flow-record').screenshot({ path: join(artifacts, 'Matt-冲突保留输入.png') });
      }
      await conflict.getByRole('button', { name: '载入最新记录' }).click();
      assert.equal(await result(second).inputValue(), '第一页已保存的结果');
      await second.getByRole('button', { name: '2. 写需求说明', exact: true }).click();
      assert.equal(await result(second).inputValue(), '其他卡片的未保存草稿');
    } finally { await context.close(); }
  });

  await test('OpenSpec follows document links inline and opens the referenced project file', async () => {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.fixture.files['openspec/changes/saved-search/proposal.md'] += '\n[查看设计](./design.md)';
        window.fixture.files['openspec/changes/saved-search/design.md'] += '\n[查看规格](specs/search/filters/spec.md)';
        window.fixture.files['openspec/changes/saved-search/specs/search/filters/spec.md'] += '\n[源文件](../../../../../../src/my%20file.ts)';
        window.fixture.page('openspec');
      });
      await page.getByRole('link',{name:'查看设计'}).click();
      await page.getByRole('link',{name:'查看规格'}).press('Enter');
      await page.getByRole('link',{name:'源文件'}).click();
      assert.equal(await page.evaluate(()=>window.lastRequest.file),'src/my file.ts');
      const back = page.getByRole('button',{name:/返回上一份文档/});
      if (artifacts) {
        await mkdir(artifacts,{recursive:true});
        await page.locator('.sc-spec-document').screenshot({path:join(artifacts,'OpenSpec-文档跳转.png')});
      }
      await back.click(); await page.getByRole('link',{name:'查看规格'}).waitFor();
      await back.click(); await page.getByRole('link',{name:'查看设计'}).waitFor();
      assert.equal(await back.count(),0);
    } finally { await page.close(); }
  });
  await test('三个工作流都能就地编辑目标、收起草稿并重试保存', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        await page.goto(`http://127.0.0.1:${server.address().port}`);
        await page.evaluate(author => window.fixture.page(author), author);
        const goal = page.locator('.sc-flow-goal'), trigger = goal.locator('summary'), input = goal.locator('textarea');
        await trigger.click();
        await page.waitForFunction(() => document.activeElement?.matches('.sc-flow-goal textarea'));
        await input.fill('Draft');
        await input.press('Enter');
        await page.keyboard.type('Goal');
        await input.press('Escape');
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        await trigger.press('Enter');
        assert.equal(await input.inputValue(), 'Draft\nGoal');
        await page.evaluate(() => window.fixture.failWrites(true));
        await input.press('Control+Enter');
        await page.getByRole('alert').filter({ hasText: '记录未能保存' }).waitFor();
        assert.equal(await input.inputValue(), 'Draft\nGoal');
        if (artifacts) {
          await mkdir(artifacts, { recursive: true });
          await goal.screenshot({ path: join(artifacts, `goal-${author}.png`), animations: 'disabled' });
        }
        await page.evaluate(() => window.fixture.failWrites(false));
        await input.press('Meta+Enter');
        await input.waitFor({ state: 'hidden' });
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        await page.reload();
        await page.evaluate(author => window.fixture.page(author), author);
        assert.equal(await goal.locator('h2').innerText(), 'Draft\nGoal');
      }
    } finally { await page.close(); }
  });
  await test('最近操作各行留出间距，更多工具在中英工作流中使用一致名称', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3000);
    try {
      for (const author of ['mattpocock', 'pstack']) {
        for (const language of ['zh', 'en']) {
          for (const dark of [false, true]) {
            await page.goto(`http://127.0.0.1:${server.address().port}`);
            await page.evaluate(({ author, language, dark }) => {
              window.fixture.page(author); window.fixture.locale(language);
              document.body.toggleAttribute('data-ds-dark-theme', dark);
              window.fixture.feedback({ phase: 'running', activities: [
                { callId: 'read-1', tool: 'read', description: '读取订单导出代码', status: 'succeeded' },
                { callId: 'edit-1', tool: 'edit', description: '修改编号字段的导出格式', status: 'running' },
                { callId: 'test-1', tool: 'test', description: '检查导出结果', status: 'failed' },
              ] });
            }, { author, language, dark });
            const tools = page.locator('.sc-flow-tools>span,.sc-pstack-tools>span');
            assert.equal(await tools.innerText(), language === 'zh' ? '更多工具' : 'More tools');
            const rows = page.locator('.sc-flow-activities>button');
            await rows.first().waitFor();
            for (const width of [1440, 390]) {
              await page.setViewportSize({ width, height: 1000 });
              const boxes = await rows.evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { top: box.top, bottom: box.bottom }; }));
              assert.equal(boxes.length, 3);
              for (let index = 1; index < boxes.length; index++) assert.ok(boxes[index].top - boxes[index - 1].bottom >= 8, `${author} ${language} ${dark} ${width}: activity rows need separation`);
              assert.equal(await page.locator('.sc-flows').evaluate(node => node.scrollWidth <= node.clientWidth), true);
            }
            await rows.first().click();
            assert.equal(await page.evaluate(() => window.lastCall), 'test-1');
            await page.setViewportSize({ width: 1440, height: 1000 });
            if (artifacts && language === 'zh') {
              await mkdir(artifacts, { recursive: true });
              await page.locator('.sc-flow-execution').scrollIntoViewIfNeeded();
              await page.screenshot({ path: join(artifacts, `recent-actions-${author}-${dark ? 'dark' : 'light'}.png`), animations: 'disabled' });
            }
            if (author === 'mattpocock') {
              await page.getByRole('button', { name: language === 'zh' ? '做一个小改动' : 'Make a small change', exact: true }).click();
              assert.equal(await page.locator('.sc-flow-board-section h3').filter({ hasText: language === 'zh' ? '更多工具' : 'More tools' }).count(), 1);
            }
          }
        }
      }
    } finally { await page.close(); }
  });
  await test('工作流恢复宽度只在调整后出现，点击后恢复尺寸并保留草稿和焦点', async () => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        for (const language of ['zh', 'en']) {
          for (const dark of [false, true]) {
            await page.goto(`http://127.0.0.1:${server.address().port}`);
            await page.evaluate(({ author, language, dark }) => {
              window.fixture.page(author); window.fixture.locale(language); window.fixture.inline(true);
              document.body.toggleAttribute('data-ds-dark-theme', dark);
            }, { author, language, dark });
            await page.locator('.sc-flow-header-actions>button').first().click();
            const panel = page.locator('.sc-flow-chat-panel'), reset = panel.locator('.sc-flow-reset-width');
            const separator = page.getByRole('separator');
            assert.equal(await reset.isVisible(), false, 'Do not offer an ineffective reset at the default width');
            await page.getByLabel('本页对话输入').fill('保留这份草稿');
            const divider = await separator.boundingBox();
            await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
            await page.mouse.down(); await page.mouse.move(divider.x - 120, divider.y + divider.height / 2, { steps: 4 }); await page.mouse.up();
            assert.ok((await panel.boundingBox()).width > 490);
            assert.equal(await reset.innerText(), language === 'zh' ? '恢复宽度' : 'Reset width');
            await reset.click();
            assert.ok(Math.abs((await panel.boundingBox()).width - 390) < 2);
            assert.equal(await reset.count(), 0);
            assert.equal(await panel.locator('.sc-flow-expand').evaluate(node => node === document.activeElement), true);
            assert.equal(await page.getByLabel('本页对话输入').inputValue(), '保留这份草稿');
            await separator.focus(); await page.keyboard.press('Home');
            assert.ok(Math.abs((await panel.boundingBox()).width - 260) < 2);
            assert.equal(await panel.locator('header').evaluate(node => node.scrollWidth <= node.clientWidth), true, `${author} ${language}: header controls must fit at minimum width`);
            await panel.locator('.sc-flow-expand').click();
            assert.equal(await reset.isVisible(), false);
            await panel.locator('.sc-flow-expand').click();
            assert.equal(await reset.isVisible(), true);
            for (const width of [390, 720]) {
              await page.setViewportSize({ width, height: 1000 });
              assert.equal(await reset.isVisible(), false);
              assert.equal(await page.locator('.sc-flow-layout').evaluate(node => node.scrollWidth <= node.clientWidth), true);
            }
            await page.setViewportSize({ width: 1600, height: 1000 });
            for (const state of ['default', 'hover', 'focus', 'active']) {
              await page.mouse.move(0, 0);
              if (state === 'hover' || state === 'active') await reset.hover();
              if (state === 'focus') { await reset.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); }
              if (state === 'active') await page.mouse.down();
              const contrast = await reset.evaluate(buttonContrast);
              if (state === 'active') { await page.mouse.move(0, 0); await page.mouse.up(); }
              assert.ok(contrast.text.every(item => item.ratio >= 4.5), `${author} ${language} ${dark} ${state}: ${JSON.stringify(contrast)}`);
            }
            if (artifacts && language === 'zh') {
              await mkdir(artifacts, { recursive: true });
              await page.mouse.move(0, 0);
              await page.screenshot({ path: join(artifacts, `reset-width-${author}-${dark ? 'dark' : 'light'}.png`), animations: 'disabled' });
            }
            await reset.focus(); await page.keyboard.press('Enter');
            assert.ok(Math.abs((await panel.boundingBox()).width - 390) < 2);
            assert.equal(await reset.count(), 0);
          }
        }
      }
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
  await test('工作流侧边对话继承模块配色，明暗和放大模式保持一致', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    const samples = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => { window.fixture.inline(true); window.fixture.reply('已确认编号需要保留前导零。接下来检查导出结果。'); });
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        for (const language of ['zh', 'en']) {
          for (const dark of [false, true]) {
            await page.evaluate(({ author, language, dark }) => { document.body.toggleAttribute('data-ds-dark-theme', dark); window.fixture.locale(language); window.fixture.page(author); }, { author, language, dark });
            await page.locator('.sc-flow-header-actions button[aria-expanded=false]').click();
            const panel = page.locator('.sc-flow-chat-panel'); await panel.waitFor();
            for (const width of [1440, 390]) {
              await page.setViewportSize({ width, height: 1000 });
              const colors = await page.locator('.sc-flow-layout').evaluate(layout => {
                const flow = layout.querySelector('.sc-flows'), panel = layout.querySelector('.sc-flow-chat-panel');
                const probe = document.createElement('span'); flow.append(probe);
                const expected = name => { probe.style.color = `var(--flow-${name})`; return getComputedStyle(probe).color; };
                const values = { background: expected('bg'), surface: expected('surface'), text: expected('text'), line: expected('line'), accent: expected('accent'), soft: expected('soft'), muted: expected('muted') };
                const actual = selector => getComputedStyle(panel.querySelector(selector));
                const observed = { panel: getComputedStyle(panel).backgroundColor, text: getComputedStyle(panel).color, border: actual('header').borderBottomColor, log: actual('.dsh-super-code-detail-log').backgroundColor, form: actual('form').backgroundColor, input: actual('textarea').backgroundColor, inputText: actual('textarea').color, message: actual('.dsh-super-code-detail-message').color, timestamp: actual('time').color, action: panel.querySelector('.sc-wb-reply-action') ? actual('.sc-wb-reply-action').color : null };
                probe.remove(); return { expected: values, actual: observed };
              });
              samples.push({ author, language, dark, width, colors });
              const { expected, actual } = colors;
              assert.equal(actual.panel, expected.background, `${author} panel follows workflow background`);
              assert.equal(actual.text, expected.text);
              assert.equal(actual.border, expected.line);
              assert.equal(actual.log, expected.background);
              assert.equal(actual.form, expected.background);
              assert.equal(actual.input, expected.surface);
              assert.equal(actual.inputText, expected.text);
              assert.equal(actual.message, expected.text);
              assert.equal(actual.timestamp, expected.muted);
              if (actual.action) assert.equal(actual.action, expected.accent);
              const input = panel.locator('textarea'); await input.focus();
              assert.equal(await input.evaluate(node => getComputedStyle(node).outlineColor), expected.accent);
              assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
              assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
              if (width === 1440) {
                const separator = page.getByRole('separator');
                assert.equal(await separator.evaluate(node => getComputedStyle(node).backgroundColor), expected.line);
                await separator.hover();
                assert.equal(await separator.evaluate(node => getComputedStyle(node).backgroundColor), expected.accent);
              }
            }
            await page.setViewportSize({ width: 1440, height: 1000 });
            for (const button of await panel.getByRole('button').all()) {
              for (const state of ['default', 'hover', 'focus', 'active']) {
                await page.mouse.move(0, 0);
                if (state === 'hover' || state === 'active') await button.hover();
                if (state === 'focus') { await button.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); }
                if (state === 'active') await page.mouse.down();
                const contrast = await button.evaluate(buttonContrast);
                if (state === 'active') { await page.mouse.move(0, 0); await page.mouse.up(); }
                assert.ok(contrast.text.every(item => item.ratio >= 4.5), `${author} ${language} ${dark} ${state}: ${JSON.stringify(contrast)}`);
              }
            }
            if (artifacts && language === 'zh') {
              await mkdir(artifacts, { recursive: true });
              await page.mouse.move(0, 0);
              await page.screenshot({ path: join(artifacts, `chat-${author}-${dark ? 'dark' : 'light'}.png`), animations: 'disabled' });
            }
            await panel.locator('.sc-flow-expand').click();
            assert.equal(await panel.evaluate(node => getComputedStyle(node).backgroundColor), samples.at(-1).colors.expected.background);
            await panel.locator('.sc-flow-expand').click();
            await panel.locator('header>div>button').last().click();
          }
        }
      }
      assert.deepEqual(errors, []);
      if (artifacts) await writeFile(join(artifacts, 'chat-theme.json'), JSON.stringify(samples, null, 2));
    } finally { await page.close(); }
  });
  await test('工作流进度只跟随真实执行，三个入口都携带简短进度要求', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => { window.fixture.inline(true); window.fixture.feedback({ phase: 'idle', todos: [], activities: [], files: [] }); });
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        await page.evaluate(value => { window.fixture.page(value); window.fixture.input({ draft: '核对保存函数' }); }, author);
        await page.locator('.sc-flows[data-page=' + author + ']').waitFor();
        if (author === 'mattpocock') await page.locator('.sc-flow-task-card').first().getByRole('button', { name: '处理这张任务', exact: true }).click();
        if (author === 'pstack') await page.getByRole('button', { name: '保存并准备指令', exact: true }).click();
        if (author === 'openspec') await page.getByRole('button', { name: '按方案开发', exact: true }).click();
        const draft = await page.getByLabel('本页对话输入').inputValue();
        assert.match(draft, /30～60秒/);
        assert.match(draft, /回复用一行JSON[\s\S]*全程省略开工和中途说明/);
        assert.equal(await page.locator('.sc-flow-live').count(), 0, 'preparing a draft cannot start progress');
        await page.getByRole('button', { name: '发送', exact: true }).click();
        assert.equal(await page.evaluate(() => window.sentDraft), draft);
        assert.equal(await page.locator('.sc-flow-live').count(), 0, 'sending waits for real host events');
      }
      const start = Date.now();
      await page.evaluate(start => window.fixture.feedback({ phase: 'running', progress: { turn: 1, seq: 1, startedAt: start, updatedAt: start, message: null }, todos: [], activities: [], files: [] }), start);
      await page.getByRole('region', { name: '执行进度', exact: true }).waitFor();
      assert.match(await page.locator('.sc-flow-live').innerText(), /正在执行[\s\S]*正在处理/);
      await page.getByRole('button', { name: '收起对话', exact: true }).click();
      await page.locator('.sc-flow-live').getByRole('button', { name: '查看对话', exact: false }).click();
      await page.locator('.sc-flow-chat-panel').waitFor();
      assert.equal(await page.evaluate(() => window.lastView), undefined, 'progress opens the inline conversation');
    } finally { await page.close(); }
  });
  await test('工作流进度显示公开说明和当前工具，等待、结束与静默时间准确', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    try {
      const time = new Date('2026-11-29T12:00:00Z').getTime();
      await page.clock.install({ time });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const base = { phase: 'running', progress: { turn: 1, seq: 10, startedAt: time, updatedAt: time, message: { seq: 11, text: '已复现保存失败，正在检查调用方。' } }, todos: [{ content: '修复保存', status: 'in_progress' }], activities: [], files: [] };
      const progress = page.locator('.sc-flow-live');
      await page.evaluate(value => window.fixture.feedback(value), base);
      await page.getByRole('status').filter({ hasText: '已复现保存失败，正在检查调用方。' }).waitFor();
      await page.clock.runFor(46000);
      assert.match(await progress.innerText(), /已用 0:46/);
      assert.match(await progress.innerText(), /暂时没有新的进度/);
      await page.evaluate(value => window.fixture.feedback(value), { ...base, progress: { ...base.progress, updatedAt: time + 46000 }, activities: [{ callId: 'test', seq: 12, tool: 'test', description: '运行保存功能的回归测试', status: 'running' }] });
      await progress.getByRole('status').filter({ hasText: '运行保存功能的回归测试' }).waitFor();
      assert.equal(await progress.locator('small').count(), 0);
      await page.evaluate(value => window.fixture.feedback(value), { ...base, activities: [{ callId: 'shell', seq: 13, tool: 'bash', description: 'cat raw.txt', status: 'running' }] });
      await progress.getByRole('status').filter({ hasText: '正在运行工具：bash' }).waitFor();
      assert.equal((await page.locator('.sc-flows').innerText()).includes('cat raw.txt'), false);
      await page.evaluate(value => window.fixture.feedback(value), { ...base, activities: [{ callId: 'old', seq: 5, description: '上一轮的工具', status: 'running' }] });
      await progress.getByRole('status').filter({ hasText: '已复现保存失败' }).waitFor();
      assert.equal((await progress.innerText()).includes('上一轮的工具'), false);
      for (const [phase, text] of [['waiting', '需要你确认'], ['error', '执行遇到问题'], ['interrupted', '已停止'], ['idle', '本轮已结束']]) {
        await page.evaluate(value => window.fixture.feedback(value), { ...base, phase, progress: { ...base.progress, updatedAt: time + 46000 } });
        await progress.getByText(text, { exact: true }).waitFor();
        if (phase === 'waiting') await progress.getByRole('button', { name: '前往确认', exact: false }).waitFor();
      }
      await page.clock.runFor(90000);
      assert.match(await progress.innerText(), /已用 0:46/, 'terminal duration stays frozen');
      assert.match(await progress.innerText(), /验收由你确认/);
      await page.evaluate(value => window.fixture.feedback(value), { ...base, progress: { turn: 2, seq: 20, startedAt: time + 136000, updatedAt: time + 136000, message: null }, todos: [] });
      await progress.getByRole('status').filter({ hasText: '正在处理' }).waitFor();
      assert.equal((await progress.innerText()).includes('保存失败'), false, 'new turn has no old sentence');
      await page.evaluate(() => window.fixture.session('other'));
      await progress.waitFor({ state: 'detached' });
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
  await test('工作流进度适配三种画风、中英明暗和窄屏，不遮住工作区', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const time = Date.now() - 8000;
      await page.evaluate(time => window.fixture.feedback({ phase: 'running', progress: { turn: 1, seq: 1, startedAt: time, updatedAt: time, message: { seq: 2, text: '已确认导出规则，正在修改编号和金额的处理方式。' } }, todos: [{ content: '检查导出', status: 'completed' }, { content: '验证导出结果', status: 'in_progress' }], activities: [], files: [] }), time);
      for (const author of ['mattpocock', 'pstack', 'openspec']) {
        for (const language of ['zh', 'en']) {
          for (const dark of [false, true]) {
            await page.evaluate(({ author, language, dark }) => { window.fixture.page(author); window.fixture.locale(language); document.body.toggleAttribute('data-ds-dark-theme', dark); }, { author, language, dark });
            const live = page.locator('.sc-flow-live'); await live.waitFor();
            assert.equal(await live.evaluate(node => getComputedStyle(node).borderLeftColor === getComputedStyle(node.querySelector('.sc-flow-live-dot')).backgroundColor), true, 'each workflow keeps its own accent');
            for (const width of [1440, 390]) {
              await page.setViewportSize({ width, height: 1000 });
              assert.equal(await page.locator('.sc-flows').evaluate(node => node.scrollWidth <= node.clientWidth), true);
              const box = await live.boundingBox(); assert.ok(box.width > 200 && box.width <= width);
              const value = await live.getByRole('button').evaluate(buttonContrast);
              assert.ok(value.text.every(item => item.ratio >= 4.5));
              if (artifacts && language === 'zh' && width === 1440) {
                await mkdir(artifacts, { recursive: true });
                await page.screenshot({ path: join(artifacts, `progress-${author}-${dark ? 'dark' : 'light'}.png`), animations: 'disabled' });
              }
            }
          }
        }
      }
      await page.evaluate(() => window.fixture.page('skills'));
      assert.equal(await page.locator('.sc-flow-live').count(), 0, 'the skills catalog is not a workflow');
      await page.evaluate(() => {
        window.fixture.agents({ current: 'sample', byId: { sample: { id: 'sample', cwd: '/demo' } }, subagentsByParent: { sample: { state: 'ready', entries: [{ id: 'reviewer', label: '检查代码', mode: 'one-shot', kind: 'child', activity: 'inactive' }] } } });
        window.fixture.inline(true);
      });
      await page.locator('.sc-flow-agents').waitFor();
    } finally { await page.close(); }
  });
  await test('工作流按钮在明暗主题下悬停、按下和键盘聚焦后文字仍清晰', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const samples = [], failures = [];
    const inspect = async (button, context) => {
      const value = await button.evaluate(buttonContrast);
      samples.push({ ...context, ...value });
      for (const text of value.text) if (text.ratio < 4.5) failures.push({ ...context, ...text, background: value.background });
      return value;
    };
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
      await page.evaluate(() => window.fixture.inline(true));
      for (const language of ['zh', 'en']) {
        await page.evaluate(value => window.fixture.locale(value), language);
        for (const author of ['mattpocock', 'pstack', 'openspec', 'skills']) {
          await page.evaluate(value => window.fixture.page(value), author);
          await page.locator(`.sc-flows[data-page=${author}]`).waitFor();
          await page.locator('.sc-flow-refresh:enabled').waitFor();
          const goal = page.locator('.sc-flow-goal details');
          if (await goal.count()) await goal.locator('summary').click();
          for (const dark of [false, true]) {
            await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value), dark);
            const theme = dark ? 'dark' : 'light';
            const buttons = await page.locator('.sc-flows button:visible:enabled').elementHandles();
            for (const [index, button] of buttons.entries()) {
              await page.mouse.move(0, 0);
              // Async read/save status can replace buttons while this loop samples them.
              if (!await button.evaluate(node => node.isConnected && !node.disabled && node.getClientRects().length > 0)) continue;
              await inspect(button, { language, author, theme, index, state: 'default' });
              try { await button.hover({ timeout: 1000 }); }
              catch (error) {
                if (await button.evaluate(node => node.isConnected && !node.disabled && node.getClientRects().length > 0)) throw error;
                continue;
              }
              await inspect(button, { language, author, theme, index, state: 'hover' });
            }
            const actions = page.locator('.sc-flows :is(.sc-flow-primary,.sc-flow-add-task,.sc-flow-goal form>button,.sc-flow-task-card[data-state=active] .sc-flow-card-action):visible');
            for (let index = 0; index < await actions.count(); index++) {
              const button = actions.nth(index);
              if (await button.isDisabled()) continue;
              await page.mouse.move(0, 0); await page.keyboard.press('Tab'); await button.focus();
              const focus = await inspect(button, { language, author, theme, index, state: 'keyboard-focus' });
              assert.equal(focus.outline, 'solid', 'keyboard focus remains visible');
              await button.hover(); await page.mouse.down();
              await inspect(button, { language, author, theme, index, state: 'active' });
              await page.mouse.move(0, 0); await page.mouse.up();
              await button.evaluate(node => { node.disabled = true; node.blur(); });
              const disabled = await button.evaluate(buttonContrast);
              await button.hover({ force: true });
              const disabledHover = await button.evaluate(buttonContrast);
              if (disabledHover.background !== disabled.background) failures.push({ language, author, theme, index, state: 'disabled-hover', expected: disabled.background, actual: disabledHover.background });
              assert.equal(disabledHover.color, disabled.color, 'disabled action keeps its paired text color');
              assert.ok(Number(disabled.opacity) < 1, 'disabled action stays visibly disabled');
              await button.evaluate(node => { node.disabled = false; });
            }
            if (artifacts && language === 'zh' && author !== 'skills') {
              await mkdir(artifacts, { recursive: true });
              await page.locator('.sc-flow-primary:enabled').first().hover();
              await page.screenshot({ path: join(artifacts, `buttons-${author}-${theme}.png`), animations: 'disabled' });
            }
          }
        }
      }
      assert.deepEqual(failures, [], 'all enabled button text keeps at least 4.5:1 contrast');
    } finally {
      if (artifacts) {
        await mkdir(artifacts, { recursive: true });
        await writeFile(join(artifacts, 'button-contrast.json'), JSON.stringify({ samples, failures }, null, 2));
      }
      await page.close();
    }
  });
  await test('workflow handoffs preserve context and use current notes with fewer actions', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    const leave = async () => { await page.evaluate(() => window.fixture.leave()); await page.locator('.sc-flows').waitFor({state:'detached'}); };
    const open = async author => { await page.evaluate(value => window.fixture.page(value), author); await page.locator('.sc-flows[data-page='+author+']').waitFor(); };
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await open('pstack');
      const note = page.getByLabel('想法、决定和检查结果', {exact:true});
      await note.fill('还没保存的现状记录。');
      await page.getByRole('button', {name:'设计方案',exact:false}).click();
      await note.fill('还没保存的设计决定。');
      await leave(); await open('pstack');
      assert.equal(await note.inputValue(), '还没保存的设计决定。');
      const original = await page.evaluate(() => window.fixture.draft().draft);
      await page.evaluate(() => window.fixture.failWrites(true));
      await page.getByRole('button', {name:'保存并准备指令',exact:true}).click();
      await page.getByRole('alert').getByText(/记录未能保存/).waitFor();
      assert.equal(await page.evaluate(() => window.fixture.draft().draft), original);
      assert.equal(await note.inputValue(), '还没保存的设计决定。');
      await page.evaluate(() => window.fixture.failWrites(false));
      await page.getByRole('button', {name:'保存并准备指令',exact:true}).click();
      await page.waitForFunction(() => window.lastView === 'chat');
      assert.match(await page.evaluate(() => window.fixture.draft().draft), /还没保存的现状记录[\s\S]*还没保存的设计决定/);
      assert.equal(Object.values(await page.evaluate(() => window.fixture.store().runs.sample.routes['pstack-feature'].stages)).filter(record => record.result).length, 2);
      await leave(); await open('pstack');
      assert.equal(await note.inputValue(), '还没保存的设计决定。');
      await page.evaluate(() => window.fixture.hold());
      await page.getByRole('button', {name:'保存并准备指令',exact:true}).click();
      await page.waitForFunction(() => window.fixture.pending());
      const preparing = page.getByRole('button', {name:'正在准备指令…',exact:true});
      assert.equal(await preparing.getAttribute('aria-busy'), 'true');
      assert.equal(await preparing.isDisabled(), true);
      assert.equal(await preparing.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'sc-action-spin');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await preparing.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await note.fill('等待可用性检查时补写的决定。');
      await page.evaluate(() => window.fixture.release());
      await page.waitForFunction(() => window.fixture.draft().draft.includes('等待可用性检查时补写的决定。'));
      await page.getByRole('button', {name:'配置模型与角色',exact:true}).click();
      const beforeCancel = await page.evaluate(() => window.fixture.draft().draft);
      await page.evaluate(() => window.fixture.hold());
      await page.getByRole('button', {name:'保存并准备指令',exact:true}).click();
      await page.waitForFunction(() => window.fixture.pending());
      await page.getByRole('button', {name:'使用完整工作流',exact:true}).click();
      await page.evaluate(() => window.fixture.release());
      assert.equal(await page.evaluate(() => window.fixture.draft().draft), beforeCancel, 'changing tools cancels the previous preparation');
      await note.fill('还没保存的设计决定。');
      await page.evaluate(() => window.fixture.session('other-session'));
      await page.waitForFunction(()=>document.querySelector('textarea[aria-label="想法、决定和检查结果"]')?.value==='');
      assert.equal(await note.inputValue(), '', 'notes are isolated between sessions');
      await page.evaluate(() => window.fixture.session('sample'));
      await page.waitForFunction(()=>document.querySelector('textarea[aria-label="想法、决定和检查结果"]')?.value==='还没保存的设计决定。');
      assert.equal(await note.inputValue(), '还没保存的设计决定。');
      await open('mattpocock');
      await page.locator('.sc-flow-task-card').first().getByRole('button', {name:'处理这张任务',exact:true}).click();
      await page.waitForFunction(() => window.fixture.store().runs.sample.routes['matt-feature'].stages['grill-with-docs']?.status === 'active');
      assert.match(await page.evaluate(() => window.fixture.draft().draft), /^\/grill-with-docs /);
      await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('返回后继续补充的成果。');
      await leave(); await open('mattpocock');
      assert.equal(await page.getByLabel('做了什么，如何检查的', {exact:true}).inputValue(), '返回后继续补充的成果。');
      await open('openspec');
      await page.getByRole('button', {name:'specs/search/filters/spec.md',exact:true}).click();
      await page.getByRole('heading', {name:'搜索筛选规格',exact:true}).waitFor();
      await page.getByRole('button', {name:'在工作台打开',exact:false}).click();
      await page.setViewportSize({width:1440,height:600});
      const scrollTop = await page.locator('.sc-flows').evaluate(node => { node.scrollTop = 160; return node.scrollTop; });
      assert.ok(scrollTop > 0);
      await leave(); await open('openspec');
      await page.getByRole('heading', {name:'搜索筛选规格',exact:true}).waitFor();
      await page.waitForFunction(expected => Math.abs(document.querySelector('.sc-flows').scrollTop - expected) < 2, scrollTop);
      await leave(); await page.evaluate(() => window.fixture.hold()); await open('openspec');
      await page.waitForFunction(() => window.fixture.pending());
      await page.getByRole('heading', {name:'搜索筛选规格',exact:true}).waitFor();
      await page.waitForFunction(expected => Math.abs(document.querySelector('.sc-flows').scrollTop - expected) < 2, scrollTop);
      await page.evaluate(() => window.fixture.release());
      await page.locator('.sc-flow-alert[role=status]').waitFor({state:'hidden'});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(Math.abs(await page.locator('.sc-flows').evaluate(node => node.scrollTop) - scrollTop) < 2, '加载提示消失时保持恢复后的阅读位置');
      await page.getByRole('button', {name:'按方案开发',exact:true}).click();
      await page.waitForFunction(() => window.fixture.draft().draft.startsWith('/openspec-apply-change '));
      await page.getByRole('button', {name:'已归档',exact:true}).click();
      await page.getByRole('heading', {name:'2026-11-19-sort-amounts',exact:true}).waitFor();
      await page.locator('.sc-spec-actions summary').click();
      assert.equal(await page.getByRole('button', {name:'按方案开发',exact:true}).isDisabled(), true);
      await page.locator('.sc-spec-actions summary').focus(); await page.keyboard.press('Escape');
      assert.equal(await page.locator('.sc-spec-action-buttons>details').getAttribute('open'), null);
      await leave(); await open('openspec');
      await page.getByRole('heading', {name:'2026-11-19-sort-amounts',exact:true}).waitFor();
    } finally { await page.close(); }
  });
  await test('Matt 草稿写入失败后任务仍未开始，重试成功后才更新进度', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const prepare = page.locator('.sc-flow-task-card').first().getByRole('button', { name: '处理这张任务', exact: true });
      const status = () => page.evaluate(() => window.fixture.store()?.runs.sample?.routes['matt-feature']?.stages['grill-with-docs']?.status);
      await page.evaluate(() => window.fixture.draftFailure(true));
      await prepare.click();
      await page.getByRole('alert').getByText('未能写入草稿，原有内容已保留。').waitFor();
      assert.equal(await status(), undefined);
      assert.equal(await page.evaluate(() => window.fixture.draft().draft), '修复订单金额');
      await page.evaluate(() => { window.fixture.draftFailure(false); window.fixture.failWrites(true); });
      await prepare.click();
      await page.getByRole('alert').getByText(/记录未能保存/).waitFor();
      assert.equal(await status(), undefined);
      assert.equal(await page.evaluate(() => window.fixture.draft().draft), '修复订单金额');
      assert.equal(await page.evaluate(() => window.lastView), undefined);
      await page.evaluate(() => window.fixture.failWrites(false));
      await prepare.click();
      await page.waitForFunction(() => window.lastView === 'chat');
      assert.equal(await status(), 'active');
      assert.match(await page.evaluate(() => window.fixture.draft().draft), /^\/grill-with-docs /);
    } finally { await page.close(); }
  });
  await test('Matt 更换 Skill 重新准备指令时只更新自动生成的段落，保留手写指令和多段正文', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => window.fixture.inline(true));
      await page.locator('.sc-flow-layout').waitFor();
      const input = page.getByLabel('本页对话输入');
      const prepare = page.locator('.sc-flow-detail .sc-flow-primary');
      await prepare.click();
      const original = await input.inputValue();
      assert.match(original, /^\/grill-with-docs [\s\S]*\n\n修复订单金额$/);
      const addition = '\n\n/research 核对导出规则\n保留编号 007。';
      await input.fill(original + addition);
      await page.getByRole('button', { name: '2. 写需求说明', exact: true }).click();
      await prepare.click();
      const updated = await input.inputValue();
      assert.match(updated, /^\/to-spec .*写需求说明/);
      assert.doesNotMatch(updated, /\/grill-with-docs /);
      assert.equal(updated.slice(updated.indexOf('\n\n') + 2), '修复订单金额' + addition);
      assert.equal(await page.evaluate(() => window.sentDraft), undefined);
    } finally { await page.close(); }
  });

  await test('工作流保留用户修改的说明，确认只对当前草稿生效，改正文仍可直接切换', async () => {
    const page = await browser.newPage({viewport:{width:1120,height:850}});
    page.setDefaultTimeout(5000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port);
      await page.evaluate(() => window.fixture.inline(true));
      const cards = page.locator('.sc-flow-task-card');
      const prepare = index => cards.nth(index).getByRole('button',{name:'处理这张任务',exact:true}).click();
      const input = page.getByLabel('本页对话输入');
      const replace = page.getByRole('button',{name:'替换说明',exact:true});
      await prepare(0);
      const initial = await input.inputValue();
      const changed = initial.replace('\n\n','，禁止修改数据库\n\n');
      assert.notEqual(changed, initial);
      await input.fill(changed);
      await prepare(1);
      await replace.waitFor();
      assert.equal(await input.inputValue(),changed);
      await page.getByRole('button',{name:'保留原稿',exact:true}).click();
      assert.equal(await input.inputValue(),changed);
      await prepare(1);
      await replace.waitFor();
      await page.evaluate(()=>window.fixture.hold());
      await replace.click();
      await page.waitForFunction(()=>window.fixture.pending());
      await input.fill(changed + '，新的正文');
      await page.evaluate(()=>window.fixture.release());
      await cards.nth(1).locator('.sc-flow-card-action[aria-busy=false]').waitFor();
      assert.equal(await input.inputValue(),changed + '，新的正文');
      await replace.waitFor({state:'detached'});
      await prepare(1);
      await replace.click();
      await page.waitForFunction(() => !window.fixture.draft().draft.includes('禁止修改数据库'));
      assert.ok((await input.inputValue()).endsWith('\n\n修复订单金额，新的正文'));
      await input.fill((await input.inputValue()) + '，禁止修改数据库');
      await prepare(0);
      assert.equal(await input.inputValue(), initial + '，新的正文，禁止修改数据库');
      const before = await input.inputValue();
      await page.evaluate(() => window.fixture.session('different'));
      await prepare(1);
      await replace.waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),before);
      await page.reload();
      await page.evaluate(value=>{window.fixture.input({draft:value});window.fixture.inline(true)},before);
      await prepare(0);
      await replace.waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),before);
      const edited = '/tdd Workflow step: Verify\nDo not change the schema\n\nSave this.';
      await page.evaluate(draft=>{window.fixture.input({draft});window.fixture.locale('en')},edited);
      await cards.first().getByRole('button',{name:'Work on this task',exact:true}).click();
      await page.getByRole('button',{name:'Keep draft',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),edited);
      await page.getByRole('button',{name:'Replace instruction',exact:true}).click();
      await page.waitForFunction(()=>window.fixture.draft().draft.startsWith('/grill-with-docs Workflow step: '));
      assert.ok(await page.evaluate(()=>window.fixture.draft().draft.endsWith('\n\nSave this.')));
    } finally { await page.close(); }
  });
  await test('workflow pages prepare and send through the same draft without navigating away', async () => {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    page.setDefaultTimeout(7000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.locator('.sc-flows').waitFor();
      await page.evaluate(() => window.fixture.inline(true));
      await page.locator('.sc-flow-task-card').first().getByRole('button',{name:'处理这张任务',exact:true}).click();
      await page.getByRole('complementary',{name:'当前对话',exact:true}).waitFor();
      assert.equal(await page.locator('.sc-flows').getAttribute('data-page'),'mattpocock');
      assert.equal(await page.evaluate(() => window.lastView),undefined);
      assert.match(await page.getByLabel('本页对话输入').inputValue(), /^\/grill-with-docs /);
      await page.getByLabel('本页对话输入').fill('检查这个任务的实现');
      assert.equal(await page.evaluate(() => window.fixture.draft().draft),'检查这个任务的实现');
      await page.getByRole('button',{name:'发送',exact:true}).click();
      assert.equal(await page.evaluate(() => window.sentDraft),'检查这个任务的实现');
      await page.getByRole('button',{name:'收起对话',exact:true}).click();
      assert.equal(await page.locator('.sc-flow-chat-panel').count(),0);
      const conversationButton = page.locator('.sc-flow-header-actions').getByRole('button',{name:'对话',exact:true});
      await page.waitForFunction(()=>document.activeElement?.matches('.sc-flow-task-card .sc-flow-card-action'));
      await conversationButton.click();
      await page.getByLabel('本页对话输入').fill('继续核对已完成的修改');
      await page.getByRole('button',{name:'收起对话',exact:true}).click();
      await conversationButton.click();
      assert.equal(await page.getByLabel('本页对话输入').inputValue(),'继续核对已完成的修改');
      assert.equal(await conversationButton.getAttribute('aria-expanded'),'true');
      assert.equal(await page.evaluate(() => window.lastView),undefined);
      for (const author of ['pstack','openspec']) {
        await page.evaluate(value => window.fixture.page(value),author);
        await page.locator('.sc-flows[data-page='+author+']').waitFor();
        if (author === 'pstack') {
          await page.getByLabel('想法、决定和检查结果',{exact:true}).fill('这条笔记应进入本页草稿。');
          await page.getByRole('button',{name:'保存并准备指令',exact:true}).click();
        } else {
          await page.getByRole('button',{name:'按方案开发',exact:true}).click();
        }
        await page.locator('.sc-flow-chat-panel').waitFor();
        assert.equal(await page.locator('.sc-flows').getAttribute('data-page'),author);
        assert.equal(await page.evaluate(() => window.lastView),undefined);
        for (const width of [1440,720,390]) {
          await page.setViewportSize({width,height:1000});
          assert.equal(await page.locator('.sc-flow-layout').evaluate(node => node.scrollWidth <= node.clientWidth),true);
          assert.ok((await page.locator('.sc-flow-chat-panel').boundingBox()).height >= 250);
        }
        const input = page.getByLabel('本页对话输入');
        await input.fill('暂时收起，稍后继续');
        await input.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true});
        assert.equal(await input.isVisible(),true);
        await input.press('Escape');
        await input.waitFor({state:'hidden'});
        const label = author === 'pstack' ? '保存并准备指令' : '按方案开发';
        await page.waitForFunction(label=>document.activeElement?.textContent === label,label);
        assert.equal(await page.evaluate(()=>window.fixture.draft().draft),'暂时收起，稍后继续');
      }
    } finally { await page.close(); }
  });
  await test('agent selection stays within the conversation tree and never reuses the main input for a child', async () => {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.fixture.agents({current:'sample',byId:{sample:{id:'sample',title:'当前任务',cwd:'/demo',running:false},other:{id:'other',title:'无关会话'}},subagentsByParent:{
          sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive',hasChildren:true},{id:'reviewer',label:'实现检查',mode:'one-shot',kind:'child',activity:'running'},{id:'unavailable',label:'不可读取',mode:'unknown',kind:'diagnostic'}]},
          designer:{state:'ready',entries:[{id:'researcher',label:'接口调研',mode:'one-shot',kind:'child',activity:'inactive'}]},
          other:{state:'ready',entries:[{id:'unrelated',label:'无关 Agent',mode:'one-shot',kind:'child'}]},
        }});
        window.fixture.inline(true);
      });
      const agents = page.getByRole('navigation',{name:'会话中的 Agent',exact:true});
      await agents.getByRole('button',{name:/方案设计/}).waitFor();
      assert.equal(await agents.getByRole('button',{name:/无关/}).count(),0);
      assert.equal(await agents.getByRole('button',{name:/不可读取/}).isDisabled(),true);
      const original = await page.evaluate(() => window.fixture.draft().draft);
      for (const author of ['mattpocock','pstack','openspec']) {
        await page.evaluate(value => window.fixture.page(value),author);
        await agents.getByRole('button',{name:/接口调研/}).click();
        await page.getByRole('complementary',{name:'接口调研',exact:true}).waitFor();
        assert.equal(await page.locator('[data-conversation-agent=researcher]').count(),1);
        assert.equal(await page.getByLabel('本页对话输入').count(),0);
        assert.equal(await page.evaluate(() => window.fixture.draft().draft),original);
        await agents.getByRole('button',{name:/实现检查/}).click();
        assert.equal(await page.locator('[data-conversation-agent=reviewer]').count(),1);
        assert.equal(await page.locator('[data-conversation-agent=researcher]').count(),0);
        await page.getByRole('button',{name:'返回当前对话',exact:true}).click();
        assert.equal(await page.getByLabel('本页对话输入').inputValue(),original);
        assert.equal(await page.evaluate(() => window.lastView),undefined);
      }
      await agents.getByRole('button',{name:/方案设计/}).click();
      await page.getByRole('button',{name:'按方案开发',exact:true}).click();
      await page.getByRole('complementary',{name:'当前对话',exact:true}).waitFor();
      assert.match(await page.getByLabel('本页对话输入').inputValue(),/^\/openspec-apply-change /);
      await agents.getByRole('button',{name:/方案设计/}).click();
      await page.evaluate(() => window.fixture.leave());
      await page.locator('.sc-flows').waitFor({state:'detached'});
      await page.evaluate(() => window.fixture.page('openspec'));
      await page.getByRole('complementary',{name:'方案设计',exact:true}).waitFor();
      await page.evaluate(() => window.fixture.session('different'));
      await page.getByRole('complementary',{name:'方案设计',exact:true}).waitFor({state:'detached'});
      assert.equal(await page.getByRole('navigation',{name:'会话中的 Agent',exact:true}).count(),0);
    } finally { await page.close(); }
  });
  await test('reply quotes preserve the draft and source while keeping workflow work in place', async () => {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.fixture.agents({byId:{sample:{id:'sample',title:'当前任务'}},subagentsByParent:{sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive'}]}}});
        window.fixture.inline(true);
      });
      const agents = page.getByRole('navigation',{name:'会话中的 Agent',exact:true});
      const quote = page.getByRole('button',{name:'引用到当前对话',exact:true}).first();
      for (const author of ['mattpocock','pstack','openspec']) {
        await page.evaluate(value => window.fixture.page(value),author);
        await agents.getByRole('button',{name:/方案设计/}).click();
        const original = '  先核对预期\n不要改订单编号。  ';
        await page.evaluate(value => window.fixture.input({draft:value}),original);
        await quote.click();
        const input = page.getByLabel('本页对话输入');
        await input.waitFor();
        assert.equal(await input.inputValue(),original+'\n\n引用来源：方案设计 [designer #17]\n> 编号 007 保留为文本。金额按数值排序。\n\n');
        await page.waitForFunction(()=>{const node=document.querySelector('textarea[aria-label="本页对话输入"]');return node===document.activeElement&&node.selectionStart===node.value.length});
        assert.equal(await page.evaluate(() => window.sentDraft),undefined);
        assert.equal(await page.evaluate(() => window.lastView),undefined);
        await page.getByRole('button',{name:'返回原文',exact:true}).click();
        await page.waitForFunction(()=>document.activeElement?.matches('[data-message-seq="17"] .sc-wb-reply-action'));
        await page.locator('[data-message-seq="17"] .dsh-super-code-detail-content').evaluate(node=>{
          const text=node.querySelector('p').firstChild,range=document.createRange();
          range.setStart(text,0);range.setEnd(text,15);window.getSelection().removeAllRanges();window.getSelection().addRange(range);
        });
        const excerpt = await page.evaluate(()=>window.getSelection().toString());
        const before = await page.evaluate(()=>window.fixture.draft().draft);
        await quote.click();
        assert.equal(await input.inputValue(),before+'\n\n引用来源：方案设计 [designer #17]\n> '+excerpt+'\n\n');
      }
      await agents.getByRole('button',{name:/方案设计/}).click();
      const firstReply = page.locator('[data-message-seq="17"] .dsh-super-code-detail-content');
      const stable = await page.evaluate(()=>window.fixture.draft().draft);
      await firstReply.evaluate(node=>{
        const text=node.querySelector('p').firstChild;
        window.getSelection().setBaseAndExtent(text,2,text,3);
      });
      await quote.click();
      await page.getByText('请重新选择回复中的文字。',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),stable);
      await firstReply.evaluate(node=>{
        const first=node.querySelector('p').firstChild;
        const last=document.querySelector('[data-message-seq="18"] .dsh-super-code-detail-content p').firstChild;
        window.getSelection().setBaseAndExtent(first,first.length-4,last,3);
      });
      await quote.click();
      assert.equal(await page.getByLabel('本页对话输入').inputValue(),stable+'\n\n引用来源：方案设计 [designer #17]\n> 值排序。\n\n');
      await page.getByRole('button',{name:'返回原文',exact:true}).click();
      await firstReply.evaluate(node=>{
        const first=node.querySelector('p').firstChild;
        const last=document.querySelector('[data-message-seq="18"] .dsh-super-code-detail-content p').firstChild;
        window.getSelection().setBaseAndExtent(last,3,first,first.length-4);
      });
      await page.getByRole('button',{name:'引用到当前对话',exact:true}).nth(1).click();
      assert.ok((await page.getByLabel('本页对话输入').inputValue()).endsWith('引用来源：方案设计 [designer #18]\n> 另外一\n\n'));
      await page.getByRole('button',{name:'返回原文',exact:true}).click();
      await firstReply.evaluate(node=>{
        const range=document.createRange();range.selectNodeContents(node);window.getSelection().removeAllRanges();window.getSelection().addRange(range);
      });
      await page.getByRole('button',{name:'引用到当前对话',exact:true}).nth(1).click();
      assert.equal((await page.getByLabel('本页对话输入').inputValue()).endsWith('引用来源：方案设计 [designer #18]\n> 另外一条回复。\n\n'),true);
      await page.getByRole('button',{name:'返回原文',exact:true}).click();
      await page.waitForFunction(()=>document.activeElement?.matches('[data-message-seq="18"] .sc-wb-reply-action'));
      const before = await page.evaluate(()=>window.fixture.draft().draft);
      for(const state of [{attachmentIds:['file']},{attachmentIds:[],occurrences:[{id:'reference'}]},{occurrences:[],phase:'sending'}]) {
        await page.evaluate(value=>window.fixture.input(value),state);
        assert.equal(await quote.isDisabled(),true);
        await page.getByRole('button',{name:'打开完整对话',exact:true}).click();
        assert.equal(await page.evaluate(()=>window.lastView),'chat');
        assert.equal(await page.evaluate(()=>window.fixture.draft().draft),before);
      }
      await page.evaluate(()=>{window.fixture.input({phase:'plain'});window.fixture.draftFailure(true)});
      await quote.click();
      await page.getByRole('alert').getByText('未能写入草稿，原有内容已保留。').waitFor();
      assert.equal(await page.locator('[data-conversation-agent=designer]').count(),1);
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),before);
      await page.evaluate(()=>{window.fixture.draftFailure(false);window.fixture.reply('长'.repeat(12001))});
      await quote.click();
      await page.getByRole('alert').getByText('这条回复较长，请选中需要的部分后再引用。').waitFor();
      assert.equal(await page.evaluate(()=>window.fixture.draft().draft),before);
      await page.locator('[data-message-seq="17"] .dsh-super-code-detail-content').evaluate(node=>{
        const text=node.querySelector('p').firstChild,range=document.createRange();range.setStart(text,0);range.setEnd(text,8);
        window.getSelection().removeAllRanges();window.getSelection().addRange(range);
      });
      await quote.click();
      assert.equal((await page.getByLabel('本页对话输入').inputValue()).endsWith('> '+'长'.repeat(8)+'\n\n'),true);
      await page.getByRole('button',{name:'返回原文',exact:true}).click();
      await page.evaluate(()=>{window.fixture.reply('第一行\n\n第二行');window.fixture.locale('en')});
      const englishQuote = page.getByRole('button',{name:'Quote in current conversation',exact:true}).first();
      await englishQuote.focus();await page.keyboard.press('Enter');
      assert.match(await page.getByLabel('本页对话输入').inputValue(),/Quoted from: 方案设计 \[designer #17\]\n> 第一行\n> \n> 第二行\n\n$/);
      await page.setViewportSize({width:390,height:1000});
      assert.equal(await page.locator('.sc-flow-layout').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
      await page.setViewportSize({width:720,height:600});
      assert.ok((await page.locator('.sc-flow-chat-panel').boundingBox()).height>300);
      assert.equal(await page.locator('.sc-flow-layout').evaluate(node=>node.scrollHeight<=node.clientHeight),true);
      await page.getByRole('button',{name:'Dismiss quote source',exact:true}).click();
      assert.equal(await page.getByRole('button',{name:'Back to reply',exact:true}).count(),0);
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  });
  await test('reply excerpts go to the visible record without saving, accepting or changing the conversation draft', async () => {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    page.setDefaultTimeout(5000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(()=>{
        window.fixture.agents({byId:{sample:{id:'sample',title:'当前任务',projectionValues:{superCodeFeedback:{files:[{path:'/demo/src/export.ts',operation:'edit',seq:1}]}}}},subagentsByParent:{sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive'}]}}});
        window.fixture.inline(true);
        window.fixture.input({draft:'  保留主草稿及附件  ',attachmentIds:['file'],phase:'sending'});
      });
      const agents=page.getByRole('navigation',{name:'会话中的 Agent',exact:true}),pane=page.locator('.sc-flow-chat-panel');
      for(const author of ['mattpocock','pstack']) {
        await page.evaluate(value=>window.fixture.page(value),author);
        const matt=author==='mattpocock',field=page.getByLabel(matt?'做了什么，如何检查的':'想法、决定和检查结果',{exact:true});
        const topics=matt?page.locator('.sc-flow-step'):page.getByRole('navigation',{name:'笔记主题',exact:true}).getByRole('button');
        const original='  原有记录\n保留末尾空白。  ';
        await field.fill(original);
        const attachment = page.getByRole('button',{name:(matt?'关联到当前任务':'关联到当前笔记')+' /demo/src/export.ts',exact:true});
        await attachment.click();
        assert.equal(await attachment.getAttribute('aria-pressed'), 'true');
        await attachment.press('Space');
        assert.equal(await page.locator('.sc-flow-attachments li').count(), 0);
        assert.equal(await attachment.getAttribute('aria-pressed'), 'false');
        await attachment.click();
        assert.equal(await field.inputValue(), original);
        if (artifacts) {
          await mkdir(artifacts,{recursive:true});
          await page.locator('.sc-flow-files').screenshot({path:join(artifacts,`${matt?'Matt':'PStack'}-文件关联.png`)});
        }
        if(matt){await page.getByText('遇到问题？',{exact:true}).click();await page.getByLabel('什么问题挡住了进度',{exact:true}).fill('需要人工复核。');await page.getByRole('button',{name:'标记为遇到阻碍',exact:true}).click();await field.fill(original);}
        await agents.getByRole('button',{name:/方案设计/}).click();
        assert.equal(await pane.getByRole('button',{name:'引用到当前对话',exact:true}).first().isDisabled(),true);
        const target=await page.locator(matt?'.sc-flow-detail>h2':'.sc-pstack-note>h3').innerText();
        const excerpt=pane.getByRole('button',{name:`摘录到「${target}」`,exact:true}).first();
        const stored=await page.evaluate(()=>window.fixture.store()),draft=await page.evaluate(()=>window.fixture.draft());
        await pane.getByRole('button',{name:'放大对话',exact:true}).click();
        await excerpt.click();
        await page.waitForFunction(label=>{const field=document.querySelector(`textarea[aria-label="${label}"]`);return document.activeElement===field&&field.selectionStart===field.value.length},matt?'做了什么，如何检查的':'想法、决定和检查结果');
        const appended=original+'\n\n摘录来源：方案设计 [designer #17]\n> 编号 007 保留为文本。金额按数值排序。\n\n';
        assert.equal(await field.inputValue(),appended);
        assert.equal(await page.locator('.sc-flow-layout').getAttribute('data-layout'),'split');
        assert.equal(await pane.locator('[data-conversation-agent=designer]').count(),1);
        assert.equal(await page.locator('.sc-flow-attachments li').count(),1);
        if(matt)assert.equal(await page.getByLabel('什么问题挡住了进度',{exact:true}).inputValue(),'需要人工复核。');
        assert.deepEqual(await page.evaluate(()=>window.fixture.store()),stored);
        assert.deepEqual(await page.evaluate(()=>window.fixture.draft()),draft);
        assert.equal(await page.evaluate(()=>window.sentDraft),undefined);
        await topics.nth(1).click();await field.fill('另一个目标。');
        const second=await page.locator(matt?'.sc-flow-detail>h2':'.sc-pstack-note>h3').innerText();
        assert.notEqual(second,target);
        await pane.locator('[data-message-seq="17"] .dsh-super-code-detail-content').evaluate((node,single)=>{
          const text=node.querySelector('p').firstChild;
          const last=document.querySelector('[data-message-seq="18"] .dsh-super-code-detail-content p').firstChild;
          if (single) return window.getSelection().setBaseAndExtent(text,0,text,6);
          window.getSelection().setBaseAndExtent(last,3,text,text.length-6);
        },matt);
        await pane.getByRole('button',{name:`摘录到「${second}」`,exact:true}).first().click();
        assert.equal(await field.inputValue(),'另一个目标。\n\n摘录来源：方案设计 [designer #17]\n> '+(matt?'编号 007':'按数值排序。')+'\n\n');
        await topics.first().click();assert.equal(await field.inputValue(),appended);
        await page.evaluate(()=>window.fixture.failWrites(true));
        await page.getByRole('button',{name:matt?'保存记录':'保存笔记',exact:true}).click();
        await page.getByRole('alert').getByText(/记录未能保存/).waitFor();
        assert.equal(await field.inputValue(),appended);assert.deepEqual(await page.evaluate(()=>window.fixture.store()),stored);
        await page.evaluate(()=>window.fixture.failWrites(false));
        await page.getByRole('button',{name:matt?'保存记录':'保存笔记',exact:true}).click();
        const route=await page.evaluate(id=>window.fixture.store().runs.sample.routes[id],matt?'matt-feature':'pstack-feature');
        const saved=Object.values(route.stages).find(record=>record.result===(matt?appended.trim():appended));
        assert.ok(saved,author);assert.deepEqual(saved.files,['/demo/src/export.ts']);assert.notEqual(saved.status,'completed');
        if(matt)assert.equal(saved.blocker,'需要人工复核。');
        assert.equal(Object.values(route.stages).some(record=>record.result.startsWith('另一个目标。')),false);
      }
      await page.reload();await page.getByLabel('想法、决定和检查结果',{exact:true}).waitFor();
      assert.match(await page.getByLabel('想法、决定和检查结果',{exact:true}).inputValue(),/摘录来源：方案设计/);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
  await test('reply excerpts respect limits, source selections and pages without records', async () => {
    const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(5000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(()=>{
        window.fixture.agents({byId:{sample:{id:'sample',title:'当前任务'}},subagentsByParent:{sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive'}]}}});
        window.fixture.inline(true);
      });
      const agents=page.getByRole('navigation',{name:'会话中的 Agent',exact:true}),pane=page.locator('.sc-flow-chat-panel');
      await agents.getByRole('button',{name:/方案设计/}).click();
      const field=page.getByLabel('做了什么，如何检查的',{exact:true}),excerpt=pane.getByRole('button',{name:/^摘录到/}).first();
      await page.evaluate(()=>window.fixture.reply('长'.repeat(4001)));
      await field.fill('已有记录');await excerpt.click();
      await page.getByRole('alert').getByText(/最多 4,000 字/).waitFor();assert.equal(await field.inputValue(),'已有记录');
      await page.evaluate(()=>window.fixture.reply('短内容'));
      const citation='摘录来源：方案设计 [designer #17]\n> 短内容\n\n',base='原'.repeat(4000-citation.length-2);
      await field.fill(base+'多');await excerpt.click();assert.equal(await field.inputValue(),base+'多');
      await field.fill(base);await excerpt.click();assert.equal((await field.inputValue()).length,4000);
      await field.fill('');
      await pane.locator('[data-message-seq="17"] .dsh-super-code-detail-content').evaluate(node=>{
        const range=document.createRange();range.selectNodeContents(node);window.getSelection().removeAllRanges();window.getSelection().addRange(range);
      });
      await pane.getByRole('button',{name:/^摘录到/}).nth(1).click();
      assert.equal(await field.inputValue(),'摘录来源：方案设计 [designer #18]\n> 另外一条回复。\n\n');
      await page.locator('.sc-flow-edit-task').click();
      assert.equal(await pane.getByRole('button',{name:/^摘录到/}).count(),0);
      await page.getByRole('button',{name:'关闭编辑',exact:true}).click();
      await excerpt.waitFor();
      await page.locator('.sc-flow-edit-task').click();
      await page.getByLabel('任务名称',{exact:true}).fill('核对 $& 的字段格式');
      await page.getByRole('button',{name:'保存任务',exact:true}).click();
      await pane.getByRole('button',{name:'摘录到「核对 $& 的字段格式」',exact:true}).first().waitFor();
      await agents.getByRole('button',{name:/当前对话/}).click();
      await field.fill('主会话也可摘录。');
      await excerpt.click();
      assert.match(await field.inputValue(),/摘录来源：当前任务 \[sample #17\]/);
      assert.equal(await pane.getByRole('button',{name:'引用到当前对话',exact:true}).count(),0);
      await page.evaluate(()=>window.fixture.page('skills'));await page.locator('.sc-flows[data-page=skills]').waitFor();
      await agents.getByRole('button',{name:/方案设计/}).click();assert.equal(await pane.getByRole('button',{name:/^摘录到/}).count(),0);
      await page.evaluate(()=>window.fixture.page('openspec'));await page.locator('.sc-flows[data-page=openspec]').waitFor();
      await agents.getByRole('button',{name:/方案设计/}).click();assert.equal(await pane.getByRole('button',{name:/^摘录到/}).count(),0);
      await page.evaluate(()=>{window.fixture.page('pstack');window.fixture.locale('en')});
      await page.getByRole('navigation',{name:'Agents in this conversation',exact:true}).getByRole('button',{name:/方案设计/}).click();
      const english=pane.getByRole('button',{name:/^Add to “/}).first();await english.focus();await page.keyboard.press('Enter');
      assert.match(await page.getByLabel('Decisions and check results',{exact:true}).inputValue(),/Excerpt from: 方案设计 \[designer #17\]/);
      for(const width of [390,720]){await page.setViewportSize({width,height:850});assert.equal(await pane.evaluate(node=>node.scrollWidth<=node.clientWidth),true);assert.equal(await english.evaluate(node=>node.scrollWidth<=node.clientWidth),true);}
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
  await test('short windows make room for the excerpt editor and retain the selected agent', async () => {
    const page=await browser.newPage({viewport:{width:720,height:600}});page.setDefaultTimeout(5000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(()=>{
        window.fixture.agents({byId:{sample:{id:'sample',title:'当前任务'}},subagentsByParent:{sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive'}]}}});
        window.fixture.inline(true);
      });
      for(const zoom of [1,2]) {
        await page.setViewportSize({width:720*zoom,height:600*zoom});
        await page.evaluate(value=>document.body.style.zoom=String(value),zoom);
        for(const author of ['mattpocock','pstack']) {
          await page.evaluate(value=>window.fixture.page(value),author);
          const field=page.getByLabel(author==='mattpocock'?'做了什么，如何检查的':'想法、决定和检查结果',{exact:true});
          await page.getByRole('navigation',{name:'会话中的 Agent',exact:true}).getByRole('button',{name:/方案设计/}).click();
          await page.getByRole('button',{name:'放大对话',exact:true}).click();
          await page.getByRole('button',{name:/^摘录到/}).first().click();
          await page.waitForFunction(()=>document.activeElement?.matches('.sc-flow-record textarea,.sc-pstack-note textarea'));
          await page.locator('.sc-flow-chat-panel').waitFor({state:'detached'});
          assert.equal(await field.evaluate(node=>{
            const work=node.closest('.sc-flows').getBoundingClientRect(),nav=node.closest('.sc-flows').querySelector('.sc-flow-agents').getBoundingClientRect(),rect=node.getBoundingClientRect();
            return rect.top>=nav.bottom&&rect.bottom<=work.bottom;
          }),true);
          await page.keyboard.type('继续补充检查结果。');assert.ok((await field.inputValue()).endsWith('继续补充检查结果。'));
          await page.getByRole('navigation',{name:'会话中的 Agent',exact:true}).getByRole('button',{name:/方案设计/}).click();
          await page.locator('[data-conversation-agent=designer]').waitFor();
          assert.equal(await page.getByRole('navigation',{name:'会话中的 Agent',exact:true}).getByRole('button',{name:/方案设计/}).getAttribute('aria-pressed'),'true');
        }
      }
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
  await test('expanded conversations keep agents accessible and restore work, drafts and reading positions', async () => {
    const page = await browser.newPage({viewport:{width:1440,height:650}});
    page.setDefaultTimeout(4000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(()=>{
        window.fixture.agents({byId:{sample:{id:'sample',title:'当前任务'}},subagentsByParent:{sample:{state:'ready',entries:[{id:'designer',label:'方案设计',mode:'continuable',kind:'child',activity:'inactive'},{id:'reviewer',label:'实现检查',mode:'one-shot',kind:'child',activity:'inactive'}]}}});
        window.fixture.reply(Array.from({length:80},(_,i)=>'检查 '+i+'：请分别核对订单编号、金额和导出列顺序，并保留人工检查的结果。').join('\n\n'));
        window.fixture.inline(true);
      });
      const surface=page.locator('.sc-flows'),pane=page.locator('.sc-flow-chat-panel');
      const agents=page.getByRole('navigation',{name:'会话中的 Agent',exact:true});
      for(const author of ['mattpocock','pstack','openspec']) {
        await page.evaluate(value=>window.fixture.page(value),author);
        const note=author==='mattpocock'?page.getByLabel('做了什么，如何检查的',{exact:true}):author==='pstack'?page.getByLabel('想法、决定和检查结果',{exact:true}):undefined;
        if(note)await note.fill('尚未保存，返回后继续核对。');
        await agents.getByRole('button',{name:/方案设计/}).click();
        await page.evaluate(()=>window.fixture.input({draft:'保留这一段草稿。'}));
        const scroll=await surface.evaluate(node=>{node.scrollTop=160;return node.scrollTop});
        assert.ok(scroll>0);
        const beforeWidth=(await pane.boundingBox()).width;
        await pane.locator('.dsh-super-code-detail-log').evaluate(node=>{
          node.scrollTop=550;const top=node.getBoundingClientRect().top;
          window.focusMarker=[...node.querySelectorAll('.dsh-super-code-detail-content p')].find(row=>row.getBoundingClientRect().bottom>top+8);
          window.focusOffset=window.focusMarker.getBoundingClientRect().top-top;
        });
        await pane.getByRole('button',{name:'放大对话',exact:true}).click();
        await pane.getByRole('button',{name:'返回工作流',exact:true}).waitFor();
        assert.ok((await pane.boundingBox()).width>beforeWidth+500);
        assert.equal(await surface.locator('.sc-flow-main').isVisible(),false);
        assert.equal(await agents.isVisible(),true);
        assert.equal(await pane.locator('[data-conversation-agent=designer]').count(),1);
        await page.waitForFunction(()=>{const log=document.querySelector('.sc-flow-chat-panel .dsh-super-code-detail-log');return Math.abs(window.focusMarker.getBoundingClientRect().top-log.getBoundingClientRect().top-window.focusOffset)<3});
        await pane.getByRole('button',{name:'返回工作流',exact:true}).click();
        await page.waitForFunction(expected=>Math.abs(document.querySelector('.sc-flows').scrollTop-expected)<2,scroll);
        assert.ok(Math.abs((await pane.boundingBox()).width-beforeWidth)<2);
        if(note)assert.equal(await note.inputValue(),'尚未保存，返回后继续核对。');
        assert.equal(await page.evaluate(()=>window.fixture.draft().draft),'保留这一段草稿。');
      }
      await pane.getByRole('button',{name:'放大对话',exact:true}).click();
      await agents.getByRole('button',{name:/实现检查/}).click();
      await pane.getByRole('heading',{name:'实现检查',exact:true}).waitFor();
      await pane.getByRole('button',{name:'返回工作流',exact:true}).waitFor();
      await page.evaluate(()=>window.fixture.leave());await surface.waitFor({state:'detached'});
      await page.evaluate(()=>window.fixture.page('openspec'));
      await pane.getByRole('button',{name:'返回工作流',exact:true}).waitFor();
      await pane.getByRole('heading',{name:'实现检查',exact:true}).waitFor();
      await pane.getByRole('button',{name:'收起对话',exact:true}).click();
      await page.waitForFunction(()=>document.activeElement?.matches('.sc-flow-agents [aria-pressed=true]'));
      assert.equal(await surface.locator('.sc-flow-main').isVisible(),true);
      await surface.locator('.sc-flow-header-actions').getByRole('button',{name:'对话',exact:true}).click();
      await pane.getByRole('button',{name:'放大对话',exact:true}).waitFor();
      for(const width of [720,390]) {
        await page.setViewportSize({width,height:650});
        const before=(await pane.boundingBox()).height;
        await pane.getByRole('button',{name:'放大对话',exact:true}).click();
        assert.ok((await pane.boundingBox()).height>before+60);
        assert.equal(await agents.isVisible(),true);
        assert.equal(await page.locator('.sc-flow-layout').evaluate(node=>node.scrollWidth<=node.clientWidth&&node.scrollHeight<=node.clientHeight),true);
        await pane.getByRole('button',{name:'返回工作流',exact:true}).click();
      }
      await page.evaluate(()=>window.fixture.locale('en'));
      await pane.getByRole('button',{name:'Expand conversation',exact:true}).click();
      await pane.getByRole('button',{name:'Back to workflow',exact:true}).click();
      await page.evaluate(()=>{window.fixture.agents({byId:{empty:{id:'empty'}}});window.fixture.session('empty')});
      await surface.locator('.sc-flow-header-actions').getByRole('button',{name:'Conversation',exact:true}).click();
      await pane.getByRole('button',{name:'Expand conversation',exact:true}).click();
      assert.equal(await page.locator('.sc-flow-agents').count(),0);
      assert.ok((await pane.boundingBox()).height>600);
      await pane.getByRole('button',{name:'Close conversation pane',exact:true}).click();
      await page.waitForFunction(()=>document.activeElement?.closest('.sc-flow-header-actions'));
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  });
  await test('agent navigation remains reachable, searches the full catalog and resizes the conversation without losing context', async () => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => {
        window.fixture.agents({ byId: { sample: { id: 'sample', cwd: '/demo' } }, subagentsByParent: { sample: { state: 'ready', entries: Array.from({ length: 35 }, (_, index) => ({ id: 'agent-' + index, label: '代码检查 ' + index, mode: 'continuable', kind: 'child', activity: 'inactive' })) } } });
        window.fixture.inline(true);
      });
      const surface = page.locator('.sc-flows'), navigation = page.getByRole('navigation', { name: '会话中的 Agent', exact: true });
      const search = page.getByRole('searchbox', { name: '查找 Agent', exact: true });
      await search.waitFor();
      assert.equal(await navigation.getByRole('button').count(), 12, 'Long catalogs do not render every agent at once');
      await search.fill('代码检查 34');
      assert.equal(await navigation.getByRole('button').count(), 2, 'Current conversation remains reachable while filtering');
      await search.press('Enter');
      await page.getByRole('complementary', { name: '代码检查 34', exact: true }).waitFor();
      await page.waitForFunction(()=>document.activeElement?.dataset.agentId==='agent-34');
      await search.fill('代码检查 33');await search.press('ArrowDown');
      assert.equal(await navigation.getByRole('button',{name:/代码检查 33/}).evaluate(node=>node===document.activeElement),true);
      await page.keyboard.press('Enter');await page.getByRole('complementary',{name:'代码检查 33',exact:true}).waitFor();
      await search.fill('代码检查 34');
      await search.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})));
      assert.equal(await page.locator('.sc-flow-chat-panel').getByRole('heading').innerText(),'代码检查 33');
      await search.fill('不存在');
      await page.getByText('没有找到匹配的 Agent', { exact: true }).waitFor();
      await search.press('Enter');assert.equal(await page.locator('.sc-flow-chat-panel').getByRole('heading').innerText(),'代码检查 33');
      await search.press('Escape');
      assert.equal(await search.inputValue(), '');
      assert.equal(await navigation.locator('[aria-pressed=true]').count(), 1, 'Selected agent stays visible beyond the initial catalog limit');
      const chosen = await navigation.locator('[aria-pressed=true]').boundingBox(), viewport = await navigation.boundingBox();
      assert.ok(chosen.x >= viewport.x - 1 && chosen.x + chosen.width <= viewport.x + viewport.width + 1);
      await navigation.getByRole('button').first().focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.sc-flow-chat-panel').getByRole('heading').innerText(), '代码检查 0');
      await surface.evaluate(node => { node.scrollTop = 700; });
      const bar = await page.locator('.sc-flow-agents').boundingBox(), body = await surface.boundingBox();
      assert.ok(bar.y >= body.y && bar.y + bar.height < body.y + body.height);
      const separator = page.getByRole('separator', { name: '调整对话栏宽度', exact: true });
      await separator.focus();
      await page.keyboard.press('End');
      const wide = (await page.locator('.sc-flow-chat-panel').boundingBox()).width;
      assert.ok(wide > 700);
      await page.getByRole('button', { name: '收起对话', exact: true }).click();
      assert.equal(await navigation.locator('[aria-pressed=true]').evaluate(node => node === document.activeElement), true);
      await surface.locator('.sc-flow-header-actions').getByRole('button', { name: '对话', exact: true }).click();
      assert.ok(Math.abs((await page.locator('.sc-flow-chat-panel').boundingBox()).width - wide) < 2);
      await page.getByRole('button', { name: '恢复默认宽度', exact: true }).click();
      assert.ok((await page.locator('.sc-flow-chat-panel').boundingBox()).width < 500);
      await page.setViewportSize({ width: 390, height: 1000 });
      assert.equal(await separator.isVisible(), false);
      assert.equal(await page.getByRole('button', { name: '恢复默认宽度', exact: true }).isVisible(), false);
      assert.equal(await page.locator('.sc-flow-layout').evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await page.evaluate(() => window.fixture.locale('en'));
      await page.getByRole('searchbox', { name: 'Find an agent', exact: true }).fill('代码检查 34');
      await page.getByRole('navigation', { name: 'Agents in this conversation', exact: true }).getByRole('button', { name: /代码检查 34/ }).click();
      await page.getByRole('complementary', { name: '代码检查 34', exact: true }).waitFor();
      await page.evaluate(()=>window.fixture.agents({byId:{sample:{id:'sample'}},subagentsByParent:{sample:{state:'ready',entries:[
        {id:'unavailable',label:'检查目标',mode:'unknown',kind:'diagnostic'},
        {id:'readable',label:'检查目标',mode:'continuable',kind:'child',activity:'inactive'},
        ...Array.from({length:5},(_,index)=>({id:'other-'+index,label:'其他 '+index,mode:'one-shot',kind:'child',activity:'inactive'}))
      ]}}}));
      const lookup=page.getByRole('searchbox',{name:'Find an agent',exact:true});
      await lookup.fill('检查目标');await lookup.press('Enter');
      await page.locator('[data-conversation-agent=readable]').waitFor();
      await lookup.fill('');await lookup.press('Enter');
      assert.equal(await page.locator('[data-conversation-agent=readable]').count(),1);
    } finally { await page.close(); }
  });
  await test('Matt 初始化在中文界面有中文说明，切换英文后保留原文及原指令', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => window.fixture.page('skills'));
      await page.getByRole('searchbox').fill('配置 Matt 项目');
      await page.locator('.sc-flow-skills button').click();
      await page.getByRole('heading', { name: '配置 Matt 项目', exact: true }).waitFor();
      assert.match(await page.locator('.sc-flow-description').innerText(), /任务管理方式、任务标签和文档位置/);
      assert.match(await page.locator('.sc-flow-command').innerText(), /setup-matt-pocock-skills/);
      if (artifacts) { await mkdir(artifacts, { recursive: true }); await page.screenshot({ path: join(artifacts, 'matt-setup-zh.png'), animations: 'disabled' }); }
      await page.evaluate(() => window.fixture.locale('en'));
      await page.getByRole('searchbox').fill('setup-matt-pocock-skills');
      await page.locator('.sc-flow-skills button').click();
      await page.getByRole('heading', { name: 'setup-matt-pocock-skills', exact: true }).waitFor();
      assert.match(await page.locator('.sc-flow-description').innerText(), /Configure this repo for the engineering skills/);
    } finally { await page.close(); }
  });
  await test('productive workflows preserve author methods, real conversation facts, outcome records and native invocation', async context => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(10000);
    page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    context.after(async () => { if (!page.isClosed() && artifacts) { await mkdir(artifacts, {recursive:true}); await page.screenshot({path:join(artifacts,'last-state.png')}); await writeFile(join(artifacts,'last-state.json'), JSON.stringify({errors,body:await page.locator('body').innerText()},null,2)); } });
    const selectPack = async name => { const current = await page.locator('.sc-flows').getAttribute('data-page'); if(current === 'skills') { await page.locator('.sc-flow-packages button').filter({has:page.locator('strong',{hasText:name})}).click(); return; } const target = {'Matt Pocock':'mattpocock',PStack:'pstack',OpenSpec:'openspec'}[name]; await page.evaluate(value=>window.fixture.page(value), target); await page.locator('.sc-flows[data-page='+target+']').waitFor(); };
    const openCatalog = async () => { await page.evaluate(()=>window.fixture.page('skills')); await page.locator('.sc-flow-catalog').waitFor(); };
    const openMap = async () => { await page.evaluate(()=>window.fixture.page('mattpocock')); await page.locator('.sc-flows[data-page=mattpocock] .sc-flow-route').waitFor(); };
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('button', { name: '刷新可用状态' }).waitFor();
    await page.waitForFunction(() => window.fixture?.count() === 1);
    await page.getByRole('button', { name: '1. 澄清需求', exact: true }).click();
    await page.getByRole('button', { name: '收藏此 Skill' }).click();
    assert.equal(await page.getByRole('button', { name: '确认任务验收', exact: false }).isDisabled(), true);
    await page.getByRole('button', { name: '设为当前任务', exact: true }).click();
    await page.evaluate(() => window.fixture.feedback({phase:'idle',todos:[{content:'复现编号 007 导出后变成 7',status:'completed'}],files:[{path:'/demo/src/export.ts',operation:'edit',seq:1}],activities:[{callId:'edit-1',description:'修改导出字段的格式',status:'succeeded'}]}));
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 0, 'todo completion and idle execution do not accept a stage');
    await page.locator('.sc-flow-activities button').click();
    assert.equal(await page.evaluate(() => window.lastCall), 'edit-1');
    await page.locator('.sc-flow-files .sc-flow-file-open').click();
    assert.deepEqual(await page.evaluate(() => [window.lastView, window.lastRequest]), ['super-code-workbench', {kind:'super-code-file',file:'src/export.ts'}]);
    await page.evaluate(() => window.fixture.workbench(false));
    await page.locator('.sc-flow-files .sc-flow-file-open').click();
    await page.getByText('请先在 Super Code 设置中启用代码工作台，再打开文件。').waitFor();
    await page.evaluate(() => window.fixture.workbench(true));
    await page.getByRole('button', { name: '关联到当前任务 /demo/src/export.ts', exact: true }).click();
    await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('已复现：编号 007 必须作为文本导出；金额仍按数值排序。');
    await page.getByRole('button', { name: '确认任务验收', exact: false }).click();
    await page.getByRole('button', { name: '选择下一张任务', exact: false }).waitFor();
    const first = await page.evaluate(() => window.fixture.store().runs.sample.routes['matt-feature'].stages['grill-with-docs']);
    assert.equal(first.status, 'completed');
    assert.match(first.result, /007/);
    assert.deepEqual(first.files, ['/demo/src/export.ts']);
    await page.getByRole('button', { name: '准备指令' }).click();
    assert.equal(await page.evaluate(() => window.lastView), 'chat');
    assert.match(await page.evaluate(() => window.fixture.draft().draft), /^\/grill-with-docs .*澄清需求[\s\S]*修复订单金额$/);
    assert.equal(await page.evaluate(() => window.fixture.count()), 2, 'fetch only at mount and invocation');
    await page.reload();
    await page.locator('.sc-flow-steps li[data-complete=true]').waitFor();
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 1);
    assert.equal(await page.locator('.sc-flow-step[aria-pressed=true]').getAttribute('aria-label'), '2. 写需求说明');
    await openCatalog();
    await page.getByRole('button', { name: '收藏', exact: true }).click();
    assert.equal(await page.locator('.sc-flow-skills li').count(), 1);
    await selectPack('PStack');
    await page.locator('.sc-flow-filters').getByRole('button', { name: '全部', exact: true }).click();
    await page.getByRole('searchbox').fill('tdd');
    await page.locator('.sc-flow-skills button').click();
    assert.equal(await page.getByRole('button', { name: '准备指令' }).isDisabled(), true);
    await page.getByText('同名 Skill 来自其他包或项目', { exact: true }).waitFor();
    await page.getByRole('searchbox').fill('architect');
    await page.locator('.sc-flow-skills').getByRole('button', { name: 'architect PStack 可使用', exact: true }).click();
    await page.getByRole('button', { name: '返回目录', exact: false }).click();
    assert.equal(await page.locator('.sc-flow-detail').count(), 0);
    await page.locator('.sc-flow-skills').getByRole('button', { name: 'architect PStack 可使用', exact: true }).click();
    await page.evaluate(() => window.fixture.disable());
    await page.getByText('未启用或当前预设不可用', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '准备指令' }).isDisabled(), true);
    await page.evaluate(() => window.fixture.offline());
    await page.getByText('未能读取当前会话的 Skill，请刷新重试。').waitFor();
    await page.evaluate(() => { window.fixture.online(); window.fixture.restore(); });
    await page.getByText('可使用', { exact: true }).waitFor();
    await page.evaluate(() => window.fixture.rich());
    assert.equal(await page.getByRole('button', { name: '准备指令' }).isDisabled(), true);
    const timings = [];
    for (let index = 0; index < 20; index++) {
      timings.push(await page.evaluate(async index => {
        const start = performance.now(), input = document.querySelector('input[type=search]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, index % 2 ? 'tdd' : 'architect');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
        const names = [...document.querySelectorAll('.sc-flow-skills strong')].map(node => node.textContent);
        if (index % 2 ? names.length !== 1 || names[0] !== 'tdd' : !names.includes('architect') || names.includes('tdd')) throw Error('Search results did not render');
        return performance.now() - start;
      }, index));
    }
    assert.ok(Math.max(...timings) < 200, `Search responsiveness: ${timings}`);
    await page.evaluate(() => window.fixture.plain());
    await openMap();
    await selectPack('PStack');
    await page.getByLabel('想法、决定和检查结果', {exact:true}).fill('已确认入口、导出字段与测试条件。');
    await page.getByRole('button', { name: '保存笔记', exact: true }).click();
    await page.getByRole('button', { name: '设计方案', exact: false }).click();
    await page.getByRole('button', { name: '保存并准备指令', exact: true }).click();
    assert.match(await page.evaluate(() => window.fixture.draft().draft), /^\/poteto-mode [\s\S]*playbook：feature[\s\S]*设计方案/);
    assert.match(await page.evaluate(() => window.fixture.draft().draft), /已确认入口、导出字段与测试条件/);
    await selectPack('Matt Pocock');
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 1);
    await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('草稿：规格保留编号格式和金额排序规则。');
    await page.locator('.sc-flow-step').nth(2).click();
    await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('拆票草稿还未保存。');
    await page.locator('.sc-flow-step').nth(1).click();
    assert.match(await page.getByLabel('做了什么，如何检查的', {exact:true}).inputValue(), /规格/);
    await page.locator('.sc-flow-record summary').click();
    await page.getByLabel('什么问题挡住了进度', {exact:true}).fill('等待确认 CSV 字段约束。');
    await page.getByRole('button', { name: '标记为遇到阻碍', exact:true }).click();
    assert.equal(await page.locator('.sc-flow-steps li[data-state=blocked]').count(), 1);
    await page.getByLabel('什么问题挡住了进度', {exact:true}).fill('');
    assert.equal(await page.locator('.sc-flow-record').getByRole('button', {name:'保存记录',exact:true}).isDisabled(), true);
    await page.getByRole('button', { name: '设为当前任务', exact: true }).click();
    assert.equal(await page.locator('.sc-flow-steps li[data-state=blocked]').count(), 0);
    await page.locator('.sc-flow-step').nth(2).click();
    assert.equal(await page.getByLabel('做了什么，如何检查的', {exact:true}).inputValue(), '拆票草稿还未保存。', 'saving another stage preserves this draft');
    await page.locator('.sc-flow-goal summary').click();
    await page.locator('.sc-flow-goal textarea').fill('修复导出格式并验证金额排序');
    await page.locator('.sc-flow-goal').getByRole('button', { name: '保存目标', exact:true }).click();
    assert.equal(await page.evaluate(() => window.fixture.store().runs.sample.routes['matt-feature'].stages['to-tickets']), undefined, 'saving the goal does not silently persist stage drafts');
    assert.equal(await page.locator('.sc-flow-goal details').evaluate(details => details.open), false);
    await page.locator('.sc-flow-step').nth(1).click();
    await page.evaluate(() => window.fixture.failWrites(true));
    await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('规格已经确认，可以按字段类型实现。');
    await page.getByRole('button', { name: '确认任务验收', exact: false }).click();
    await page.getByText('记录未能保存，当前输入已保留；请检查浏览器存储后重试。').waitFor();
    assert.equal(await page.getByLabel('做了什么，如何检查的', {exact:true}).inputValue(), '规格已经确认，可以按字段类型实现。');
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 1, 'failed writes never award progress');
    await page.evaluate(() => window.fixture.failWrites(false));
    await page.getByRole('button', { name: '确认任务验收', exact: false }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 2);
    for (let index = 2; index < 5; index++) {
      await page.locator('.sc-flow-step').nth(index).click();
      await page.getByLabel('做了什么，如何检查的', {exact:true}).fill('本阶段产物及检查结果已记录。');
      await page.getByRole('button', { name: '确认任务验收', exact: false }).click();
    }
    await page.getByText('全部任务已验收，成果记录可随时回看。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '重新打开任务', exact: false }).click();
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 4);
    await page.reload();
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 4);
    await page.evaluate(() => window.fixture.session('another'));
    await page.locator('.sc-flow-route').waitFor();
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 0);
    await page.evaluate(() => window.fixture.session('sample'));
    await page.locator('.sc-flow-steps li[data-complete=true]').first().waitFor();
    assert.equal(await page.locator('.sc-flow-steps li[data-complete=true]').count(), 4);
    await page.locator('.sc-flow-method summary').click();
    await page.getByRole('link', { name: '阅读作者原文', exact: false }).waitFor();
    await page.locator('.sc-flow-tools').getByRole('button').filter({ hasText: '需要跑出来才能决定' }).click();
    await page.locator('.sc-flow-detail h2').getByText('prototype', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '确认任务验收', exact: false }).count(), 0, 'optional tools are not forced checkpoints');
    const names = { mattpocock: 'Matt Pocock', pstack: 'PStack', openspec: 'OpenSpec', 'oil-ui': 'oil-ui' };
    for (const recipe of recipes.filter(recipe => recipe.pack === 'mattpocock')) {
      await selectPack(names[recipe.pack]);
      await page.locator('.sc-flow-routes button').getByText(recipe.title[0], { exact: true }).click();
      assert.equal(await page.locator('.sc-flow-step').count(), recipe.steps.length);
      for (let index = 0; index < recipe.steps.length; index++) {
        await page.getByRole('button',{name:(index+1)+'. '+recipe.steps[index].title[0],exact:true}).click();
        assert.equal(await page.locator('.sc-flow-detail .sc-flow-command').textContent(), '/' + recipe.steps[index].skill);
        assert.equal(await page.locator('.sc-flow-mission-output strong').textContent(), recipe.steps[index].output[0]);
      }
    }
    if (artifacts) await mkdir(artifacts, { recursive: true });
    for (const language of ['zh', 'en']) for (const dark of [false, true]) for (const width of [1440, 1100, 900, 820, 720, 390]) {
      await page.evaluate(({ language, dark }) => { document.body.toggleAttribute('data-ds-dark-theme', dark); window.fixture.locale(language); }, { language, dark });
      await page.setViewportSize({ width, height: 1000 });
      await page.locator('.sc-flow-route').waitFor();
      await page.locator('.sc-flow-step').first().click();
      await page.locator('.sc-flow-detail').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${language}/${dark}/${width}`);
      const boxes = await page.locator('.sc-flow-step').evaluateAll(nodes => nodes.map(node => { const box=node.getBoundingClientRect(); return { x:box.x,right:box.right,width:box.width }; }));
      assert.ok(boxes.every(box=>box.width>=44), JSON.stringify(boxes));
      assert.equal(await page.locator('.sc-flows').evaluate(node=>node.scrollWidth<=node.clientWidth), true, 'only the stage strip may scroll horizontally');
      await page.locator('.sc-flow-step').last().focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.sc-flow-step').last().getAttribute('aria-pressed'), 'true');
      await page.evaluate(()=>{document.querySelector('.sc-flows').scrollTop=0});
      if (artifacts) await page.screenshot({ path: join(artifacts, `workflow-${language}-${dark ? 'dark' : 'light'}-${width}.png`), animations: 'disabled' });
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.sc-flow-detail').evaluate(node => getComputedStyle(node).animationName), 'none');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => { document.body.style.zoom = '2'; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (artifacts) { await page.screenshot({ path: join(artifacts, 'workflow-200-percent.png'), animations: 'disabled' }); await writeFile(join(artifacts, 'workflow-timing.json'), JSON.stringify({ samples: timings, max: Math.max(...timings), median: (timings.toSorted((a,b)=>a-b)[9] + timings.toSorted((a,b)=>a-b)[10]) / 2, scope: 'Production React browser fixture; actual input events to verified results through two animation frames; not a competitor comparison' }, null, 2)); }
    assert.deepEqual(errors, []);
    await page.close();
  });
  await test('custom tasks can branch, depend, reorder and recover without losing drafts', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('button',{name:'添加任务',exact:false}).click();
    await page.getByLabel('任务名称',{exact:true}).fill('保留编号前导零');
    await page.getByLabel('使用的 Skill',{exact:true}).selectOption('implement');
    await page.getByLabel('写需求说明',{exact:true}).check();
    await page.getByRole('button',{name:'保存任务',exact:true}).click();
    await page.getByRole('button',{name:'6. 保留编号前导零',exact:true}).waitFor();
    assert.equal(await page.locator('.sc-flow-focus').isDisabled(),true);
    assert.equal(await page.locator('.sc-flow-task-card[data-state=waiting]').count(),1);
    await page.getByRole('button',{name:'2. 写需求说明',exact:true}).click();
    await page.getByLabel('做了什么，如何检查的',{exact:true}).fill('编号作为文本，金额按数值。');
    await page.getByRole('button',{name:'关联到当前任务 /demo/src/export.ts',exact:true}).click();
    await page.locator('.sc-flow-complete').click();
    await page.getByRole('button',{name:'6. 保留编号前导零',exact:true}).click();
    assert.equal(await page.locator('.sc-flow-focus').isEnabled(),true);
    await page.locator('.sc-flow-primary').click();
    assert.match(await page.evaluate(()=>window.fixture.draft().draft),/\/implement[\s\S]*编号作为文本[\s\S]*export.ts/);
    await page.getByLabel('做了什么，如何检查的',{exact:true}).fill('未保存的任务成果');
    await page.locator('.sc-flow-edit-task').click();
    await page.getByRole('button',{name:'前移',exact:false}).click();
    await page.getByRole('button',{name:'关闭编辑',exact:true}).click();
    await page.getByRole('button',{name:'5. 保留编号前导零',exact:true}).click();
    assert.equal(await page.getByLabel('做了什么，如何检查的',{exact:true}).inputValue(),'未保存的任务成果');
    await page.locator('.sc-flow-record').getByRole('button',{name:'保存记录',exact:true}).click();
    await page.getByRole('button',{name:'2. 写需求说明',exact:true}).click();
    await page.locator('.sc-flow-edit-task').click();
    await page.getByLabel('保留编号前导零',{exact:true}).check();
    await page.getByRole('button',{name:'保存任务',exact:true}).click();
    await page.getByText('任务未保存：请填写必填内容，并检查前置任务是否有效。任务不能互相等待。',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('保留编号前导零',{exact:true}).isChecked(),true);
    await page.getByRole('button',{name:'关闭编辑',exact:true}).click();
    await page.getByRole('button',{name:'添加为任务 prototype',exact:true}).click();
    await page.getByLabel('任务名称',{exact:true}).fill('验证大文件导出内存');
    await page.evaluate(()=>window.fixture.failWrites(true));
    await page.getByRole('button',{name:'保存任务',exact:true}).click();
    assert.equal(await page.getByLabel('任务名称',{exact:true}).inputValue(),'验证大文件导出内存');
    assert.equal(await page.locator('.sc-flow-step').count(),6);
    await page.evaluate(()=>window.fixture.failWrites(false));
    await page.getByRole('button',{name:'保存任务',exact:true}).click();
    await page.reload();
    await page.getByRole('button',{name:'5. 保留编号前导零',exact:true}).click();
    assert.equal(await page.getByLabel('做了什么，如何检查的',{exact:true}).inputValue(),'未保存的任务成果');
    assert.equal(await page.locator('.sc-flow-step').count(),7);
    await page.getByRole('button',{name:'7. 验证大文件导出内存',exact:true}).click();
    assert.equal(await page.locator('.sc-flow-command').textContent(),'/prototype');
    await page.evaluate(()=>{window.fixture.enabled(['oil-ui']);window.fixture.page('skills')});
    await page.getByRole('searchbox').fill('');
    await page.locator('.sc-flow-skills strong').filter({hasText:'oil-ui'}).waitFor();
    assert.equal(await page.locator('.sc-flow-skills li').count(),1);
    assert.equal(await page.locator('.sc-flow-skills strong').textContent(),'oil-ui');
    assert.equal(await page.locator('.sc-flow-route').count(),0);
    await page.evaluate(()=>{window.fixture.enabled(['mattpocock','pstack']);window.fixture.page('mattpocock')});
    await page.locator('.sc-flow-routes').getByRole('button',{name:'做一个小改动',exact:true}).click();
    await page.evaluate(()=>window.fixture.page('pstack'));
    await page.locator('.sc-flow-routes').getByRole('button',{name:'重构现有代码',exact:true}).click();
    await page.evaluate(()=>window.fixture.page('mattpocock'));
    await page.locator('[data-layout=matt-small]').waitFor();
    await page.locator('.sc-flow-routes').getByRole('button',{name:'开发完整功能',exact:true}).click();
    await page.evaluate(() => {
      const value=window.fixture.store(),route=value.runs.sample.routes['matt-feature'];
      const base=route.cards.find(card=>card.skill==='implement');
      route.cards=Array.from({length:64},(_,index)=>({...base,id:'capacity-'+index,title:['任务 '+index,'Task '+index],dependsOn:[]}));
      route.stages={};localStorage.setItem('dsh-super-code.workflows.v4',JSON.stringify(value));
      window.fixture.enabled(['mattpocock']);window.fixture.page('mattpocock');
    });
    await page.reload();
    await page.locator('.sc-flow-step').nth(63).waitFor();
    assert.equal(await page.getByRole('button',{name:'添加任务',exact:false}).isDisabled(),true);
    const cardTimings = [];
    for (let index = 0; index < 12; index++) cardTimings.push(await page.evaluate(async index => {
      const start = performance.now(), input = document.querySelector('.sc-flow-task-search input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, index % 2 ? '' : '任务 63');
      input.dispatchEvent(new Event('input', {bubbles:true}));
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      if (document.querySelectorAll('.sc-flow-step').length !== (index % 2 ? 64 : 1)) throw Error('Card filter did not render');
      return performance.now() - start;
    }, index));
    assert.ok(Math.max(...cardTimings) < 200, `64-card filtering responsiveness: ${cardTimings}`);
    if (artifacts) { await mkdir(artifacts,{recursive:true}); await writeFile(join(artifacts,'card-timing.json'),JSON.stringify({samples:cardTimings,median:cardTimings.toSorted((a,b)=>a-b).slice(5,7).reduce((sum,value)=>sum+value,0)/2,max:Math.max(...cardTimings),scope:'64 production cards; input to verified filtered results through two animation frames; one local run, no competitor comparison'},null,2)); }
    await page.getByRole('searchbox',{name:'查找任务或 Skill',exact:true}).fill('任务 63');
    assert.equal(await page.locator('.sc-flow-step').count(),1);
    await page.getByRole('button',{name:'64. 任务 63',exact:true}).click();
    await page.getByLabel('做了什么，如何检查的',{exact:true}).fill('容量上限仍可编辑和验收。');
    await page.locator('.sc-flow-complete').click();
    assert.equal(await page.locator('.sc-flow-task-card[data-complete=true]').count(),1);
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await test('PStack notes and OpenSpec artifacts use their own working models', async context => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    page.setDefaultTimeout(7000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    context.after(async () => { if (!page.isClosed() && artifacts) { await mkdir(artifacts,{recursive:true}); await writeFile(join(artifacts,'author-last-state.json'),JSON.stringify({errors,body:await page.locator('body').innerText()},null,2)); await page.screenshot({path:join(artifacts,'author-last-state.png')}); } });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.sc-flow-route').waitFor();
    const search = page.getByRole('searchbox', {name:'查找任务或 Skill'});
    const total = await page.locator('.sc-flow-task-card').count();
    await page.locator('.sc-flow-board-toolbar nav button').last().click();
    await search.fill('unknown-task');
    if (artifacts) {
      await mkdir(artifacts, { recursive: true });
      await page.locator('.sc-flow-route').screenshot({path:join(artifacts,'Matt-显示全部任务.png')});
    }
    await page.getByRole('button', {name:'显示全部任务'}).click();
    assert.equal(await search.inputValue(), '');
    assert.equal(await page.locator('.sc-flow-task-card').count(), total);
    assert.equal(await search.evaluate(node => node === document.activeElement), true);
    await page.evaluate(() => window.fixture.page('pstack'));
    await page.getByRole('region', { name: '工作笔记', exact: true }).waitFor();
    assert.equal(await page.locator('.sc-flow-task-card,.sc-flow-complete,.sc-flow-add-task').count(), 0);
    const notes = page.getByLabel('想法、决定和检查结果', {exact:true});
    await notes.fill('明确数据结构，并保留行为基线。');
    await page.getByRole('button', {name:'设计方案',exact:false}).click();
    await notes.fill('未保存的结构决定。');
    await page.getByRole('button',{name:'重构现有代码',exact:true}).click();
    await page.getByRole('button',{name:'开发新功能',exact:true}).click();
    assert.equal(await notes.inputValue(), '未保存的结构决定。');
    await page.getByRole('button', {name:'理解现状',exact:false}).click();
    assert.equal(await notes.inputValue(), '明确数据结构，并保留行为基线。');
    await page.getByRole('button',{name:'关联到当前笔记 /demo/src/export.ts',exact:true}).click();
    await page.evaluate(()=>window.fixture.failWrites(true));
    await page.getByRole('button',{name:'保存笔记',exact:true}).click();
    await page.getByRole('alert').getByText(/记录未能保存/).waitFor();
    assert.equal(await notes.inputValue(), '明确数据结构，并保留行为基线。');
    await page.evaluate(()=>window.fixture.failWrites(false));
    await notes.press('Control+Enter');
    assert.equal(await notes.evaluate(node => node === document.activeElement), true);
    if (artifacts) await page.locator('.sc-pstack-note').screenshot({path:join(artifacts,'PStack-保存当前笔记.png')});
    await page.reload();
    await page.locator('.sc-pstack-journal').waitFor();
    assert.equal(await notes.inputValue(), '明确数据结构，并保留行为基线。');
    assert.equal(await page.locator('.sc-flow-attachments li').count(), 1);
    await page.evaluate(()=>window.fixture.rich());
    assert.equal(await page.getByRole('button',{name:'保存并准备指令',exact:true}).isDisabled(),true);
    await page.evaluate(()=>window.fixture.plain());
    await page.getByRole('button',{name:'保存并准备指令',exact:true}).click();
    assert.match(await page.evaluate(()=>window.fixture.draft().draft), /^\/poteto-mode .*完整工作流[\s\S]*明确数据结构/);
    assert.equal(await page.evaluate(()=>window.fixture.store().recent[0]), 'pstack/poteto-mode');
    await page.getByRole('button',{name:'配置模型与角色',exact:true}).click();
    await page.getByRole('button',{name:'保存并准备指令',exact:true}).click();
    assert.match(await page.evaluate(()=>window.fixture.draft().draft), /^\/setup-pstack [\s\S]*本次仅执行所选工具[\s\S]*明确数据结构/);
    assert.doesNotMatch(await page.evaluate(()=>window.fixture.draft().draft.split('\n\n')[0]), /使用 poteto-mode 完整工作流/);
    assert.equal(await page.evaluate(()=>window.fixture.store().recent[0]), 'pstack/setup-pstack');
    await page.evaluate(()=>window.fixture.page('openspec'));
    await page.getByRole('heading',{name:'saved-search',exact:true}).waitFor();
    assert.equal(await page.locator('.sc-flow-task-card,.sc-flow-complete,.sc-flow-add-task').count(),0);
    await page.getByText('2 / 4 已勾选',{exact:true}).waitFor();
    await page.getByRole('heading',{name:'保存项目搜索条件',exact:true}).waitFor();
    await page.getByRole('button',{name:'specs/search/filters/spec.md',exact:true}).click();
    await page.getByRole('heading',{name:'搜索筛选规格',exact:true}).waitFor();
    await page.getByRole('button',{name:'在工作台打开',exact:false}).click();
    assert.equal(await page.evaluate(()=>window.lastRequest.file),'openspec/changes/saved-search/specs/search/filters/spec.md');
    await page.getByRole('button',{name:'按方案开发',exact:true}).click();
    assert.match(await page.evaluate(()=>window.fixture.draft().draft), /^\/openspec-apply-change [\s\S]*选定变更：saved-search[\s\S]*变更目录：openspec\/changes\/saved-search/);
    assert.equal(await page.evaluate(()=>window.fixture.store().recent[0]), 'openspec/openspec-apply-change');
    await page.evaluate(()=>{window.fixture.files['openspec/changes/saved-search/tasks.md']='- [x] all done\n';});
    await page.evaluate(()=>window.holdSpec());
    try {
      await page.getByRole('button',{name:'刷新变更文件',exact:false}).click();
      assert.equal(await page.getByRole('button',{name:'正在刷新变更文件…',exact:true}).isDisabled(),true);
      assert.equal(await page.getByRole('heading',{name:'搜索筛选规格',exact:true}).isVisible(),true);
      assert.equal(await page.getByRole('button',{name:'按方案开发',exact:true}).isDisabled(),true);
    } finally { await page.evaluate(()=>window.releaseSpec()) }
    await page.getByText('1 / 1 已勾选',{exact:true}).waitFor();
    await page.getByRole('button',{name:/打开 tasks\.md/}).click();
    assert.equal(await page.evaluate(()=>window.lastRequest.file),'openspec/changes/saved-search/tasks.md');
    if (artifacts) await page.locator('.sc-spec-task-summary').screenshot({path:join(artifacts,'OpenSpec-任务文件.png')});
    if (artifacts) await page.locator('.sc-spec-actions').screenshot({path:join(artifacts,'OpenSpec-检查完成情况.png')});
    await page.locator('.sc-spec-action-buttons > .sc-spec-command').getByRole('button',{name:'检查完成情况',exact:true}).click();
    assert.match(await page.evaluate(()=>window.fixture.draft().draft), /^\/openspec-verify-change [\s\S]*saved-search/);
    await page.getByRole('button',{name:'已归档',exact:true}).click();
    await page.getByRole('heading',{name:'2026-11-19-sort-amounts',exact:true}).waitFor();
    await page.locator('.sc-spec-actions summary').click();
    assert.equal(await page.getByRole('button',{name:'按方案开发',exact:true}).isDisabled(),true);
    await page.getByRole('button',{name:'进行中',exact:true}).click();
    await page.evaluate(()=>window.fixture.filesFail(true));
    await page.getByRole('button',{name:'刷新变更文件',exact:false}).click();
    await page.getByRole('alert').getByText(/未能读取当前项目/).waitFor();
    assert.equal(await page.getByRole('heading',{name:'saved-search',exact:true}).isVisible(),true);
    await page.evaluate(()=>window.fixture.filesFail(false));
    await page.getByRole('button',{name:'刷新变更文件',exact:false}).click();
    await page.getByText('1 / 1 已勾选',{exact:true}).waitFor();
    for (const author of ['pstack','openspec']) for (const language of ['zh','en']) for (const dark of [false,true]) for (const width of [1440,900,720,390]) {
      await page.evaluate(({author,language,dark})=>{document.body.toggleAttribute('data-ds-dark-theme',dark);window.fixture.locale(language);window.fixture.page(author);},{author,language,dark});
      await page.setViewportSize({width,height:1000});
      await page.locator(author==='pstack'?'.sc-pstack-journal':'.sc-spec-document').waitFor();
      assert.equal(await page.locator('.sc-flows').evaluate(node=>node.scrollWidth<=node.clientWidth),true,`${author}/${language}/${dark}/${width}`);
      const control=page.locator(author==='pstack'?'.sc-pstack-notebook nav button':'.sc-spec-document-tabs button').last();
      await control.focus(); await page.keyboard.press('Enter');
      assert.equal(await control.getAttribute('aria-pressed'),'true');
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(()=>document.body.style.zoom='2');
    assert.equal(await page.locator('.sc-flows').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await test('工作流动效保留草稿和控件，展开可被打断且减少动态效果立即生效', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.evaluate(() => { window.fixture.inline(true); window.fixture.page('pstack'); });
      const note = page.getByLabel('想法、决定和检查结果', {exact:true});
      await note.fill('原有笔记和焦点继续保留');
      await page.evaluate(() => { window.motionNote = document.querySelector('.sc-pstack-note textarea'); });
      await page.locator('.sc-pstack-notebook nav button').nth(1).click();
      const animated = await page.locator('.sc-pstack-note').evaluate(node => ({
        animations: node.getAnimations().map(animation => ({duration:animation.effect.getTiming().duration,frames:animation.effect.getKeyframes()})),
        sameInput: node.querySelector('textarea') === window.motionNote,
      }));
      assert.equal(animated.sameInput,true); assert.equal(animated.animations.length,1);
      assert.equal(animated.animations[0].duration,160);
      assert.equal(animated.animations[0].frames.every(frame => !('transform' in frame)),true,'paper rotation stays under the module theme');
      const interrupted=await page.evaluate(async()=>{
        const region=document.querySelector('.sc-pstack-note'),animation=region.getAnimations()[0];
        animation.pause();animation.currentTime=80;
        const before=Number(getComputedStyle(region).opacity);
        document.querySelector('.sc-pstack-notebook nav button').click();
        await new Promise(requestAnimationFrame);
        return {before,after:Number(region.getAnimations()[0].effect.getKeyframes()[0].opacity)};
      });
      assert.ok(Math.abs(interrupted.before-interrupted.after)<.001,JSON.stringify(interrupted));
      assert.equal(await note.inputValue(),'原有笔记和焦点继续保留');
      await note.focus(); await note.evaluate(node=>node.setSelectionRange(node.value.length,node.value.length)); await page.keyboard.type('。');
      assert.equal(await note.inputValue(),'原有笔记和焦点继续保留。');
      const disclosure=page.locator('.sc-flow-method');
      const closed=await disclosure.evaluate(node=>node.getBoundingClientRect().height);
      await disclosure.locator('summary').click();
      await disclosure.evaluate(async node=>{getComputedStyle(node,'::details-content').blockSize; await new Promise(requestAnimationFrame); await Promise.all(node.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));});
      await page.waitForFunction(closed=>document.querySelector('.sc-flow-method').getBoundingClientRect().height>closed+20,closed,{timeout:1500});
      const opened=await disclosure.evaluate(node=>node.getBoundingClientRect().height);
      assert.ok(opened>closed+20,JSON.stringify({closed,opened,state:await disclosure.evaluate(node=>({open:node.open,height:getComputedStyle(node,'::details-content').blockSize,visibility:getComputedStyle(node,'::details-content').contentVisibility,text:node.innerText}))}));
      await disclosure.locator('summary').click(); await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.closest('.sc-flow-method')===null),true,'collapsed content leaves the tab order immediately');
      await disclosure.locator('summary').click();
      assert.equal(await disclosure.getAttribute('open'),'');
      await page.locator('.sc-pstack-notebook nav button').nth(1).click();
      await page.locator('.sc-pstack-note').evaluate(node=>node.getAnimations().forEach(animation=>animation.pause()));
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.equal(await page.locator('.sc-pstack-note').evaluate(node=>node.getAnimations().length),0);
      assert.equal(await disclosure.evaluate(node=>node.getAnimations({subtree:true}).length),0);
      await disclosure.locator('summary').click();
      assert.ok(Math.abs(await disclosure.evaluate(node=>node.getBoundingClientRect().height)-closed)<1);
      await page.locator('.sc-pstack-notebook nav button').nth(1).click();
      assert.equal(await page.locator('.sc-pstack-note').evaluate(node=>node.getAnimations().length),0);
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.evaluate(() => window.fixture.page('openspec'));
      await page.locator('.sc-spec-reading').waitFor();
      await page.locator('.sc-spec-document-tabs button').last().click();
      await page.locator('.sc-spec-reading').waitFor();
      await page.locator('.sc-spec-document').evaluate(async node=>{await Promise.all(node.getAnimations().map(animation=>animation.finished.catch(()=>{})));});
      assert.equal(await page.locator('.sc-spec-document').evaluate(node=>getComputedStyle(node).opacity),'1');
      assert.equal(await page.locator('.sc-spec-document-tabs button[aria-pressed=true]').count(),1);
    } finally { await page.close(); }
  });
  await test('三个工作流复用页面部件与独立主题，内容占满顶部标签页面', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } }), errors = [], accents = new Set(), fonts = new Set();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.evaluate(() => window.fixture.inline(true));
    for (const workflow of workflows) {
      const author = workflow.id;
      const colors = { mattpocock: ['#3c604a', '#b3c7a2'], pstack: ['#396b5c', '#a5cdb6'], openspec: ['#2d6597', '#9cc9f0'] }[author];
      await page.evaluate(value => window.fixture.page(value), author);
      await page.locator(`.sc-flows[data-page=${author}]`).waitFor();
      assert.equal(await page.locator('[data-workspace-page],.sc-workspace-navigation').count(), 0);
      assert.equal(await page.locator('.sc-workspace-surface').evaluate(node => Math.abs(node.getBoundingClientRect().width - node.closest('.sc-workspace-frame').getBoundingClientRect().width) < 1), true);
      assert.deepEqual(await page.locator('[data-workflow-theme]').evaluateAll(nodes => nodes.map(node => node.dataset.workflowTheme)), [author]);
      assert.equal(await page.locator('.sc-flow-caption').innerText(), workflow.description[0]);
      const theme = await page.locator('.sc-flows').evaluate(node => {
        const css = getComputedStyle(node), heading = getComputedStyle(node.querySelector('.sc-flow-brand h1'));
        return { accent: css.getPropertyValue('--flow-accent').trim(), font: heading.fontFamily };
      });
      accents.add(theme.accent); fonts.add(theme.font);
      for (const dark of [false, true]) {
        await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value), dark);
        await page.setViewportSize({ width: 1440, height: 960 });
        assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
        assert.equal(await page.locator('.sc-flow-header-actions button').first().evaluate(node => Math.round(node.getBoundingClientRect().height)), 34);
        assert.equal(await page.locator('.sc-flows').evaluate(node => getComputedStyle(node).getPropertyValue('--flow-accent').trim()), colors[Number(dark)]);
        if (artifacts) await page.screenshot({ path: join(artifacts, `workspace-${author}${dark ? '-dark' : ''}.png`), animations: 'disabled' });
      }
      await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); document.body.style.zoom = '2'; });
      assert.equal(await page.locator('.sc-workspace-frame').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      if (artifacts) await page.screenshot({ path: join(artifacts, `workspace-${author}-200-percent.png`), animations: 'disabled' });
      await page.evaluate(() => { document.body.style.zoom = ''; });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator('.sc-flows').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      if (artifacts) await page.screenshot({ path: join(artifacts, `workspace-${author}-narrow.png`), animations: 'disabled' });
      await page.setViewportSize({ width: 1440, height: 960 });
    }
    assert.equal(accents.size, workflows.length, 'each workflow retains its own accent');
    assert.equal(fonts.size, workflows.length, 'heading typography belongs to the module theme');
    await page.evaluate(() => { window.fixture.locale('en'); });
    assert.equal(await page.locator('.sc-flow-caption').innerText(), workflows.at(-1).description[1]);
    await page.evaluate(() => window.fixture.page('skills'));
    assert.equal(await page.locator('.sc-flows').evaluate(node => getComputedStyle(node).getPropertyValue('--flow-accent').trim()), '#2d62cd', 'the shared skill catalog keeps IDEA blue');
    assert.deepEqual(errors, []); await page.close();
  });
} finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
