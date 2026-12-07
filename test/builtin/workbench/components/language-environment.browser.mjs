import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { inspectEnvironments } from '../../../../src/workbench/languages/config.ts';
import { languageSources } from '../../../../src/workbench/languages/sources.ts';
import { validationRoot } from '../../../validation-root.ts';
import { build } from 'esbuild';
import { zh } from '../../../../builtin/workbench/locales.js';
import { chromium, webkit } from 'playwright';
const repo=fileURLToPath(new URL('../../../../',import.meta.url)),signal=new AbortController().signal;
await mkdir(validationRoot,{recursive:true});const cwd=await mkdtemp(join(validationRoot,'language-browser-')),ctx=new Context();await ctx.plugin(LocalFileSystem,{cwd});
const root={cwd,policy:{mode:'read-only',workspaceRoot:cwd}};
async function file(path,text){await mkdir(join(cwd,path,'..'),{recursive:true});await writeFile(join(cwd,path),text)}
await file('.vscode/settings.json','{"python.defaultInterpreterPath":"${workspaceFolder}/venv"}');
await file('venv/Lib/demo/__init__.py','from .api import run\n');await file('venv/Lib/demo/api.py','def run(value: int) -> int:\n    """执行示例。"""\n    return value\n');
await file('node_modules/demo/index.d.ts','export {run} from "./api.js";');await file('node_modules/demo/api.d.ts','/** 执行示例。 */\nexport declare function run(value: number): number;');
const source=`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{Settings}from'./builtin/workbench/components/Settings.jsx';import{LibrarySource}from'./builtin/workbench/components/LibrarySource.jsx';import{createEnvironmentPreference}from'./builtin/workbench/environment-preference.js';import{defaults}from'./builtin/workbench/editor/preferences.js';import{SymbolIndex,analyze}from'./builtin/workbench/analysis/index.js';import{externalDefinitions}from'./builtin/workbench/analysis/environment.js';import{zh,en}from'./builtin/workbench/locales.js';import css from'./builtin/workbench/style.css';
const style=document.createElement('style');style.textContent=css;document.head.append(style);const t=k=>zh[k]||k,Button=({children,...p})=><button {...p}>{children}</button>,Select=({choices,onChange,...p})=><select aria-label={p.label} value={p.value} onChange={e=>onChange(e.target.value)}>{choices.map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>;
async function request(path,input){const response=await fetch(path,{method:'POST',body:JSON.stringify(input)});if(!response.ok)throw new Error(await response.text());return response.json()}
const environment=createEnvironmentPreference(localStorage,'/demo/project');let environmentState={preferences:defaults(),environmentPaths:environment.snapshot().paths};environment.subscribe(()=>{environmentState={...environmentState,environmentPaths:environment.snapshot().paths}});const workbench={fonts:async()=>[],models:async()=>[],subscribe:environment.subscribe,snapshot:()=>environmentState,environmentPaths:value=>Promise.resolve(environment.save(value)),environments:()=>request('/environments',environment.snapshot().paths)};
const api={async *languageSources(input){for(const event of await request('/sources',input))yield event}};
function App(){const[prefs,save]=useState(defaults()),[target,setTarget]=useState(null);window.preferences=prefs;window.environment=environment;workbench.settings=value=>{environmentState={...environmentState,preferences:value};save(value)};window.setPalette=(palette,dark)=>{document.body.toggleAttribute('data-ds-dark-theme',dark);save(p=>({...p,palette}))};window.resolve=async(language)=>{const py=language==='python',file=py?'main.py':'main.ts',text=py?'from demo import run\\nrun(42)':'import {run} from "demo";run(42)';const index=new SymbolIndex(analyze,{external:(...args)=>externalDefinitions(api,analyze,environment.snapshot().paths,...args)});await index.change(file,text);const result=await index.resolve(file,'run',text.lastIndexOf('run'),new AbortController().signal);if(result.length!==1)throw new Error('no definition');setTarget(result[0]);return {file:result[0].file,signature:result[0].declaration,projectFiles:index.files.size}};return <main className='sc-workbench' data-palette={prefs.palette} style={{height:'100vh',display:'grid',gridTemplateColumns:'420px minmax(0,1fr)',overflow:'hidden'}}><section><Settings workbench={workbench} preferences={prefs} Button={Button} Select={Select} t={t}/></section>{target&&<LibrarySource target={target} preferences={prefs} t={t}/>}</main>};createRoot(document.getElementById('root')).render(<App/>);`;
const bundle=await build({absWorkingDir:repo,stdin:{contents:source,resolveDir:repo,loader:'jsx'},bundle:true,write:false,format:'esm',loader:{'.css':'text','.woff2':'dataurl'}});
const server=createServer(async(req,res)=>{try{if(req.method==='POST'){let body='';for await(const part of req)body+=part;const input=JSON.parse(body);const value=req.url==='/sources'?await Array.fromAsync(languageSources(ctx.fs,root,input,signal)):await inspectEnvironments(ctx.fs,root,input,signal);res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return}res.setHeader('content-type',req.url==='/app.js'?'text/javascript':'text/html');res.end(req.url==='/app.js'?bundle.outputFiles[0].contents:'<!doctype html><meta charset=utf-8><style>html,body,#root{height:100%;margin:0}</style><div id=root></div><script type=module src=/app.js></script>')}catch(error){res.statusCode=500;res.end(error.message)}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(process.env.SC_TEST_BROWSER==='webkit'?webkit:chromium).launch({ headless: true, executablePath: process.env.SC_TEST_EXECUTABLE || undefined });
try{await test('环境设置和依赖定义通过真实文件系统联调，源码只能阅读',{timeout:60000},async t=>{
 const page=await browser.newPage({viewport:{width:1100,height:700}}),errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('status').getByText(zhFound(),{exact:true}).waitFor();
 await t.test('Python虚拟环境和JS声明均返回真实源码、签名且不污染项目',async()=>{for(const language of ['python','javascript']){const result=await page.evaluate(language=>window.resolve(language),language);assert.equal(result.projectFiles,1);assert.match(result.signature,/value: (?:int|number)/);await page.locator('.sc-wb-library .cm-content').waitFor();assert.equal(await page.locator('.sc-wb-library .cm-content').getAttribute('contenteditable'),'false');const before=await page.locator('.sc-wb-library .cm-content').innerText();await page.locator('.sc-wb-library .cm-content').click();await page.keyboard.type('MUTATION');assert.equal(await page.locator('.sc-wb-library .cm-content').innerText(),before)}});
 await t.test('手动路径优先并自动保存，清空恢复自动识别，缺失环境可见',async()=>{const input=page.getByRole('textbox',{name:'环境或源码路径',exact:true});await input.fill('missing');await input.press('Tab');await page.waitForFunction(()=>window.environment.snapshot().paths.python==='missing');await page.getByRole('status').getByText(zh.environmentMissing,{exact:true}).waitFor();await input.fill('');await input.press('Tab');await page.getByRole('status').getByText(zhFound(),{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.environment.snapshot().paths.python),undefined)});
 await t.test('筛选语言环境并逐项恢复，只清当前语言且保留其他语言路径',async()=>{
  const input=page.getByRole('textbox',{name:'环境或源码路径',exact:true}),language=page.getByRole('combobox',{name:'语言',exact:true});
  await input.fill('python-custom');await input.press('Tab');await page.waitForFunction(()=>window.environment.snapshot().paths.python==='python-custom');
  await language.selectOption('java');await input.fill('java-custom');await input.press('Tab');await page.waitForFunction(()=>window.environment.snapshot().paths.java==='java-custom');
  await page.getByRole('searchbox',{name:'搜索设置',exact:true}).fill('Python');
  assert.equal(await language.inputValue(),'python');assert.equal(await input.inputValue(),'python-custom');
  await page.getByRole('button',{name:'恢复默认：环境或源码路径 · Python',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.environment.snapshot().paths),{java:'java-custom'});
  await page.getByRole('searchbox',{name:'搜索设置',exact:true}).fill('环境');await page.getByRole('checkbox',{name:'只看已修改',exact:true}).check();
  assert.equal(await language.inputValue(),'java');assert.equal(await input.inputValue(),'java-custom');
  await page.getByRole('button',{name:'恢复默认：环境或源码路径 · Java',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.environment.snapshot().paths),{});assert.equal(await page.getByText('没有匹配的设置',{exact:true}).isVisible(),true);
 });
 assert.deepEqual(errors,[]);await page.close();
})}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await ctx.fiber.dispose();await rm(cwd,{recursive:true,force:true})}
function zhFound(){return zh.environmentFound}
