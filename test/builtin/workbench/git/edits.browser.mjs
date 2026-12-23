import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import { Context } from '@deepseek-ai/cordis';
import LocalFS from '@deepseek-ai/dsh-fs-local';
import { register } from 'tsx/esm/api';

const candidate = process.env.SC_TEST_PACKAGE;
const unregister = candidate ? null : register();
test.after(() => unregister?.());
const load = file => candidate ? import(pathToFileURL(join(candidate, 'lib/workbench', file + '.js'))) : import(new URL('../../../../src/workbench/' + file + '.ts', import.meta.url));
const { GitRepository } = await load('git/repository'), { WorkbenchFiles } = await load('files'), { library } = await load('git/library');

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const validation = process.env.SUPER_CODE_TEST_ROOT || fileURLToPath(new URL('../../../../../source/validation/dsh-super-code/unit/', import.meta.url));
await mkdir(validation, { recursive: true });
const directory = await mkdtemp(join(validation, 'git-edits-browser-')), projects = new Map();
const author = { name: 'Demo Developer', email: 'demo@example.invalid' }, signal = new AbortController().signal;
const base = 'export const first = 1;\n\nexport function sum(value: number) {\n  return value + 1;\n}\n\nexport const last = 1;\n';
const longFile = Array.from({ length: 400 }, (_, index) => 'original ' + index).join('\n');
const changed = base.replace('first = 1', 'first = 2').replace('last = 1', 'last = 2');
for (const backend of ['native', 'builtin']) {
  const root = join(directory, backend); await mkdir(root);
  const git = new GitRepository(root, backend === 'native' ? 'git' : join(root, 'absent-git'));
  const state = async () => (await git.execute({ action: 'status' }, undefined, signal)).state;
  const act = async input => git.execute({ ...input, version: (await state()).version }, undefined, signal);
  const commit = async message => { await act({ action: 'stage', paths: (await state()).changes.map(file => file.path) }); await act({ action: 'commit', message, author }); };
  await git.execute({ action: 'init', branch: 'main' }, undefined, signal);
  await library.git.setConfig({ fs: await import('node:fs/promises'), dir: root, path: 'user.name', value: author.name });
  await library.git.setConfig({ fs: await import('node:fs/promises'), dir: root, path: 'user.email', value: author.email });
  await writeFile(join(root, 'large.txt'), longFile);
  await writeFile(join(root, 'empty.txt'), '');
  await writeFile(join(root, 'a.ts'), base); await writeFile(join(root, 'conflict.txt'), 'base\n'); await writeFile(join(root, 'other.txt'), 'base\n'); await commit('base');
  await act({ action: 'branch', branch: 'feature' }); await act({ action: 'checkout', branch: 'feature' });
  await writeFile(join(root, 'conflict.txt'), 'incoming\n'); await writeFile(join(root, 'other.txt'), 'incoming\n'); await commit('incoming');
  await act({ action: 'checkout', branch: 'main' });
  await writeFile(join(root, 'conflict.txt'), 'current\n'); await writeFile(join(root, 'other.txt'), 'current\n'); await commit('current');
  const ctx = new Context(); await ctx.plugin(LocalFS, { cwd: root, diffBasisMaxBytes: 1024 });
  projects.set(backend, { root, git, ctx, files: new WorkbenchFiles(ctx.fs, async () => ({ cwd: root })), state, act });
}
const fixture = `import React from 'react';import {createRoot} from 'react-dom/client';
import {Workbench} from './builtin/workbench/components/Workbench.jsx';import {createWorkbench} from './builtin/workbench/controller.js';
import {createWorkspaceSession} from './builtin/workbench/session.js';
import {reviewCandidates} from './builtin/workbench/git/changes.js';
import {zh,en} from './builtin/workbench/locales.js';import stylesheet from './builtin/workbench/style.css';
const query=new URLSearchParams(location.search),language=query.get('language'),t=key=>(language==='en'?en:zh)[key]||key;
const sheet=document.createElement('style');sheet.textContent=stylesheet;document.head.append(sheet);
if(query.has('dark'))document.body.setAttribute('data-ds-dark-theme','');
async function call(method,input,signal){const response=await fetch('/rpc',{method:'POST',signal,body:JSON.stringify({backend:query.get('backend'),method,input})}),value=await response.json();if(value.error)throw new Error(value.error);return value.result}
const api={browser:{},git:(input,signal)=>call('git',input,signal),list:(path,signal)=>call('list',path,signal),read:(path,signal)=>call('read',path,signal),project:signal=>call('project',null,signal),save:(input,signal)=>call('save',input,signal),fileOperation:async()=>({path:'/demo'}),models:async()=>[]};
const controller=createWorkbench(api,t,{reviewSession:createWorkspaceSession(localStorage,'demo')}),root=createRoot(document.getElementById('root'));
window.draft='原有草稿  \\n';
function useInput(select){const[state,update]=React.useState({});window.setInputState=update;return select({phase:'plain',draft:window.draft,...state})}
const inputActions={setDraft:value=>{window.draft=value}};
function Button({children,...props}){return <button type='button' {...props}>{children}</button>}
function Select({label,value,choices,onChange}){return <select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>{choices.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>}
function Conversation(){return <p>演示对话</p>}
const conversationRemote={session:{page:async request=>{
  window.lastChangeRequest=request;
  if(window.delayChange) await new Promise(resolve=>{window.finishChange=resolve});
  return {ok:true,value:{records:[{event:{seq:47,type:'tool/result',data:{meta:{diffs:window.changedHunks}}}}]}};
}}};
function render(viewRequest,done){root.render(<Workbench workbench={controller} useInput={useInput} inputActions={inputActions} Button={Button} Select={Select} Conversation={Conversation} sessionId='demo' fileContext={()=>({cwd:'/demo'})} t={t} conversationRemote={conversationRemote} viewRequest={viewRequest} completeViewRequest={done}/>);}
render();
window.openChange=(file,hunks)=>new Promise(resolve=>{
  window.changedHunks=hunks;
  render({view:'super-code-workbench',focus:{kind:'super-code-file',file,changeSeq:47}},()=>{render();resolve()});
});
window.candidates=()=>reviewCandidates(controller.changes.snapshot().state,controller.snapshot().panel);
window.test={controller,api,ready:()=>controller.snapshot().directories.has(''),dispose:()=>{root.unmount();controller.dispose()}};`;
const worker = await build({ entryPoints: [join(repo, 'builtin/workbench/analysis/worker.js')], bundle: true, write: false, format: 'iife', platform: 'browser' });
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text' }, define: { __WORKBENCH_ANALYSIS_WORKER__: JSON.stringify(worker.outputFiles[0].text) } });
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/rpc') {
      let body = ''; for await (const part of req) body += part;
      const { backend, method, input } = JSON.parse(body), project = projects.get(backend);
      const abort = new AbortController(); res.once('close', () => abort.abort());
      if (method === 'git' && input.action === 'resolveConflict' && project.beforeResolve) {
        const beforeResolve = project.beforeResolve; delete project.beforeResolve; await beforeResolve();
      }
      const result = method === 'git' ? await project.git.execute(input, undefined, abort.signal)
        : method === 'project' ? await project.files.project('demo', abort.signal)
        : await project.files[method]('demo', input, abort.signal);
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ result }));
    } else {
      res.setHeader('content-type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
      res.end(req.url === '/app.js' ? app.outputFiles[0].contents : '<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/app.js"></script>');
    }
  } catch (error) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: error.message })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await (process.env.SC_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
try {
  for (const [backend, project] of projects) await test(`${backend}：真实仓库经工作台界面逐段还原与三栏解决冲突`, { timeout: 90000 }, async t => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 } }), errors = [];
    page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
    const capture = async name => { if (process.env.SC_TEST_ARTIFACTS) { await mkdir(process.env.SC_TEST_ARTIFACTS, { recursive: true }); await page.screenshot({ path: join(process.env.SC_TEST_ARTIFACTS, `${backend}-${name}.png`) }); } };
    const refresh = async () => { await page.evaluate(() => window.test.controller.changes.refresh()); };
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/?backend=${backend}`); await page.waitForFunction(() => window.test?.ready());
      await page.evaluate(() => window.test.controller.visit({ file: 'a.ts' }));
      await t.test('从任务打开改动文件，仅唯一匹配时跳转，过期和未保存内容保留光标', async () => {
        const line = () => page.evaluate(() => {
          const { doc, selection } = window.test.controller.view().state;
          return doc.lineAt(selection.main.head).number;
        });
        const path = '/demo/a.ts', oldText = 'export function sum(value: number) {\n  return value;\n}';
        const newText = oldText.replace('value;', 'value + 1;');
        const open = text => page.evaluate(hunks => window.openChange('a.ts', hunks), [{path,oldText,newText:text}]);
        await open(newText);
        assert.equal(await line(), 4);
        assert.deepEqual(await page.evaluate(() => window.lastChangeRequest), { address: { kind:'session',sessionId:'demo' }, throughSeq:47, maxMessages:1 });
        await open('export const last = 2;');
        assert.equal(await line(), 4);
        await page.evaluate(() => window.openChange('large.txt',[{path:'large.txt',oldText:'old',newText:'original 319'}]));
        assert.equal(await line(), 320);
        await page.evaluate(() => window.test.controller.visit({file:'a.ts',line:0}));
        await page.evaluate(() => {
          window.delayChange = true;
          window.pendingChange = window.openChange('large.txt', [{path:'large.txt',oldText:'old',newText:'original 319'}]);
        });
        await page.waitForFunction(() => window.finishChange);
        await page.evaluate(async () => {
          const view = window.test.controller.view();
          view.dispatch({selection:{anchor:view.state.doc.line(3).from}});
          window.delayChange = false;
          window.finishChange();
          await window.pendingChange;
        });
        assert.equal(await line(), 3);
        assert.equal(await page.evaluate(() => window.test.controller.snapshot().file), 'a.ts');
        await page.evaluate(() => {
          const view=window.test.controller.view();
          view.dispatch({selection:{anchor:0},changes:{from:view.state.doc.length,insert:'// draft'}});
        });
        await open(newText);
        assert.equal(await line(), 1);
        await page.evaluate(() => {
          const view=window.test.controller.view();
          if (!view.state.doc.toString().endsWith('// draft')) throw Error('draft lost');
          view.dispatch({changes:{from:view.state.doc.length-8,to:view.state.doc.length}});
        });
      });
      await t.test('侧栏差异读取失败后原处重试，读取最新工作区内容', async () => {
        const edited = join(project.root, 'a.ts');
        const latest = changed.replace('first = 2', 'first = 3');
        await writeFile(edited, changed);
        try {
          await page.locator('.sc-wb-side-rail').getByRole('button', { name: '修改文件', exact: true }).click();
          await refresh();
          const failNextDiff = () => page.evaluate(() => {
            const execute = window.test.api.git;
            window.test.api.git = (input, signal) => {
              if (input.action !== 'diff' || input.side !== 'total') return execute(input, signal);
              window.test.api.git = execute;
              return Promise.reject(new Error('WORKBENCH_GIT_STALE'));
            };
          });
          const row = page.locator('.sc-wb-changes-list button').filter({ hasText: 'a.ts' });
          await failNextDiff();
          await row.click();
          const dialog = page.getByRole('dialog', { name: 'a.ts', exact: true });
          await dialog.getByRole('alert').filter({ hasText: '可以重试读取最新差异' }).waitFor();
          await writeFile(edited, latest);
          const retry = dialog.getByRole('button', { name: '重试', exact: true });
          await retry.waitFor({ timeout: 2000 });
          await page.evaluate(() => {
            const execute = window.test.api.git;
            window.test.api.git = async (input, signal) => {
              if (input.action === 'diff' && input.side === 'total') {
                await new Promise(resolve => { window.test.releaseComparison = resolve; });
                window.test.api.git = execute;
              }
              return execute(input, signal);
            };
          });
          try {
            await retry.press('Enter');
            await dialog.getByRole('status').filter({ hasText: '正在读取 a.ts 的差异' }).waitFor();
            assert.equal(await dialog.evaluate(node => node === node.ownerDocument.activeElement), true);
            await page.waitForFunction(() => typeof window.test.releaseComparison === 'function');
          } finally { await page.evaluate(() => window.test.releaseComparison?.()); }
          await dialog.locator('.cm-content').getByText('first = 3', { exact: false }).waitFor();
          assert.equal(await dialog.getByRole('alert').count(), 0);
          await dialog.locator('.sc-wb-window-close').click();
          await failNextDiff();
          await row.click();
          await retry.waitFor();
          await writeFile(edited, base);
          await retry.click();
          await dialog.getByRole('status').filter({ hasText: '此文件已没有未提交的修改' }).waitFor();
          assert.equal(await dialog.getByRole('alert').count(), 0);
        } finally {
          await page.evaluate(() => window.test.controller.panel(null));
          await page.locator('.sc-wb-side-rail').getByRole('button', { name: '修改文件', exact: true }).click();
          await writeFile(edited, base);
          await refresh();
        }
      });
      await t.test('总差异区分已有空文件和工作区新文件，仅实际删除才确认', async () => {
        const empty = join(project.root, 'empty.txt'), fresh = join(project.root, 'fresh.txt');
        const toggle = page.locator('.sc-wb-side-rail').getByRole('button', { name: '修改文件', exact: true });
        await writeFile(empty, 'modified\n'); await writeFile(fresh, 'new\n');
        await toggle.click();
        try {
          await refresh();
          const files = page.locator('.sc-wb-changes-list button');
          await files.filter({ hasText: 'empty.txt' }).click();
          await page.getByRole('button', { name: '按上次提交还原工作区 1' }).click();
          await page.locator('.sc-wb-git-diff').waitFor({ state: 'detached' });
          assert.equal(await readFile(empty, 'utf8'), '');
          await files.filter({ hasText: 'fresh.txt' }).click();
          await page.getByRole('button', { name: '删除工作区新文件 1' }).click();
          await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
          assert.equal(await readFile(fresh, 'utf8'), 'new\n');
          await page.getByRole('button', { name: '删除工作区新文件 1' }).click();
          await page.getByRole('alertdialog').getByRole('button', { name: '确认操作' }).click();
          await page.locator('.sc-wb-git-diff').waitFor({ state: 'detached' });
          await assert.rejects(readFile(fresh), { code: 'ENOENT' });
        } finally {
          await page.evaluate(() => window.test.controller.panel(null));
          await toggle.click(); await rm(fresh, { force: true }); await writeFile(empty, ''); await refresh();
        }
      });
      await t.test('总差异批注跳回另一文件的原段，点击修改后正文可打开指定行', async () => {
        const edited = join(project.root, 'a.ts'), other = join(project.root, 'large.txt');
        await writeFile(edited, changed);
        await writeFile(other, longFile.replace('original 319', 'updated 319'));
        const toggle = page.locator('.sc-wb-side-rail').getByRole('button', { name: '修改文件', exact: true });
        await toggle.click();
        try {
          await refresh();
          const diff = page.locator('.sc-wb-git-diff');
          const notes = diff.locator('.sc-wb-review-notes');
          await page.locator('.sc-wb-changes-list button').filter({ hasText: 'a.ts' }).click();
          await diff.getByRole('button', { name: '上一处差异' }).click();
          await notes.getByRole('button', { name: /^本段批注/ }).click();
          await notes.getByRole('textbox').fill('末段意见');
          await page.locator('.sc-wb-window-close').click();
          await page.locator('.sc-wb-changes-list button').filter({ hasText: 'large.txt' }).click();
          await notes.getByRole('button', { name: /^本段批注/ }).click();
          await notes.locator('.sc-wb-review-jump').filter({ hasText: '末段意见' }).click();
          await diff.locator('header > strong[title="a.ts"]').waitFor();
          await diff.getByRole('status').filter({ hasText: '2 / 2' }).waitFor();
          assert.equal(await notes.getByRole('textbox').inputValue(), '末段意见');
          await notes.getByRole('textbox').fill('');
          await diff.locator('.sc-wb-git-compare>section').last().locator('.cm-line').filter({ hasText: 'function sum' }).click();
          await diff.getByRole('button', { name: '打开文件' }).click();
          await page.waitForFunction(() => {
            const state = window.test.controller.view().state;
            return state.doc.lineAt(state.selection.main.head).number === 3;
          });
        } finally {
          await page.evaluate(() => window.test.controller.panel(null));
          await toggle.click();
          await writeFile(edited, base); await writeFile(other, longFile);
          await refresh();
        }
      });
      await page.evaluate(() => window.test.controller.panel({ kind: 'git', title: 'Git' }));
      await t.test('按路径筛选后只暂存列表内文件，提交确认仍列出隐藏的已暂存文件', async () => {
        const panel = page.locator('.sc-wb-git-files');
        const search = panel.getByRole('searchbox', { name: '搜索修改文件' });
        const paths = ['a.ts', 'other.txt'];
        const head = (await project.state()).head;
        try {
          await writeFile(join(project.root, 'a.ts'), changed);
          await writeFile(join(project.root, 'other.txt'), 'edit\n');
          await refresh();
          await panel.getByRole('button', { name: '搜索修改文件' }).click();
          await search.fill('a.ts');
          const stage = panel.getByRole('button', { name: '暂存列表中的全部文件', exact: true });
          await stage.click();
          await page.waitForFunction(()=>document.querySelector('.sc-wb-git')?.getAttribute('aria-busy')==='false');
          const staged = async () => (await project.state()).changes.filter(file => file.stage !== file.head).map(file => file.path);
          assert.deepEqual(await staged(), ['a.ts']);
          await writeFile(join(project.root, 'a.ts'), changed+'// later\n');
          await refresh();
          assert.equal(await panel.locator('button[title="a.ts"]').count(),2);
          await search.fill('other');
          await panel.getByText('提交还会包含筛选隐藏的 1 个已暂存文件。').waitFor();
          await stage.click();
          await panel.getByRole('button',{name:'取消暂存列表中的全部文件'}).waitFor();
          await page.waitForFunction(()=>document.querySelector('.sc-wb-git')?.getAttribute('aria-busy')==='false');
          assert.deepEqual((await staged()).sort(),paths);
          await panel.locator('textarea').fill('test confirmation');
          await panel.getByLabel('作者姓名').fill('Demo');
          await panel.getByLabel('作者邮箱').fill('demo@example.invalid');
          await panel.locator('button[type=submit]').click();
          const dialog = page.getByRole('alertdialog');
          await dialog.getByRole('listitem').first().waitFor();
          assert.deepEqual((await dialog.getByRole('listitem').allTextContents()).sort(),paths);
          await dialog.getByText('取消',{exact:true}).click();
          await panel.getByRole('button',{name:'取消暂存列表中的全部文件'}).click();
          await page.waitForFunction(()=>document.querySelector('.sc-wb-git')?.getAttribute('aria-busy')==='false');
          assert.deepEqual(await staged(),['a.ts']);
          assert.equal((await project.state()).head,head);
        } finally {
          await page.evaluate(()=>window.test.controller.panel(null));
          await project.act({action:'unstage',paths});
          await writeFile(join(project.root,'a.ts'),base);
          await writeFile(join(project.root,'other.txt'),'current\n');
          await refresh();
          await page.evaluate(()=>window.test.controller.panel({kind:'git',title:'Git'}));
        }
      });
      await t.test('工作区恢复干净后仍能找回完整批注，只能复制或移除', async () => {
        const file = join(project.root, 'a.ts'), value = '核对导出\n' + '内容'.repeat(480) + '最后一句';
        const pending = page.getByRole('button', { name: '待处理批注 (1)' });
        try {
          await writeFile(file, changed); await refresh();
          await page.locator('.sc-wb-git-file>button[title="a.ts"]').click();
          await page.getByRole('button', { name: '本段批注', exact: true }).click();
          await page.locator('.sc-wb-review-editor textarea').fill(value);
          await writeFile(file, base); await refresh();
          await pending.waitFor({ timeout: 1500 });
          await page.evaluate(() => window.test.controller.panel(null));
          await page.evaluate(() => window.test.controller.panel({ kind: 'git', title: 'Git' }));
          await pending.click();
          const notes = page.locator('.sc-wb-review-editor'), saved = notes.getByRole('textbox');
          assert.equal(await saved.isEditable(), false);
          assert.equal(await saved.inputValue(), value);
          await saved.focus();
          assert.equal(await saved.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd)), value);
          assert.equal(await notes.getByRole('button', { name: /加入对话草稿|移到本段/ }).count(), 0);
          await writeFile(file, Buffer.from([0, 1, 2, 3]));
          // A background read from reopening the panel may predate this write.
          await page.locator('.sc-wb-git-toolbar').getByRole('button', { name: '刷新文件与索引' }).click();
          await page.locator('.sc-wb-git-file>button[title="a.ts"]').click();
          await page.locator('.sc-wb-git-diff').getByText(/二进制/).waitFor();
          await pending.click();
          assert.equal(await saved.inputValue(), value);
          await notes.getByRole('button', { name: /^移除批注 a\.ts:/ }).click();
          await pending.waitFor({ state: 'detached' });
          assert.equal(await page.evaluate(() => localStorage.getItem(window.test.controller.reviewKey())), null);
          assert.equal(await page.evaluate(() => window.draft), '原有草稿  \n');
        } finally {
          await writeFile(file, base); await refresh();
        }
      });
      await t.test('切换分支已写入后关闭Git面板，编辑器仍同步实际文件', async () => {
        await refresh();
        assert.deepEqual((await project.state()).changes, []);
        await page.evaluate(async () => {
          await window.test.controller.visit({ file: 'conflict.txt' });
          const execute = window.test.api.git;
          window.test.api.git = async (input, signal) => {
            const result = await execute(input, signal).catch(error => { if (input.action === 'checkout') window.test.checkoutFailure = error.message; throw error; });
            if (input.action === 'checkout') {
              window.test.gitWritten = true;
              await new Promise(resolve => { window.test.releaseGit = () => { window.test.api.git = execute; resolve(); }; });
            }
            return result;
          };
        });
        await page.getByRole('button', { name: '分支', exact: true }).click();
        await page.locator('.sc-wb-git-branch').filter({ hasText: 'feature' }).getByRole('button', { name: '切换', exact: true }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: '确认操作', exact: true }).click();
        await page.waitForFunction(() => window.test.gitWritten || window.test.checkoutFailure);
        assert.equal(await page.evaluate(() => window.test.checkoutFailure), undefined);
        assert.equal(await readFile(join(project.root, 'conflict.txt'), 'utf8'), 'incoming\n');
        await page.evaluate(() => { window.test.controller.panel(null); window.test.releaseGit(); });
        await page.waitForFunction(() => window.test.controller.view().state.doc.toString() === 'incoming\n');
        assert.equal(await page.evaluate(() => window.test.controller.documents.get('conflict.txt').dirty), false);
        await page.evaluate(async () => {
          const controller = window.test.controller, state = await controller.git({ action: 'status' });
          await controller.git({ action: 'checkout', branch: 'main', version: state.state.version });
          await controller.visit({ file: 'a.ts' });
          controller.panel({ kind: 'git', title: 'Git' });
        });
        await writeFile(join(project.root, 'a.ts'), changed);
        await page.evaluate(() => window.test.controller.refresh()); await refresh();
      });
      await t.test('逐个审阅文件，只重看变化的差异，选择第二处差异只暂存一段', async () => {
        const second = 'review.txt'; await writeFile(join(project.root, second), 'other edit\n'); await refresh();
        const diff = page.locator('.sc-wb-git-diff'), status = page.locator('.sc-wb-git-review').getByRole('status');
        const next = page.getByRole('button', { name: '下一文件', exact: true });
        const mark = page.getByRole('button', { name: '标记已查看', exact: true });
        await next.click(); await diff.locator('header > strong[title="a.ts"]').waitFor();
        const head = (await project.state()).head;
        await mark.click(); assert.equal(await mark.getAttribute('aria-pressed'), 'true');
        assert.equal(await status.textContent(), '已查看 1 / 2');
        assert.equal((await project.state()).changes.find(file => file.path === 'a.ts').stage, 1);
        const notes = diff.locator('.sc-wb-review-notes');
        const comment = async text => {
          const toggle = notes.getByRole('button', { name: /^本段批注/ });
          if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
          await notes.getByRole('textbox').fill(text);
        };
        await comment('补充导出判断');
        const stored = await page.evaluate(() => JSON.parse(localStorage.getItem(window.test.controller.reviewKey())));
        assert.deepEqual(stored.map(item => item.value), ['补充导出判断']);
        await next.click(); await diff.locator('header > strong[title="review.txt"]').waitFor();
        await comment('核对文档');
        await notes.getByRole('button', { name: '将 2 条批注加入对话草稿' }).click();
        await notes.getByRole('button', { name: '本段批注', exact: true }).waitFor();
        assert.equal(await page.evaluate(() => localStorage.getItem(window.test.controller.reviewKey())), null);
        const draft = await page.evaluate(() => window.draft);
        assert.ok(draft.startsWith('原有草稿  \n\n请根据'));
        assert.match(draft, /^原有草稿.*a\.ts:\d+.*补充导出判断.*review\.txt:1.*核对文档/s);
        await page.getByRole('button', { name: '上一文件', exact: true }).click();
        await diff.locator('header > strong[title="a.ts"]').waitFor();
        assert.equal(await mark.getAttribute('aria-pressed'), 'true');
        const nextChange = diff.getByRole('button', { name: '下一处差异', exact: true });
        await nextChange.click();
        await diff.locator('.sc-wb-git-added').last().click();
        await comment('第二段意见');
        assert.match(await notes.locator('label').innerText(), /a\.ts:7/);
        await diff.locator('.sc-wb-git-compare>section').last().getByText('function sum', { exact: false }).click();
        assert.equal(await diff.getByRole('button', { name: '暂存所选段' }).isDisabled(), true);
        await notes.getByText('请先选择一处改动再写批注。').waitFor();
        await diff.locator('.sc-wb-git-removed').last().click();
        assert.equal(await notes.getByRole('textbox').inputValue(), '第二段意见');
        await notes.getByRole('textbox').fill('');
        await capture('review-and-stage');
        await diff.getByRole('button', { name: '暂存第 2 段', exact: true }).click();
        await page.getByRole('status').filter({ hasText: '这段差异已暂存' }).waitFor();
        assert.equal(await status.textContent(), '已查看 0 / 3');
        assert.equal(await readFile(join(project.root, 'a.ts'), 'utf8'), changed);
        const state = await project.state(); assert.equal(state.head, head);
        const result = await project.act({ action: 'diff', path: 'a.ts', side: 'staged' });
        assert.equal(result.diff.after, base.replace('last = 1', 'last = 2'));
        const mixed = await page.evaluate(() => window.candidates().find(entry => entry.path === 'a.ts'));
        assert.equal(mixed.mixed, true);
        assert.equal(mixed.selected, true);
        await page.locator('.sc-wb-git-file>button[title="review.txt"]').click();
        await diff.locator('header > strong[title="review.txt"]').waitFor();
        await comment('版本变化后保留');
        await writeFile(join(project.root, second), 'updated edit\n');
        await notes.getByRole('button', { name: '将 1 条批注加入对话草稿' }).click();
        await notes.getByRole('alert').filter({ hasText: '仓库已变化' }).waitFor();
        assert.equal(await page.evaluate(() => window.draft), draft);
        assert.equal(await notes.getByRole('textbox').inputValue(), '版本变化后保留');
        await refresh();
        await page.locator('.sc-wb-git-file>button[title="review.txt"]').click();
        const expand = notes.getByRole('button', { name: /^本段批注/ });
        if (await expand.getAttribute('aria-expanded') === 'false') await expand.click();
        await notes.getByRole('button', { name: '移到本段' }).click();
        assert.equal(await notes.getByRole('textbox').inputValue(), '版本变化后保留');
        assert.equal(await notes.getByRole('button', { name: '将 1 条批注加入对话草稿' }).isEnabled(), true);
        assert.equal(await page.evaluate(() => window.draft), draft);
        await notes.locator('.sc-wb-review-row button').click();
        await project.act({ action: 'unstage', paths: ['a.ts'] });
        const third = 'third.txt';
        await writeFile(join(project.root, third), 'third edit\n');
        await refresh();
        const selectFile = async path => {
          await page.locator('.sc-wb-git-file>button[title="' + path + '"]').click();
          await diff.locator('header > strong[title="' + path + '"]').waitFor();
        };
        for (const path of ['a.ts', second, third]) {
          await selectFile(path);
          await mark.click();
          assert.equal(await mark.getAttribute('aria-pressed'), 'true');
          await comment('意见 ' + path);
          if (path === second) {
            // The adjacent file is viewed, and the third file is still unviewed.
            assert.equal(await status.textContent(), '已查看 2 / 3');
            await selectFile('a.ts');
            await next.click();
            await diff.locator('header > strong[title="review.txt"]').waitFor();
            assert.equal(await mark.getAttribute('aria-pressed'), 'true');
          }
        }
        await notes.locator('.sc-wb-review-jump').filter({ hasText: '意见 a.ts' }).click();
        await diff.locator('header > strong[title="a.ts"]').waitFor();
        assert.equal(await notes.getByRole('textbox').inputValue(), '意见 a.ts');
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(window.test.controller.reviewKey())));
        assert.ok(saved.every(row => /^[a-f0-9]{64}$/.test(row.digest)));
        assert.doesNotMatch(JSON.stringify(saved), /third edit|updated edit/);
        assert.equal(await status.textContent(), '已查看 3 / 3');
        const list = page.locator('.sc-wb-git-files');
        await list.getByRole('button', { name: '搜索修改文件' }).click();
        const filter = list.getByRole('searchbox');
        await filter.fill('.txt');
        assert.equal(await status.textContent(), '已查看 2 / 2');
        await selectFile(second);
        await next.click();
        await diff.locator('header > strong[title="third.txt"]').waitFor();
        assert.equal(await next.isDisabled(), true);
        await filter.fill('missing');
        await list.getByText('没有找到结果').waitFor();
        await filter.press('Escape');
        assert.equal(await list.locator('button[title="third.txt"]').getAttribute('aria-pressed'),'true');
        assert.equal(await status.textContent(), '已查看 3 / 3');
        await filter.press('Escape');
        await selectFile('a.ts');
        await next.click();
        await diff.locator('header > strong[title="review.txt"]').waitFor();
        await next.click();
        await diff.locator('header > strong[title="third.txt"]').waitFor();
        assert.equal(await next.isDisabled(), true);
        await writeFile(join(project.root, second), 'new edit\n');
        await refresh();
        await status.filter({ hasText: '已查看 2 / 3' }).waitFor();
        for (const path of ['a.ts', third, second]) {
          await selectFile(path);
          assert.equal(await mark.getAttribute('aria-pressed'), String(path !== second));
        }
        if (await expand.getAttribute('aria-expanded') === 'false') await expand.click();
        const addNotes = notes.getByRole('button', { name: '将 2 条批注加入对话草稿' });
        await page.evaluate(() => {
          const controller = window.test.controller, git = controller.git;
          controller.git = async (...args) => {
            controller.git = git;
            const result = await git(...args);
            window.setInputState({attachmentIds:['file']});
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return result;
          };
        });
        await addNotes.click();
        await notes.getByRole('alert').filter({hasText:'完整对话'}).waitFor();
        assert.equal(await page.evaluate(() => window.draft),draft);
        assert.equal(await notes.locator('.sc-wb-review-row').count(),3);
        await page.evaluate(() => window.setInputState({}));
        await addNotes.click();
        await page.waitForFunction(() => window.draft.includes('意见 third.txt'));
        const added = (await page.evaluate(() => window.draft)).slice(draft.length);
        assert.match(added, /意见 a\.ts/);
        assert.match(added, /意见 third\.txt/);
        assert.doesNotMatch(added, /意见 review\.txt/);
        assert.equal(await notes.locator('.sc-wb-review-row').count(),1);
        await notes.getByRole('button', { name: '移到本段' }).click();
        assert.equal(await notes.getByRole('textbox').inputValue(),'意见 review.txt');
        await notes.locator('.sc-wb-review-row button').click();
        await rm(join(project.root, third)); await rm(join(project.root, second)); await refresh();
      });
      await t.test('长批注按完整段落分批，写入失败保留全部，成功后只保留剩余批注', async () => {
        const file = join(project.root, 'large.txt');
        const updated = longFile.split('\n').map((line, i) => i < 16 && i % 2 === 0 ? 'edit ' + i : line);
        await writeFile(file, updated.join('\n'));
        try {
          await refresh();
          await page.locator('.sc-wb-git-file>button[title="large.txt"]').click();
          const diff = page.locator('.sc-wb-git-diff'), notes = diff.locator('.sc-wb-review-notes');
          await notes.getByRole('button', { name: /^本段批注/ }).click();
          for (let i = 0; i < 8; i++) {
            await diff.getByRole('button', { name: '下一处差异' }).click();
            await notes.getByRole('textbox').fill(String(i).repeat(3000));
          }
          const batch = notes.getByRole('button', { name: '先加入前 7 条批注，保留其余 1 条' });
          const before = await page.evaluate(() => {
            const api = window.test.controller.browser;
            const append = api.appendDraft;
            api.appendDraft = () => { api.appendDraft = append; throw new Error('unavailable'); };
            return window.draft;
          });
          await batch.click();
          await notes.getByRole('alert').filter({ hasText: '批注已保留' }).waitFor();
          assert.equal(await notes.locator('.sc-wb-review-row').count(), 8);
          assert.equal(await page.evaluate(() => window.draft), before);
          await batch.click();
          const last = notes.getByRole('button', { name: '将 1 条批注加入对话草稿' });
          await last.waitFor();
          const added = (await page.evaluate(() => window.draft)).slice(before.length);
          assert.ok(added.length <= 24002 && !added.includes('7'.repeat(3000)));
          for (let i = 0; i < 7; i++) assert.ok(added.includes(String(i).repeat(3000)));
          await last.click();
          await page.waitForFunction(() => window.draft.endsWith('7'.repeat(3000)));
          assert.equal(await page.evaluate(() => localStorage.getItem(window.test.controller.reviewKey())), null);
        } finally { await writeFile(file, longFile); await refresh(); }
      });
      await t.test('还原新文件前提示磁盘删除，取消保留文件，确认才执行', async () => {
        const path = join(project.root, 'untracked.txt');
        await writeFile(path, 'local edit\n');
        try {
          await refresh();
          await page.locator('.sc-wb-git-file>button[title="untracked.txt"]').click();
          const remove = page.getByRole('button', { name: '删除工作区新文件 1' });
          const dialog = page.getByRole('alertdialog');
          await remove.click();
          await dialog.getByText(/从磁盘删除这个新文件.*untracked.txt/).waitFor();
          assert.ok(await dialog.getByRole('button', { name: '取消' }).evaluate(el => el.ownerDocument.activeElement === el));
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          assert.equal(await readFile(path, 'utf8'), 'local edit\n');
          await remove.click();
          await dialog.getByRole('button', { name: '确认操作' }).click();
          await page.locator('.sc-wb-git-file>button[title="untracked.txt"]').waitFor({ state: 'detached' });
          await assert.rejects(readFile(path), { code: 'ENOENT' });
        } finally { await rm(path, { force: true }); await refresh(); }
      });
      await t.test('长差异折叠原文，窄窗上下对比，打开文件定位修改行', async () => {
        const file = join(project.root, 'large.txt');
        await writeFile(file, longFile.replace('original 319', 'updated 319'));
        try {
          await refresh();
          await page.locator('.sc-wb-git-file>button[title="large.txt"]').click();
          const diff = page.locator('.sc-wb-git-diff');
          await diff.locator('.sc-wb-git-added').filter({ hasText: 'updated 319' }).waitFor();
          assert.equal(await diff.locator('.sc-wb-unfold').count(), 4);
          await diff.evaluate(node => { node.style.cssText = 'max-width:480px'; });
          const panes = diff.locator('.sc-wb-git-compare>section');
          await page.waitForFunction(() => {
            const [left, right] = document.querySelectorAll('.sc-wb-git-compare>section');
            return right.getBoundingClientRect().top >= left.getBoundingClientRect().bottom - 1;
          });
          await panes.first().locator('.sc-wb-unfold').first().click();
          // The other placeholder can leave CodeMirror's viewport once the first range expands.
          await page.waitForFunction(() => [...document.querySelectorAll('.sc-wb-git-compare .cm-scroller')].every(view => view.scrollHeight > 5000));
          await panes.last().locator('.cm-content').focus();
          await page.keyboard.press('ControlOrMeta+f');
          const query = panes.last().locator('.cm-search input[name=search]');
          await query.fill('');
          await query.pressSequentially('original 370');
          await query.press('Enter');
          await page.waitForFunction(() => [...document.querySelectorAll('.sc-wb-git-compare .cm-content')]
            .every(view => view.innerText.includes('original 370')));
          await query.press('Escape');
          await diff.getByRole('button', { name: '下一处差异' }).click();
          await diff.getByRole('button', { name: '打开文件' }).click();
          await page.waitForFunction(() => {
            const state = window.test.controller.view().state;
            return state.doc.lineAt(state.selection.main.head).number === 320;
          });
        } finally {
          await writeFile(file, longFile);
          await page.evaluate(async () => {
            await window.test.controller.visit({ file: 'a.ts' });
            window.test.controller.panel({ kind: 'git', title: 'Git' });
          });
          await refresh();
        }
      });
      await t.test('点击右箭头只还原选中段，编辑器共享文本立即同步', async () => {
        await page.locator('.sc-wb-git-file>button[title="a.ts"]').click();
        try { await page.getByRole('button', { name: '按暂存区还原工作区 2', exact: true }).waitFor(); }
        catch (failure) { await capture('failed-hunks'); throw new Error(JSON.stringify({ error: failure.message, body: await page.locator('.sc-wb-git').innerText(), errors })); }
        await capture('hunks');
        await page.getByRole('button', { name: '按暂存区还原工作区 1', exact: true }).click();
        await page.waitForFunction(() => window.test.controller.view().state.doc.toString().includes('first = 1;'));
        assert.equal(await readFile(join(project.root, 'a.ts'), 'utf8'), base.replace('last = 1', 'last = 2'));
        await page.getByRole('button', { name: '按暂存区还原工作区 1', exact: true }).click();
        await page.locator('.sc-wb-git-file>button[title="a.ts"]').waitFor({ state: 'detached' });
        assert.equal(await readFile(join(project.root, 'a.ts'), 'utf8'), base);
      });
      await t.test('已暂存的右箭头只修改索引，工作区文本保留', async () => {
        await writeFile(join(project.root, 'a.ts'), changed); await project.act({ action: 'stage', paths: ['a.ts'] }); await refresh();
        await page.locator('.sc-wb-git-file>button[title="a.ts"]').click();
        await page.getByRole('button', { name: '只还原暂存区 2', exact: true }).click();
        await page.waitForFunction(() => document.querySelectorAll('.sc-wb-hunk-restore').length === 1);
        const options = { fs: await import('node:fs/promises'), dir: project.root };
        const [oid] = await library.git.walk({ ...options, trees: [library.git.STAGE()], map: async (path, [entry]) => path === 'a.ts' ? entry.oid() : undefined });
        const { blob } = await library.git.readBlob({ ...options, oid });
        assert.equal(Buffer.from(blob).toString(), changed.replace('last = 2', 'last = 1'));
        assert.equal(await readFile(join(project.root, 'a.ts'), 'utf8'), changed);
        await page.getByRole('button', { name: '只还原暂存区 1', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.sc-wb-git').getAttribute('aria-busy') === 'false');
        await writeFile(join(project.root, 'a.ts'), base); await refresh();
      });
      await t.test('三栏编辑在占用及外部变动时保留草稿，重新加载后保存只暂存不提交', async () => {
        const head = (await project.state()).head;
        await project.act({ action: 'merge', branch: 'feature', author }); await refresh();
        await page.locator('.sc-wb-git-file>button[title="conflict.txt"]').click();
        try { await page.getByRole('textbox', { name: '最终结果', exact: true }).waitFor(); }
        catch (failure) { await capture('failed-conflict'); throw new Error(JSON.stringify({ error: failure.message, body: await page.locator('.sc-wb-git').innerText(), errors, panel: await page.evaluate(() => window.test.controller.snapshot().panel) })); }
        assert.deepEqual(await page.locator('.sc-wb-conflict-columns>section>header>span').allTextContents(), ['当前版本（旧）', '最终结果', '传入版本（新）']);
        assert.equal(await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).isDisabled(), true);
        assert.equal(await page.getByRole('textbox', { name: '当前版本（旧）', exact: true }).getAttribute('contenteditable'), 'false');
        await capture('conflict');
        await page.getByRole('button', { name: '采用传入段', exact: true }).click();
        const final = page.getByRole('textbox', { name: '最终结果', exact: true });
        await final.click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type('edited final');
        const original = await readFile(join(project.root, 'conflict.txt'), 'utf8');
        await writeFile(join(project.root, '.git/index.lock'), 'external');
        try {
          await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).click();
          await page.locator('.sc-wb-conflict [role="alert"]').waitFor();
          assert.match(await final.innerText(), /edited final/);
          assert.equal(await readFile(join(project.root, 'conflict.txt'), 'utf8'), original);
        } finally { await rm(join(project.root, '.git/index.lock')); }
        project.beforeResolve = () => writeFile(join(project.root, 'a.ts'), '// external change\n' + base);
        await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).click();
        await page.locator('.sc-wb-conflict [role="alert"]').filter({ hasText: '仓库已变化' }).waitFor();
        await refresh();
        assert.equal(await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).isDisabled(), true);
        assert.match(await final.innerText(), /edited final/);
        assert.equal(await readFile(join(project.root, 'conflict.txt'), 'utf8'), original);
        await page.getByRole('button', { name: '放弃草稿并重新加载', exact: true }).click();
        await final.getByText('<<<<<<<', { exact: false }).waitFor();
        await page.getByRole('button', { name: '采用传入段', exact: true }).click();
        await final.click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type('edited final');
        await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).click();
        await page.locator('.sc-wb-conflict').waitFor({ state: 'detached' });
        assert.equal(await readFile(join(project.root, 'conflict.txt'), 'utf8'), 'incoming\nedited final');
        assert.equal((await project.state()).head, head); assert.equal((await project.state()).changes.find(file => file.path === 'other.txt').conflict, true);
        assert.equal((await project.state()).changes.some(file => file.path === 'conflict.txt' && file.conflict), false);
      });
      await t.test('侧栏冲突入口与普通差异共用能力，三套主题均可操作', async () => {
        await page.evaluate(() => { window.test.controller.panel(null); });
        await page.locator('.sc-wb-side-rail').getByRole('button', { name: '修改文件', exact: true }).click();
        await page.locator('.sc-wb-changes-list button').filter({ hasText: 'other.txt' }).click();
        await page.getByRole('textbox', { name: '最终结果', exact: true }).waitFor();
        for (const palette of ['idea', 'idea-new', 'vscode']) for (const dark of [false, true]) {
          await page.evaluate(({palette,dark}) => { window.test.controller.settings({ ...window.test.controller.snapshot().preferences, palette }); document.body.toggleAttribute('data-ds-dark-theme', dark); }, { palette, dark });
          await page.getByRole('textbox', { name: '最终结果', exact: true }).waitFor(); await capture(`conflict-${palette}-${dark ? 'dark' : 'light'}`);
        }
        await page.getByRole('button', { name: '全部采用当前版本', exact: true }).click();
        await page.getByRole('button', { name: '保存并标记为已解决', exact: true }).click();
        await page.locator('.sc-wb-conflict').waitFor({ state: 'detached' });
        assert.equal(await readFile(join(project.root, 'other.txt'), 'utf8'), 'current\n');
        assert.equal((await project.state()).changes.some(file => file.conflict), false);
        assert.equal((await project.state()).merging, true);
      });
      assert.deepEqual(errors, []);
    } finally { await page.evaluate(() => window.test?.dispose()).catch(() => {}); await page.close(); }
  });
} finally {
  await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  for (const project of projects.values()) await project.ctx.fiber.dispose();
  await rm(directory, { recursive: true, force: true });
}
