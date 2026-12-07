import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { WorkbenchFiles } from '../../../../src/workbench/files.ts';
import { watchProject } from '../../../../src/workbench/project-directories.ts';
import { validationRoot } from '../../../validation-root.ts';

const repo=fileURLToPath(new URL('../../../../',import.meta.url));
await mkdir(validationRoot,{recursive:true});
const root=await mkdtemp(join(validationRoot,'browser-index-')),ctx=new Context();
await ctx.plugin(LocalFileSystem,{cwd:root});
const createFiles=()=>new WorkbenchFiles(ctx.fs,async()=>({cwd:root}));
let files=createFiles(),reads=[], incrementalFiles;
const texts={'main.ts':"import {run} from './right';\nrun(1);",'right.ts':'/** 计算值。 */\nexport function run(value: number) {return value+1;}', 'other.ts':'export const unrelated = "source-body-private";'};
for(const[path,text]of Object.entries(texts))await writeFile(join(root,path),text);
const fixture=`import{createWorkbench}from'./builtin/workbench/controller.js';import{analyze}from'./builtin/workbench/analysis/index.js';
let calls=0,stored=0;const reads=[],stores=[];const api={list:async()=>({entries:[],truncated:false}),fileOperation:async()=>({path:'/demo'}),project:async signal=>(await fetch('/project',{signal})).json(),
read:async(path,signal)=>{reads.push({path,signal});return (await fetch('/read?path='+encodeURIComponent(path),{signal})).json()},
storeIndex:async(content,signal)=>{stores.push({content,signal});const result=await (await fetch('/store',{method:'POST',body:content,signal})).json();stored++;return result}};
async function* stream(path,signal){
  const result=await fetch(path,{signal}), reader=result.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending='';
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      const lines=(pending+value).split('\\n');pending=lines.pop();
      for(const line of lines)yield JSON.parse(line);
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
if(location.search==='?incremental'){
  api.projectSnapshot=({revision,force},signal)=>stream('/snapshot?'+new URLSearchParams({revision:revision??'',force:String(force)}),signal);
  api.projectChanges=signal=>stream('/changes',signal);
}
const c=createWorkbench(api,k=>k);const original=c.index.analyzer;c.index.analyzer=(...args)=>{calls++;return original(...args)};
window.test={c,reads,stores,stored:()=>stored,calls:()=>calls,ready:c.attach(document.getElementById('editor'),document.body),dispose:()=>c.dispose()};`;
const worker=await build({entryPoints:[join(repo,'builtin/workbench/analysis/worker.js')],bundle:true,write:false,format:'iife',platform:'browser'});
const app=await build({stdin:{contents:fixture,resolveDir:repo,loader:'js'},bundle:true,write:false,format:'esm',platform:'browser',define:{__WORKBENCH_ANALYSIS_WORKER__:JSON.stringify(worker.outputFiles[0].text)}});
let firstReadGate, storeGate;
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');res.setHeader('content-type','application/json');
    if(url.pathname==='/project')res.end(JSON.stringify({...await files.project('demo'),deferredIndexWrite:true}));
    else if(url.pathname==='/snapshot'||url.pathname==='/changes'){
      const abort=new AbortController();res.on('close',()=>abort.abort());
      const revision=url.searchParams.get('revision')||undefined;
      const events=url.pathname==='/snapshot'
        ? incrementalFiles.projectSnapshot('demo',revision,url.searchParams.get('force')==='true',abort.signal)
        : incrementalFiles.projectChanges('demo',abort.signal);
      res.setHeader('content-type','application/x-ndjson');
      try{for await(const event of events)res.write(JSON.stringify(event)+'\n');}
      catch(error){if(!abort.signal.aborted)throw error;}
      finally{res.end();}
    }
    else if(url.pathname==='/read'){const path=url.searchParams.get('path');reads.push(path);const gate=firstReadGate;firstReadGate=undefined;if(gate)await gate;res.end(JSON.stringify(await files.read('demo',path)))}
    else if(url.pathname==='/store'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const abort=new AbortController();res.on('close',()=>abort.abort());
      const gate=storeGate;storeGate=undefined;if(gate)await gate;
      if(!abort.signal.aborted){
        const value=JSON.parse(Buffer.concat(chunks).toString());
        const result=Array.isArray(value)
          ? await files.storeIndex('demo',value,abort.signal)
          : await files.storeIndex('demo',value.pending,abort.signal,'defer');
        res.end(JSON.stringify(result));
      }
    }
    else if(url.pathname==='/app.js'){res.setHeader('content-type','text/javascript');res.end(app.outputFiles[0].contents)}
    else{res.setHeader('content-type','text/html');res.end('<!doctype html><div id="editor" style="height:600px"></div><script type="module" src="/app.js"></script>')}
  }catch(error){res.statusCode=500;res.end(JSON.stringify({error:error.message}))}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(process.env.SC_TEST_BROWSER==='webkit'?webkit:chromium).launch({ headless: true, executablePath: process.env.SC_TEST_EXECUTABLE || undefined });
