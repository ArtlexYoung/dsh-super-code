import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { buttonContrast } from '../button-contrast.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PresetSettings } from './builtin/settings/presets.js';
import { createBudgetEditors } from './builtin/settings/budgets.js';
import { createConnectionAutosave } from './builtin/settings/connection.js';
import { createSettingsEditors } from './builtin/settings/editors.js';
import { readTurnEdits, turnWriters } from './builtin/sidebar/file-evidence.js';
import { previewProjectRules } from './builtin/sidebar/rule-preview.js';
import { recordAssignments } from './builtin/sidebar/team.js';
import { retryArguments } from './builtin/sidebar/messages.js';
window.checkEvidence = {readTurnEdits, turnWriters, previewProjectRules, recordAssignments, retryArguments};
import { SuperCodeWorkspace } from './builtin/sidebar/workspace.js';
import { AgentDetail, createAgentInspector } from './builtin/sidebar/detail.js';
import { agentDetailAddress } from './builtin/sidebar/address.js';
import { zh, en } from './builtin/ui/locale.js';
import style from './builtin/ui/style.css';
import theme from './builtin/ui/theme.css';
import { FileChanges } from './builtin/workbench/git/Changes.jsx';
import { defaults } from './builtin/workbench/editor/preferences.js';
import { createChanges, reviewCandidates } from './builtin/workbench/git/changes.js';
import { zh as workbenchZh, en as workbenchEn } from './builtin/workbench/locales.js';
import { SelectControl as Select } from './builtin/ui/controls.js';
import workbenchStyle from './builtin/workbench/style.css';
const sheet = document.createElement('style'); sheet.textContent = theme + style + workbenchStyle; document.head.append(sheet);
const ok = value => ({ ok: true, value });
let configuration = { deletionProtection: 'relaxed', oilUiSkill: true, mattpocockSkills: true, pstackSkills: true, openspecSkills: true, budgets: {} };
let revision = 1;
let budgetGate;
window.holdBudget=()=>{let release;budgetGate=new Promise(resolve=>{release=resolve});window.releaseBudget=success=>{budgetGate=null;release(success)}};
let skillState = location.search === '?skillFeedback' ? 'error' : 'ready';
let skillSyncGate, skillDirectoryGate, skillSaveGate;
window.skillSyncCalls = 0;
window.skillDirectoryCalls = 0;
window.holdSkillSync = () => { skillSyncGate = new Promise(resolve => { window.releaseSkillSync = resolve; }); };
window.holdSkillSave = () => {
  skillSaveGate = new Promise(resolve => { window.releaseSkillSave = () => { skillSaveGate = null; resolve(); }; });
};
window.holdSkillDirectory = () => { skillDirectoryGate = new Promise(resolve => { window.releaseSkillDirectory = resolve; }); };
const budgetSnapshot = () => ({ configuration, revision, defaults: {}, writable: true, skills: { canOpen: location.search === '?skillFeedback', state: skillState }, skillPackages: {} });
const budgetApi = createBudgetEditors({ readConfig: async () => ok(budgetSnapshot()), saveConfig: async value => { if (budgetGate && !await budgetGate) return {ok:false}; if (skillSaveGate) await skillSaveGate; configuration = JSON.parse(value); revision++; if (location.search === '?autoSkills') skillState = 'syncing'; return ok({ ok: true, snapshot: budgetSnapshot() }); }, openSkillsDirectory: async () => { window.skillDirectoryCalls++; return ok({ opened: await skillDirectoryGate }); }, syncSkills: async () => { window.skillSyncCalls++; const result = await skillSyncGate; if (result === 'offline') return { ok: false }; skillState = result; return ok(budgetSnapshot()); } });
const connectionSnapshot = { revision:1, writable:true, state:'disabled', configuration:{enabled:false,port:23457,maxConnections:5,allowedDirectories:[],directoriesConfigured:true} };
let connectionGate;
window.holdConnection=()=>{let release;const promise=new Promise(resolve=>{release=resolve});connectionGate=promise;window.releaseConnection=()=>{connectionGate=null;release()}};
window.overviews=0;
const watchSettings = refresh => {window.refreshHome = enabled => {
  connectionSnapshot.configuration.enabled = enabled;
  connectionSnapshot.state = enabled ? 'listening' : 'disabled';
  refresh();
};return ()=>{delete window.refreshHome}};
const connectionApi = { readConfig:async()=>{await connectionGate;return ok(structuredClone(connectionSnapshot))}, overview:async()=>{window.overviews++;return ok({connections:[],sessions:[]})}, directories:async()=>ok({items:[],picker:'unavailable'}), revealToken:async()=>ok({token:''}) };
const connectionSettings = createSettingsEditors(connectionApi, {connection:createConnectionAutosave});
const preferenceListeners = new Set(); let preferenceState = {enabled:true,openFiles:true};
const preference = { subscribe:fn=>{preferenceListeners.add(fn);return()=>preferenceListeners.delete(fn)}, snapshot:()=>preferenceState, save:patch=>{preferenceState={...preferenceState,...patch};for(const fn of preferenceListeners)fn()} };
const workbenchValue = {preference};
const workbenchState = { subscribe:()=>()=>{}, snapshot:()=>workbenchValue };
let installedPreset = location.search !== '?installPreset';
let presetId = 'super-code', presetName = 'Super Code';
let presetVersion = location.search === '?presetUpdate' ? '0.4.3' : '0.4.4';
const presetSnapshot = () => ({ state: installedPreset ? 'installed' : 'missing', id: presetId, name: presetName, pluginVersion: '0.4.4', presetVersion, authorable: true, delivery: 'directory', reinstallable: installedPreset, skillPacks: true });
const presetGates = new Map();
window.presetCalls = [];
window.holdPreset = action => {
  presetGates.set(action, new Promise(resolve => { window.releasePreset = resolve; }));
};
const waitForPreset = async (action, ...args) => {
  window.presetCalls.push([action, ...args]);
  const gate = presetGates.get(action);
  presetGates.delete(action);
  return gate;
};
const writePreset = async (action, id, name, previousId) => {
  const result = await waitForPreset(action, id, name, previousId);
  if (result === 'offline') return { ok: false };
  if (result === 'name-taken') return ok({ ok: false, error: result, status: presetSnapshot() });
  installedPreset = true; presetId = id; presetName = name; presetVersion = '0.4.4';
  return result === 'lost-receipt' ? { ok: false } : ok({ ok: true, status: presetSnapshot() });
};
const api = {
  status: async () => await waitForPreset('status') === 'offline' ? { ok: false } : ok(presetSnapshot()),
  synchronize: async () => await waitForPreset('apply') === 'offline' ? { ok: false } : ok({ changed: false }),
  installPreset: (id, name) => writePreset('install', id, name),
  reinstallPreset: (previousId, id, name) => writePreset('reinstall', id, name, previousId),
};
const strengthConfiguration = { configuration: { defaultStrength: 'balanced', overrides: {} } };
const strengthStore = { subscribe: () => () => {}, getSnapshot: () => strengthConfiguration };
const strengthRows = Array.from({length: 45}, (_, index) => ({id: 'session-' + index, title: '测试对话 ' + index, updatedAt: '2026-12-02T00:00:00Z'}));
const strengthSnapshot = { phase: 'ready', ids: strengthRows.map(row => row.id), byId: Object.fromEntries(strengthRows.map(row => [row.id, row])) };
const strengthSessions = { list: { subscribe: () => () => {}, getSnapshot: () => strengthSnapshot } };
const strengthProps = location.search === '?strengthScroll' ? { strengthStore, strengthSessions } : {};
const workspaceStates = new Map(), treeStates = new Map(), memoryStates = new Map();
const tab = {signal:new AbortController().signal,contentId:'',visible:true};
const state = {current:'demo',byId:{demo:{id:'demo',title:'整理项目设置',projectionValues:{superCodeTasks:{current:{kind:'task',title:'统一侧栏与设置页面',goal:'采用同一套设置行、开关和导航样式',status:'active'}},superCodeFeedback:{result:'设置和侧栏已统一。后续另有两项检查。',todos:[{content:'核对设置与侧栏',status:'completed'},{content:'完成页面适配',status:'in_progress'},{content:'检查实际界面',status:'pending'}],files:[]}}}},subagentsByParent:{demo:{state:'ready',entries:[]}}};
if(location.search==='?tools')state.byId.demo.projectionValues.superCodeFeedback.activities=[{tool:'read',status:'succeeded'},{tool:'edit',status:'failed'},{tool:'bash',status:'running'},{tool:'pwsh',status:'interrupted'}];
if(location.search==='?agents'){state.byId.demo.running=true;state.subagentsByParent.demo.entries=['核对翻译','检查界面','更新文档','验证构建'].map((label,index)=>({id:'worker-'+index,label,activity:'inactive',mode:'continuable'}))}
if (location.search === '?taskRefresh') {
  state.subagentsByParent.demo.entries = [{ id: 'worker', label: '核对结果', activity: 'inactive', mode: 'continuable' }];
  state.byId.demo.projectionValues.superCodeFeedback.history = Array.from({ length: 35 }, (_, index) => ({ seq: index, request: '旧任务 ' + index, todos: [] }));
}
if (location.search === '?taskReconnect') {
  state.subagentsByParent.demo.entries = Array.from({ length: 35 }, (_, index) => ({ id: 'reconnect-worker-' + index, label: '读页 Agent ' + index, mode: 'continuable' }));
  state.byId.demo.projectionValues.superCodeFeedback.history = Array.from({ length: 30 }, (_, index) => ({ seq: index, request: '重连前的历史要求 ' + index, todos: [] }));
}
const taskCalls = [];
const taskGates = new Map();
window.taskRefresh = {
  calls: taskCalls,
  hold(id) {
    const request = new Promise(resolve => taskGates.set(id, resolve));
    return request;
  },
  settle(id, result) { taskGates.get(id)(result); taskGates.delete(id); },
};
async function refreshTask(id) {
  if (location.search !== '?taskRefresh') return;
  taskCalls.push(id);
  if (await window.taskRefresh.hold(id) === 'error') throw Error('Cannot refresh ' + id);
}
const detailStates = new Map();
const record = seq => ({event:{seq,time:seq*1000,type:'tool/call',data:{callId:'action-'+seq,name:'read',arguments:JSON.stringify({path:'src/file-'+seq+'.ts'})}}});
const createInspector = (address, initial) => createAgentInspector((_target, stream) => ({
  open:async()=>stream.publish({type:'replace',entries:location.search === '?failureJump' ? [
    {event:{seq:8,time:8000,type:'tool/result',data:{message:{role:'tool',toolCallId:'lint',isError:true,content:[
      {type:'text',text:'normal output '.repeat(1000)+'\\nFAIL export test\\n    at run (/project/src/export.ts:320:8)\\nFAIL save\\n  src/save.ts:17:4\\nFAIL save\\n  src/save.ts:17:4'}
    ]}}}},
    {event:{seq:9,time:9000,type:'tool/result',data:{message:{role:'tool',toolCallId:'other',isError:true,content:[
      {type:'text',text:'FAIL another test\\n    at run (/other/src/export.ts:11:8)'}
    ]}}}},
  ] : location.search === '?reviewAndRules' ? [
    {event:{seq:90,time:90000,type:'assistant/message',data:{message:{content:[{type:'text',text:'建议补充测试。导出路径有误。'}]}}}}
  ] : location.search === '?fileJump' ? Array.from({length:40}, (_,i)=>record(53+i)) : [record(90),record(92)],hasMore:true,page:{}}),
  dispose:()=>{},
}),address,async request=>{
  window.detailPage = request;
  (window.historyRequests ??= []).push(request.beforeSeq);
  if (window.failHistory) return {ok:false};
  return ok({records:[record(3),record(4)],hasMore:true});
},initial);
function openTask(node, seq) {
  if (['?longChecklist','?fileJump','?reviewAndRules','?failureJump'].includes(location.search)) window.openInspector(agentDetailAddress(node, seq));
  if (window.failTaskOpen) throw Error('Cannot open ' + node.id);
  window.lastAgent = node.id; window.lastSeq = seq;
}
if(location.search==='?largeAgents')state.subagentsByParent.demo.entries=Array.from({length:190},(_,index)=>({id:'worker-'+index,label:'Worker '+index,activity:'running',mode:'continuable'}));
const memories=[{id:'build',topic:'开发',summary:'提交之前先运行类型检查，并保留测试报告方便复查',kind:'constraint'},{id:'layout',topic:'界面',summary:'在窄侧栏里保留完整的操作名称',kind:'experience'}];
let memoryGate;
window.holdMemory=()=>{let release;memoryGate=new Promise(resolve=>{release=resolve});window.releaseMemory=fail=>{memoryGate=null;release(fail)}};
const memoryReadGates = new Map();
window.memoryReads = [];
window.memoryTargets = [];
window.openMemoryFor = (session,id) => {
  tab.navigation={revision:(tab.navigation?.revision||0)+1,params:{memory:'dsh-resource://super-code-memory/'+session+'?topic=开发&id='+id}};
  window.updateDraft(value=>({...value}));
};
window.memorySaves = [];
window.holdMemoryRead = key => {
  let release;
  const waiting = new Promise(resolve => { release = resolve });
  memoryReadGates.set(key, waiting);
  return release;
};
const finishMemoryRead = async key => {
  window.memoryReads.push(key);
  const waiting = memoryReadGates.get(key);
  memoryReadGates.delete(key);
  return waiting;
};
const memoryApi = {
  async list(session, scope) {
    if (await finishMemoryRead('list')) return { ok: false };
    if (location.search === '?reviewAndRules') return ok({items:Array.from({length:4},(_,i)=>({
      id:'old-'+i,topic:'project-rules',kind:'constraint',summary:'原约定'+(i+1),projectRule:true,
    }))});
    if (location.search === '?evidence') return ok({items:[{...memories[0],revision:4},{id:'old1',topic:'project-rules',projectRule:true,summary:'提交前运行类型检查',kind:'constraint'}]});
    if (location.search === '?memoryActivity') return ok({items:memories.filter(item => item.id === (scope === 'project' ? 'build' : 'layout'))});
    return ok({ items: location.search === '?memories' ? memories : [] });
  },
  async read(session, scope, topic, id) {
    window.memoryTargets.push([session,scope,topic,id]);
    if (await finishMemoryRead(id)) return { ok: false };
    if (id==='removed') return ok({kind:'missing'});
    if (location.search === '?evidence' && id === 'old1') return ok({kind:'found',entry:{topic,id,summary:'提交前运行类型检查',detail:'运行 npm run typecheck 后再提交。',revision:2}});
    if (location.search === '?evidence') return ok({kind:'found',entry:{...memories[0],revision:4,detail:window.memoryBody||'通过后再提交。',source:{kind:'user',sessionId:'demo',eventSeq:6},token:'entry-4'}});
    return ok({kind:'found',entry:{detail:'通过后再提交。',source:{kind:'user',sessionId:session},...memories.find(item=>item.id===id),token:'memory-version'}});
  },
  async saveEntry(sessionId,scope,topic,id,value) {
    if (await memoryGate) return {ok:false};
    const entry = {topic,id,...JSON.parse(value),source:{kind:'manual',sessionId}};
    window.memorySaves.push({sessionId,scope,...entry});
    const previous = memories.findIndex(item => item.topic === topic && item.id === id);
    if (previous === -1) memories.push(entry);
    if (previous !== -1) memories[previous] = entry;
    return ok({kind:'saved'});
  },
  async deleteEntry(_session,_scope,_topic,id){if(await memoryGate)return {ok:false};memories.splice(memories.findIndex(item=>item.id===id),1);return ok({kind:'removed'})},
};
if (['?compare','?failureJump','?reviewAndRules'].includes(location.search)) state.byId.demo.cwd = '/project';
if (location.search === '?gitEvents') {
  state.byId.demo.cwd = '/project';
  state.subagentsByParent.demo.entries = [{id:'worker',mode:'continuable',activity:'running'}];
}
let changedFiles = [{path:'src/manual.ts',head:1,worktree:2},{path:'src/agent.ts',head:1,worktree:2}];
window.gitReads = 0;
const changes = createChanges(async input => {
  if (input.action === 'stats') return {kind:'stats',version:'one',stats:input.paths.map(path=>({path,added:2,removed:1}))};
  window.gitReads++;
  return {kind:'state',state:{version:'one',exists:true,changes:changedFiles},sources:[]};
}, error => error.message);
let fileState = {preferences:{...defaults(),palette:'idea-light'},panel:null};
const panelListeners = new Set();
window.diffReads = [];
const fileWorkbench = {changes,subscribe:listener=>{panelListeners.add(listener);return ()=>panelListeners.delete(listener)},snapshot:()=>fileState,
  panel:panel=>{fileState={...fileState,panel};for(const notify of panelListeners) notify()},view:()=>null,
  git:async(input,signal)=>{
    if(input.action!=='diff') return changes.run(input,signal);
    window.diffReads.push(input);
    return {kind:'diff',diff:{path:input.path,lines:[],before:'old',after:'new',version:input.version,side:'total'}};
  }};
function FileButton({title,...props}){return <button {...props} title={title} aria-label={props['aria-label']||title}/>}
let sidebarLanguage='zh';
function Changes({revision,expanded,toggle,visible,compare,onCompared}){return <FileChanges workbench={fileWorkbench} Button={FileButton} Select={Select} t={key=>(sidebarLanguage==='zh'?workbenchZh:workbenchEn)[key]||key} revision={revision} expanded={expanded} toggle={toggle} visible={visible} compare={compare} onCompared={onCompared} standalone/>}
const sidebarWorkbench = {ui:{Changes,openSource:(session,target)=>{window.openedSource={session,target};return true},
  reviewBuffers:(cwd,notify)=>{if(!notify)return window.dirtyPaths||[];notify(window.dirtyPaths||[]);return ()=>{}},
  reviewFiles:async (remote,sessionId,signal,staged)=>{
    if(staged)return {version:window.indexVersion,content:'a.ts + '+window.indexVersion,omitted:[]};
    window.reviewReads=(window.reviewReads||0)+1;
    if(window.failReviewFiles)throw Error('unavailable');
    return reviewCandidates({version:'v',changes:window.reviewChanges||[]},{kind:'git',state:{gitDiff:{path:'mixed.ts',side:'staged',version:'v'}}});
  }}};
