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
import { validationRoot } from '../../../validation-root.ts';

const repo=fileURLToPath(new URL('../../../../',import.meta.url));
await mkdir(validationRoot,{recursive:true});
const root=await mkdtemp(join(validationRoot,'browser-index-')),ctx=new Context();
await ctx.plugin(LocalFileSystem,{cwd:root});
const createFiles=()=>new WorkbenchFiles(ctx.fs,async()=>({cwd:root}));
let files=createFiles(),reads=[];
const texts={'main.ts':"import {run} from './right';\nrun(1);",'right.ts':'/** 计算值。 */\nexport function run(value: number) {return value+1;}', 'other.ts':'export const unrelated = "source-body-private";'};
for(const[path,text]of Object.entries(texts))await writeFile(join(root,path),text);
const fixture=`import{createWorkbench}from'./builtin/workbench/controller.js';import{analyze}from'./builtin/workbench/analysis/index.js';
let calls=0;const reads=[];const api={list:async()=>({entries:[],truncated:false}),fileOperation:async()=>({path:'/demo'}),project:async signal=>(await fetch('/project',{signal})).json(),
read:async(path,signal)=>{reads.push({path,signal});return (await fetch('/read?path='+encodeURIComponent(path),{signal})).json()},
storeIndex:async(entries,signal)=>(await fetch('/store',{method:'POST',body:JSON.stringify(entries),signal})).json()};
const c=createWorkbench(api,k=>k);const original=c.index.analyzer;c.index.analyzer=(...args)=>{calls++;return original(...args)};
window.test={c,reads,calls:()=>calls,ready:c.attach(document.getElementById('editor'),document.body),dispose:()=>c.dispose()};`;
const worker=await build({entryPoints:[join(repo,'builtin/workbench/analysis/worker.js')],bundle:true,write:false,format:'iife',platform:'browser'});
const app=await build({stdin:{contents:fixture,resolveDir:repo,loader:'js'},bundle:true,write:false,format:'esm',platform:'browser',define:{__WORKBENCH_ANALYSIS_WORKER__:JSON.stringify(worker.outputFiles[0].text)}});
let firstReadGate;
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');res.setHeader('content-type','application/json');
    if(url.pathname==='/project')res.end(JSON.stringify(await files.project('demo')));
    else if(url.pathname==='/read'){const path=url.searchParams.get('path');reads.push(path);const gate=firstReadGate;firstReadGate=undefined;if(gate)await gate;res.end(JSON.stringify(await files.read('demo',path)))}
    else if(url.pathname==='/store'){const chunks=[];for await(const chunk of req)chunks.push(chunk);res.end(JSON.stringify(await files.storeIndex('demo',JSON.parse(Buffer.concat(chunks).toString()),new AbortController().signal)))}
    else if(url.pathname==='/app.js'){res.setHeader('content-type','text/javascript');res.end(app.outputFiles[0].contents)}
    else{res.setHeader('content-type','text/html');res.end('<!doctype html><div id="editor" style="height:600px"></div><script type="module" src="/app.js"></script>')}
  }catch(error){res.statusCode=500;res.end(JSON.stringify({error:error.message}))}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(process.env.SC_TEST_BROWSER==='webkit'?webkit:chromium).launch({headless:true});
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
  await test('实际 Worker 和磁盘缓存：冷启跳过解析、增量刷新与按需跳转',async()=>{
    const errors=[];
    async function open(){const page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.test?.c.snapshot().indexed===3&&!window.test.c.snapshot().indexing);return page}
    let page=await open();assert.equal(reads.length,3);assert.equal(await page.evaluate(()=>window.test.calls()),3);
    const cache=join(root,'.dsh-super-code/index/workbench-v1.json'),content=await readFile(cache,'utf8');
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
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})}