try{
  await test('索引在首个文件等待读取时预读其他文件，打开文件和编辑仍可用', async () => {
    const page = await browser.newPage();
    let release;
    firstReadGate = new Promise(resolve => { release = resolve; });
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
      await page.goto(url);
      await page.waitForFunction(() => window.test?.reads.length === 3, {}, { timeout: 3000 });
      assert.equal(await page.evaluate(() => window.test.c.snapshot().indexed), 0);
      await page.evaluate(async () => {
        const { c } = window.test;
        await c.visit({ file: 'right.ts' });
        const view = c.view();
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'export function draftOnly() { return 5; }' } });
      });
      release();
      await page.waitForFunction(() => !window.test.c.snapshot().indexing);
      assert.equal(await page.evaluate(() => window.test.c.index.declarations('right.ts')[0].name), 'draftOnly');
      assert.equal(await readFile(join(root, 'right.ts'), 'utf8'), texts['right.ts']);
    } finally {
      release();
      firstReadGate = undefined;
      await page.evaluate(() => window.test?.dispose());
      await page.close();
      files = createFiles(); reads = [];
      await rm(join(root, '.dsh-super-code'), { recursive: true, force: true });
    }
  });
  await test('重新索引会取消上一轮全部预读，不影响本轮结果', async () => {
    const page = await browser.newPage();
    let release;
    firstReadGate = new Promise(resolve => { release = resolve; });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForFunction(() => window.test?.reads.length === 3);
      const result = await page.evaluate(async () => {
        const { c, reads } = window.test;
        const previous = reads.slice();
        await c.refresh();
        return { aborted: previous.every(read => read.signal.aborted), indexed: c.snapshot().indexed, indexing: c.snapshot().indexing };
      });
      assert.deepEqual(result, { aborted: true, indexed: 3, indexing: false });
    } finally {
      release();
      firstReadGate = undefined;
      await page.evaluate(() => window.test?.dispose());
      await page.close();
      files = createFiles(); reads = [];
      await rm(join(root, '.dsh-super-code'), { recursive: true, force: true });
    }
  });
  await test('缓存写入等待时索引已可用，刷新会取消旧上传并重新写入', async () => {
    const page = await browser.newPage();
    let release;
    storeGate = new Promise(resolve => { release = resolve; });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForFunction(() => window.test?.stores.length === 1);
      const result = await page.evaluate(async () => {
        const { c, stores } = window.test;
        const ready = !c.snapshot().indexing;
        const symbols = c.index.declarations('right.ts').map(symbol => symbol.name);
        await c.refresh();
        return { ready, symbols, aborted: stores[0].signal.aborted, uploads: stores.length };
      });
      assert.deepEqual(result, { ready: true, symbols: ['run'], aborted: true, uploads: 2 });
      assert.equal((await createFiles().project('demo')).cached?.['right.ts']?.symbols[0].name, 'run');
    } finally {
      release();
      storeGate = undefined;
      await page.evaluate(() => window.test?.dispose());
      await page.close();
      files = createFiles(); reads = [];
      await rm(join(root, '.dsh-super-code'), { recursive: true, force: true });
    }
  });
  await test('实际 Worker 和磁盘缓存：冷启跳过解析、增量刷新与按需跳转',async()=>{
    const errors=[];
    async function open(){const page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.test?.c.snapshot().indexed===3&&!window.test.c.snapshot().indexing);await page.evaluate(()=>window.test.ready);return page}
    let page=await open();await page.waitForFunction(()=>window.test.stored()===1);assert.equal(reads.length,3);assert.equal(await page.evaluate(()=>window.test.calls()),3);
    const cache=join(root,'.dsh-super-code/index/workbench-v3.json'),content=await readFile(cache,'utf8');
    assert.doesNotMatch(content,/source-body-private|计算值|return value/);
    await page.evaluate(()=>window.test.dispose());await page.close();files=createFiles();reads=[];
    page=await open();assert.deepEqual(reads,[]);assert.equal(await page.evaluate(()=>window.test.calls()),0);
    assert.equal(await page.evaluate(()=>window.test.c.index.candidates('main.ts','run').length),1);
    const stamp=(await stat(cache)).mtimeMs;await page.evaluate(()=>window.test.c.refresh());assert.equal((await stat(cache)).mtimeMs,stamp);
    await writeFile(join(root,'right.ts'),'/** 新说明。 */\nexport function replacement(value: number) {return value}');reads=[];
    await page.evaluate(()=>window.test.c.refresh());assert.deepEqual(reads,['right.ts']);assert.equal(await page.evaluate(()=>window.test.calls()),1);
    assert.equal(await page.evaluate(()=>window.test.c.index.candidates('main.ts','run').length),0);
    assert.equal(await page.evaluate(()=>window.test.c.index.candidates('main.ts','replacement').length),1);
    const described=await page.evaluate(()=>window.test.c.index.describe(window.test.c.index.candidates('main.ts','replacement')));
    assert.match(described[0].documentation.description,/新说明/);
    await page.evaluate(()=>window.test.dispose());await page.close();assert.deepEqual(errors,[]);
  });
  await test('大项目索引分小批上传，只在最后一批原子写入磁盘', async () => {
    files = createFiles();
    await rm(join(root, '.dsh-super-code'), { recursive: true, force: true });
    const page = await browser.newPage(), write = ctx.fs.writeText;
    let writes = 0, release;
    firstReadGate = new Promise(resolve => { release = resolve; });
    ctx.fs.writeText = function (...args) { writes++; return write.apply(this, args); };
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForFunction(() => window.test?.reads.length === 3);
      await page.evaluate(() => {
        const { c } = window.test;
        const keys = new Map();
        const symbols = Array.from({ length: 1600 }, (_, offset) => ({
          name: `${'函数名'.repeat(32)}_${offset}`, offset, line: offset, character: 0, kind: 'function',
        }));
        const filter = Array(64).fill(0);
        c.index.change = async path => {
          if (!keys.has(path)) keys.set(path, `ts:${String(keys.size).padStart(64, '0')}`);
          c.index.restore(path, { key: keys.get(path), filter, symbols });
        };
      });
      release();
      await page.waitForFunction(() => window.test?.stored() === 3);
      const uploads = await page.evaluate(() => window.test.stores.map(({ content }) => ({
        deferred: !Array.isArray(JSON.parse(content)), bytes: new TextEncoder().encode(content).length,
      })));
      assert.deepEqual(uploads.map(upload => upload.deferred), [true, true, false]);
      assert.ok(uploads.every(upload => upload.bytes < 1024 ** 2));
      assert.equal(writes, 1);
      const cached = (await createFiles().project('demo')).cached;
      assert.deepEqual(Object.keys(cached).sort(), Object.keys(texts).sort());
      assert.ok(Object.values(cached).every(entry => entry.symbols.length === 1600));
    } finally {
      release();
      firstReadGate = undefined;
      ctx.fs.writeText = write;
      await page.evaluate(() => window.test?.dispose());
      await page.close();
    }
  });
  await test('重新挂载工作台不读取源码，外部改动只刷新相关符号', async () => {
    await rm(join(root, '.dsh-super-code'), { recursive: true, force: true });
    for (const [path,text] of Object.entries(texts)) await writeFile(join(root,path),text);
    incrementalFiles = files = new WorkbenchFiles(ctx.fs, async () => ({ cwd: root }), watchProject);
    const page=await browser.newPage();
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/?incremental`);
      await page.waitForFunction(() => window.test?.stored() === 1 && !window.test.c.snapshot().indexing);
      reads = [];
      await page.evaluate(async () => {
        const { c } = window.test;
        c.detach();
        await c.attach(document.querySelector('#editor'), document.body);
      });
      await page.waitForFunction(() => window.test.c.snapshot().indexed === 3 && !window.test.c.snapshot().indexing);
      assert.deepEqual(reads, []);
      await writeFile(join(root,'right.ts'),'export function externalEdit() {}');
      await page.waitForFunction(() => window.test.c.index.declarations('right.ts')[0]?.name === 'externalEdit');
      assert.deepEqual(reads, ['right.ts']);
      await rm(join(root,'other.ts'));
      await page.waitForFunction(() => window.test.c.snapshot().indexed === 2 && !window.test.c.index.files.has('other.ts'));
      assert.deepEqual(reads, ['right.ts']);
    } finally {
      await page.evaluate(() => window.test?.dispose());
      await page.close();
      incrementalFiles.dispose();
    }
  });
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})}