const delegationWatchers = new Set();
window.delegationWatched = () => delegationWatchers.size > 0;
let capability = 'disabled';
window.delegationCalls = [];
window.notifyDelegation = value => {
  capability = value;
  for (const refresh of delegationWatchers) refresh();
};
window.reviewActions = [];
const delegationProps = location.search === '?reviewAndRules' ? {
  readDelegation: async () => 'registered',
  review: async (id, action, content) => {
    window.reviewActions.push([id, action, content]);
    if (action === 'inspect') return {state:'ready'};
    if (action === 'start') return window.reviewResponse || {state:'started',childId:'review-1',created:true};
    return {state:'cancelled'};
  },
} : location.search !== '?delegate' ? {} : {
  readDelegation: async id => {
    window.delegationCalls.push(id);
    if (capability === 'lost') throw new Error('Disconnected');
    if (capability === 'late') return new Promise(resolve => { window.finishDelegation = resolve; });
    return capability;
  },
  watchDelegation: refresh => {
    delegationWatchers.add(refresh);
    return () => delegationWatchers.delete(refresh);
  },
};
function App(){const [language,setLanguage]=useState('zh'),[records,setRecords]=useState([]),[available,setAvailable]=useState(true),[tabVisible,setTabVisible]=useState(true);const catalog={...state,byId:{...state.byId,demo:{...state.byId.demo,projectionValues:{...state.byId.demo.projectionValues,superCodeFeedback:{...state.byId.demo.projectionValues.superCodeFeedback,files:records}}}}};const [workerFile,setWorkerFile]=useState(null);
if(workerFile)catalog.byId.worker={id:'worker',projectionValues:{superCodeFeedback:{files:[workerFile]}}};
const [otherFiles, setOtherFiles] = useState([]);
if (otherFiles.length) catalog.byId.other = { id:'other', cwd:'/project-other', projectionValues:{ superCodeFeedback:{ files:otherFiles } } };
window.editElsewhere = (seq, paths) => {
  setOtherFiles(files => [...files, ...paths.map(path => ({ path, seq, operation:'edit', tool:'edit' }))]);
  for (const path of paths) if (path.startsWith('/project/')) changedFiles = [...changedFiles, {path,head:1,worktree:2}];
};
window.editManually = () => { changedFiles = [...changedFiles, {path:'local-' + changedFiles.length + '.ts',head:1,worktree:2}]; };
const [feedbackConnected, setFeedbackConnected] = useState(true);
window.setFeedbackConnected = setFeedbackConnected;
if (!feedbackConnected) delete catalog.byId.demo.projectionValues.superCodeFeedback;
const [address, openInspector] = useState('');
window.openInspector = openInspector;
const [actionStatus, setActionStatus] = useState('running');
const [delegateAttempt, setDelegateAttempt] = useState(null);
window.setDelegateAttempt = setDelegateAttempt;
const [children, setChildren] = useState(null);
window.setAgentCatalog = setChildren;
const [team, setTeam] = useState(null);
window.setTeam = setTeam;
if (team) catalog.byId.demo.projectionValues.agentTeam = team;
if (['?verifyList','?verifyVersions','?failureJump'].includes(location.search)) {
  const lines = location.search === '?verifyVersions' ? ['0.5.6','0.5.7'] : ['1. 核对导出金额','2、更新使用说明'];
  catalog.byId.demo.projectionValues = {superCodeFeedback:{
    latestRequest:lines.join('\\n'),phase:'idle',todos:[],progress:{seq:2},
    files:[{seq:1,path:'old.ts'},{seq:3,path:'export.ts'},{seq:5,path:'guide.md'}],
    activities:[
      {seq:1,tool:'bash',callId:'past',check:'tests',status:'succeeded',exitCode:0},
      {seq:4,checkedAt:6,tool:'bash',callId:'test',check:'tests',status:'succeeded',exitCode:0},
      {seq:7,checkedAt:8,tool:'bash',callId:'lint',check:'lint',status:'failed',description:'private-argument',errorCode:'TIMEOUT'},
      {seq:9,checkedAt:10,tool:'bash',callId:'unknown',check:'build',status:'returned'},
    ],
  }};
}
const [turn, setTurn] = useState(1);
const [draft, setDraft] = useState({phase:'plain',draft:'原有草稿'});
window.setReviewTurn=setTurn;
window.updateDraft=setDraft;
window.readDraft=()=>draft;
if (location.search === '?reviewAndRules') {
  if (window.reviewCwd) catalog.byId.demo.cwd = window.reviewCwd;
  catalog.byId['review-1']={id:'review-1',projectionValues:{superCodeFeedback:{phase:'idle', result:'建议补充测试。导出路径有误。'}}};
  catalog.byId.demo.projectionValues = {
    agentTeam: {enabled:true,tasks:[]},
    superCodeFeedback: {latestRequest:'每次发布前核对兼容版本', phase:'idle', todos:[], progress:{seq:turn},
      files:[{seq:5,path:'src/index.ts',operation:'edit',tool:'edit'}],
      activities:[{seq:2,checkedAt:3,tool:'bash',callId:'c',check:'combined',description:'',status:'succeeded',exitCode:0}]},
  };
}
if (children) catalog.subagentsByParent = {demo: children};
const [memoryTurn, setMemoryTurn] = useState(10);
window.setMemoryTurn = setMemoryTurn;
const [memoryContext, setMemoryContext] = useState('legacy');
window.setMemoryContext = setMemoryContext;
if (location.search === '?evidence') {
  const values = catalog.byId.demo.projectionValues;
  values.superCodeFeedback.progress={seq:5};
  values.superCodeMemoryUsage={rows:[],context:memoryContext === 'legacy' ? {seq:6,rows:[{...memories[0],seq:6,scope:'project',action:'context'}]} : memoryContext};
}
if (location.search === '?memoryActivity') {
  const values = catalog.byId.demo.projectionValues;
  values.superCodeFeedback.progress = {seq: memoryTurn};
  values.superCodeMemoryUsage = { rows: [
    {seq: 2, action:'read', scope:'project', topic:'之前', id:'old', summary:'上一轮的旧记录'},
    {seq: 11, action:'context', scope:'project', topic:'开发', id:'build', summary:'提交之前先运行类型检查'},
    {seq: 14, action:'remember', scope:'global', topic:'界面', id:'layout', summary:'在窄侧栏里保留完整的操作名称'},
  ], omitted:0 };
  const usage = values.superCodeMemoryUsage;
  if (memoryContext === 'carry') usage.context = {seq:11, rows:[usage.rows[1]]};
  if (memoryContext === 'clear') usage.context = {seq:16, rows:[]};
  if (memoryContext === 'unknown') usage.context = null;
  if (memoryContext && typeof memoryContext === 'object') usage.context = memoryContext;
  catalog.byId.outside = { id:'outside', projectionValues:{superCodeMemoryUsage:{ rows:[{seq:20, action:'read', topic:'其他', scope:'project', id:'unknown', summary:'其他项目内容'}] }} };
}
if (['?taskProgress', '?taskChecklist', '?taskTimeline', '?delegate'].includes(location.search)) {
  window.setActionStatus = setActionStatus;
  catalog.byId.demo.running = true;
  const timeline = location.search === '?taskTimeline';
  const checklist = location.search === '?taskChecklist' || timeline;
  if (timeline) catalog.byId.demo.projectionValues.timeline = {activeTreeId:'export',trees:[{
    id:'export', title:'交付导出功能',tasks:[{id:'parent', title:'修改导出', status:'active', updatedAt:4},
      {id:'child',title:'验证结果',parent:'parent',status:'blocked',note:'等待数据',updatedAt:5}]}]};
  delete catalog.byId.demo.projectionValues.superCodeTasks;
  catalog.byId.demo.projectionValues.superCodeFeedback = { phase:'running', files:[],
    request: '先更新安装文档', latestRequest: checklist && !timeline ? '单独修复导出功能。' + '保留这段完整说明。'.repeat(300) : '检查导出规则',
    todos: checklist ? [{content:'核对导出规则',status:'completed'},{content:'修改导出文件',status:'in_progress'}] : [],
    history: checklist ? [{seq:1,request:'先更新安装文档',todos:[{content:'更新安装示例',status:'completed'}]}] : [],
    progress:{seq:2,message:{seq:3,text:'已核对导出规则，正在修改导出文件。'}},
    activities:[{seq:4,callId:'read',tool:'read',description:'src/export.ts',status:'succeeded'},
      {seq:5,callId:'edit',tool:'edit',description:'src/export.ts',status:actionStatus},
      ...(timeline ? [{seq:7,callId:'test',tool:'bash',description:'',status:'nonzero',exitCode:1,check:'tests',counts:{passed:8,failed:2}}] : []),
      ...(location.search === '?delegate' && delegateAttempt ? [{seq:6,callId:'delegate',tool:delegateAttempt.tool || 'subagent',description:'检查导出测试',status:delegateAttempt.status}] : [])] };
}

if (location.search === '?taskNext') {
  catalog.byId.demo.running = true;
  catalog.byId.demo.projectionValues = { superCodeTasks: { current: {kind:'task',id:'task-1',title:'修复导出',goal:'保留编号前导零',status:'active',next:'复查样例文件中的编号 007'},previous:false },
    superCodeFeedback: {phase:'running',latestRequest:'修复导出',todos:[],activities:[],files:[],progress:{seq:2,message:null}} };
}
if (location.search === '?shellStatus') {
  window.setActionStatus = setActionStatus;
  catalog.byId.demo.projectionValues = { superCodeFeedback: { phase:'running', files:[], latestRequest:'验证导出格式',
    progress:{seq:1,message:null}, activities:[
      {seq:2,callId:'test',tool:'bash',description:'运行导出测试',described:true,status:'nonzero',exitCode:127},
      {seq:3,callId:'check',tool:'bash',description:'检查项目环境',described:true,status:'returned'},
      ...['README.md','settings.ts','export.ts'].map((description,i)=>({seq:4+i,callId:'read-'+i,tool:'read',description,status:i===2?actionStatus:'succeeded'})),
      ...(actionStatus==='nonzero'?[{seq:7,callId:'retry',tool:'bash',description:'重新运行',described:true,status:'nonzero',exitCode:2}]:[])
    ] } };
}
if (location.search === '?longReply') {
  catalog.byId.demo.projectionValues = { superCodeFeedback: { phase:'idle', files:[], latestRequest:'检查导出结果',
    result:['已完成导出。', ...Array.from({length:40}, (_,i)=>'已检查第 '+(i+1)+' 个文件。'), '但旧版兼容性验证失败。'].join('\\n') } };
}
if (location.search === '?longChecklist') {
  const node = catalog.byId.demo;
  node.running = true;
  node.title = '主 Agent';
  node.projectionValues = { superCodeFeedback: { phase:'running', progress:{seq:1,message:{seq:2,text:'导出功能已更新，正在核对旧版配置。'}},
    latestRequest:'修复导出并检查兼容性', files:[],
    todos:Array.from({length:20},(_,i)=>({content:i===19?'验证旧版配置':'核对第 '+(i+1)+' 项要求',status:i===19?'in_progress':'completed'})),
    activities:['旧版配置测试','默认导出路径','src/export.ts','src/options.ts','test/export.ts','src/index.ts','docs/guide.md','README.md'].map((description,i)=>({
      seq:i+4,tool:i?'read':'bash',callId:'action-'+(i+4),description,described:true,status:i===0?'running':i===1?'failed':'succeeded'}))
  } };
}
const [patch, setFeedbackPatch] = useState(null);
window.setFeedbackPatch = setFeedbackPatch;
if (patch) Object.assign(catalog.byId.demo.projectionValues.superCodeFeedback, patch);
window.editFile=(child,seq)=>{const path='file-'+seq;changedFiles=[...changedFiles,{path,head:1,worktree:2}];const fact={path,operation:'edit',seq,tool:'edit'};if(child)setWorkerFile(fact);else setRecords([fact])};
const sidebarValue=available?sidebarWorkbench:null;sidebarLanguage=language;window.test={locale:setLanguage,theme:dark=>document.body.toggleAttribute('data-ds-dark-theme',dark),configuration:()=>configuration,preference:()=>preferenceState,active:()=>workspaceStates.get(tab.signal)?.active,files:setRecords,workbench:setAvailable,sidebarVisible:setTabVisible};const t=key=>(language==='zh'?zh:en)[key]||key;
return <main style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 340px',gap:24,padding:24,minHeight:'100vh'}}><div className='settings-host' style={{height:'calc(100vh - 220px)',overflowY:'auto',padding:12,minWidth:0}}><PresetSettings {...strengthProps} workbenchState={workbenchState} api={api} budgetApi={budgetApi} connectionApi={connectionApi} connectionSettings={connectionSettings} watchSettings={watchSettings} t={t}/></div><aside style={{height:760,border:'1px solid var(--sc-line)',minWidth:0}}>{address ? <AgentDetail key={address} workbenchState={{snapshot:()=>sidebarValue}} useInput={select=>select(draft)} inputActions={{setDraft:text=>setDraft({...draft,draft:text})}} useTabInfo={()=>({tab:{...tab,contentId:address}})} useSessions={selector=>selector(catalog)} sessionId='demo' detailStates={detailStates} createInspector={createInspector} t={t}/> : <SuperCodeWorkspace {...delegationProps} useInput={select=>select(draft)} inputActions={{setDraft:text=>setDraft({...draft,draft:text})}} t={t} useTabInfo={()=>({tab:{...tab,visible:tabVisible}})} useSessions={selector=>selector(catalog)} sessionId='demo' workspaceStates={workspaceStates} treeStates={treeStates} memoryStates={memoryStates} api={memoryApi} openDetail={openTask} refresh={refreshTask} watchCatalog={()=>{}} workbenchState={{subscribe:()=>()=>{},snapshot:()=>sidebarValue}} workbenchRemote={{}}/>}</aside></main>}
createRoot(document.getElementById('root')).render(<App/>);
`;
const app = await build({ stdin: { contents: fixture, loader: 'jsx', resolveDir: repo }, bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'text' }, plugins: [{ name: 'host-icons', setup(b) { b.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ }, () => ({ path: 'icons', namespace: 'host-stub' })); b.onLoad({ filter: /.*/, namespace: 'host-stub' }, () => ({ contents: 'module.exports={ CodeBlock: ({ code }) => code, MarkdownText: ({ text }) => text }', loader: 'js' })); } }] });
const server = createServer((req, res) => { res.setHeader('content-type', req.url === '/app.js' ? 'text/javascript' : 'text/html'); res.end(req.url === '/app.js' ? app.outputFiles[0].contents : '<!doctype html><meta charset="utf-8"><style>html,body{margin:0}body{background:#fff}body[data-ds-dark-theme]{background:rgb(20,22,30)}*{box-sizing:border-box}@media(max-width:760px){main{display:block!important;padding:12px!important}main>aside{margin-top:24px}}</style><div id="root"></div><script type="module" src="/app.js"></script>'); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.SC_TEST_EXECUTABLE ? { executablePath: process.env.SC_TEST_EXECUTABLE } : {}) });
const capture = async (page, name, region = page) => { if (process.env.SC_TEST_ARTIFACTS) { await mkdir(process.env.SC_TEST_ARTIFACTS, {recursive:true}); await page.mouse.move(0,0); await region.screenshot({path:join(process.env.SC_TEST_ARTIFACTS,name+'.png'),animations:'disabled'}); } };
try {
  await test('执行记录查找可定位折叠输出和长日志末尾，保留阅读位置且不读取历史', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?failureJump');
      const panel = page.locator('main>aside'), log = panel.locator('.dsh-super-code-detail-log');
      await page.waitForFunction(() => window.openInspector);
      await page.evaluate(() => window.openInspector('dsh-resource://super-agent/demo'));
      await panel.locator('[data-message-seq="9"]').waitFor();
      await log.focus(); await page.keyboard.press('Control+f');
      const search = panel.getByRole('searchbox'), mark = panel.locator('mark');
      await search.fill('fail');
      assert.equal(await panel.locator('[data-message-seq="8"] mark').textContent(), 'FAIL');
      await panel.getByText('1 / 4', { exact: true }).waitFor();
      await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
      assert.equal(await panel.locator('[data-message-seq="8"] mark').textContent(), 'FAIL');
      await search.press('Enter'); await panel.getByText('2 / 4', { exact: true }).waitFor();
      await search.press('Enter'); await panel.getByText('3 / 4', { exact: true }).waitFor();
      await search.press('Enter'); await panel.locator('[data-message-seq="9"] mark').waitFor();
      await search.press('Shift+Enter'); await panel.locator('[data-message-seq="8"] mark').waitFor();
      await search.fill('(/project/src/export.ts:320:8)');
      assert.equal(await mark.textContent(), '(/project/src/export.ts:320:8)');
      assert.equal(await log.locator('details[open]').count(), 0);
      assert.ok(await search.evaluate(node => node === document.activeElement && node.parentElement.scrollWidth <= node.parentElement.clientWidth));
      await search.fill('.*'); await panel.getByText('0 / 0', { exact: true }).waitFor();
      await search.press('Escape'); await search.waitFor({ state: 'detached' });
      await page.goto('http://127.0.0.1:' + server.address().port + '/?fileJump');
      await page.waitForFunction(() => window.openInspector);
      await page.evaluate(() => window.openInspector('dsh-resource://super-agent/demo'));
      await panel.locator('[data-message-seq="92"]').waitFor();
      const top = await log.evaluate(node => node.scrollTop = 310);
      await panel.getByRole('button', { name: '查找执行记录' }).click();
      await search.fill('file-53'); await mark.waitFor();
      assert.ok(await log.evaluate(node => node.scrollTop) < top);
      await page.evaluate(() => window.test.locale('en'));
      await panel.getByText('Loaded records only').waitFor();
      await panel.getByRole('button', { name: 'Close search' }).click();
      await search.waitFor({ state: 'detached' });
      assert.equal(await log.evaluate(node => node.scrollTop), top);
      assert.equal(await page.evaluate(() => window.historyRequests), undefined);
      await panel.getByRole('button', { name: 'Find in execution log' }).click();
      await search.fill('file-4.ts');
      await panel.getByText('Search earlier records').click();
      await panel.getByRole('button', { name: /#4.*file-4/ }).click();
      await log.locator('[data-message-seq="4"] mark').waitFor();
    } finally { await page.close(); }
  });
  await test('失败检查打开结果，长输出提供项目内源码位置，折叠的其他输出不预渲染', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?failureJump');
      const panel = page.locator('main>aside');
      const failed = panel.locator('[data-activity-state=failed]').first();
      await panel.locator('.sc-failure-details summary').first().click();
      await panel.getByText('复制诊断摘要').first().waitFor();
      await failed.click();
      const result = panel.locator('[data-message-seq="8"]');
      await result.getByText('FAIL export test',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.lastSeq),8);
      assert.equal(await result.getByRole('button',{name:'src/save.ts:17'}).count(),1);
      await result.getByText('FAIL export test',{exact:true}).click();
      await result.locator('.sc-failure-location pre').filter({hasText:'at run (/project/src/export.ts:320:8)'}).waitFor();
      await page.evaluate(()=>window.test.workbench(false));
      await result.getByRole('button',{name:'src/export.ts:320'}).waitFor({state:'detached'});
      await page.evaluate(()=>window.test.workbench(true));
      await result.getByRole('button',{name:'src/export.ts:320'}).click();
      assert.deepEqual(await page.evaluate(()=>window.openedSource),{session:'demo',target:{file:'src/export.ts',line:319}});
      const other = panel.locator('[data-message-seq="9"]');
      assert.equal(await other.locator('.dsh-super-code-detail-content').count(),0);
      await other.locator('summary').click();
      await other.locator('.dsh-super-code-detail-content').waitFor();
      assert.equal(await other.locator('.sc-failure-location button').count(),0);
      await page.evaluate(()=>window.openInspector(''));
      await panel.getByText('复制诊断摘要').first().waitFor();
      await page.waitForFunction(()=>document.activeElement.dataset.activityState==='failed');
    } finally { await page.close(); }
  });
  await test('单次引用只追加记忆选段或标题和正文，草稿锁定时可复制，编辑时隐藏入口',async()=>{
    const page=await browser.newPage({viewport:{width:360,height:920}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?evidence');
      const panel=page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      await panel.locator('[data-entry-id=build]').click();
      const quote=panel.getByRole('button',{name:'引用到主对话'});
      const detail=panel.locator('.dsh-super-code-memory-detail');
      const draft=()=>page.evaluate(()=>window.readDraft().draft);
      await quote.click();
      const full='原有草稿\n\n记忆库摘录（仅供参考）\n> 提交之前先运行类型检查，并保留测试报告方便复查\n> 通过后再提交。\n\n';
      assert.equal(await draft(),full);
      await detail.evaluate(node=>window.getSelection().setBaseAndExtent(node.firstChild,0,node.firstChild,3));
      await quote.click();
      const expected=full+'\n\n记忆库摘录（仅供参考）\n> 通过后\n\n';
      assert.equal(await draft(),expected);
      await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}}));
      for (const locked of [{phase:'editing'},{attachmentIds:['image']},{occurrences:[{}]}]) {
        await page.evaluate(locked=>window.updateDraft(prev=>({phase:'plain',draft:prev.draft,...locked})),locked);
        const copy=panel.getByRole('button',{name:'复制记忆'});
        await copy.waitFor();
        assert.equal(await quote.count(),0);
        await detail.evaluate(node=>window.getSelection().setBaseAndExtent(node.firstChild,4,node.firstChild,6));
        await copy.click();
        assert.equal(await page.evaluate(()=>window.copied),'提交');
        assert.equal(await draft(),expected);
      }
      await panel.getByRole('button',{name:'编辑',exact:true}).click();
      assert.equal(await panel.getByRole('button',{name:/复制记忆|引用到主对话/}).count(),0);
      assert.deepEqual(await page.evaluate(()=>[window.memoryReads,window.memorySaves]),[['list','build'],[]]);
    } finally {await page.close()}
  });
  await test('查看其他会话或已经移除的记忆时不向当前会话写入',async()=>{
    const page=await browser.newPage();
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?evidence');
      const panel=page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      await panel.locator('[data-entry-id=build]').click();
      const quote=panel.getByRole('button',{name:'引用到主对话'});
      await quote.waitFor();
      await page.evaluate(()=>window.openMemoryFor('another','build'));
      await panel.getByRole('button',{name:'复制记忆'}).waitFor();
      assert.equal(await quote.count(),0);
      await page.evaluate(()=>window.openMemoryFor('demo','removed'));
      await panel.getByText('这条记忆已删除或更新，请刷新列表。').waitFor();
      assert.equal(await panel.getByRole('button',{name:/复制记忆|引用到主对话/}).count(),0);
      assert.equal(await page.evaluate(()=>window.readDraft().draft),'原有草稿');
    } finally {await page.close()}
  });
  await test('超长记忆保留原草稿，可改为引用英文界面下的选段',async()=>{
    const page=await browser.newPage();
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?evidence');
      await page.evaluate(()=>{window.test.locale('en');window.test.theme(true);window.memoryBody='reference '.repeat(1250)});
      const panel=page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      await panel.locator('[data-entry-id=build]').click();
      const quote=panel.getByRole('button',{name:'Quote in parent chat'});
      await quote.click();
      await panel.getByText('Select a shorter passage to quote.').waitFor();
      assert.equal(await page.evaluate(()=>window.readDraft().draft),'原有草稿');
      await panel.locator('.dsh-super-code-memory-detail').evaluate(node=>window.getSelection().setBaseAndExtent(node.firstChild,0,node.firstChild,9));
      await quote.click();
      assert.equal(await page.evaluate(()=>window.readDraft().draft),'原有草稿\n\nMemory excerpt (for reference)\n> reference\n\n');
    } finally {await page.close()}
  });
  await test('记忆详情查看来源，重复查看同一版本只读一次，提示相似标题并保留草稿', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?evidence');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      for (let i=0; i<2; i++) {
        await panel.locator('[data-entry-id=build]').click();
        await panel.getByText('本轮已带入这条摘要。').waitFor();
        await panel.getByRole('button',{name:'查看来源记录'}).click();
        assert.deepEqual(await page.evaluate(()=>[window.lastAgent,window.lastSeq]),['demo',6]);
        await page.keyboard.press('Escape');
      }
      assert.deepEqual(await page.evaluate(()=>window.memoryReads),['list','build']);
      await panel.getByRole('button',{name:'刷新记忆库'}).click();
      await panel.getByText('记忆已刷新',{exact:true}).waitFor();
      await panel.locator('[data-entry-id=build]').click();
      await panel.getByText('本轮已带入这条摘要。').waitFor();
      await page.evaluate(()=>window.setMemoryContext({seq:8,rows:[{scope:'project',topic:'开发',id:'build',summary:'原来只要求类型检查',action:'context',seq:8}]}));
      await panel.getByText('本轮带入的是修改前的标题「原来只要求类型检查」。',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.memoryReads),['list','build','list','build']);
      await page.keyboard.press('Escape');
      await panel.getByRole('button',{name:'新增记忆',exact:true}).click();
      await panel.getByRole('checkbox',{name:'作为项目约定自动带入'}).check();
      const title = panel.getByRole('textbox',{name:'标题',exact:true});
      await title.fill('提交前运行类型检查。');
      const similar = panel.getByText(/已有相似标题/);
      await similar.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.memoryReads),['list','build','list','build']);
      await page.evaluate(()=>{window.failRule = window.holdMemoryRead('old1')});
      await similar.click();
      await page.evaluate(()=>window.failRule(true));
      await panel.getByRole('button',{name:'重试读取'}).click();
      await panel.getByText('运行 npm run typecheck 后再提交。',{exact:true}).waitFor();
      await similar.click();
      await similar.click();
      await panel.getByText('运行 npm run typecheck 后再提交。',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.memoryReads),['list','build','list','build','old1','old1']);
      assert.equal(await page.evaluate(()=>window.memorySaves.length),0);
      await title.press('Escape');
      assert.equal(await panel.getByRole('button',{name:'取消',exact:true}).evaluate(node=>node===document.activeElement),true);
      assert.equal(await title.inputValue(),'提交前运行类型检查。');
    } finally { await page.close(); }
  });
  await test('文件记录只为项目内的路径打开当前工作区差异，重复渲染不会重复读取', async () => {
    const page = await browser.newPage({ viewport:{width:1180,height:1000} });
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?compare');
      const panel = page.locator('main>aside');
      await page.evaluate(()=>window.test.files(['/project/src/agent.ts','/other/src/agent.ts','../src/agent.ts'].map((path,index)=>({path,operation:'edit',seq:index+2,tool:'edit'}))));
      await panel.getByRole('button',{name:/对话中的文件操作/}).click();
      const compare = panel.getByRole('button',{name:'查看工作区差异'});
      await compare.waitFor();
      assert.equal(await compare.count(),1);
      assert.deepEqual(await page.evaluate(()=>window.diffReads),[]);
      const record = panel.getByRole('button',{name:'查看文件操作记录 /project/src/agent.ts'});
      const source = panel.getByRole('button',{name:/打开改动文件/});
      assert.equal(await source.count(),1);
      await source.click();
      assert.deepEqual(await page.evaluate(()=>window.openedSource),{session:'demo',target:{file:'src/agent.ts',changeSeq:2}});
      assert.equal(await page.evaluate(()=>window.diffReads.length),0);
      await record.focus();
      await page.keyboard.press('Tab');
      assert.equal(await compare.evaluate(node=>node===document.activeElement),true);
      assert.equal(await compare.evaluate(node=>node.offsetTop < node.previousElementSibling.offsetHeight),true);
      const reads = () => page.evaluate(()=>window.gitReads);
      const beforeOpen = await reads();
      await page.keyboard.press('Enter');
      await page.locator('.sc-wb-git-diff header strong[title="src/agent.ts"]').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.diffReads),[{action:'diff',path:'src/agent.ts',side:'total',version:'one'}]);
      // File events schedule a refresh after 500 ms. Opening a comparison already reads that state.
      await page.waitForTimeout(700);
      assert.equal(await reads(),beforeOpen + 1);
      await page.locator('.sc-wb-window-close').click();
      await page.evaluate(()=>window.test.files([{path:'src/clean.ts',operation:'edit',seq:5,tool:'edit'}]));
      await panel.getByRole('button',{name:'查看工作区差异 src/clean.ts'}).click();
      await page.getByRole('dialog',{name:'src/clean.ts'}).getByText('此文件已没有未提交的修改').waitFor();
      assert.equal(await reads(),beforeOpen + 2);
      assert.equal(await page.evaluate(()=>window.diffReads.length),1);
    } finally { await page.close(); }
  });
  await test('无待办时分别关联两条要求，保留检查时序、失败和未知结果', async () => {
    const page = await browser.newPage({viewport:{width:1180,height:1000}});
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?verifyList');
      const panel = page.locator('main>aside');
      await panel.getByText('逐项核对本轮要求 · 2').click();
      const rows = panel.locator('.sc-check-requirements>div');
      await rows.first().waitFor();
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['核对导出金额','更新使用说明']);
      const first = rows.first(), second = rows.last();
      assert.equal(await rows.locator('select').count(), 0);
      await first.getByRole('button', {name:'关联'}).click();
      assert.deepEqual(await first.getByLabel('关联文件').locator('option').allTextContents(), ['未选择','export.ts','guide.md']);
      assert.equal(await first.getByLabel('关联检查').locator('option[value="1"]').count(),0);
      await first.getByLabel('关联文件').selectOption('export.ts');
      await first.getByLabel('关联检查').selectOption('4');
      await second.getByRole('button', {name:'关联'}).click();
      assert.equal(await rows.locator('select').count(), 2);
      await second.getByLabel('关联文件').selectOption('guide.md');
      const check = second.getByLabel('关联检查');
      for (const [value, verdict] of [['4','overlap'],['7','failed'],['9','unknown'],['','unlinked']]) {
        await check.selectOption(value);
        assert.equal(await second.getByRole('status').getAttribute('data-verdict'), verdict);
        assert.equal(await first.getByRole('status').getAttribute('data-verdict'), 'zero');
      }
      const failure = panel.locator('[data-feedback-kind=activity]').filter({hasText:'查看原因'});
      assert.equal(await failure.count(),1);
      await failure.locator('button').first().focus();
      await page.keyboard.press('Tab');
      assert.equal(await failure.locator('summary').evaluate(node=>node===document.activeElement),true);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      const details = failure.locator('details');
      await details.getByRole('button',{name:'复制诊断摘要'}).waitFor();
      assert.match(await details.innerText(), /#7 · bash · 直接调用 · TIMEOUT/);
      assert.doesNotMatch(await details.innerText(), /private-argument/);
      const investigate = details.getByRole('button',{name:'让 AI 排查'});
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,attachmentIds:['keep']})));
      assert.equal(await investigate.isDisabled(),true);
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,attachmentIds:[],occurrences:[{id:'keep'}]})));
      assert.equal(await investigate.isDisabled(),true);
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,occurrences:[],phase:'editing'})));
      assert.equal(await investigate.isDisabled(),true);
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,phase:'plain'})));
      await investigate.click();
      const request = await page.evaluate(()=>window.readDraft().draft);
      assert.match(request,/^原有草稿\n\n请根据这条记录/);
      assert.match(request,/#7 · bash · 直接调用 · TIMEOUT/);
      assert.doesNotMatch(request,/private-argument/);
      const added = details.getByRole('button',{name:'已加入草稿'});
      assert.equal(await added.isDisabled(),true);
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,draft:prev.draft+' 请先给出原因。'})));
      assert.equal(await added.isDisabled(),true);
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,draft:''})));
      assert.equal(await investigate.isEnabled(),true);
      await second.getByText('保留到后续回合').click();
      await page.evaluate(()=>window.setFeedbackPatch({latestRequest:'下一轮',progress:{seq:14},files:[{path:'guide.md',seq:16,operation:'edit',tool:'edit'}]}));
      await panel.locator('.sc-check-requirements summary').click();
      await panel.getByText('#2 · 更新使用说明').waitFor();
      assert.match(await rows.first().innerText(),/guide.md.*需复验/);
      await panel.getByText('取消保留').click();
      await panel.locator('.sc-check-requirements').waitFor({state:'detached'});
      await page.goto('http://127.0.0.1:' + server.address().port + '/?verifyVersions');
      await panel.getByText('检查结果',{exact:true}).waitFor();
      assert.equal(await panel.locator('.sc-check-requirements').count(),0);
      assert.match(await panel.innerText(), /0\.5\.6\s+0\.5\.7/);
    } finally { await page.close(); }
  });
  await test('文件记录优先显示主会话本轮文件，早期及子会话文件可展开',async()=>{
    const page = await browser.newPage({viewport:{width:1180,height:1000}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?verifyList');
      const panel = page.locator('main>aside');
      await page.evaluate(()=>{
        window.setAgentCatalog({state:'ready',entries:[{id:'worker',label:'Worker',activity:'idle',mode:'continuable'}]});
        window.editFile(true,900);
      });
      await panel.getByRole('button',{name:/对话中的文件操作/}).click();
      await panel.getByText('主会话本轮操作过的文件').waitFor();
      const files = panel.locator('[data-feedback-kind=file]');
      assert.equal(await files.count(),2);
      assert.match(await files.first().innerText(),/export.ts/);
      await panel.getByRole('button',{name:/此前或子会话中的其他文件 · 2/}).click();
      await files.filter({hasText:'old.ts'}).waitFor();
      await files.filter({hasText:'file-900'}).waitFor();
      await page.evaluate(()=>window.setFeedbackPatch({progress:null}));
      await panel.getByText('当前会话及子会话中已记录的成功操作。').waitFor();
      assert.equal(await files.count(),4);
    } finally {await page.close()}
  });
  await test('检查预览按执行参数区分重跑，保留异常和检查后的文件改动', async () => {
    const page = await browser.newPage({viewport:{width:1180,height:1000}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?verifyList');
      const panel = page.locator('main>aside');
      const activities = ['tests','lint','lint','lint'].map((check, i) => ({
        check, seq:4+i*3, checkedAt:5+i*3, tool:'bash', callId:'check-'+i,
        status:i ? 'succeeded' : 'nonzero', exitCode:i ? 0 : 1,
      }));
      const change = patch => page.evaluate(value => window.setFeedbackPatch(value), patch);
      const files = [{seq:6,path:'after-test.ts',operation:'edit',tool:'edit'}];
      await panel.getByText('逐项核对本轮要求 · 2').click();
      await change({activities,files});
      const records = panel.locator('[data-feedback-kind=activity]');
      await records.first().getByText(/本次检查后又有改动.*after-test.ts/).waitFor();
      assert.equal(await records.count(),3);
      assert.match(await records.first().innerText(),/1\. 运行测试.*退出码 1/s);
      assert.doesNotMatch(await records.nth(1).innerText(),/本次检查后/);
      await panel.getByRole('button',{name:'关联',exact:true}).first().click();
      const picker = panel.getByLabel('关联检查');
      assert.deepEqual(await picker.locator('option').allTextContents(), [
        '未选择','1. 运行测试 · 退出码 1','4. 代码规范检查 · 退出码 0','3. 代码规范检查 · 退出码 0','2. 代码规范检查 · 退出码 0',
      ]);
      await picker.selectOption('4');
      await records.first().locator('button').first().click();
      assert.equal(await page.evaluate(() => window.lastSeq),5);
      const retry = {...activities[0],seq:16,checkedAt:17,status:'succeeded',exitCode:0,callId:'retry'};
      await change({activities:[...activities,retry],files,omittedActivities:1});
      await records.first().getByText('#16 · 运行测试',{exact:true}).waitFor();
      assert.equal(await picker.inputValue(),'4');
      assert.equal(await picker.locator('option[value="4"]').innerText(),'#4 · 运行测试 · 退出码 1');
      const named = {description:'验证导出',described:true,checkGroup:4};
      await change({activities:[{...activities[0],...named},{...retry,...named}],files:[{...files[0],seq:20}]});
      await records.first().getByText(/建议重新检查/).waitFor();
      await records.last().getByText(/相同命令随后以退出码 0 结束/).waitFor();
      assert.equal(await records.last().locator('[data-activity-state]').getAttribute('data-activity-state'),'history');
      await change({activities:[{...activities[0],...named},{...retry,...named,description:'再次验证导出'}],files});
      await records.first().getByText(/再次验证导出/).waitFor();
      assert.equal(await records.last().locator('[data-activity-state]').getAttribute('data-activity-state'),'history');
      await change({activities:[{...activities[0],...named},{...retry,...named,checkGroup:16}],files});
      await page.waitForFunction(()=>!document.querySelector('[data-activity-state=history]'));
      await records.first().getByText('退出码 1',{exact:true}).waitFor();
      for (const patch of [{checkGroup:undefined},{counts:{failed:1,passed:3}},{counts:{failed:0,passed:0}},{seq:5}]) {
        await change({activities:[{...activities[0],...named},{...retry,...named,...patch}],files});
        assert.equal(await records.locator('[data-activity-state=history]').count(),0);
      }
      const running = activities.slice(1).map(action => ({...action,status:'running',checkedAt:undefined}));
      await change({activities:[activities[0],...running],files});
      await panel.getByRole('button',{name:/其余 1 次检查，含 1 次失败或中断/}).click();
      await records.last().getByText('退出码 1',{exact:true}).waitFor();
      await change({activities:[{...activities[0],...named},{...retry,...named},...running],files});
      await panel.getByRole('button',{name:/其余 2 次检查，其中 1 次为历史异常，相同命令随后以退出码 0 结束/}).waitFor();
      await change({activities:running,files});
      await panel.locator('[data-verdict=missing]').waitFor();
    } finally { await page.close(); }
  });
  await test('只有同一命令串行重跑后才可从诊断打开上次结果，打开失败可重试', async () => {
    const page = await browser.newPage({viewport:{width:360,height:920}});
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?verifyList');
      const panel = page.locator('main>aside'), first = panel.locator('.sc-failure-details').first();
      const previous = first.getByRole('button',{name:/上次结果/});
      const change = patch => page.evaluate(patch => {
        const base = {check:'tests',tool:'bash',checkGroup:4,description:'检查导出',exitCode:1,status:'nonzero'};
        window.setFeedbackPatch({activities:[
          {...base,seq:4,checkedAt:5,callId:'a'}, {...base,seq:6,checkedAt:7,callId:'b',exitCode:2,...patch},
          {...base,seq:9,checkedAt:10,callId:'c',description:'重查导出'},
        ]});
      }, patch);
      await panel.locator('[data-task-feedback]').waitFor();
      await change({});
      await first.locator('summary').click();
      assert.match(await previous.innerText(),/#6.*退出码 2/);
      await page.evaluate(()=>window.failTaskOpen=true);
      await previous.click();
      await first.getByText('无法打开详情，请重试').waitFor();
      await page.evaluate(()=>window.failTaskOpen=false);
      await previous.click();
      assert.deepEqual(await page.evaluate(()=>[window.lastAgent,window.lastSeq]),['demo',7]);
      await change({checkedAt:11});
      await previous.waitFor({state:'detached'});
      await change({checkGroup:6});
      await first.getByRole('button',{name:/上次结果 #4/}).waitFor();
      await change({tool:'pwsh'});
      await previous.waitFor({state:'detached'});
    } finally {await page.close()}
  });
  await test('本轮只展示成功写入，按项目和回合识别两名子智能体，独立记录同名任务', async () => {
    const page = await browser.newPage();
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      const result = await page.evaluate(async () => {
        const {readTurnEdits, turnWriters, recordAssignments, retryArguments, previewProjectRules} = window.checkEvidence;
        const node = (id, cwd, seq, startedAt) => ({id, cwd, projectionValues:{superCodeFeedback:{progress:{seq,startedAt,updatedAt:90}}}});
        const root = node('root','/p',500,60);
        const sources = [node('a','/p',1,70),node('b','/p',1,80),node('old','/p',2,42),node('other','/q',1,70)]
          .map(node=>({node,seq:6}));
        const writers = turnWriters({path:'file.ts',sources},{nodes:new Map([['root',root]]),cwd:'/p',sessionId:'root'});
        const records = [1,3,4,5].map(seq=>({event:{type:'tool/result',seq,data:{
          message:{role:'tool',toolCallId:String(seq),content:[],isError:seq===4},
          meta:{diffs:[{path:seq===5?'/q/file.ts':'/p/file.ts',oldText:'old',newText:'new'}]}}}}));
        const edits = await readTurnEdits(async()=>({ok:true,value:{records,hasMore:false}}),'a','/p','file.ts',3,5,new AbortController().signal);
        const history = new Map();
        recordAssignments(history,[{id:1,subject:'same',ownerId:'a'},{id:2,subject:'same',ownerId:'b'}]);
        recordAssignments(history,[{id:1,subject:'same',ownerId:'b'}]);
        const items = [1,2,3,4,5].map(id=>({id,summary:'item'+id,topic:'project-rules',projectRule:true,paused:id===1}));
        const preview = previewProjectRules(items,{id:1,expected:'original',summary:'item1'});
        return [writers.map(item=>item.node.id),edits.groups,[...history.values()].map(events=>events.map(event=>event.id)),
          retryArguments('FAILED tests/x.py::test_x[foo bar] - failed'),retryArguments('FAIL test/a.test.ts\n  ● special (a+b)'),
          preview.titles,preview.excluded];
      });
      assert.deepEqual(result,[['a','b'],['#3\n- old\n+ new'],[['a','b'],['b']],['pytest','tests/x.py::test_x[foo bar]'],
        ['jest','--runTestsByPath','test/a.test.ts','--testNamePattern','^special \\(a\\+b\\)$'],['item2','item3','item4','item5'],true]);
    } finally { await page.close(); }
  });
  await test('交接保留过期检查提示，复查点击时重新核对未保存范围',async()=>{
    const page=await browser.newPage({viewport:{width:360,height:900}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?reviewAndRules');
      const panel=page.locator('main>aside');
      await panel.getByRole('button',{name:'整理交接'}).click();
      const draft=panel.getByRole('textbox',{name:'整理交接'});
      assert.match(await draft.inputValue(),/检查后文件又有改动/);
      await draft.fill('调整交接');
      await panel.getByRole('button',{name:'关闭',exact:true}).click();
      await panel.locator('[data-workspace-section=tree]').click();
      await panel.getByRole('button',{name:'独立复查',exact:true}).click();
      await page.evaluate(()=>{window.dirtyPaths=['src/index.ts','other.ts']});
      await panel.getByRole('button',{name:'确认并开始复查'}).click();
      const note=panel.getByText(/以下文件还有未保存/);
      assert.doesNotMatch(await note.textContent(),/other.ts/);
      assert.equal(await page.evaluate(()=>window.reviewActions.some(([,a])=>a==='start')),false);
      await panel.getByText('仍按磁盘版本开始复查').click();
      assert.equal(await page.evaluate(()=>window.reviewActions.filter(([,a])=>a==='start').length),1);
    }finally{await page.close()}
  });
  await test('暂存版本变动后必须确认新快照，不发送磁盘草稿',async()=>{
    const page=await browser.newPage({viewport:{width:360,height:900}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?reviewAndRules');
      const panel=page.locator('main>aside');
      await panel.locator('[data-workspace-section=tree]').click();
      await panel.getByRole('button',{name:'独立复查',exact:true}).click();
      await page.evaluate(()=>{window.indexVersion='first'});
      await panel.locator('.sc-independent-review textarea').fill('disk only');
      await panel.getByText('预览暂存差异').click();
      await panel.getByText('a.ts + first').waitFor();
      await page.evaluate(()=>{window.indexVersion='second'});
      await panel.getByText('确认只复查暂存差异').click();
      await panel.getByText('a.ts + second').waitFor();
      assert.equal(await page.evaluate(()=>window.reviewActions.some(([,a])=>a==='staged')),false);
      await panel.getByText('确认只复查暂存差异').click();
      const value=await page.evaluate(()=>window.reviewActions.find(([,a])=>a==='staged')[2]);
      assert.match(value,/second/); assert.doesNotMatch(value,/disk only|first/);
    }finally{await page.close()}
  });
  await test('独立复查按需列出 Git 变更，混合暂存有提示，不覆盖草稿或自动启动', async () => {
    const page = await browser.newPage({viewport:{width:360,height:920}});
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?reviewAndRules');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=tree]').click();
      await panel.getByRole('button',{name:'独立复查',exact:true}).click();
      const scope = panel.getByRole('textbox',{name:'填写复查要求和文件路径'});
      const button = panel.getByText('从 Git 变更添加文件',{exact:true});
      await scope.fill('自定义范围\nsrc/index.ts');
      await page.evaluate(()=>{
        window.failReviewFiles=true;
        const file={head:1,stage:1,worktree:2};
        window.reviewChanges=[{...file,path:'src/index.ts'},{...file,path:'mixed.ts',stage:3},
          {...file,path:'deleted.ts',worktree:0},{...file,path:'conflict.ts',conflict:true},
          ...Array.from({length:14},(_,i)=>({...file,path:'feature '+i+'.ts'}))];
      });
      assert.equal(await page.evaluate(()=>window.reviewReads),undefined);
      await button.click(); await panel.getByText(/读取失败，收起再展开/).waitFor();
      await button.click(); await page.evaluate(()=>window.failReviewFiles=false); await button.click();
      const list = panel.locator('.sc-review-files');
      await list.getByText('含未暂存改动').waitFor();
      assert.match(await list.locator('button').first().innerText(),/mixed.ts/);
      assert.equal(await list.getByRole('button',{name:/src\/index/}).isDisabled(),true);
      assert.doesNotMatch(await list.innerText(),/deleted|conflict/);
      await list.getByRole('button',{name:/mixed.ts/}).click();
      assert.equal(await scope.inputValue(),'自定义范围\nsrc/index.ts\n/project/mixed.ts');
      assert.equal(await list.getByRole('button',{name:/mixed.ts/}).isDisabled(),true);
      assert.match(await list.getByRole('button',{name:/mixed.ts/}).innerText(),/含未暂存改动/);
      await list.getByRole('searchbox').fill('FEATURE 13');
      await list.getByRole('button',{name:/feature 13/}).click();
      assert.equal(await scope.inputValue(),'自定义范围\nsrc/index.ts\n/project/mixed.ts\n/project/feature 13.ts');
      await list.getByRole('searchbox').fill('mixed.ts');
      await page.evaluate(()=>{window.test.theme(true);window.test.locale('en')});
      await list.getByText(/Already listed .*Includes unstaged changes/).waitFor();
      await list.getByRole('searchbox').fill('FEATURE 13');
      await panel.getByRole('textbox',{name:'Review instructions and file paths'}).fill('长'.repeat(1999));
      assert.equal(await list.getByRole('button',{name:/feature 13/}).isDisabled(),true);
      assert.deepEqual(await page.evaluate(()=>window.reviewActions.map(item=>item[1])),['inspect']);
      await panel.getByText('Add files from Git changes').waitFor();
      await list.getByText('Exceeds length limit').waitFor();
    } finally {await page.close()}
  });
  await test('独立复查草稿和 Git 列表对同一项目路径给出一致提示', async () => {
    for (const [cwd, absolute, relative] of [
      ['/project', '/project/src/index.ts', './src/index.ts'],
      ['C:\\Project', 'C:\\Project\\src\\index.ts', '.\\src\\index.ts'],
      ['\\\\host\\repo', '\\\\host\\repo\\src\\index.ts', './src/index.ts'],
    ]) {
      const page = await browser.newPage({viewport:{width:360,height:920}});
      page.setDefaultTimeout(3500);
      try {
        await page.addInitScript(value=>{window.reviewCwd=value},cwd);
        await page.goto('http://127.0.0.1:' + server.address().port + '/?reviewAndRules');
        const panel = page.locator('main>aside');
        await panel.locator('[data-workspace-section=tree]').click();
        const request = '只复查入口\n'+relative;
        await page.evaluate(({absolute,request})=>{
          window.reviewChanges=[{path:'src/index.ts',head:1,stage:1,worktree:2}];
          window.setFeedbackPatch({latestRequest:request,files:[{seq:5,path:absolute,tool:'edit',operation:'edit'}]});
        },{absolute,request});
        await panel.getByRole('button',{name:'独立复查',exact:true}).click();
        const scope = panel.getByRole('textbox',{name:'填写复查要求和文件路径'});
        assert.equal(await scope.inputValue(),request);
        await panel.getByText('从 Git 变更添加文件',{exact:true}).click();
        const file = panel.locator('.sc-review-files button');
        assert.ok(await file.isDisabled());
        const missing = panel.getByText(/还有 .* 个文件未列出/);
        for (const other of ['other/index.ts','/project2/src/index.ts','请检查 src/index.ts',...(cwd==='/project'?['SRC/index.ts']:[])]) {
          await scope.fill(other);
          assert.equal(await missing.count(),1);
          assert.ok(await file.isEnabled());
        }
        await file.click();
        assert.equal(await missing.count(),0);
        assert.ok(await file.isDisabled());
        await scope.fill(cwd==='/project'?'src/index.ts':absolute.toUpperCase());
        assert.equal(await missing.count(),0);
        assert.ok(await file.isDisabled());
        assert.deepEqual(await page.evaluate(()=>window.reviewActions.map(item=>item[1])),['inspect']);
      } finally {await page.close()}
    }
  });
  await test('独立复查保留完整要求和最近路径，手动清空后不覆盖，超长内容必须先缩短', async () => {
    const page = await browser.newPage({viewport:{width:1180,height:920}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?reviewAndRules');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=tree]').click();
      const toggle = panel.getByRole('button',{name:'独立复查',exact:true});
      const scope = panel.getByRole('textbox',{name:'填写复查要求和文件路径'});
      const start = panel.getByRole('button',{name:'确认并开始复查'});
      const change = (paths, latestRequest) => page.evaluate(({paths,latestRequest}) => {
        window.setFeedbackPatch({files:paths.map((path,i)=>({seq:i+5,path,tool:'edit',operation:'edit'})),
          ...(latestRequest ? { latestRequest } : {})});
      }, {paths,latestRequest});
      await toggle.click();
      await scope.waitFor();
      const paths = Array.from({length:55},(_,i)=>'src/very-long-module-path-for-this-test/file-'+i+'.ts');
      await change(paths);
      const hint = panel.getByText(/还有 .* 个文件未列出/);
      await hint.waitFor();
      const [request,...included] = (await scope.inputValue()).split('\n');
      assert.equal(request,'每次发布前核对兼容版本');
      assert.ok(included.length > 0 && included.length < paths.length);
      assert.deepEqual(included,paths.slice(-included.length).reverse());
      assert.ok((await scope.inputValue()).length <= 2000);
      assert.match(await hint.innerText(),new RegExp('还有 '+(paths.length-included.length)+' 个文件'));
      const edited = (await scope.inputValue()).replace('每次', '本次');
      await scope.fill(edited);
      await hint.click();
      await panel.getByText(paths[0], {exact:true}).waitFor();
      await scope.fill(edited.replace(included[0], paths[0]));
      await panel.getByText(paths[0], {exact:true}).waitFor({state:'detached'});
      await panel.getByText(included[0], {exact:true}).waitFor();
      await scope.fill('');
      await change([...paths,'new.ts']);
      await panel.getByText(/编辑后新增了 1 个改动文件/).waitFor();
      assert.equal(await scope.inputValue(),'');
      assert.ok(await start.isDisabled());
      await scope.fill('本次只检查入口');
      await panel.getByText(/编辑后新增了 1 个改动文件/).waitFor();
      await scope.fill('本次只检查入口\nnew.ts');
      assert.equal(await panel.getByText(/编辑后新增了/).count(),0);
      const exact = '中'.repeat(1994)+'🙂';
      await change(['long.ts','a.ts','短文件'],exact);
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await page.waitForFunction(() => document.querySelector('.sc-independent-review textarea')?.value.length === 2000);
      assert.equal(await scope.inputValue(),exact+'\n短文件');
      assert.ok(await start.isEnabled());
      const long = '核'.repeat(1999)+'🙂请核对末尾';
      await change([],long);
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await panel.getByText(/请将复查范围缩短到 2000/).waitFor();
      assert.equal(await scope.inputValue(),long);
      assert.ok(await start.isDisabled());
      await scope.fill('核对🙂');
      assert.ok(await start.isEnabled());
      assert.ok(await page.evaluate(()=>window.reviewActions.every(([,action])=>action==='inspect')));
    } finally { await page.close(); }
  });
  await test('从任务查看复验提示，确认后独立复查，保存项目约定前预览被替换的标题', async () => {
    const page = await browser.newPage({ viewport:{width:1180,height:920}, reducedMotion:'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?reviewAndRules');
      const panel = page.locator('main>aside');
      await panel.getByText(/本次检查后又有改动/).first().waitFor();
      await panel.locator('.dsh-super-code-feedback-activity').filter({hasText:'综合检查'}).first().waitFor();
      assert.equal(await panel.locator('.sc-check-requirements').count(),0);
      await panel.locator('[data-workspace-section=tree]').click();
      await panel.getByRole('button',{name:'独立复查',exact:true}).click();
      const scope = panel.getByRole('textbox',{name:'填写复查要求和文件路径'});
      assert.equal(await scope.inputValue(),'每次发布前核对兼容版本\nsrc/index.ts');
      assert.equal(await page.evaluate(() => window.reviewActions.length), 1);
      const revisit = async () => {
        await panel.locator('[data-workspace-section=tasks]').click();
        await panel.locator('[data-workspace-section=tree]').click();
        await panel.getByRole('button',{name:'独立复查',exact:true}).click();
        await scope.waitFor();
      };
      await scope.fill('');
      await revisit();
      assert.equal(await scope.inputValue(),'');
      await scope.fill('只读检查 src/index.ts');
      await revisit();
      assert.equal(await scope.inputValue(),'只读检查 src/index.ts');
      assert.ok(await page.evaluate(()=>window.reviewActions.every(([,action])=>action==='inspect')));
      await panel.getByRole('button',{name:'确认并开始复查'}).click();
      await panel.getByRole('button',{name:'停止此次复查'}).click();
      assert.deepEqual(await page.evaluate(() => window.reviewActions.filter(([,action])=>action!=='inspect')), [
        ['demo','start','只读检查 src/index.ts'],['demo','cancel','review-1'],
      ]);
      await page.evaluate(()=>window.setFeedbackPatch({files:[{seq:30,path:'/project/src/index.ts',operation:'edit',tool:'edit'}]}));
      assert.equal(await panel.locator('.sc-review-stale').count(),0);
      await panel.locator('[data-workspace-section=memory]').click();
      await panel.getByRole('button',{name:'记为项目约定'}).click();
      await panel.getByText(/原约定1.*不再自动带入/).waitFor();
      const editor = panel.locator('form');
      assert.equal(await editor.getByRole('textbox').count(),1);
      await editor.locator('textarea').fill('每次发布前核对兼容版本' + '🙂'.repeat(29));
      const title = editor.locator('input:not([type=checkbox])');
      assert.equal(Array.from(await title.inputValue()).length,30);
      await title.fill('自定义约定');
      await editor.locator('textarea').fill('新的内容');
      assert.equal(await title.inputValue(),'自定义约定');
      assert.equal(await page.evaluate(() => window.memorySaves.length),0);
      await panel.locator('form button[type=submit]').click();
      assert.equal(await page.evaluate(() => window.memorySaves[0].topic),'project-rules');
    } finally { await page.close(); }
  });
  await test('复查只提示开始后改动的已列出文件，可跨回合查看差异，启动失败不丢失旧结果',async()=>{
    const page=await browser.newPage({viewport:{width:360,height:920}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?reviewAndRules');
      const panel=page.locator('main>aside');
      const review=panel.locator('.sc-independent-review');
      const toggle=review.getByRole('button',{name:'独立复查',exact:true});
      await panel.locator('[data-workspace-section=tree]').click();
      await toggle.click();
      await review.locator('textarea').fill('参考 manual.ts 和 src/manual.ts\nsrc/index.ts\n./src/agent.ts');
      await review.getByText('确认并开始复查').click();
      await page.evaluate(()=>window.setAgentCatalog({state:'ready',entries:[{id:'review-1',label:'Review',activity:'inactive',mode:'continuable'}]}));
      await review.getByText('查看复查记录').waitFor();
      await toggle.click(); await toggle.click();
      await review.getByText('查看复查结果').waitFor();
      assert.equal(await review.locator('.sc-review-stale').count(),0);
      await page.evaluate(()=>{
        window.setReviewTurn(8);
        window.setFeedbackPatch({files:['src/index.ts','src/manual.ts','/project/src/agent.ts','other/src/agent.ts'].map((path,i)=>({
          path,seq:i===0?5:10+i,tool:'edit',operation:'edit'}))});
      });
      await toggle.click();
      await review.locator('textarea').fill('更换范围\nsrc/manual.ts');
      await page.evaluate(()=>window.reviewResponse={state:'failed'});
      await review.getByText('确认并开始复查').click();
      await review.getByText('查看复查结果').waitFor();
      const notice=review.locator('.sc-review-stale');
      await notice.getByText('复查开始后又修改了 1 个文件').click();
      assert.doesNotMatch(await notice.innerText(),/index|manual|other/);
      assert.deepEqual(await page.evaluate(()=>window.diffReads),[]);
      await notice.getByRole('button',{name:'查看工作区差异 src/agent.ts'}).click();
      await page.locator('.sc-wb-git-diff header strong[title="src/agent.ts"]').waitFor();
      assert.equal(await page.evaluate(()=>window.diffReads.length),1);
      await page.locator('.sc-wb-window-close').click();
      await panel.locator('[data-workspace-section=tree]').click();
      await toggle.click();
      await notice.waitFor();
      await page.evaluate(()=>window.reviewResponse={state:'started',childId:'another-review'});
      await review.getByText('确认并开始复查').click();
      await review.getByText('停止此次复查').waitFor();
      assert.equal(await notice.count(),0);
    } finally {await page.close()}
  });
  await test('复查按回合保留草稿，按子会话定位结果，只向原主对话追加所选内容',async()=>{
    const page=await browser.newPage({viewport:{width:1180,height:920}});
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?reviewAndRules');
      const panel=page.locator('main>aside');
      await panel.locator('[data-workspace-section=tree]').click();
      const toggle=panel.getByRole('button',{name:'独立复查',exact:true});
      await toggle.click();
      const scope=panel.getByRole('textbox',{name:'填写复查要求和文件路径'});
      await scope.fill('不要带到下一轮');
      await page.evaluate(()=>window.setReviewTurn(8));
      await panel.locator('.sc-independent-review button[aria-expanded=false]').waitFor();
      await toggle.click();
      assert.equal(await scope.inputValue(),'每次发布前核对兼容版本');
      await panel.getByRole('button',{name:'确认并开始复查'}).click();
      await page.evaluate(()=>window.setAgentCatalog({state:'ready',entries:['unrelated','review-1'].map(id=>({id,label:'Review',activity:'inactive',mode:'continuable'}))}));
      await panel.getByRole('button',{name:'查看复查记录'}).waitFor();
      await toggle.click();
      await toggle.click();
      await panel.getByRole('button',{name:'查看复查结果'}).click();
      assert.equal(await page.evaluate(()=>window.lastAgent),'review-1');
      const quote=panel.getByRole('button',{name:'引用到主对话'});
      await quote.waitFor();
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,phase:'editing'})));
      await panel.locator('button.sc-wb-reply-action:disabled').waitFor();
      await page.evaluate(()=>window.updateDraft(prev=>({...prev,phase:'plain'})));
      await panel.locator('.dsh-super-code-detail-content').first().evaluate(node=>{
        const text=node.querySelector('p')?.firstChild||node.firstChild;
        const selection=window.getSelection();
        selection.setBaseAndExtent(text,0,text,7);
      });
      await quote.click();
      await panel.getByText(/已加入主对话草稿/).waitFor();
      assert.equal(await page.evaluate(()=>window.readDraft().draft),'原有草稿\n\n子 Agent 回复 [review-1 #90]\n> 建议补充测试。\n\n');
      await page.evaluate(()=>window.getSelection().removeAllRanges());
      await quote.click();
      assert.match(await page.evaluate(()=>window.readDraft().draft),/导出路径有误。/);
      await page.evaluate(()=>window.openInspector('dsh-resource://super-agent/review-1?parent=other&mode=continuable'));
      await panel.locator('[data-agent-detail=review-1]').waitFor();
      await quote.waitFor({state:'detached'});
    } finally {await page.close()}
  });
  await test('首页关闭 MCP 时不查询概览，收到其他窗口的配置变化后恢复刷新',async()=>{
    const page=await browser.newPage();
    try {
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.waitForFunction(()=>typeof window.refreshHome==='function');
      await page.waitForTimeout(2150);
      assert.equal(await page.evaluate(()=>window.overviews),0);
      await page.evaluate(()=>window.refreshHome(true));
      await page.waitForFunction(()=>window.overviews>0);
      await page.evaluate(()=>window.refreshHome(false));
      const count=await page.evaluate(()=>window.overviews);
      await page.waitForTimeout(2150);
      assert.equal(await page.evaluate(()=>window.overviews),count);
    } finally {await page.close()}
  });
  await test('首页直接更新旧预设，确认前不写入，取消后回到更新按钮', async () => {
    const page = await browser.newPage({viewport: {width: 1360, height: 1000}});
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?presetUpdate');
      const update = page.getByRole('button', {name: '更新预设', exact: true});
      await update.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.match(await page.locator('#super-code-panel-home').textContent(), /旧预设和其中的自定义内容会自动备份/);
      assert.equal(await page.locator('#super-code-tab-home').getAttribute('aria-current'), 'location');
      assert.equal(await page.evaluate(() => window.presetCalls.some(([action]) => action === 'reinstall')), false);
      await page.keyboard.press('Escape');
      assert.equal(await update.evaluate(node => node === document.activeElement), true);
      await update.click();
      await page.evaluate(() => window.holdPreset('reinstall'));
      await dialog.getByRole('button', {name: '确认重装'}).click();
      assert.deepEqual((await page.evaluate(() => window.presetCalls)).at(-1), ['reinstall', 'super-code', 'Super Code', 'super-code']);
      await page.evaluate(() => window.releasePreset('name-taken'));
      await page.locator('#super-code-panel-home [role=alert]').waitFor();
      assert.equal(await page.locator('#super-code-tab-home').getAttribute('aria-current'), 'location');
    } finally { await page.close(); }
  });
  await test('自然滚过吸顶边界时强度设置不移动，按对话设置独立滚动', async () => {
    const page = await browser.newPage({viewport: {width: 1360, height: 1000}});
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?strengthScroll');
      const preset = page.locator('#super-code-panel-preset');
      const list = preset.getByRole('list', {name: '按对话设置'});
      await list.waitFor({state:'attached'});
      const body = page.locator('.dsh-super-code-settings-body');
      const measure = () => body.evaluate(node => {
        const card = node.querySelector('#super-code-panel-preset');
        const top = node.getBoundingClientRect().top;
        return {scroll:node.scrollTop, start:card.offsetTop, heading:card.firstElementChild.getBoundingClientRect().top - top,
          content:card.querySelector('#super-code-strength').getBoundingClientRect().top - top};
      });
      await body.evaluate(node => { node.scrollTop = node.querySelector('#super-code-panel-preset').offsetTop - 32; });
      await page.locator('#super-code-tab-home[aria-current=location]').waitFor();
      const before = await measure();
      const box = await body.boundingBox();
      await page.mouse.move(box.x + 4, box.y + 140);
      await page.mouse.wheel(0, 64);
      await page.locator('#super-code-tab-preset[aria-current=location]').waitFor();
      const after = await measure();
      assert.equal(after.start, before.start);
      assert.ok(Math.abs(after.heading) <= 1);
      assert.ok(Math.abs(before.content - after.content - 64) <= 1);
      assert.notEqual(await page.locator('#super-code-strength-overview input[type=radio]').first().getAttribute('name'),
        await preset.locator('input[type=radio]').first().getAttribute('name'));
      await list.scrollIntoViewIfNeeded();
      const bounds = await list.boundingBox();
      assert.ok(bounds.height <= 280);
      await list.hover();
      const outerScroll = await body.evaluate(node => node.scrollTop);
      await page.mouse.wheel(0, 140);
      await page.waitForFunction(() => document.querySelector('.dsh-super-code-strength-rows').scrollTop > 0);
      assert.equal(await body.evaluate(node => node.scrollTop), outerScroll);
      await list.focus();
      await page.keyboard.press('End');
      await page.waitForFunction(() => {
        const node = document.querySelector('.dsh-super-code-strength-rows');
        return node.scrollHeight > node.clientHeight && Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) <= 1;
      });
      await page.mouse.wheel(0, 140);
      await page.waitForFunction(previous => document.querySelector('.dsh-super-code-settings-body').scrollTop > previous, outerScroll);
      await capture(page, '设置-预设强度-独立滚动', preset);
    } finally { await page.close(); }
  });
  await test('设置主按钮在明暗主题和鼠标悬停时保留文字对比度', async () => {
    const page = await browser.newPage({viewport:{width:1500,height:980}});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.locator('.dsh-super-code-primary-button').first().waitFor();
      await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'});
      for (const language of ['zh','en']) {
        await page.evaluate(value=>window.test.locale(value),language);
        for (const dark of [false,true]) {
          await page.evaluate(value=>window.test.theme(value),dark);
          const buttons=page.locator('.dsh-super-code-settings .dsh-super-code-primary-button:visible:enabled');
          assert.ok(await buttons.count()>0);
          for (let index=0;index<await buttons.count();index++) {
            const button=buttons.nth(index);
            for (const hover of [false,true]) {
              if(hover) await button.hover(); else await page.mouse.move(0,0);
              const value=await button.evaluate(buttonContrast);
              for(const text of value.text) assert.ok(text.ratio>=4.5,JSON.stringify({language,dark,hover,...text}));
            }
          }
        }
      }
    } finally { await page.close(); }
  });
  await test('任务页只显示非零工具计数，仍保留正在运行的工具',async()=>{
    const page=await browser.newPage();
    try{
      await page.goto('http://127.0.0.1:'+server.address().port+'/?tools');
      const tools=page.getByRole('list',{name:'工具调用汇总'});
      await page.getByRole('button',{name:'工具调用汇总'}).click();
      for (const label of ['read · 成功 1 次', 'edit · 失败 1 次', 'bash · 进行中', 'pwsh · 中断 1 次']) {
        const item = tools.getByRole('listitem', {name:label, exact:true});
        await item.waitFor({ timeout:2500 });
        assert.equal((await item.innerText()).replace(/\s+/g,' '), label.replace(' · ', ' '));
      }
      await capture(page,'任务-工具调用',tools);
      assert.equal(await page.locator('.sc-failure-details').count(),2);
      await page.getByText('查看原因', {exact:true}).first().click();
      await page.getByRole('button', {name:'复制诊断摘要'}).waitFor();
    }finally{await page.close()}
  });
  await test('重新读取连接时显示状态，减少动态效果仍可辨认',async()=>{
    const page=await browser.newPage({reducedMotion:'reduce'});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.locator('#super-code-tab-connection').click();
      const connection=page.locator('.dsh-super-code-connection');
      await connection.getByRole('status').filter({hasText:'连接已关闭'}).waitFor();
      const reload=connection.getByRole('button',{name:'重新读取',exact:true});
      await page.evaluate(()=>window.holdConnection());
      try {
        await reload.click();
        const pending=connection.getByRole('status').filter({hasText:'正在读取连接设置…'});
        await pending.waitFor();
        assert.equal(await reload.isDisabled(),true);
        assert.equal(await pending.locator('.sc-action-wait').evaluate(node=>getComputedStyle(node,'::before').animationName),'none');
      } finally {await page.evaluate(()=>window.releaseConnection())}
      await connection.getByRole('status').filter({hasText:'连接已关闭'}).waitFor();
      assert.equal(await reload.isEnabled(),true);
    } finally {await page.close()}
  });
  await test('恢复设置显示等待，失败后原地重试，成功后显示结果', async () => {
    const page = await browser.newPage();
    try {
      await page.goto('http://127.0.0.1:' + server.address().port);
      await page.locator('#super-code-tab-protection').click();
      const protection = page.locator('[data-section=protection]');
      const reset = protection.getByRole('button', { name: '恢复默认', exact: true });
      await reset.click();
      await protection.getByText('清除这里的所有覆盖？', { exact: true }).waitFor();
      await page.evaluate(() => window.holdBudget());
      await reset.click();
      const waiting = protection.getByRole('button', { name: '正在恢复默认设置…', exact: true });
      await waiting.waitFor();
      assert.equal(await waiting.isDisabled(), true);
      await page.evaluate(() => window.releaseBudget(false));
      await protection.getByRole('alert').filter({ hasText: '保存失败' }).waitFor();
      await protection.getByText('清除这里的所有覆盖？', { exact: true }).waitFor();
      await reset.click();
      await protection.getByRole('status').filter({ hasText: '已恢复默认' }).waitFor();
    } finally { await page.close(); }
  });
  await test('预设状态刷新就地显示进度和失败，期间保留原版本信息与焦点', async () => {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(2300);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port);
      const home = page.locator('#super-code-panel-home');
      const refresh = home.getByRole('button', { name: '刷新状态', exact: true });
      await refresh.waitFor();
      await home.getByText('super-code', { exact: true }).waitFor();
      await page.evaluate(() => window.holdPreset('status'));
      await refresh.press('Enter');
      const waiting = home.getByRole('status').filter({ hasText: '正在刷新预设状态…' });
      await waiting.waitFor();
      assert.equal(await refresh.evaluate(node => node === document.activeElement), true);
      assert.equal(await refresh.evaluate(node => node.getAttribute('aria-busy')), 'true');
      assert.equal(await refresh.locator('svg').evaluate(node => getComputedStyle(node).animationName), 'none');
      assert.equal(await home.getByText('super-code', { exact: true }).isVisible(), true);
      await refresh.press('Enter');
      assert.equal(await page.evaluate(() => window.presetCalls.filter(([action]) => action === 'status').length), 2);
      await page.evaluate(() => window.releasePreset('offline'));
      await home.getByRole('alert').filter({ hasText: '暂时无法读取预设状态' }).waitFor();
      assert.equal(await refresh.evaluate(node => node === document.activeElement), true);
      await refresh.press('Enter');
      await home.getByRole('status').filter({ hasText: '预设状态已刷新' }).waitFor();
      assert.equal(await home.getByRole('alert').count(), 0);
    } finally { await page.close(); }
  });
  await test('安装预设在原位显示进度，保留表单，应用失败后只重试应用', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(2300);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?installPreset');
      await page.locator('#super-code-tab-preset').click();
      const preset = page.locator('#super-code-panel-preset');
      const id = preset.locator('#super-code-preset-name');
      const name = preset.locator('#super-code-display-name');
      const install = preset.getByRole('button', { name: '安装用户预设', exact: true });
      await id.fill('review-preset');
      await name.fill('代码验收');
      await page.evaluate(() => window.holdPreset('install'));
      await install.press('Enter');
      const waiting = preset.getByRole('button', { name: '正在安装预设…', exact: true });
      await waiting.waitFor();
      assert.equal(await waiting.evaluate(node => node === document.activeElement), true);
      await waiting.press('Enter');
      assert.equal(await page.evaluate(() => window.presetCalls.filter(([action]) => action === 'install').length), 1);
      await page.evaluate(() => window.releasePreset('name-taken'));
      await preset.getByRole('alert').filter({ hasText: '该标识符已被占用' }).waitFor();
      assert.equal(await id.inputValue(), 'review-preset');
      assert.equal(await name.inputValue(), '代码验收');
      await id.fill('review-preset-2');
      await page.evaluate(() => window.holdPreset('apply'));
      await install.press('Enter');
      await preset.getByRole('button', { name: '正在应用预设…', exact: true }).waitFor();
      await page.evaluate(() => window.releasePreset('offline'));
      await preset.getByRole('alert').filter({ hasText: '预设已写入，暂时无法应用' }).waitFor();
      const apply = preset.getByRole('button', { name: '继续应用预设', exact: true });
      assert.equal(await apply.evaluate(node => node === document.activeElement), true);
      await page.evaluate(() => window.holdPreset('apply'));
      await apply.press('Enter');
      await preset.getByRole('button', { name: '正在应用预设…', exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.presetCalls.map(([action]) => action)), ['status', 'apply', 'install', 'install', 'apply', 'apply']);
      await Promise.all([page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() }), page.evaluate(() => window.releasePreset('ready')).catch(() => {})]);
    } finally { await page.close(); }
  });
  await test('重新安装预设只提交一次，回执丢失后从原位检查结果', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(2300);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port);
      await page.locator('#super-code-tab-preset').click();
      const preset = page.locator('#super-code-panel-preset');
      const reinstall = preset.getByRole('button', { name: '重新安装预设', exact: true });
      await reinstall.press('Enter');
      const confirm = page.getByRole('dialog').locator('.dsh-super-code-primary-button');
      await page.evaluate(() => window.holdPreset('reinstall'));
      await confirm.press('Enter');
      const waiting = preset.getByRole('button', { name: '正在重新安装预设…', exact: true });
      await waiting.waitFor();
      assert.equal(await waiting.evaluate(node => node === document.activeElement), true);
      await page.evaluate(() => window.releasePreset('lost-receipt'));
      await preset.getByRole('alert').filter({ hasText: '没收到写入结果' }).waitFor();
      await preset.getByRole('button', { name: '检查预设状态', exact: true }).press('Enter');
      await preset.getByRole('status').filter({ hasText: '已重新读取预设状态' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.presetCalls.map(([action]) => action)), ['status', 'apply', 'reinstall', 'status', 'apply']);
    } finally { await page.close(); }
  });
  await test('窗口模式的额外预留空间可以保存为零、修改和清空', async () => {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await page.locator('#super-code-tab-context').click();
      await page.locator('.dsh-super-code-section-more summary').click();
      const input = page.getByRole('spinbutton', { name: '额外预留空间（Token）' });
      await input.fill('0');
      await input.blur();
      await page.waitForFunction(() => window.test.configuration().budgets?.headroomTokens === 0);
      await input.fill('32768');
      await input.blur();
      await page.waitForFunction(() => window.test.configuration().budgets?.headroomTokens === 32768);
      await page.evaluate(() => window.test.locale('en'));
      const translated = page.getByRole('spinbutton', { name: 'Extra headroom (tokens)' });
      assert.equal(await translated.inputValue(), '32768');
      await translated.fill('');
      await translated.blur();
      await page.waitForFunction(() => window.test.configuration().budgets?.headroomTokens === undefined);
    } finally { await page.close(); }
  });
  await test('工作流开关先响应，保存后显示自动同步结果，旧结果不会覆盖新选项', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(2200);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?autoSkills');
      await page.locator('#super-code-tab-skills').click();
      const skills = page.locator('#super-code-panel-skills');
      const matt = skills.getByRole('switch', { name: 'Matt Pocock Skills' });
      const pstack = skills.getByRole('switch', { name: 'PStack' });
      const waiting = skills.getByRole('status').filter({ hasText: '正在同步已保存的 Skill…' });
      await skills.locator('#super-code-skill-mattpocockSkills:enabled:checked').waitFor();
      await page.evaluate(() => { window.holdSkillSave(); window.holdSkillSync(); window.releaseFirstSkillSync = window.releaseSkillSync; });
      await matt.press('Space');
      await skills.locator('#super-code-skill-mattpocockSkills:not(:checked)').waitFor();
      await skills.getByRole('status').filter({ hasText: '正在保存 Skill 设置…' }).waitFor();
      await page.evaluate(() => window.releaseSkillSave());
      await waiting.waitFor();
      await page.waitForFunction(() => window.skillSyncCalls === 1);
      assert.equal(await waiting.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
      assert.equal(await pstack.isEnabled(), true);
      await page.evaluate(() => window.holdSkillSync());
      await pstack.press('Space');
      await skills.locator('#super-code-skill-pstackSkills:not(:checked)').waitFor();
      await page.waitForFunction(() => window.skillSyncCalls === 2);
      await waiting.waitFor();
      await page.evaluate(async () => {
        window.releaseFirstSkillSync('error');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.equal(await waiting.isVisible(), true);
      assert.equal(await skills.getByText('部分 Skill 未能同步', { exact: false }).count(), 0);
      await page.evaluate(() => window.releaseSkillSync('ready'));
      await skills.getByRole('status').filter({ hasText: 'Skill 已同步' }).waitFor();
      assert.equal(await pstack.evaluate(node => document.activeElement === node), true);
      assert.deepEqual(await page.evaluate(() => [window.test.configuration().mattpocockSkills, window.test.configuration().pstackSkills]), [false, false]);
      await page.evaluate(() => window.holdSkillSync());
      await matt.press('Space');
      await page.waitForFunction(() => window.skillSyncCalls === 3);
      await page.evaluate(() => window.releaseSkillSync('error'));
      await skills.getByRole('button', { name: '重试同步', exact: true }).waitFor();
      assert.equal(await matt.isChecked(), true);
    } finally { await page.close(); }
  });
  await test('预设 Skill 重试显示进度，区分连接与同步失败，并保留焦点', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(2400);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?skillFeedback');
      await page.locator('#super-code-tab-skills').click();
      const skills = page.locator('#super-code-panel-skills');
      const retry = skills.getByRole('button', { name: '重试同步', exact: true });
      const waiting = skills.getByRole('button', { name: '正在同步 Skill…', exact: true });
      for (const [result, message] of [['offline', '无法连接 DSH，请重试同步。'], ['error', '部分 Skill 未能同步'], ['ready', 'Skill 已同步']]) {
        await page.evaluate(() => window.holdSkillSync());
        const calls = await page.evaluate(() => window.skillSyncCalls);
        await retry.focus();
        await page.keyboard.press('Enter');
        await waiting.waitFor();
        assert.equal(await waiting.evaluate(node => node === document.activeElement), true);
        assert.equal(await waiting.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => window.skillSyncCalls), calls + 1);
        if (result === 'ready') {
          await page.locator('#super-code-tab-protection').click();
          await page.locator('#super-code-tab-skills').click();
          await waiting.waitFor();
          await waiting.focus();
        }
        await page.evaluate(value => window.releaseSkillSync(value), result);
        const feedback = skills.getByText(message, { exact: result !== 'error' });
        await feedback.waitFor();
        assert.equal(await (result === 'ready' ? feedback : retry).evaluate(node => node === document.activeElement), true);
        assert.equal(await skills.getByText('无法打开 Skill 目录', { exact: false }).count(), 0);
      }
    } finally { await page.close(); }
  });
  await test('打开 Skill 目录显示等待、失败和成功，并保留键盘焦点', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'no-preference' });
    page.setDefaultTimeout(2400);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?skillFeedback');
      await page.locator('#super-code-tab-skills').click();
      const skills = page.locator('#super-code-panel-skills');
      for (const [opened, label] of [[false, '打开 Skill 目录'], [true, '重试打开目录']]) {
        const button = skills.getByRole('button', { name: label, exact: true });
        await page.evaluate(() => window.holdSkillDirectory());
        await button.focus();
        await page.keyboard.press('Enter');
        const waiting = skills.getByRole('button', { name: '正在打开 Skill 目录…', exact: true });
        await waiting.waitFor();
        assert.equal(await waiting.evaluate(node => node === document.activeElement), true);
        assert.equal(await waiting.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'sc-action-spin');
        await page.evaluate(value => window.releaseSkillDirectory(value), opened);
        await skills.getByText(opened ? '已打开 Skill 目录' : '无法打开 Skill 目录，请确认 DSH 所在设备支持文件管理器。', { exact: true }).waitFor();
      }
      assert.equal(await page.evaluate(() => window.skillDirectoryCalls), 2);
    } finally { await page.close(); }
  });
  await test('任务刷新等待所有请求完成，只重试失败的 Agent', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(2400);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskRefresh');
      const sidebar = page.locator('main>aside');
      const refresh = sidebar.getByRole('button', { name: '刷新任务状态', exact: true });
      const waiting = sidebar.getByRole('status').filter({ hasText: '正在刷新任务状态' });
      await refresh.press('Enter');
      await waiting.waitFor();
      assert.equal(await waiting.locator('.sc-action-wait').evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
      await page.evaluate(() => window.taskRefresh.settle('demo', 'error'));
      await waiting.waitFor();
      assert.equal(await refresh.getAttribute('aria-busy'), 'true');
      assert.equal(await refresh.evaluate(node => node === document.activeElement), true);
      await sidebar.locator('[data-workspace-section=memory]').click();
      await sidebar.locator('[data-workspace-section=tasks]').click();
      await waiting.waitFor();
      await page.evaluate(() => window.taskRefresh.settle('worker', 'ok'));
      await sidebar.getByRole('alert').filter({ hasText: '1 个 Agent 的任务状态未能刷新' }).waitFor();
      await sidebar.getByText('统一侧栏与设置页面', { exact: true }).waitFor();
      const retry = sidebar.getByRole('button', { name: '重试刷新任务', exact: true });
      await retry.press('Enter');
      await waiting.waitFor();
      await page.evaluate(() => window.taskRefresh.settle('demo', 'ok'));
      await sidebar.getByRole('status').filter({ hasText: '任务状态已刷新' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.taskRefresh.calls), ['demo', 'worker', 'demo']);
      assert.equal(await refresh.evaluate(node => node === document.activeElement), true);
    } finally { await page.close(); }
  });
  await test('右侧面板在没有待办时逐项显示本轮进度，并实时更新动作状态', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 } });
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskProgress');
      const panel = page.locator('[data-task-feedback]');
      await panel.getByText('已核对导出规则，正在修改导出文件。', { exact: false }).waitFor();
      await panel.getByRole('heading', { name: '本轮操作步骤' }).waitFor();
      const actions = panel.locator('[data-feedback-kind=activity]');
      await actions.nth(1).getByRole('img', { name: '执行成功' }).waitFor();
      await actions.nth(0).getByRole('img', { name: '执行中' }).waitFor();
      assert.equal(await actions.count(), 2);
      assert.match(await actions.nth(0).textContent(), /2\. 编辑文件.*src\/export\.ts/);
      assert.equal(await panel.locator('progress').count(), 0);
      assert.equal(await panel.locator('[data-feedback-kind=step]').count(), 0);
      await page.evaluate(() => window.setActionStatus('failed'));
      await actions.nth(0).getByRole('img', { name: '执行失败' }).waitFor();
      assert.equal(await actions.nth(0).locator('[data-activity-state]').getAttribute('data-activity-state'), 'failed');
      await page.evaluate(()=>window.setFeedbackPatch({phase:'idle',result:'已准备好导出。',files:[{seq:6,path:'src/export.ts',operation:'edit',tool:'edit'}]}));
      await panel.getByText('已准备好导出。',{exact:false}).waitFor();
      const order = await panel.locator('[data-feedback-kind]').evaluateAll(rows=>rows.map(row=>row.dataset.feedbackKind));
      assert.ok(order.indexOf('files') > order.indexOf('result') && order.indexOf('files') < order.indexOf('activity'));
    } finally { await page.close(); }
  });
  await test('时间线展示父子任务和受阻原因，测试计数独立显示，不重复展示待办', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 } });
    page.setDefaultTimeout(4000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskTimeline');
      const panel = page.locator('[data-task-feedback]');
      await panel.getByRole('heading', { name: '任务时间线 · 交付导出功能' }).waitFor();
      await panel.getByText('修改导出 › 验证结果').waitFor();
      await panel.getByText('受阻 · 等待数据').waitFor();
      await panel.getByRole('heading', { name: '检查结果' }).waitFor();
      await panel.getByText('通过 8，失败或出错 2', { exact: false }).last().waitFor();
      assert.equal(await panel.locator('[data-feedback-kind=step]').count(), 0);
      assert.equal(await panel.locator('progress').count(), 0);
    } finally { await page.close(); }
  });
  await test('文件定位失败时保留目标供重试，返回最新后不重复翻页，找不到时提示用户', async () => {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3000);
    try {
      const url = 'http://127.0.0.1:' + server.address().port + '/?fileJump';
      await page.goto(url);
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-task-feedback]').waitFor();
      await page.evaluate(() => { window.editFile(false, 4); window.failHistory = true; });
      await sidebar.getByRole('button', {name:/对话中的文件操作/}).click();
      await sidebar.getByRole('button', {name:'查看文件操作记录 file-4'}).click();
      const retry = sidebar.getByRole('button', {name:'重试读取更早记录'});
      await retry.waitFor();
      assert.ok(await retry.evaluate(node => node.getBoundingClientRect().bottom <= node.parentElement.getBoundingClientRect().bottom));
      await page.evaluate(() => { window.failHistory = false; });
      await retry.click();
      await sidebar.locator('[data-message-seq="4"]:focus details[open]').waitFor();
      await sidebar.getByRole('button', {name:'回到最新'}).click();
      await sidebar.locator('[data-message-seq="92"]').waitFor();
      assert.deepEqual(await page.evaluate(() => window.historyRequests), [5,5]);
      await page.reload();
      await sidebar.locator('[data-task-feedback]').waitFor();
      await page.evaluate(() => window.openInspector('dsh-resource://super-agent/demo?seq=77'));
      await sidebar.locator('[data-message-seq="77"]:focus details[open]').waitFor();
      assert.equal(await page.evaluate(() => window.historyRequests), undefined);
      await page.evaluate(() => window.openInspector('dsh-resource://super-agent/demo?seq=97'));
      const missing = sidebar.getByText('当前记录中找不到这次操作。');
      await missing.waitFor();
      assert.ok(await missing.evaluate(node => node.getBoundingClientRect().top >= node.parentElement.getBoundingClientRect().top));
      assert.equal(await page.evaluate(() => window.historyRequests), undefined);
    } finally { await page.close(); }
  });
  await test('长回复默认同时显示开头和结尾，键盘展开后能读到中间段落并收起', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?longReply');
      const panel = page.locator('[data-task-feedback]'), result = panel.locator('[data-feedback-kind=result]');
      await panel.getByRole('button', { name: '展开回复' }).waitFor();
      assert.match(await result.innerText(), /已完成导出。.*但旧版兼容性验证失败。/);
      assert.doesNotMatch(await result.innerText(), /已检查第 21 个文件/);
      await panel.getByRole('button', { name: '展开回复' }).press('Enter');
      await panel.getByRole('button', { name: '收起回复' }).waitFor();
      assert.match(await result.innerText(), /已检查第 21 个文件/);
      await panel.getByRole('button', { name: '收起回复' }).press('Space');
      await panel.getByRole('button', { name: '展开回复' }).waitFor();
      assert.doesNotMatch(await result.innerText(), /已检查第 21 个文件/);
    } finally { await page.close(); }
  });
  await test('长清单保留当前动作和步骤，键盘可展开，打开早期动作时直接定位到所属记录', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?longChecklist');
      const panel = page.locator('main>aside');
      const active = panel.locator('button[data-activity-state=running]');
      await active.getByText(/旧版配置测试/).waitFor();
      const more = panel.getByRole('button', { name: '其余 19 个步骤' });
      await more.waitFor();
      assert.equal(await panel.locator('[data-feedback-kind=step]').count(),1);
      assert.ok(await panel.evaluate(element => {
        const scroll = element.querySelector('.dsh-super-code-feedback-scroll').getBoundingClientRect();
        return ['[data-activity-state=running]','[data-step-state=in_progress]'].every(selector => {
          const box = element.querySelector(selector).getBoundingClientRect();
          return box.top >= scroll.top && box.bottom <= scroll.bottom;
        });
      }));
      await capture(page, '长任务-正在执行', panel);
      await more.press('Enter');
      await panel.getByText('核对第 1 项要求',{exact:true}).waitFor();
      await panel.getByRole('button', { name: '收起清单' }).press('Space');
      await more.waitFor();
      await panel.locator('[data-activity-state=failed]').getByText(/默认导出路径/).waitFor();
      const reads = panel.locator('button[data-activity-group=read]');
      assert.match(await reads.innerText(), /读取文件 · 6 次/);
      await reads.press('Enter');
      await panel.locator('[data-activity-state=succeeded]').getByText(/README.md/).waitFor();
      await reads.press('Space');
      assert.equal(await reads.getAttribute('aria-expanded'), 'false');
      await page.evaluate(()=>{ window.test.locale('en'); window.test.theme(true); });
      await panel.getByRole('button', {name:'Tool call summary'}).press('Enter');
      const counts = panel.getByRole('listitem', {name:'read · 6 succeeded · 1 failed'});
      assert.match(await counts.innerText(), /6 succeeded\s+1 failed/);
      await capture(page, '长任务-早期失败-en', panel);
      await panel.evaluate(node => { node.style.width = '240px'; });
      await page.waitForFunction(() => document.querySelector('main>aside').offsetWidth === 240);
      assert.ok(await panel.evaluate(node => [...node.querySelectorAll('[data-feedback-kind=activity], .dsh-super-code-feedback-tools')]
        .every(row => row.scrollWidth <= row.clientWidth + 1)));
      await capture(page, '长任务-窄栏-en', panel);
      await active.press('Enter');
      await panel.locator('[data-message-seq="4"]:focus details[open]').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.detailPage), {address:{kind:'session',sessionId:'demo'},throughSeq:92,beforeSeq:5,maxMessages:40});
      await panel.getByText(/src\/file-4\.ts/).waitFor();
    } finally { await page.close(); }
  });
  await test('命令退出码和未知结果分别显示，读取操作归组时保留键盘焦点', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?shellStatus');
      const panel = page.locator('[data-task-feedback]');
      await panel.getByRole('img', { name: '退出码 127' }).waitFor();
      await panel.getByRole('img', { name: '已返回' }).waitFor();
      await panel.getByRole('button', {name:'工具调用汇总'}).click();
      const summary = panel.getByRole('listitem', { name: /bash/ });
      assert.doesNotMatch(await summary.getAttribute('aria-label'), /成功|失败/);
      await panel.locator('[data-activity-state=running]').focus();
      await page.evaluate(() => window.setActionStatus('succeeded'));
      const group = panel.locator('[data-activity-group=read]');
      await panel.locator('[data-activity-group=read]:focus').waitFor();
      await capture(page, '任务-退出码与合并读取', page.locator('main>aside'));
      await page.evaluate(() => { window.test.locale('en'); window.test.theme(true); });
      await panel.getByRole('img', { name: 'Exit code 127' }).waitFor();
      await panel.getByRole('img', { name: 'Returned' }).waitFor();
      await panel.evaluate(node => { node.style.zoom = '2'; });
      await group.press('Enter');
      await panel.locator('[data-activity-state=succeeded]').last().waitFor();
      await page.waitForFunction(() => {
        const rows = [...document.querySelectorAll('[data-task-feedback] [data-activity-state=succeeded]')];
        return rows.length === 3 && rows.slice(1).every((row, i) => {
          const gap = row.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom;
          return gap >= -2 && gap < 32;
        });
      });
      await group.press('Space');
      await panel.evaluate(node => { node.style.zoom = ''; });
      await page.locator('main>aside [data-workspace-section=tree]').click();
      await page.evaluate(() => window.setActionStatus('nonzero'));
      await page.locator('.dsh-super-code-single-action').getByText('Exit code 2').waitFor();
    } finally { await page.close(); }
  });
  await test('窄栏长要求保留两行标题，进度、清单和最新动作同时可见，展开状态随标签保存', async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3200);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskChecklist');
      const panel = page.locator('[data-task-feedback]');
      const latest = panel.getByRole('button', { name: '本轮要求', exact: true });
      await latest.waitFor();
      assert.equal(await panel.locator('[data-feedback-kind=request]').count(), 0);
      for (const language of ['zh', 'en']) {
        await page.evaluate(value => { window.test.locale(value); window.test.theme(value === 'en'); }, language);
        await panel.getByRole('heading', { name: language === 'zh' ? '最近执行' : 'Recent actions' }).waitFor();
        const layout = await panel.evaluate(node => {
          const viewport = node.querySelector('.dsh-super-code-feedback-scroll');
          const title = node.querySelector('h3');
          const visible = [...node.querySelectorAll('[data-feedback-kind]')].filter(row => row.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom);
          return { height: title.getBoundingClientRect().height, title: title.textContent.slice(0,8), kinds: visible.map(row => row.dataset.feedbackKind), overflow: viewport.scrollWidth - viewport.clientWidth };
        });
        assert.equal(layout.height, 40);
        assert.equal(layout.title, '单独修复导出功能');
        assert.ok(layout.overflow <= 1);
        assert.deepEqual(layout.kinds.slice(0, 6), ['task', 'progress', 'step', 'step', 'activity-heading', 'activity']);
        await capture(page, '任务-长要求-' + language, page.locator('main>aside'));
      }
      await page.evaluate(() => window.test.locale('zh'));
      await latest.press('Enter');
      assert.equal(await latest.getAttribute('aria-expanded'), 'true');
      const request = panel.locator('[data-feedback-kind=request]');
      assert.equal(await request.textContent(), '单独修复导出功能。' + '保留这段完整说明。'.repeat(300));
      await page.locator('[data-workspace-section=memory]').click();
      await page.locator('[data-workspace-section=tasks]').click();
      assert.equal(await latest.getAttribute('aria-expanded'), 'true');
      await latest.press('Space');
      await latest.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.textContent), '查看执行记录');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await panel.getByText('更新安装示例', { exact: true }).waitFor();
      assert.equal(await panel.locator('progress').getAttribute('max'), '2');
    } finally { await page.close(); }
  });
  await test('重连暂时缺少历史要求时，任务列表保留阅读位置', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(2400);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskReconnect');
      const viewport = page.locator('.dsh-super-code-feedback-scroll');
      const list = viewport.locator('[data-feedback-total]');
      const readPosition = () => viewport.evaluate(node => {
        const top = node.getBoundingClientRect().top + 4;
        const first = [...node.querySelectorAll('[data-feedback-key]')].find(row => row.getBoundingClientRect().bottom > top);
        return { key: first.dataset.feedbackKey, offset: first.getBoundingClientRect().top - top };
      });
      const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await viewport.getByRole('button', { name: '此前要求', exact: true }).press('Enter');
      await viewport.locator('[data-feedback-kind=request]').first().waitFor();
      const total = Number(await list.getAttribute('data-feedback-total'));
      await viewport.evaluate(node => { node.scrollTop = 650; });
      await settle();
      const before = await readPosition();
      assert.match(before.key, /"history"/);
      await page.evaluate(() => window.setFeedbackConnected(false));
      await page.waitForFunction(count => Number(document.querySelector('[data-feedback-total]').dataset.feedbackTotal) < count, total);
      await settle();
      assert.match((await readPosition()).key, /reconnect-worker-/);
      await page.evaluate(() => window.setFeedbackConnected(true));
      await page.waitForFunction(count => Number(document.querySelector('[data-feedback-total]').dataset.feedbackTotal) === count, total);
      await settle();
      const after = await readPosition();
      assert.equal(after.key, before.key);
      assert.ok(Math.abs(after.offset - before.offset) <= 2, JSON.stringify({ before, after }));
    } finally { await page.close(); }
  });
  await test('任务执行记录打开失败时在原行显示重试', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(2400);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskRefresh');
      const row = page.locator('[data-feedback-agent=demo][data-feedback-kind=open]');
      const openLog = row.getByRole('button', { name: '查看执行记录', exact: true });
      await openLog.waitFor();
      assert.ok(await openLog.evaluate(button => {
        const viewport = button.closest('.dsh-super-code-feedback-scroll');
        return viewport.scrollTop === 0 && button.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom;
      }));
      await page.evaluate(() => { window.failTaskOpen = true; });
      await openLog.press('Enter');
      await row.getByRole('alert').filter({ hasText: '执行记录未能打开' }).waitFor();
      const retry = row.getByRole('button', { name: '重试打开执行记录', exact: true });
      assert.equal(await retry.evaluate(node => node === document.activeElement), true);
      await page.evaluate(() => { window.failTaskOpen = false; });
      await retry.press('Enter');
      assert.equal(await page.evaluate(() => window.lastAgent), 'demo');
      assert.equal(await row.getByRole('alert').count(), 0);
      await page.evaluate(() => { window.editFile(false, 1); window.failTaskOpen = true; });
      await page.locator('.dsh-super-code-feedback-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
      await page.getByRole('button', {name:/对话中的文件操作/}).click();
      const fileRow = page.locator('[data-feedback-kind=file]');
      await fileRow.getByRole('button', { name: '查看文件操作记录 file-1', exact: true }).press('Enter');
      await fileRow.getByRole('alert').waitFor();
      await page.evaluate(() => { window.failTaskOpen = false; });
      await fileRow.getByRole('button', { name: '重试打开执行记录 file-1', exact: true }).press('Enter');
      assert.equal(await fileRow.getByRole('alert').count(), 0);
    } finally { await page.close(); }
  });
  await test('主任务和子 Agent 编辑文件后，折叠栏自动更新项目文件数',async()=>{
    const page=await browser.newPage();
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?gitEvents');
      for(const count of [2,3,4]) {
        if(count>2)await page.evaluate(count=>window.editFile(count===4,count),count);
        await page.waitForFunction(count=>document.querySelector('.sc-wb-changes[data-open="false"] .sc-wb-section small')?.textContent===String(count),count);
      }
    } finally {await page.close()}
  });
  await test('折叠的修改文件栏只响应本项目改动，聚焦和展开时仍读取手工修改', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?gitEvents');
      const changes = page.locator('.sc-wb-changes .sc-wb-section');
      await changes.getByText('2', { exact:true }).waitFor();
      const reads = () => page.evaluate(() => window.gitReads);
      const initial = await reads();
      assert.equal(await page.locator('.sc-wb-changes .sc-wb-changes-tools').count(), 0);
      await page.evaluate(() => window.editElsewhere(3, ['/project-other/a.ts']));
      // Let the actual Git store's 500 ms invalidation window expire.
      await page.waitForTimeout(700);
      assert.equal(await reads(), initial);
      await page.evaluate(() => window.editElsewhere(4, ['/project/other.ts', '/project-other/b.ts']));
      await changes.getByText('3', { exact:true }).waitFor();
      await page.evaluate(() => window.editElsewhere(5, ['/project-other/c.ts']));
      await page.waitForTimeout(700);
      assert.equal(await reads(), initial + 1);
      await page.evaluate(() => { window.editManually(); window.dispatchEvent(new Event('focus')); });
      await changes.getByText('4', { exact:true }).waitFor();
      await page.evaluate(() => window.editManually());
      await changes.click();
      await changes.getByText('5', { exact:true }).waitFor();
      assert.equal(await reads(), initial + 3);
      await page.evaluate(() => window.test.sidebarVisible(false));
      await page.evaluate(() => { window.editFile(false, 8); window.dispatchEvent(new Event('focus')); });
      await page.waitForTimeout(700);
      assert.equal(await reads(), initial + 3);
      await page.evaluate(() => window.test.sidebarVisible(true));
      await changes.getByText('6', { exact:true }).waitFor();
    } finally { await page.close(); }
  });
  await test('单人协作显示当前动作，实际委派后自动切换为关系图，加载失败时不推断未委派', async () => {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskProgress');
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=tree]').click();
      const single = sidebar.locator('.dsh-super-code-single-agent');
      await single.getByText('已核对导出规则，正在修改导出文件。').waitFor();
      assert.match(await single.innerText(), /编辑文件.*src\/export.ts/);
      const delegation = single.getByText('当前对话还没有子 Agent。', { exact: false });
      assert.equal(await delegation.isVisible(), false);
      await single.locator('summary').click();
      await single.getByText('当前对话还没有子 Agent。', { exact: false }).waitFor();
      await capture(page, '协作执行-单人', sidebar);
      await page.evaluate(() => { window.failTaskOpen = true; });
      const open = single.getByRole('button', { name:'查看执行记录' });
      await open.press('Enter');
      await single.getByRole('alert').waitFor();
      await page.evaluate(() => { window.failTaskOpen = false; });
      await open.press('Enter');
      assert.equal(await page.evaluate(() => window.lastAgent), 'demo');
      await page.evaluate(() => window.setAgentCatalog({ state:'ready', entries:[{ id:'worker', label:'检查导出', activity:'running', mode:'continuable' }] }));
      await sidebar.locator('[data-agent-id=worker]').waitFor();
      await sidebar.locator('[data-agent-id=demo] .sc-agent-activity').getByText('src/export.ts').waitFor();
      assert.equal(await single.count(), 0);
      await page.evaluate(() => window.setAgentCatalog({ state:'error', entries:[] }));
      await sidebar.getByRole('alert').waitFor();
      assert.equal(await single.count(), 0);
      await page.evaluate(() => window.setAgentCatalog({ state:'ready', entries:[] }));
      await single.waitFor();
    } finally { await page.close(); }
  });
  await test('单人协作按本会话委派能力给出提示，忽略迟到回复，隐藏和关闭后停止读取', async () => {
    const page = await browser.newPage({ viewport:{width:1180,height:900}, reducedMotion:'reduce' });
    page.setDefaultTimeout(3200);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?delegate');
      const panel = page.locator('main>aside'), hint = panel.locator('.dsh-super-code-single-hint');
      await panel.locator('[data-workspace-section=tree]').click();
      await hint.waitFor();
      await page.evaluate(() => window.setTeam({enabled:true, tasks:[]}));
      await hint.locator('[data-enabled=true]').waitFor();
      assert.deepEqual(await page.evaluate(() => window.delegationCalls), []);
      await hint.locator('summary').click();
      await hint.getByText(/当前工具方案关闭了子 Agent/).waitFor();
      await capture(page, '协作执行-方案禁用', panel);
      await page.evaluate(() => window.notifyDelegation('remote'));
      await hint.getByText(/轻量远程项目不提供子 Agent/).waitFor();
      await page.evaluate(() => window.notifyDelegation('unavailable'));
      await hint.getByText(/当前会话尚未加载委派工具/).waitFor();
      await page.evaluate(() => { window.notifyDelegation('late'); window.notifyDelegation('registered'); });
      await hint.getByText(/已加载委派工具，还没有子 Agent/).waitFor();
      await page.evaluate(() => window.finishDelegation('disabled'));
      await capture(page, '协作执行-可以委派', panel);
      assert.match(await hint.innerText(), /已加载委派工具/);
      await page.evaluate(() => { window.test.locale('en'); window.test.theme(true); });
      await hint.getByText(/Delegation tools are loaded/).waitFor();
      await capture(page, '协作执行-可以委派-en', panel);
      await page.evaluate(() => window.notifyDelegation('lost'));
      await hint.getByText(/availability is unknown/).waitFor();
      await page.evaluate(() => window.test.sidebarVisible(false));
      await page.waitForFunction(() => !window.delegationWatched());
      await page.evaluate(() => window.notifyDelegation('remote'));
      assert.deepEqual(await page.evaluate(() => window.delegationCalls), Array(6).fill('demo'));
      await page.evaluate(() => window.test.sidebarVisible(true));
      await hint.getByText(/Lightweight remote/).waitFor();
      await hint.locator('summary').click();
      await page.waitForFunction(() => !window.delegationWatched());
      await page.evaluate(() => window.setTeam({enabled:false,tasks:[]}));
      await hint.locator('summary').click();
      await hint.getByText(/Ask the main agent/).waitFor();
      await page.waitForFunction(() => !window.delegationWatched());
      await page.evaluate(() => window.notifyDelegation('registered'));
      assert.deepEqual(await page.evaluate(() => window.delegationCalls), Array(7).fill('demo'));
    } finally { await page.close(); }
  });
  await test('委派尝试按本轮实际结果显示，记录跳到对应调用，子 Agent 到达后切换执行树', async () => {
    const page = await browser.newPage({ viewport:{width:390,height:844}, reducedMotion:'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?delegate');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=tree]').click();
      const hint = panel.locator('.dsh-super-code-single-hint');
      await page.evaluate(() => window.setTeam({enabled:true,tasks:[]}));
      for (const status of ['running','failed','interrupted','succeeded']) {
        await page.evaluate(status => window.setDelegateAttempt({status}), status);
        await page.waitForFunction(status => document.querySelector('[data-delegation-state]')?.getAttribute('data-delegation-state') === (status === 'succeeded' ? 'returned' : status), status);
        await hint.getByRole('button', {name:'查看委派记录'}).click();
        assert.equal(await page.evaluate(() => window.lastSeq), 6);
      }
      await capture(page, '协作执行-委派已返回未确认', panel);
      await page.evaluate(() => window.setDelegateAttempt(null));
      // Once the attempt disappears the fixture reports that delegation is disabled.
      await hint.locator('summary').click();
      await hint.getByText(/当前工具方案关闭了子 Agent/).waitFor();
      assert.equal(await hint.getByRole('button', {name:'查看委派记录'}).count(), 0);
      await page.evaluate(() => { window.setDelegateAttempt({status:'running',tool:'subagent_fork'}); window.setAgentCatalog({state:'ready',entries:[{id:'worker',label:'检查导出',activity:'running',mode:'continuable'}]}); });
      await panel.locator('[data-agent-id=worker]').waitFor();
      assert.equal(await panel.locator('.dsh-super-code-single-agent').count(), 0);
    } finally { await page.close(); }
  });
  await test('没有清单时显示已记录的下一步，窄侧栏不冒充完成百分比', async () => {
    const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskNext');
      const panel = page.locator('[data-task-feedback]');
      await panel.getByText('已记录的下一步').waitFor();
      await panel.getByText('复查样例文件中的编号 007').waitFor();
      assert.equal(await panel.locator('progress').count(), 0);
      await capture(page, '任务-已记录的下一步', panel);
    } finally { await page.close(); }
  });
  await test('记忆只说明已确认的自动带入限制，保留原记录入口', async () => {
    const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memoryActivity');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      await page.evaluate(() => window.setMemoryContext({seq:16,rows:[],notices:['olderRules','rulesFull']}));
      await panel.locator('.dsh-super-code-memory-activity summary').click();
      await panel.getByText('较早的项目约定未自动带入。', {exact:false}).waitFor();
      await panel.getByText('4 条项目约定已占满名额，任务主题的记忆不会自动带入。', {exact:false}).waitFor();
      assert.equal(await panel.getByText('当前上下文已不再包含此前带入的记忆摘要。').count(), 0);
      await capture(page, '记忆-自动带入名额', panel);
      await page.evaluate(() => window.setMemoryContext({seq:17,rows:[],notices:['taskBytes','taskVersion']}));
      await panel.getByText('项目摘要最多 2048 字节，超出的任务记忆未带入。', {exact:false}).waitFor();
      await panel.getByText('已跳过与任务代码版本不符的记忆。', {exact:false}).waitFor();
    } finally { await page.close(); }
  });
  await test('团队开关与实际委派分开显示，共享任务保留分工、依赖和原有待办', async () => {
    const page = await browser.newPage({ viewport:{width:1180,height:900}, reducedMotion:'reduce' });
    page.setDefaultTimeout(2500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?taskProgress');
      const sidebar = page.locator('main>aside');
      const tasks = sidebar.locator('[data-workspace-section=tasks]'), agents = sidebar.locator('[data-workspace-section=tree]');
      const board = [
        { id:'archive', subject:'检查旧版本', status:'completed', ownerId:'demo', ready:true },
        { id:'blocked', subject:'核对导出结果', status:'pending', blockedBy:['build'], ready:false },
        { id:'build', subject:'实现导出', status:'in_progress', ownerId:'demo', ready:true },
        { id:'tests', subject:'编写单元测试', status:'pending', ownerId:'worker', ownerName:'质量检查', ready:true },
        { id:'docs', subject:'整理操作文档', status:'pending', ready:true },
      ];
      await page.evaluate(tasks => window.setTeam({ enabled:true, tasks }), board);
      await agents.click();
      await sidebar.getByText('团队协作已开启', {exact:true}).waitFor();
      await sidebar.locator('.dsh-super-code-single-hint summary').click();
      await sidebar.getByText(/还没有子 Agent/).waitFor();
      assert.equal(await sidebar.locator('[role=treeitem]').count(), 0);
      await capture(page, '协作执行-已开启未委派', sidebar);
      await tasks.click();
      await sidebar.getByRole('heading', { name:'共享任务' }).waitFor();
      const items = sidebar.locator('[data-feedback-kind=shared]');
      assert.equal(await items.count(), 3);
      assert.match(await items.first().innerText(), /实现导出.*主 Agent.*进行中/s);
      assert.match(await items.nth(1).innerText(), /编写单元测试.*质量检查/s);
      assert.equal(await sidebar.locator('progress').count(), 0);
      assert.equal(await sidebar.locator('[data-feedback-kind=activity]').count(), 2);
      const more = sidebar.getByRole('button', { name:'其余共享任务' });
      await more.press('Enter');
      await items.filter({ hasText:'核对导出结果' }).getByText(/等待前置任务「实现导出」/).waitFor();
      assert.equal(await items.count(), 5);
      await capture(page, '任务-共享任务与最近操作', sidebar);
      await page.evaluate(() => window.setAgentCatalog({ state:'ready', entries:[{id:'worker',label:'质量检查',activity:'running',mode:'continuable'}] }));
      await agents.click();
      await sidebar.locator('[data-agent-id=worker]').waitFor();
      await sidebar.getByText('团队协作已开启', {exact:true}).waitFor();
      await page.evaluate(tasks => window.setTeam({enabled:false,tasks}), board);
      await sidebar.getByText('团队协作未开启', {exact:true}).waitFor();
      await sidebar.locator('[data-agent-id=worker]').waitFor();
      await tasks.click();
      assert.equal(await items.count(), 0);
      await page.evaluate(tasks => window.setTeam({ enabled:true, tasks, failure:'private error' }), board);
      await sidebar.getByText(/暂时无法读取共享任务/).waitFor();
      assert.doesNotMatch(await sidebar.innerText(), /private error|核对导出结果/);
      await page.evaluate(tasks => { window.test.locale('en'); window.test.theme(true); window.setTeam({enabled:true,tasks}); }, board);
      await sidebar.getByRole('heading', { name:'Shared tasks' }).waitFor();
      await items.filter({hasText:'编写单元测试'}).getByText(/Pending/).waitFor();
      assert.ok(await sidebar.evaluate(element=>element.scrollWidth<=element.clientWidth+1));
      await capture(page, '任务-共享任务-en', sidebar);
    } finally { await page.close(); }
  });
  await test('记忆页只展示所选会话本轮的记录，跨范围打开原条目并返回，切换回合清除旧记录', async () => {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memoryActivity');
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=memory]').click();
      const activity = sidebar.locator('.dsh-super-code-memory-activity');
      const badge = sidebar.locator('[data-workspace-section=memory] small');
      assert.equal(await badge.count(),0);
      await page.evaluate(()=>window.setMemoryContext('carry'));
      await badge.filter({hasText:'1'}).waitFor();
      assert.equal(await badge.getAttribute('title'),'本轮上下文中有 1 条记忆摘要');
      await page.evaluate(()=>window.setMemoryContext('clear'));
      await badge.waitFor({ state:'detached' });
      await page.evaluate(()=>window.setMemoryContext('legacy'));
      const summary = activity.locator('summary');
      await summary.getByText('保存 · 在窄侧栏里保留完整的操作名称').waitFor();
      await summary.press('Enter');
      assert.equal(await activity.getByRole('button').count(), 2);
      assert.doesNotMatch(await activity.innerText(), /上一轮的旧记录|其他项目内容/);
      assert.match(await activity.innerText(), /带入上下文/);
      assert.match(await activity.innerText(), /提交之前先运行类型检查/);
      assert.deepEqual(await page.evaluate(() => window.memoryReads), ['list']);
      await capture(page, '记忆-本轮记录', sidebar);
      await activity.getByRole('button').filter({ hasText: '在窄侧栏' }).click();
      await sidebar.getByText('通过后再提交。').waitFor();
      assert.equal(await sidebar.getByRole('button', {name:'全局偏好'}).getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await page.evaluate(() => window.memoryTargets), [['demo','global','界面','layout']]);
      await sidebar.locator('.dsh-super-code-memory-actions button').first().press('Enter');
      assert.ok(await summary.evaluate(node => node === document.activeElement));
      await page.evaluate(() => window.setMemoryTurn(15));
      await sidebar.getByText('本轮还没有带入、读取或保存记忆的记录。').waitFor();
      assert.equal(await activity.count(), 0);
      await page.evaluate(() => window.test.locale('en'));
      await sidebar.getByText('No memory activity recorded this turn.').waitFor();
      await page.evaluate(() => window.setMemoryContext('carry'));
      await summary.getByText(/Carried over from an earlier turn/).waitFor();
      await summary.press('Enter');
      await activity.locator('[data-action=carried]').filter({ hasText:'Carried over' }).waitFor();
      assert.doesNotMatch(await activity.innerText(), /上一轮的旧记录|其他项目内容|在窄侧栏/);
      await page.evaluate(() => window.test.locale('zh'));
      await activity.getByText('沿用', { exact:true }).waitFor();
      assert.ok(await activity.evaluate(node =>
        node.getBoundingClientRect().bottom <= document.querySelector('.dsh-super-code-memory-scopes').getBoundingClientRect().top));
      await capture(page, '记忆-沿用上轮摘要', sidebar);
      await page.evaluate(() => window.setMemoryContext('clear'));
      await sidebar.getByText('当前上下文已不再包含此前带入的记忆摘要。').waitFor();
      assert.equal(await activity.count(), 0);
      await page.evaluate(() => window.setMemoryContext('unknown'));
      await sidebar.getByText('无法确认此前带入的摘要是否仍在当前上下文中。').waitFor();
    } finally { await page.close(); }
  });
  await test('中英文设置导航在常用宽度下直接展示全部分组，窄屏方向键按行移动', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion:'reduce' });
    page.setDefaultTimeout(2500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?strengthScroll');
      const nav = page.locator('.dsh-super-code-settings-navigation');
      for (const language of ['zh','en']) {
        await page.evaluate(value => window.test.locale(value), language);
        await nav.getByRole('button', { name:language === 'zh' ? '预设配置' : 'Preset configuration', exact:true }).waitFor();
        for (const width of [680,604,570,390,342,280]) {
          await page.locator('.settings-host').evaluate((node, width) => { node.style.width = width + 24 + 'px'; }, width);
          const geometry = await nav.evaluate(node => {
            const tabs = node.firstElementChild;
            const bounds = tabs.getBoundingClientRect();
            const buttons = [...tabs.children];
            return { height:node.offsetHeight, rows:new Set(buttons.map(button => button.offsetTop)).size,
              overflow:tabs.scrollWidth - tabs.clientWidth,
              cut:buttons.filter(button => button.lastElementChild.scrollWidth > button.lastElementChild.clientWidth + 1 || button.getBoundingClientRect().right > bounds.right + 1).map(button => button.id) };
          });
          assert.deepEqual(geometry.cut, [], JSON.stringify({ language, width, geometry }));
          assert.ok(geometry.overflow <= 1 && geometry.height <= 64, JSON.stringify({ language, width, geometry }));
          assert.equal(geometry.rows, width < 600 ? 2 : 1);
          if (width === 342 || width === 604) await capture(page, '设置导航-' + language + '-' + width, nav);
        }
        await nav.locator('#super-code-tab-home').click();
        await page.keyboard.press('ArrowDown');
        await nav.locator('#super-code-tab-workbench[aria-current=location]').waitFor();
        await page.keyboard.press('ArrowUp');
        await nav.locator('#super-code-tab-home[aria-current=location]').waitFor();
      }
    } finally { await page.close(); }
  });
  await test('大关系图只绘制视口附近的节点，键盘可以定位到图的两端', async () => {
    const page = await browser.newPage({viewport:{width:1100,height:900}});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?largeAgents');
      await page.getByRole('button',{name:'协作执行',exact:true}).click();
      const root=page.locator('[data-agent-id="demo"]');
      await root.focus();
      assert.ok(await page.getByRole('treeitem').count()<30);
      await root.press('End');
      await page.waitForFunction(()=>document.activeElement.dataset.agentId==='worker-189');
      assert.ok(await page.locator('[data-agent-id="worker-189"]').evaluate(el=>{
        const node=el.getBoundingClientRect(), area=el.closest('.dsh-super-code-graph-scroll').getBoundingClientRect();
        return node.left>=area.left && node.right<=area.right && node.top>=area.top && node.bottom<=area.bottom;
      }));
      await page.keyboard.press('Home');
      await page.waitForFunction(()=>document.activeElement.dataset.agentId==='demo');
    } finally { await page.close(); }
  });
  await test('从窄侧栏按名称打开已收起的 Agent，保留关系图的位置', async () => {
    const page = await browser.newPage({viewport:{width:1100,height:900}});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?agents');
      const sidebar=page.locator('main>aside');
      await sidebar.getByRole('button',{name:'协作执行',exact:true}).click();
      const finder=sidebar.getByRole('button',{name:'查找 Agent'});
      assert.equal(await sidebar.locator('[data-agent-id="worker-0"]').count(),0);
      await sidebar.getByRole('button',{name:'放大节点图'}).click();
      const zoom=sidebar.locator('.dsh-super-code-graph-controls');
      const centers=await zoom.locator('svg, [aria-live]').evaluateAll(items=>items.map(el=>{
        const rect=el.getBoundingClientRect();return rect.y+rect.height/2;
      }));
      assert.equal(centers.length,3);assert.ok(Math.max(...centers)-Math.min(...centers)<1);
      await capture(page,'协作执行-缩放比例',zoom);
      const graph=sidebar.locator('.dsh-super-code-graph');
      const camera=await graph.evaluate(el=>el.style.transform);
      await finder.click();
      const search=sidebar.getByRole('searchbox',{name:'按名称查找 Agent'});
      await search.fill('不存在');
      await sidebar.getByText('没有找到这个 Agent').waitFor();
      await search.fill('核对');
      await capture(page,'协作执行-查找已收起的Agent',sidebar);
      await search.press('Enter');
      await page.waitForFunction(()=>window.lastAgent==='worker-0');
      await search.press('Escape');
      assert.ok(await finder.evaluate(el=>el===document.activeElement));
      assert.equal(await graph.evaluate(el=>el.style.transform),camera);
      assert.ok(await sidebar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    } finally { await page.close(); }
  });
  await test('旧笔记可预览并另存为项目约定，取消时不写入，原始记录不变', async () => {
    const page = await browser.newPage({ viewport:{ width: 1140,height: 914 } });
    page.setDefaultTimeout(3000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memories');
      const panel = page.locator('main>aside');
      await panel.locator('[data-workspace-section=memory]').click();
      await panel.locator('[data-entry-id=build]').click();
      const copy = panel.getByRole('button',{name:'另存为项目约定'});
      await copy.press('Enter');
      assert.ok(await panel.getByRole('checkbox').isChecked());
      await panel.getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.memorySaves.length),0);
      await copy.click();
      const title = panel.getByRole('textbox',{name:'标题',exact:true});
      assert.match(await title.inputValue(), /提交之前先运行类型检查/);
      await title.fill('提交前先运行 npm run typecheck');
      await capture(page,'记忆-从已有笔记另存约定',panel);
      await panel.getByRole('button',{name:'保存',exact:true}).click();
      await panel.locator('article').getByText('项目约定',{exact:true}).waitFor();
      const [saved] = await page.evaluate(()=>window.memorySaves);
      assert.equal(saved.topic,'project-rules');
      assert.equal(saved.expected,'');
      assert.equal(saved.detail,'通过后再提交。');
      assert.match(saved.id,/^manual-rule-/);
      await panel.getByRole('button',{name:/返回/}).click();
      await panel.locator('[data-entry-id=build]').getByText(/提交之前先运行类型检查/).waitFor();
    } finally { await page.close(); }
  });
  await test('只在新建项目记忆时主动选择自动带入，保存和编辑沿用同一条约定', async () => {
    const page = await browser.newPage({ viewport:{width:1140,height:914}, reducedMotion:'reduce' });
    page.setDefaultTimeout(3500);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memories');
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=memory]').click();
      const add = sidebar.getByRole('button', {name:'新增记忆',exact:true});
      await add.click();
      const form = sidebar.getByRole('form');
      const useRule = form.getByRole('checkbox', {name:'作为项目约定自动带入'});
      const topic = form.getByRole('textbox', {name:'主题',exact:true});
      assert.equal(await useRule.isChecked(), false);
      await topic.fill('build');
      await useRule.press('Space');
      assert.equal(await topic.count(), 0);
      await form.getByText(/优先带入最近新增的 4 条项目约定标题/).waitFor();
      await useRule.uncheck();
      assert.equal(await topic.inputValue(), 'build');
      await useRule.check();
      const title = form.getByRole('textbox', {name:'标题',exact:true});
      await title.fill('提交前运行类型检查');
      await form.getByRole('textbox', {name:'内容',exact:true}).fill('修改 TypeScript 代码后，运行 npm run typecheck。');
      await capture(page, '记忆-新增项目约定', sidebar);
      await form.getByRole('button', {name:'保存',exact:true}).click();
      await sidebar.locator('article').getByText('项目约定', {exact:true}).waitFor();
      await sidebar.getByRole('button', {name:'编辑',exact:true}).click();
      assert.equal(await useRule.count(), 0);
      await title.fill('提交前运行测试');
      await form.getByRole('button', {name:'保存',exact:true}).click();
      await sidebar.getByRole('heading', {name:'提交前运行测试'}).waitFor();
      const saved = await page.evaluate(() => window.memorySaves);
      assert.equal(saved.length, 2);
      assert.match(saved[0].id, /^manual-rule-/);
      assert.deepEqual(saved.map(item => [item.sessionId, item.scope, item.topic, item.kind, item.id, item.expected]), [
        ['demo','project','project-rules','constraint',saved[0].id,''],
        ['demo','project','project-rules','constraint',saved[0].id,'memory-version'],
      ]);
      await page.evaluate(() => { window.test.locale('en'); window.test.theme(true); });
      await sidebar.locator('article').getByText('Project rule', {exact:true}).waitFor();
      await capture(page, '记忆-项目约定-en', sidebar);
      await sidebar.getByRole('button', {name:'Global preferences'}).click();
      await sidebar.getByRole('button', {name:'Add memory',exact:true}).click();
      assert.equal(await form.getByRole('checkbox').count(), 0);
    } finally { await page.close(); }
  });
  await test('记忆保存和删除显示进度，失败保留草稿，成功回到可操作的位置',async()=>{
    const page=await browser.newPage({reducedMotion:'reduce'});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?memories');
      const sidebar=page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=memory]').click();
      await sidebar.getByRole('button',{name:'新增记忆',exact:true}).click();
      const form=sidebar.getByRole('form',{name:'新增记忆'});
      await form.getByRole('textbox',{name:'标题',exact:true}).fill('提交前检查');
      await form.getByRole('textbox',{name:'内容',exact:true}).fill('记录测试结果。');
      await page.evaluate(()=>window.holdMemory());
      try {
        await form.getByRole('button',{name:'保存',exact:true}).click();
        const busy=form.getByRole('button',{name:'正在保存…',exact:true});
        assert.equal(await busy.getAttribute('aria-busy'),'true');
        assert.equal(await busy.locator('.sc-action-wait').evaluate(node=>getComputedStyle(node,'::before').animationName),'none');
      } finally { await page.evaluate(()=>window.releaseMemory(true)) }
      await form.getByRole('alert').waitFor();
      assert.equal(await form.getByRole('textbox',{name:'标题',exact:true}).inputValue(),'提交前检查');
      await form.getByRole('button',{name:'保存',exact:true}).click();
      await sidebar.getByRole('status').filter({hasText:'记忆已保存'}).waitFor();
      await sidebar.getByRole('button',{name:/返回列表/}).evaluate(button=>{if(document.activeElement!==button)throw Error('保存后返回按钮没有获得焦点')});
      const remove=sidebar.getByRole('button',{name:'删除',exact:true});
      await remove.click();
      const dialog=page.getByRole('dialog',{name:'删除记忆'});
      await page.evaluate(()=>window.holdMemory());
      try {
        await dialog.getByRole('button',{name:'删除',exact:true}).click();
        assert.equal(await dialog.getByRole('button',{name:'正在删除…',exact:true}).isDisabled(),true);
      } finally { await page.evaluate(()=>window.releaseMemory(false)) }
      await sidebar.getByRole('status').filter({hasText:'记忆已删除'}).waitFor();
      assert.equal(await sidebar.getByRole('searchbox').evaluate(node=>node===document.activeElement),true);
    } finally { await page.close() }
  });
  await test('侧栏记忆搜索、清除筛选和详情返回保留焦点',async()=>{
    const page=await browser.newPage({viewport:{width:1400,height:900}});
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/?memories');
      const sidebar=page.locator('main>aside');
      await sidebar.evaluate(el=>{el.style.width='260px';el.style.height='490px'});
      await sidebar.locator('[data-workspace-section=memory]').click();
      const search=sidebar.getByRole('searchbox');
      const row=sidebar.locator('[data-entry-id=build]');
      await row.waitFor();
      await capture(page,'记忆列表',sidebar);
      await row.click();
      const back=sidebar.locator('.dsh-super-code-memory-actions button').first();
      assert.equal(await back.evaluate(el=>el===document.activeElement),true);
      await back.press('Escape');
      assert.equal(await row.evaluate(el=>el===document.activeElement),true);
      await search.fill('类型检查'); await search.press('Enter');
      await sidebar.getByText('通过后再提交。').waitFor();
      await back.click();
      assert.equal(await search.inputValue(),'类型检查');
      assert.equal(await search.evaluate(el=>el===document.activeElement),true);
      await search.press('Escape');
      await sidebar.getByRole('combobox',{name:'知识主题'}).selectOption('开发');
      await search.fill('不存在');
      await sidebar.getByRole('button',{name:'清除筛选'}).click();
      assert.equal(await sidebar.locator('[data-entry-id]').count(),2);
      assert.equal(await search.inputValue(),'');
    } finally { await page.close(); }
  });
  await test('记忆详情快速切换忽略过期结果，失败后可以键盘原处重试', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(2000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memories');
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=memory]').click();
      await page.evaluate(() => {
        window.finishBuild = window.holdMemoryRead('build');
        window.failLayout = window.holdMemoryRead('layout');
      });
      const build = sidebar.locator('[data-entry-id=build]');
      await build.click();
      const waiting = sidebar.getByRole('status').filter({ hasText: '正在读取：提交之前先运行类型检查' });
      await waiting.waitFor();
      assert.equal(await waiting.locator('.sc-action-wait').evaluate(element => getComputedStyle(element, '::before').animationName), 'none');
      const back = sidebar.getByRole('button', { name: /返回列表/ });
      await back.press('Escape');
      assert.equal(await build.evaluate(element => element === document.activeElement), true);
      await sidebar.locator('[data-entry-id=layout]').click();
      await sidebar.getByRole('status').filter({ hasText: '正在读取：在窄侧栏里保留完整的操作名称' }).waitFor();
      await page.evaluate(() => window.finishBuild(false));
      await sidebar.getByRole('status').filter({ hasText: '正在读取：在窄侧栏里保留完整的操作名称' }).waitFor();
      assert.equal(await sidebar.getByRole('article').count(), 0);
      await page.evaluate(() => window.failLayout(true));
      await sidebar.getByRole('alert').filter({ hasText: '无法读取这条记忆' }).waitFor();
      assert.equal(await sidebar.getByRole('article').count(), 0);
      await capture(page, '记忆详情读取失败', sidebar);
      await page.evaluate(() => { window.finishLayout = window.holdMemoryRead('layout'); });
      const retry = sidebar.getByRole('button', { name: '重试读取' });
      await retry.press('Enter');
      await sidebar.getByRole('status').filter({ hasText: '正在读取：在窄侧栏里保留完整的操作名称' }).waitFor();
      assert.equal(await back.evaluate(element => element === document.activeElement), true);
      await page.evaluate(() => window.finishLayout(false));
      await sidebar.getByRole('heading', { name: '在窄侧栏里保留完整的操作名称' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.memoryReads), ['list', 'build', 'layout', 'layout']);
    } finally { await page.close(); }
  });
  await test('刷新记忆失败后保留已有条目和筛选，可以原处重试', async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(2000);
    try {
      await page.goto('http://127.0.0.1:' + server.address().port + '/?memories');
      const sidebar = page.locator('main>aside');
      await sidebar.locator('[data-workspace-section=memory]').click();
      const build = sidebar.locator('[data-entry-id=build]');
      await build.waitFor();
      const search = sidebar.getByRole('searchbox');
      await search.fill('类型检查');
      await page.evaluate(() => { window.finishList = window.holdMemoryRead('list'); });
      await sidebar.getByRole('button', { name: '刷新记忆库' }).click();
      await sidebar.getByRole('status').filter({ hasText: '正在刷新记忆…' }).waitFor();
      await build.waitFor();
      await page.evaluate(() => window.finishList(true));
      await sidebar.getByRole('alert').filter({ hasText: '刷新失败，仍显示上次读取的记忆。' }).waitFor();
      await build.waitFor();
      assert.equal(await search.inputValue(), '类型检查');
      await sidebar.getByRole('button', { name: '重试刷新' }).press('Enter');
      await sidebar.getByRole('status').filter({ hasText: '记忆已刷新' }).waitFor();
      await build.waitFor();
      assert.equal(await search.evaluate(element => element === document.activeElement), true);
      await search.press('Enter');
      await sidebar.getByText('通过后再提交。').waitFor();
      assert.equal(await sidebar.getByRole('status').filter({ hasText: '记忆已刷新' }).count(), 0);
      assert.deepEqual(await page.evaluate(() => window.memoryReads), ['list', 'list', 'list', 'build']);
    } finally { await page.close(); }
  });
  await test('DSH 侧栏极光和 Agent 状态动画只在宿主标签可见且在视口内时流动', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const sidebar = page.locator('.dsh-super-code-workspace');
    const waitForState = state => page.waitForFunction(state => {
      const animations = document.getAnimations();
      const aurora = animations.find(animation => animation.animationName === 'sc-wb-aurora-drift');
      const agents = animations.filter(animation => animation.animationName?.startsWith('super-agent-'));
      return aurora?.playState === state && agents.length > 0 && agents.every(animation => animation.playState === state);
    }, state, { timeout: 1200 });
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/?agents`);
      await sidebar.getByRole('button', { name: '协作执行', exact: true }).click();
      await waitForState('running');
      await page.evaluate(() => window.test.sidebarVisible(false));
      await waitForState('paused');
      await page.evaluate(() => window.test.sidebarVisible(true));
      await waitForState('running');
      await sidebar.evaluate(node => { node.parentElement.style.transform = 'translateX(100vw)'; });
      await waitForState('paused');
      await sidebar.evaluate(node => { node.parentElement.style.transform = ''; });
      await waitForState('running');
    } finally { await page.close(); }
  });

  await test('插件设置与侧栏使用真实组件，并保留设置和页内切换', {timeout:45000}, async t => {
    const page = await browser.newPage({viewport:{width:1500,height:980}}), errors=[];
    page.on('pageerror',error=>errors.push(error.message)); page.setDefaultTimeout(5000);
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.getByRole('button',{name:'首页',exact:true}).waitFor();
    await page.getByText('插件版本',{exact:true}).waitFor();
    await t.test('Super Code 设置按方向键立即选中，横向滚动后滑块仍对准标签', async () => {
      const tabs = page.locator('.dsh-super-code-settings-tabs[data-selection-ready]');
      await tabs.locator('[aria-current=location]').focus();
      await page.keyboard.press('End');
      const last = tabs.getByRole('button').last();
      assert.equal(await last.getAttribute('aria-current'), 'location');
      await tabs.evaluate(async node => {
        node.style.maxWidth = '245px';
        // A resize cancels the in-flight slide. Measure the replacement layout after ResizeObserver.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        node.scrollLeft = node.scrollWidth;
        await Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished));
      });
      const position = await tabs.evaluate(node => {
        const current = node.querySelector('[aria-current=location]');
        const indicator = getComputedStyle(node, '::before');
        return { distance: Math.abs(new DOMMatrix(indicator.transform).m41 - current.offsetLeft), scrolled: node.scrollLeft };
      });
      assert.ok(position.scrolled > 0);
      assert.ok(position.distance < 1, JSON.stringify(position));
      await page.mouse.move(0,0);
      const navigation = tabs.locator('..');
      const idleHeight = (await navigation.boundingBox()).height;
      await tabs.hover();
      assert.equal(await tabs.evaluate(node=>getComputedStyle(node).scrollbarWidth),'auto');
      assert.equal((await navigation.boundingBox()).height,idleHeight);
      await page.mouse.move(0,0);
      assert.equal(await tabs.evaluate(node=>getComputedStyle(node).scrollbarWidth),'none');
      assert.equal((await navigation.boundingBox()).height,idleHeight);
      assert.equal(await last.evaluate(node=>document.activeElement===node),true);
      await tabs.evaluate(node => { node.style.maxWidth = ''; });
      await page.keyboard.press('Home');
      assert.equal(await tabs.getByRole('button').first().getAttribute('aria-current'), 'location');
    });
    await t.test('矮侧栏内顶部导航和底部操作可见，方向键切页并保留焦点', async()=>{
      const sidebar=page.locator('main>aside');
      await sidebar.evaluate(el=>{el.style.height='300px';el.style.width='260px'});
      const nav=sidebar.locator('.dsh-super-code-workspace-navigation');
      await nav.locator('[aria-pressed=true]').focus();
      for(const [key,section] of [['ArrowLeft','memory'],['Home','tasks'],['ArrowRight','tree'],['End','memory'],['ArrowRight','tasks']]){
        await page.keyboard.press(key);
        assert.equal(await nav.locator('button:focus').getAttribute('data-workspace-section'),section);
        assert.equal(await nav.locator('button[tabindex="0"]').count(),1);
      }
      const box=await sidebar.boundingBox(), changes=await sidebar.locator('.sc-wb-changes').boundingBox();
      assert.ok(changes.y+changes.height<=box.y+box.height+1);
      await sidebar.evaluate(el=>{el.style.height='760px';el.style.width=''});
    });
    await t.test('极光画布在调整宽度时保持尺寸，选中药丸与三个标签对齐',async()=>{
      const sidebar=page.locator('main>aside'), nav=sidebar.locator('nav').first();
      await page.emulateMedia({reducedMotion:'reduce'});
      let original;
      for(const width of [260,420]){
        await sidebar.evaluate((el,w)=>el.style.width=w+'px',width);
        const art=await sidebar.locator('.dsh-super-code-workspace-aurora').evaluate(el=>{
          const css=getComputedStyle(el,'::before');return [css.width,css.height,css.transform,css.backgroundImage,css.animationName];
        });
        assert.match(art[3],/radial-gradient/);assert.equal(art[4],'none');
        if(original)assert.deepEqual(art,original);original=art;
        for(const section of ['tree','memory','tasks']){
          await nav.locator(`[data-workspace-section=${section}]`).click();
          await nav.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
          const offset=await nav.evaluate(el=>{
            const pill=getComputedStyle(el,'::before'),button=el.querySelector('[aria-pressed=true]').getBoundingClientRect();
            const left=el.getBoundingClientRect().left+el.clientLeft+parseFloat(pill.left)+new DOMMatrix(pill.transform).m41;
            return Math.max(Math.abs(left-button.left),Math.abs(parseFloat(pill.width)-button.width));
          });
          assert.ok(offset<1,section+' at '+width);
        }
      }
      await sidebar.evaluate(el=>el.style.width='');await page.emulateMedia({reducedMotion:'no-preference'});
    });
    await t.test('减少动态效果时只保留药丸短滑动，极光静止，页面立即切换',async()=>{
      await page.emulateMedia({reducedMotion:'reduce'});
      const nav=page.locator('.dsh-super-code-workspace-navigation');
      await nav.locator('[data-workspace-section=memory]').click();
      await nav.evaluate(async el=>{
        const indicator=getComputedStyle(el,'::before');
        const motion=el.getAnimations({subtree:true}).find(a=>a.transitionProperty==='transform');
        if(!motion)throw Error('缺少精简滑动');
        motion.pause();const duration=motion.effect.getTiming().duration;
        if(duration!==160)throw Error('精简模式应在 160 毫秒内落稳');
        let last=-1;
        for(const part of [0,.25,.5,.75,.9,1]){
          motion.currentTime=duration*part;const x=new DOMMatrix(indicator.transform).m41;
          if(x<=last)throw Error('精简模式应单向滑动');last=x;
        }
        motion.finish();
        if(getComputedStyle(el.closest('.dsh-super-code-workspace').querySelector('.dsh-super-code-workspace-aurora'),'::before').animationName!=='none')throw Error('极光应静止');
      });
      await nav.locator('[data-workspace-section=tasks]').click();
      await nav.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
      await page.emulateMedia({reducedMotion:'no-preference'});
    });
    await t.test('药丸左右移动时越过目标后回弹，途中改选可直接转向',async()=>{
      const nav=page.locator('.dsh-super-code-workspace-navigation');
      await nav.evaluate(async el=>{
        const button=section=>el.querySelector(`[data-workspace-section="${section}"]`);
        const offset=()=>new DOMMatrix(getComputedStyle(el,'::before').transform).m41;
        const move=async section=>{
          button(section).click();await new Promise(requestAnimationFrame);
          offset();
          const animation=el.getAnimations({subtree:true}).find(a=>a.transitionProperty==='transform');
          if(!animation)throw Error('缺少药丸位移动画');
          animation.pause();return animation;
        };
        const sample=(animation,fraction)=>{animation.currentTime=animation.effect.getTiming().duration*fraction;return offset()};
        const right=await move('tree'), peak=sample(right,.52), end=sample(right,1);
        if(peak<end+1)throw Error('向右切页没有越过目标');
        right.finish();const left=await move('tasks');
        if(sample(left,.52)>-1)throw Error('向左切页没有越过目标');
        const before=sample(left,.24), redirected=await move('memory');
        if(Math.abs(sample(redirected,0)-before)>1)throw Error('连续切页时药丸跳回了起点');
        redirected.finish();
      });
      await nav.locator('[data-workspace-section=tasks]').click();
    });
    await t.test('侧栏快速切换即时响应，减少动态效果后没有残留动画',async()=>{
      const nav=page.locator('.dsh-super-code-workspace-navigation');
      const result=await page.evaluate(()=>{
        document.querySelector('[data-workspace-section=tree]').click();
        return document.querySelector('[data-workspace-section=tree]')!==null;
      });
      assert.equal(result,true);
      await page.locator('.dsh-super-code-tree').waitFor();
      assert.equal(await page.locator('.dsh-super-code-tree').evaluate(node=>getComputedStyle(node).animationName),'sc-content-enter');
      for(const section of ['memory','tasks','tree','memory','tasks']) await nav.locator(`[data-workspace-section=${section}]`).click();
      assert.equal(await page.evaluate(()=>window.test.active()),'tasks');
      await page.emulateMedia({reducedMotion:'reduce'});
      await nav.locator('[data-workspace-section=memory]').click();
      assert.equal(await page.locator('.dsh-super-code-memory').evaluate(node=>node.getAnimations({subtree:true}).length),0);
      await nav.locator('[data-workspace-section=tasks]').click();
      await page.emulateMedia({reducedMotion:'no-preference'});
    });
    await t.test('项目修改文件仅归任务页，空操作记录不冒充空项目，成功记录仍能查看',async()=>{
      const sidebar=page.locator('main>aside'),nav=sidebar.locator('.dsh-super-code-workspace-navigation');
      await nav.locator('[data-workspace-section=tasks]').click();
      const changes=sidebar.locator('.sc-wb-changes');
      await changes.getByRole('button',{name:'修改文件',exact:true}).click();
      await changes.getByRole('button',{name:/manual.ts/}).waitFor();
      assert.equal(await changes.locator('.sc-wb-change').count(),2);
      const divider = sidebar.getByRole('separator', { name: /任务/ });
      const previous = Number(await divider.getAttribute('aria-valuenow'));
      await divider.focus(); await divider.press('ArrowUp');
      assert.equal(Number(await divider.getAttribute('aria-valuenow')), previous - 5);
      await sidebar.getByText('采用同一套设置行、开关和导航样式', { exact: false }).waitFor();
      await sidebar.getByText('设置和侧栏已统一。', { exact: false }).waitFor();
      await sidebar.getByText('后续另有两项检查。', { exact: false }).waitFor();
      const grip = await divider.boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down(); await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 40, { steps: 4 }); await page.mouse.up();
      assert.ok(Number(await divider.getAttribute('aria-valuenow')) > previous - 5);
      await capture(page,'06-侧栏-任务与项目修改文件',sidebar);
      assert.equal(await sidebar.locator('.dsh-super-code-feedback-files-heading').count(),0,'no empty historical list beside real Git changes');
      assert.equal(await changes.evaluate(node=>{const parent=node.closest('.dsh-super-code-workspace-layout');return !!parent&&node.getBoundingClientRect().bottom<=parent.getBoundingClientRect().bottom+1}),true);
      for(const section of ['memory','tree']){
        await nav.locator('[data-workspace-section='+section+']').click();
        assert.equal(await changes.isVisible(),false,section+' must not show project changes');
        if(section==='tree')await capture(page,'08-侧栏-协作执行',sidebar);
        if(section==='memory'){
          await sidebar.locator('.dsh-super-code-memory-empty').waitFor();
          assert.equal(await sidebar.locator('.dsh-super-code-memory-topic-index,.dsh-super-code-memory-list-heading').count(),0);
          await capture(page,'07-侧栏-记忆独立页面',sidebar);
        }
        assert.equal(await sidebar.locator('.dsh-super-code-workspace').evaluate(node=>node.scrollHeight<=node.clientHeight+1),true);
      }
      await nav.locator('[data-workspace-section=tasks]').click();
      assert.equal(await changes.getByRole('button',{name:'修改文件',exact:true}).getAttribute('aria-expanded'),'true');
      await page.evaluate(()=>window.test.files([{path:'/project/src/agent.ts',operation:'edit',seq:2,tool:'edit'}]));
      await sidebar.getByRole('heading',{name:'对话中的文件操作 1',exact:true}).waitFor();
      assert.equal(await sidebar.getByRole('button',{name:'查看文件操作记录 /project/src/agent.ts'}).count(),0);
      await sidebar.getByRole('button',{name:/对话中的文件操作/}).click();
      assert.equal(await sidebar.getByRole('button',{name:'查看文件操作记录 /project/src/agent.ts'}).count(),1);
      await page.evaluate(()=>window.test.workbench(false));
      await changes.waitFor({state:'detached'});
      assert.equal(await changes.count(),0);
      assert.equal(await sidebar.locator('.dsh-super-code-feedback-files-heading').count(),1,'records remain available without the workbench');
      await page.evaluate(()=>{window.test.files([]);window.test.workbench(true)});
      await changes.waitFor();
      assert.equal(await sidebar.locator('.dsh-super-code-feedback-files-heading').count(),0);
      assert.equal(await changes.getByRole('button',{name:'修改文件',exact:true}).getAttribute('aria-expanded'),'true');
      await page.evaluate(()=>window.test.locale('en'));
      await changes.getByText('Uncommitted changes across the project, including other conversations and manual edits.',{exact:true}).waitFor();
      await page.evaluate(()=>window.test.locale('zh'));
    });
    await t.test('高级设置收起后立即跳过内部控件，连续开关不会停在半开状态',async()=>{
      await page.locator('#super-code-tab-context').click();
      const details=page.locator('.dsh-super-code-section-more');
      await details.locator('summary').click();
      await page.waitForFunction(()=>{const details=document.querySelector('.dsh-super-code-section-more');return details.open&&getComputedStyle(details,'::details-content').visibility==='visible'});
      await details.locator('summary').click();await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.closest('.dsh-super-code-section-more')===null),true);
      await details.locator('summary').click();await details.locator('summary').click();
      assert.equal(await details.getAttribute('open'),null);
      await page.locator('#super-code-tab-home').click();
    });
    await t.test('设置分组支持上下键，侧栏切换后返回原内容', async()=>{
      await page.getByRole('button',{name:'首页',exact:true}).focus(); await page.keyboard.press('ArrowDown');
      await page.locator('#super-code-tab-preset[aria-current=location]').waitFor();
      const nav=page.locator('.dsh-super-code-workspace-navigation');
      await nav.getByRole('button',{name:'协作执行',exact:true}).click();
      await page.locator('.dsh-super-code-tree').waitFor();
      await nav.getByRole('button',{name:'记忆',exact:true}).click();
      await page.locator('.dsh-super-code-memory').waitFor();
      await nav.getByRole('button',{name:'任务',exact:true}).click();
      await page.getByRole('heading',{name:'统一侧栏与设置页面',exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.test.active()),'tasks');
      assert.equal(await page.locator('.dsh-super-code-feedback>header h2').evaluate(node=>getComputedStyle(node).fontSize),'13px');
    });
    await t.test('工作流开关保存到原配置，工作台开关保持原行为',async()=>{
      await page.getByRole('button',{name:'预设 Skill',exact:true}).click();
      const input=page.locator('#super-code-skill-pstackSkills');
      if(await input.count()===0) throw new Error('缺少 PStack 工作流开关');
      await input.uncheck(); await page.waitForFunction(()=>window.test.configuration().pstackSkills===false);
      await input.check(); await page.waitForFunction(()=>window.test.configuration().pstackSkills===true);
      await capture(page,'01-插件设置-Skill-中文浅色');
      await page.getByRole('button',{name:'代码工作台',exact:true}).click();
      const toggle=page.locator('#super-code-workbench-enabled'); await toggle.uncheck();
      assert.equal(await page.locator('#super-code-workbench-open-files').isDisabled(),true);
      await toggle.check(); assert.equal(await page.locator('#super-code-workbench-open-files').isDisabled(),false);
    });
    await t.test('顶部分组固定，配置连续排列，正反滚动自动高亮且保留草稿',async()=>{
      const navigation=page.locator('.dsh-super-code-settings-navigation'),body=page.locator('.dsh-super-code-settings-body');
      assert.equal(await navigation.locator('small:visible').count(),0);
      assert.equal(await navigation.locator('.dsh-super-code-glyph:visible').count(),8);
      assert.match(await navigation.getByRole('button',{name:'预设 Skill',exact:true}).getAttribute('title'),/工作流/);
      const before=await navigation.boundingBox(),content=await body.boundingBox();
      assert.ok(content.y-before.y-before.height>=12);
      assert.ok(before.height<=64);
      const order=['home','preset','tools','skills','workbench','context','protection','connection'];
      assert.deepEqual(await body.locator(':scope>section').evaluateAll(nodes=>nodes.map(node=>node.dataset.section)),order);
      assert.equal(await body.locator(':scope>section[hidden]').count(),0);
      const scrollLayout = () => body.evaluate(node => {
        const {x,width}=node.querySelector('section').getBoundingClientRect();
        return {x,width,scrollbar:getComputedStyle(node).scrollbarWidth};
      });
      await page.mouse.move(0,0);
      const withoutScrollbar=await scrollLayout();
      assert.equal(withoutScrollbar.scrollbar,'none');
      await body.hover();
      assert.deepEqual(await scrollLayout(),{...withoutScrollbar,scrollbar:'thin'});
      await page.mouse.move(0,0);
      assert.deepEqual(await scrollLayout(),withoutScrollbar);
      const headings=body.locator('.dsh-super-code-settings-page-heading');
      assert.equal(await headings.count(),7);
      for(const heading of await headings.all()){
        assert.ok((await heading.locator('h2').innerText()).trim());
        assert.ok((await heading.locator('p').innerText()).trim());
      }
      const cards = await body.locator(':scope>section').evaluateAll(nodes => nodes.map(node => {
        const { backgroundColor, borderRadius } = getComputedStyle(node);
        const { top, bottom } = node.getBoundingClientRect();
        return { backgroundColor, borderRadius, top, bottom };
      }));
      for (const [index, card] of cards.entries()) {
        assert.equal(card.backgroundColor, 'rgb(255, 255, 255)');
        assert.equal(card.borderRadius, '16px');
        if (index) assert.ok(card.top - cards[index - 1].bottom >= 14);
      }
      const tabs = navigation.locator('.dsh-super-code-settings-tabs');
      const sidebarTabs = page.locator('.dsh-super-code-workspace-navigation');
      const appearance = node => ({
        rail: getComputedStyle(node).borderRadius,
        pill: getComputedStyle(node, '::before').borderRadius,
        fill: getComputedStyle(node, '::before').backgroundColor,
      });
      assert.deepEqual(await tabs.evaluate(appearance), await sidebarTabs.evaluate(appearance));
      for (const [dark, canvas, card] of [[false, 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'], [true, 'rgb(29, 37, 50)', 'rgb(37, 43, 53)']]) {
        await page.evaluate(dark => document.body.toggleAttribute('data-ds-dark-theme', dark), dark);
        const colors = await navigation.locator('..').evaluate(node => [
          getComputedStyle(node).backgroundColor,
          getComputedStyle(node).backgroundImage,
          getComputedStyle(node.querySelector('.dsh-super-code-settings-body>section')).backgroundColor,
        ]);
        assert.deepEqual(colors, [canvas, 'none', card]);
        assert.deepEqual(await tabs.evaluate(appearance), await sidebarTabs.evaluate(appearance));
      }
      await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'));
      for (const [reducedMotion, duration] of [['no-preference', '0.39s'], ['reduce', '0.16s']]) {
        await page.emulateMedia({ reducedMotion });
        await tabs.locator('#super-code-tab-home').click();
        await tabs.locator('#super-code-tab-preset').click();
        const animation = await tabs.evaluate(node => {
          const style = getComputedStyle(node, '::before');
          return { duration: style.transitionDuration.split(',')[0], easing: style.transitionTimingFunction };
        });
        assert.equal(animation.duration, duration);
        assert.equal(animation.easing.includes('1.037'), reducedMotion === 'no-preference');
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await navigation.getByRole('button',{name:'预设配置',exact:true}).click();
      await page.locator('#super-code-display-name').fill('保留连续滚动前的预设草稿');
      for(const key of [...order,...order.toReversed()]){
        await body.evaluate((node,key)=>node.scrollTop=node.querySelector('[data-section='+key+']').offsetTop,key);
        await page.locator('#super-code-tab-'+key+'[aria-current=location]').waitFor();
      }
      await navigation.getByRole('button',{name:'预设配置',exact:true}).click();
      const nameInput=body.locator('#super-code-display-name');
      assert.equal(await nameInput.inputValue(),'保留连续滚动前的预设草稿');
      await nameInput.focus();
      await body.hover();
      assert.deepEqual(await scrollLayout(),{...withoutScrollbar,scrollbar:'thin'});
      await page.mouse.move(0,0);
      assert.deepEqual(await scrollLayout(),withoutScrollbar);
      assert.equal(await nameInput.evaluate(node=>document.activeElement===node),true);
      const position=await body.evaluate(node=>node.scrollTop);
      assert.ok(Math.abs(await body.locator('#super-code-panel-preset').evaluate(node=>node.offsetTop)-position)<=1);
      const heading=body.locator('#super-code-panel-preset .dsh-super-code-settings-page-heading');
      const startHeading=await heading.boundingBox();
      await body.evaluate(node=>{node.scrollTop+=80;});
      assert.ok(Math.abs((await heading.boundingBox()).y-startHeading.y)<=1);
      assert.equal(await heading.evaluate(node=>{
        const bounds=node.getBoundingClientRect();
        const scrollArea=node.closest('.dsh-super-code-settings-body');
        const viewport=scrollArea.getBoundingClientRect();
        const card=node.parentElement.getBoundingClientRect();
        const center=(bounds.left+bounds.right)/2;
        return bounds.top===viewport.top && Math.abs(bounds.left-card.left)<=1 && Math.abs(bounds.right-card.right)<=1 &&
          node.contains(document.elementFromPoint(center,viewport.top+.25)) &&
          !scrollArea.contains(document.elementFromPoint(center,viewport.top-1));
      }),true);
      await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''));
      const { x, y, width } = await heading.boundingBox();
      const image = await page.screenshot({ scale: 'css' });
      const pixels = await page.evaluate(async ({ image, x, y, width }) => {
        const picture = new Image();
        picture.src = `data:image/png;base64,${image}`;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.width; canvas.height = picture.height;
        const context = canvas.getContext('2d');
        context.drawImage(picture, 0, 0);
        return [x - 2, x + 2, x + width - 3, x + width + 2].map(left =>
          [...context.getImageData(Math.floor(left), Math.ceil(y) + 2, 1, 1).data].slice(0, 3));
      }, { image: image.toString('base64'), x, y, width });
      assert.deepEqual(pixels, Array.from({length: 4}, () => [29, 37, 50]));
      await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'));
      await heading.locator('h2>button').click();
      assert.ok(Math.abs(await body.evaluate(node=>node.scrollTop)-position)<=1);
      await body.hover();await page.mouse.wheel(0,500);
      await page.waitForFunction(previous=>document.querySelector('.dsh-super-code-settings-body').scrollTop>previous,position);
      const after=await navigation.boundingBox();assert.equal(after.y,before.y);assert.equal(after.height,before.height);
      await navigation.getByRole('button',{name:'首页',exact:true}).click();
      assert.equal(await body.evaluate(node=>node.scrollTop),0);
      await capture(page,'06-连续配置-顶部导航');
    });
    await t.test('点击分组后，上方异步内容出现仍停在目标；手动滚动可以离开',async()=>{
      const body=page.locator('.dsh-super-code-settings-body'),navigation=page.locator('.dsh-super-code-settings-navigation');
      await navigation.getByRole('button',{name:'预设 Skill',exact:true}).click();
      await body.evaluate(node=>{
        node.style.overflowAnchor='none';
        const content=document.createElement('div');content.dataset.lateSettings='';content.style.height='640px';
        node.querySelector('[data-section=tools]').append(content);
      });
      await page.waitForFunction(()=>{
        const body=document.querySelector('.dsh-super-code-settings-body'),target=body.querySelector('[data-section=skills]');
        return Math.abs(target.offsetTop-body.scrollTop)<2;
      });
      assert.equal(await navigation.getByRole('button',{name:'预设 Skill',exact:true}).getAttribute('aria-current'),'location');
      const position=await body.evaluate(node=>node.scrollTop);
      await body.hover();await page.mouse.wheel(0,300);
      await page.waitForFunction(previous=>document.querySelector('.dsh-super-code-settings-body').scrollTop>previous+100,position);
      await body.evaluate(node=>{node.querySelector('[data-late-settings]').remove();node.style.overflowAnchor='';});
      await navigation.getByRole('button',{name:'首页',exact:true}).click();
      assert.equal(await body.evaluate(node=>node.scrollTop),0);
    });
    await t.test('较矮的宿主设置区只滚正文，首尾标签保持相同选中和完整焦点样式',async()=>{
      const host=page.locator('.settings-host'),nav=page.locator('.dsh-super-code-settings-navigation');
      for(const height of [520,680]){
        await host.evaluate((node,height)=>node.style.height=height+'px',height);
        await page.waitForFunction(()=>{const host=document.querySelector('.settings-host');return host.scrollHeight<=host.clientHeight+1});
        const before=await nav.boundingBox();
        await page.locator('#super-code-tab-home').focus();
        let appearance;
        for(const key of ['End','ArrowLeft','Home']){
          await page.keyboard.press(key);
          const selected=page.locator('.dsh-super-code-settings-tabs>button[aria-current=location]');
          await selected.evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished)));
          assert.equal(await selected.evaluate(node=>node.matches(':focus-visible')),true);
          const style=await selected.evaluate(node=>{const s=getComputedStyle(node);return {background:s.backgroundColor,radius:s.borderRadius,outline:s.outlineStyle,offset:s.outlineOffset}});
          assert.equal(style.outline,'solid');assert.ok(parseFloat(style.offset)<0);
          if(appearance)assert.deepEqual(style,appearance);else appearance=style;
          assert.equal(await host.evaluate(node=>node.scrollTop),0);
          assert.equal((await nav.boundingBox()).y,before.y);
        }
      }
      await host.evaluate(node=>node.style.height='calc(100vh - 220px)');
    });
    await t.test('右侧三个入口始终横向排列，窄栏保留完整文字与内容空间',async()=>{
      const sidebar=page.locator('main>aside'),nav=page.locator('.dsh-super-code-workspace-navigation');
      for(const language of ['zh','en']){
        await page.evaluate(language=>window.test.locale(language),language);
        for(const width of [240,260,280,340]){
          await sidebar.evaluate((node,width)=>{node.style.width=width+'px';node.style.minWidth='0'},width);
          for(const section of ['tree','memory','tasks']){
            await nav.locator(`[data-workspace-section=${section}]`).click();
            const icons=nav.locator('button>.dsh-super-code-glyph:visible');
            assert.equal(await icons.count(),3,language+' '+width+'px '+section);
          }
          const layout=await nav.evaluate(node=>({height:node.getBoundingClientRect().height,width:node.clientWidth,scroll:node.scrollWidth,buttons:[...node.querySelectorAll('button')].map(button=>({y:button.getBoundingClientRect().y,left:button.getBoundingClientRect().left,right:button.getBoundingClientRect().right,clipped:button.querySelector('span').scrollWidth>button.querySelector('span').clientWidth}))}));
          assert.ok(layout.height<=48,JSON.stringify(layout));
          assert.ok(layout.scroll<=layout.width,JSON.stringify(layout));
          for(let index=1;index<layout.buttons.length;index++)assert.ok(layout.buttons[index].left-layout.buttons[index-1].right>=3.9);
          assert.equal(new Set(layout.buttons.map(button=>button.y)).size,1);
          assert.equal(layout.buttons.some(button=>button.clipped),false,language+' '+width+'px');
          assert.equal(await nav.locator('button[aria-pressed=true]').count(),1);
        }
      }
      await sidebar.evaluate(node=>{node.style.width='';node.style.minWidth=''});
      await page.evaluate(()=>window.test.locale('zh'));
    });
    await t.test('Vetta 设置尺寸、明暗主题和窄栏适配',async()=>{
      await page.getByRole('button',{name:'预设 Skill',exact:true}).click();
      const metrics=await page.locator('.dsh-super-code-settings-body').evaluate(node=>({width:node.getBoundingClientRect().width,inset:node.querySelector('section').getBoundingClientRect().left-node.getBoundingClientRect().left,title:getComputedStyle(node.querySelector('h2')).fontSize,row:getComputedStyle(node.querySelector('.dsh-super-code-setting-row')).paddingBlockStart}));
      assert.ok(metrics.width<=680); assert.equal(metrics.inset,32); assert.equal(metrics.title,'20px'); assert.equal(metrics.row,'10px');
      await page.evaluate(()=>window.test.theme(true));
      const darkSurface = await page.locator('#super-code-panel-skills').evaluate(node => ({
        card: getComputedStyle(node).backgroundColor,
        canvas: getComputedStyle(node.closest('.dsh-super-code-settings')).backgroundColor,
      }));
      assert.equal(darkSurface.card, 'rgb(37, 43, 53)');
      assert.notEqual(darkSurface.card, darkSurface.canvas);
      await capture(page,'02-插件设置-Skill-中文深色');
      await page.evaluate(()=>window.test.locale('en')); await capture(page,'03-设置与侧栏-英文深色');
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.locator('.dsh-super-code-settings').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      assert.ok(await page.locator('.dsh-super-code-settings-navigation').evaluate(node=>node.getBoundingClientRect().height<=64));
      await page.locator('#super-code-tab-connection').click();
      await page.locator('#super-code-tab-connection[aria-current=location]').waitFor();
      assert.ok(await page.locator('#super-code-tab-connection').evaluate(node=>{const box=node.getBoundingClientRect(),parent=node.parentElement.getBoundingClientRect();return box.x>=parent.x-1&&box.right<=parent.right+1}));
      assert.equal(await page.locator('.dsh-super-code-settings-navigation .dsh-super-code-glyph:visible').count(),8);
      assert.equal(await page.locator('.dsh-super-code-settings-tab-copy:visible').count(),8);
      await capture(page,'04-设置与侧栏-英文窄屏');
      await page.evaluate(()=>window.test.theme(false)); await capture(page,'05-设置与侧栏-英文窄屏浅色');
      assert.deepEqual(errors,[]);
    });
    await page.close();
  });
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
