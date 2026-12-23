import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const entry = `
import React, { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { StrengthSettingsPanel } from './builtin/settings/strength.js';
import { Files } from './builtin/workbench/components/Files.jsx';
import { createWorkbench } from './builtin/workbench/controller.js';
import { ToolSettings } from './builtin/settings/tools.js';
import { DirectoryRecovery } from './client/workbench/directory.js';
import { BrowserPanel } from './builtin/workbench/browser/Browser.jsx';
import { FileCompare } from './builtin/workbench/components/FileCompare.jsx';
import { createFileSearch } from './builtin/workbench/file-search.js';
import { Locations } from './builtin/workbench/components/PanelContent.jsx';
import { Replace } from './builtin/workbench/components/Replace.jsx';
import { Navigator } from './builtin/workbench/components/Navigator.jsx';
const root = createRoot(document.querySelector('#root'));
const t = id => id, ok = value => ({ok:true,value}), fail = {ok:false};
const Button = props => <button {...props} />;
const routes = {
  strength() {
    const probe = { searches: [], saves: 0 }; window.probe = probe;
    const list = { phase: 'ready', ids: ['old', 'fresh'], byId: {
      old: { id: 'old', title: 'Old body match' }, fresh: { id: 'fresh', title: 'Fresh body match' },
    } };
    const state = { configuration: { defaultStrength: 'balanced', overrides: {} } };
    const subscribe = () => () => {};
    const store = { getSnapshot: () => state, subscribe, save: () => { probe.saves++; } };
    const sessions = { list: { getSnapshot: () => list, subscribe }, search: query => new Promise(resolve => {
      probe.searches.push({ query, resolve: id => resolve(id === 'disabled' ? { ok: false, error: { code: 'gateway/internal',
        message: 'session search failed: SessionQueryError: session search is disabled: this deployment configures the session-query index with openAt "never"' } }
        : id ? ok({ items: [{ sessionId: id }], hasMore: false }) : fail) });
    }) };
    return <StrengthSettingsPanel id="strength" store={store} sessions={sessions} t={t} />;
  },
  fileTree() {
    const probe = { roots: 0, scans: 0, permit: false }; window.probe = probe;
    const controller = createWorkbench({
      fileOperation: async () => ({ path: '/demo' }),
      async list(path) {
        if (path !== '') throw Error('Expected the root directory');
        probe.roots++;
        if (!probe.permit) throw Error('Root directory permission denied');
        return { entries: [{ path: 'recovered.txt', name: 'recovered.txt', type: 'file' }], truncated: false };
      },
      project: async () => { probe.scans++; return { files: [], truncated: false }; },
    }, t);
    function Tree() {
      const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
      return <><div id="editor" /><Files snapshot={snapshot} workbench={controller} t={key => key === 'rootDirectoryReadFailed' ? '{error}' : key} Button={Button} visible /></>;
    }
    const start = () => {
      const editor = document.querySelector('#editor');
      if (!editor) { requestAnimationFrame(start); return; }
      void controller.attach(editor, document.body);
    };
    requestAnimationFrame(start);
    return <Tree />;
  },
  tools() {
    const profile = {id:'builtin:standard',name:'standard',tools:[],execution:'native',shell:'standard'};
    const configuration = {activeId:profile.id,custom:[]};
    const snapshot = {builtins:[profile],catalog:[],writable:true,sessions:[]};
    const endpoint = {polls:0,reads:0,failedPolls:0}; window.probe = endpoint;
    const listeners = new Set();
    let state = {};
    const editor = {subscribe:fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}, getSnapshot:()=>state,
      flush:async()=>{}, hasChanges:()=>false, receive:value=>{state={snapshot:value,draft:configuration}; for(const listener of listeners) listener()}};
    const api = {readConfig:async()=>{endpoint.reads++; return location.hash === '#initial' && endpoint.reads === 1 ? fail : ok(snapshot)},
      status:async()=>{ endpoint.polls++; if (location.hash === '#status' && endpoint.polls === 1) {endpoint.failedPolls++;return fail} return ok([]) }};
    return <ToolSettings api={api} editor={editor} t={t} active />;
  },
  directory() {
    const probe = {reads:0, lists:0, misses:0}; window.probe = probe;
    const missing = ok({state:'missing',cwd:'/previous/project',sequence:3});
    const api = {directory:async()=>{
      if (++probe.reads === 1 && location.hash === '#slow') return await new Promise(resolve=>{probe.reject=()=>resolve(fail)});
      return missing;
    }};
    const directoryApi = {directories:async()=>{
      const count=++probe.lists;
      if ((location.hash === '#retry' && count === 1) || (location.hash === '#stale' && count === 2)) {probe.misses++;return fail}
      return ok({items:[{path:'/previous/choice',title:'Previously suggested project',available:true}],picker:'browse'});
    }};
    const item = {};
    const useSessions = selector => selector({byId:{demo:item}});
    return <DirectoryRecovery sessionId="demo" useSessions={useSessions} api={api} directoryApi={directoryApi} openSession={()=>{}} t={t} />;
  },
  compare() {
    const listeners = new Set();
    let snapshot = {panel:{kind:'fileCompare',id:'compare',path:'base.txt'}};
    const probe={calls:0,permit:false}; window.probe=probe;
    const workbench={subscribe:fn=>{listeners.add(fn); return ()=>listeners.delete(fn)},snapshot:()=>snapshot,
      panel(value){snapshot={panel:value}; for(const listener of listeners) listener()},
      async list(path){probe.calls++; if (!path) return location.hash === '#truncated' ? {entries:[],truncated:true} : {entries:[{type:'directory',path:'restricted'}]};
        if (!probe.permit) throw Error('Permission denied by fixture'); return {entries:[{type:'file',path:'restricted/restored.txt'}]};}};
    workbench.files = createFileSearch(workbench.list);
    return <FileCompare panel={snapshot.panel} workbench={workbench} t={t} Button={Button} />;
  },
  navigator() {
    const probe = { permit: false }; window.probe = probe;
    const controller = createWorkbench({ async list() {
      if (!probe.permit) throw Error('Directory unavailable');
      return { entries: [{ type:'file',path:'recovered.txt' }] };
    } }, t);
    controller.panel({ kind: 'navigate' });
    function Navigation() {
      const { panel } = useSyncExternalStore(controller.subscribe, controller.snapshot);
      return <Navigator panel={panel} workbench={controller} Button={Button} t={t} />;
    }
    return <Navigation />;
  },
  project() {
    const listeners = new Set();
    const replacing = location.hash === '#replace';
    const probe = { scans: 0 }; window.probe = probe;
    let snapshot = { panel:{kind:'projectReplace',id:'replace'}, searchQuery:{search:'needle',replace:'new',directory:'',include:'',exclude:'',regexp:false,caseSensitive:false,wholeWord:false}, localSearchIndex:[] };
    const update = value => { snapshot = {...snapshot,...value}; for (const listener of listeners) listener() };
    const workbench = { snapshot:()=>snapshot, subscribe:fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}, panel:panel=>update({panel}),
      setSearchQuery:patch=>update({searchQuery:{...snapshot.searchQuery,...patch}}),
      async *searchProject() { const skipped = ++probe.scans === 1; yield {kind:'done',scanned:1,skipped:Number(skipped),largeSkipped:replacing ? Number(skipped) : 0,changedSkipped:replacing ? 0 : Number(skipped)}; } };
    return replacing ? <Replace workbench={workbench} Button={Button} t={t} /> : <Locations data={{id:'search'}} search workbench={workbench} Button={Button} t={t} />;
  },
  browser() {
    const queue=[];
    let wake;
    const probe={calls:0, connections:0, actions:[]}; window.probe=probe;
    if (location.hash === '#painting') {
      window.Image = class extends Image {
        set onload(callback) {
          super.onload = callback && (() => {
            if (probe.blockPaint) probe.finishPaint = callback;
            else callback();
          });
        }
      };
    }
    const canvas=document.createElement('canvas'); canvas.width=320; canvas.height=240;
    const jpeg=canvas.toDataURL('image/jpeg').split(',')[1];
    probe.frame=url=>{queue.push({url,kind:'frame',width:320,height:240,data:jpeg}); wake?.()};
    probe.disconnect=()=>{queue.push({kind:'closed',error:'WORKBENCH_BROWSER_CLOSED'}); wake?.()};
    const api={enabled:location.hash !== '#check', appendDraft:async value=>{probe.sent=value},
      async availability(){probe.calls++; if (location.hash === '#check' && probe.calls===1) throw Error('Capability check failed'); return {available:true}},
      async connect(){probe.connections++; let stopped=false; return {async *frames(){while (!stopped) { if(queue.length) yield queue.shift(); else await new Promise(resolve=>{wake=resolve})}},
        async command(action){probe.actions.push(action.action); if(action.action === 'select') return await new Promise(resolve=>{probe.finish=(url,text)=>{probe.finished=true;resolve({element:{url,text,selector:'#'+text,tag:'button',rect:{x:0,y:0,width:10,height:10}}})}})},
        close:async()=>{stopped=true; wake?.()}, activate:async()=>{}}}};
      return <BrowserPanel api={api} Button={Button} t={t} resizing={false} />;
  }
};
root.render(routes[location.pathname.slice(1)]());
`
const compiled = await build({ stdin: { contents: entry, resolveDir: repo, loader: 'jsx' }, bundle: true, write: false })
const server = createServer((req, res) => {
  if (req.url === '/app.js') { res.setHeader('content-type', 'text/javascript'); res.end(compiled.outputFiles[0].contents); return }
  res.end('<!doctype html><meta charset="utf-8"><style>.sc-browser-viewport{width:320px;height:240px}.sc-browser-screen{position:relative}.sc-browser-screen canvas{width:100%;height:100%}.sc-wb-compare-files,.sc-wb-file-tree,.sc-wb-navigator-list .sc-wb-git-file-list{height:240px;position:relative}</style><main id="root"></main><script src="/app.js"></script>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ headless: true, executablePath: process.env.SC_TEST_EXECUTABLE || undefined })
const run = (name, path, check) => test(name, { timeout: 10000 }, async () => {
  const page = await browser.newPage()
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/${path}`)
    await check(page)
    assert.deepEqual(errors, [])
  } finally { await page.close() }
})
async function startBrowserSelection(page) {
  await page.locator('[data-ready="true"]').waitFor()
  await page.evaluate(() => { window.probe.finish = null })
  await page.getByRole('button', { name: 'browserPick' }).click()
  await page.getByRole('img', { name: 'browserViewport' }).click()
  await page.waitForFunction(() => !!window.probe.finish)
}

async function selectBrowserElement(page, url, label) {
  await startBrowserSelection(page)
  await page.evaluate(([url, label]) => window.probe.finish(url, label), [url, label])
  await page.getByText(label, { exact: true }).waitFor()
}

try {
  await Promise.all([
    run('a failed preset-strength message search can be retried without changing the query', 'strength', async page => {
      const field = page.getByRole('searchbox')
      await field.fill('needle')
      await page.waitForFunction(() => window.probe.searches.length === 1)
      await page.evaluate(() => window.probe.searches[0].resolve())
      await page.getByText('strength.searchFailed', { exact: true }).waitFor()
      assert.equal(await page.getByText('strength.noMatches', { exact: true }).count(), 0)
      await page.getByRole('button', { name: 'strength.retrySearch' }).click()
      await page.waitForFunction(() => window.probe.searches.length === 2)
      await page.evaluate(() => window.probe.searches[1].resolve('fresh'))
      await page.getByText('Fresh body match', { exact: true }).waitFor()
      assert.equal(await field.inputValue(), 'needle')
      assert.deepEqual(await page.evaluate(() => [window.probe.searches.map(item => item.query), window.probe.saves]), [['needle', 'needle'], 0])
    }),
    run('a host with message search disabled keeps title matches without offering a futile retry', 'strength', async page => {
      await page.getByRole('searchbox').fill('Fresh body match')
      await page.waitForFunction(() => window.probe.searches.length === 1)
      await page.evaluate(() => window.probe.searches[0].resolve('disabled'))
      await page.getByText('strength.searchDisabled', { exact: true }).waitFor()
      await page.getByText('Fresh body match', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'strength.retrySearch' }).count(), 0)
    }),
    run('returning to a previous search term does not show its previous body matches', 'strength', async page => {
      const field = page.getByRole('searchbox')
      await field.fill('needle')
      await page.waitForFunction(() => window.probe.searches.length === 1)
      await page.evaluate(() => window.probe.searches[0].resolve('old'))
      await page.getByText('Old body match', { exact: true }).waitFor()
      await field.fill('other')
      await page.waitForFunction(() => window.probe.searches.length === 2)
      await field.fill('needle')
      await page.waitForFunction(() => window.probe.searches.length === 3)
      assert.equal(await page.getByText('Old body match', { exact: true }).count(), 0)
      await page.getByText('strength.loading', { exact: true }).waitFor()
      await page.evaluate(() => { window.probe.searches[2].resolve('fresh'); window.probe.searches[1].resolve('old') })
      await page.getByText('Fresh body match', { exact: true }).waitFor()
      assert.equal(await page.getByText('Old body match', { exact: true }).count(), 0)
    }),
    run('the file tree retries a failed project root and resumes indexing', 'fileTree', async page => {
      await page.waitForFunction(() => window.probe.roots === 1)
      const error = page.getByRole('alert').filter({ hasText: 'Root directory permission denied' })
      await error.waitFor()
      await page.evaluate(() => { window.probe.permit = true })
      await error.getByRole('button', { name: 'retryOperation' }).click()
      await page.getByRole('button', { name: 'recovered.txt' }).waitFor()
      await error.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.probe.scans === 1)
      assert.equal(await page.evaluate(() => window.probe.roots), 2)
    }),
    run('hidden tool settings pause status reads and resume immediately', 'tools', async page => {
      await page.getByText('tools.mode.standard', { exact: true }).first().waitFor()
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForTimeout(2100)
      assert.equal(await page.evaluate(() => window.probe.polls), 0)
      await page.evaluate(() => {
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForFunction(() => window.probe.polls === 1, null, { timeout: 1000 })
    }),
    run('a successful status poll clears the tool status error', 'tools#status', async page => {
      const error = page.getByText('tools.error.readStatus', { exact: true })
      await error.waitFor()
      await page.waitForFunction(() => window.probe.polls >= 2)
      await error.waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.probe.reads), 1)
    }),
    run('tool settings retry the initial configuration read automatically', 'tools#initial', async page => {
      await page.getByText('tools.error.readConfiguration', { exact: true }).waitFor()
      await page.getByText('tools.mode.standard', { exact: true }).first().waitFor()
      assert.equal(await page.evaluate(() => window.probe.reads), 2)
    }),
    run('rechecks a directory when a refresh arrives during an unsuccessful request', 'directory#slow', async page => {
      await page.waitForFunction(() => !!window.probe?.reject)
      await page.waitForTimeout(650)
      await page.evaluate(() => window.probe.reject())
      await page.getByRole('dialog').waitFor()
      assert.equal(await page.evaluate(() => window.probe.reads), 2)
    }),
    run('a directory options failure can be retried inside the dialog', 'directory#retry', async page => {
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByRole('button', { name: 'directory.choose' }).isDisabled(), true)
      assert.equal(await page.getByRole('button', { name: 'directory.continue' }).isDisabled(), true)
      await page.getByRole('button', { name: 'directory.retryChoices' }).click()
      await page.getByRole('radio', { name: 'Previously suggested project' }).waitFor()
      assert.equal(await page.getByRole('alert').count(), 0)
    }),
    run('a failed fresh directory load leaves no previous selection actionable', 'directory#stale', async page => {
      const radio = page.getByRole('radio', { name: 'Previously suggested project' })
      await radio.waitFor()
      await radio.press('Space')
      await page.waitForFunction(() => document.querySelector('input[type=radio]')?.checked)
      await page.getByRole('button', { name: 'preset.cancel' }).click()
      await page.getByRole('button', { name: 'directory.switch' }).click()
      await page.getByRole('alert').waitFor()
      assert.equal(await radio.count(), 0)
      assert.equal(await page.getByRole('button', { name: 'directory.continue' }).isDisabled(), true)
    }),
    run('file comparison can scan again after directory permissions change', 'compare', async page => {
      const error = page.getByRole('alert')
      await error.waitFor()
      const target = page.getByRole('textbox', { name: 'fileCompareTarget' })
      await target.fill('restored.txt')
      assert.equal(await page.getByText('noResults', { exact: true }).count(), 0)
      await page.evaluate(() => { window.probe.permit = true })
      await page.getByRole('button', { name: 'fileSearchRetry' }).click()
      await page.getByRole('button', { name: 'restricted/restored.txt' }).waitFor()
      await error.waitFor({ state: 'hidden' })
      assert.equal(await target.inputValue(), 'restored.txt')
    }),
    run('a truncated file comparison does not claim that the whole project was searched', 'compare#truncated', async page => {
      await page.getByText('fileSearchLimit').waitFor()
      assert.equal(await page.getByText('noResults', { exact: true }).count(), 0)
    }),
    run('quick open preserves the file query after an incomplete scan', 'navigator', async page => {
      const field = page.getByRole('combobox', { name: 'navigate' })
      await field.fill('recovered')
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByText('noResults', { exact: true }).count(), 0)
      await page.evaluate(() => { window.probe.permit = true })
      await page.getByRole('button', { name: 'fileSearchRetry' }).click()
      await page.getByRole('option', { name: /recovered.txt/ }).waitFor()
      assert.equal(await field.inputValue(), 'recovered')
    }),
    run('project search can retry files changed during the scan with the same query', 'project#search', async page => {
      await page.getByText('searchChangedSkipped', { exact: true }).waitFor()
      assert.equal(await page.getByText('noResultsInCheckedFiles', { exact: true }).count(), 1)
      await page.getByRole('button', { name: 'retryOperation' }).click()
      await page.getByText('noResults', { exact: true }).waitFor()
      assert.equal(await page.getByRole('combobox', { name: 'search' }).inputValue(), 'needle')
    }),
    run('project replacement previews distinguish skipped files from a complete empty result', 'project#replace', async page => {
      const scan = page.getByRole('button', { name: 'replacePreview' })
      await scan.click()
      await page.getByText(/replaceLargeSkipped/).waitFor()
      assert.equal(await page.getByText('noResultsInCheckedFiles', { exact: true }).count(), 1)
      await scan.click()
      await page.getByText('noResults', { exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'replaceWith' }).inputValue(), 'new')
    }),
    run('browser capability checks offer a retry after a failed read', 'browser#check', async page => {
      const error = page.getByRole('alert')
      await error.waitFor()
      assert.equal(await page.getByText('browserChecking', { exact: true }).count(), 0)
      const toggle = page.getByRole('checkbox', { name: 'browserEnable' })
      assert.equal(await toggle.isDisabled(), true)
      await page.getByRole('button', { name: 'retryOperation' }).click()
      await page.waitForFunction(() => !document.querySelector('[aria-label="browserEnable"]').disabled)
      await error.waitFor({ state: 'hidden' })
    }),
    run('a browser disconnect clears element notes and allows reconnect in place', 'browser', async page => {
      const url = 'https://example.test/'
      await page.evaluate(url => window.probe.frame(url), url)
      await selectBrowserElement(page, url, 'old element')
      await page.getByRole('textbox', { name: 'browserNote' }).fill('old note')
      await page.evaluate(() => window.probe.disconnect())
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'browserNote' }).count(), 0)
      assert.equal(await page.getByRole('checkbox', { name: 'browserEnable' }).isChecked(), true)
      await page.getByRole('button', { name: 'browserReconnect' }).click()
      await page.waitForFunction(() => window.probe.connections === 2)
      await page.evaluate(url => window.probe.frame(url), url)
      await selectBrowserElement(page, url, 'new element')
      assert.equal(await page.getByRole('textbox', { name: 'browserNote' }).inputValue(), '')
    }),
    run('browser commands on a new connection do not wait for a stalled old one', 'browser', async page => {
      const url = 'https://example.test/'
      await page.evaluate(url => window.probe.frame(url), url)
      await startBrowserSelection(page)
      const finishOld = () => window.probe.finish('https://example.test/', 'late element')
      await page.evaluate(() => window.probe.disconnect())
      await page.getByRole('alert').waitFor()
      await page.getByRole('button', { name: 'browserReconnect' }).click()
      await page.waitForFunction(() => window.probe.connections === 2)
      await page.evaluate(url => window.probe.frame(url), url)
      await page.getByRole('button', { name: 'browserReload' }).click()
      await page.waitForFunction(() => window.probe.actions.includes('reload'))
      await page.evaluate(finishOld)
      assert.equal(await page.getByText('late element', { exact: true }).count(), 0)
    }),
    run('the displayed browser frame still accepts clicks while the next frame is decoding', 'browser#painting', async page => {
      const url = 'https://example.test/'
      await page.evaluate(url => window.probe.frame(url), url)
      await page.locator('[data-ready="true"]').waitFor()
      await page.evaluate(url => { window.probe.blockPaint = true; window.probe.frame(url) }, url)
      await page.waitForFunction(() => !!window.probe.finishPaint)
      await page.getByRole('img', { name: 'browserViewport' }).click()
      await page.waitForFunction(() => window.probe.actions.includes('click'), null, { timeout: 1500 })
      await page.evaluate(() => { window.probe.finishPaint(); window.probe.finishPaint = null; window.probe.frame('https://another.example.test/') })
      await page.waitForFunction(() => !!window.probe.finishPaint)
      await page.locator('[data-ready="false"]').waitFor()
      await page.getByRole('img', { name: 'browserViewport' }).click()
      assert.equal(await page.evaluate(() => window.probe.actions.filter(action => action === 'click').length), 1)
    }),
    run('a browser note only belongs to one selected element', 'browser#note', async page => {
      const note = page.getByRole('textbox', { name: 'browserNote' })
      await page.getByRole('textbox', { name: 'browserAddress' }).waitFor()
      await page.evaluate(() => window.probe.frame('https://old.example/'))
      await selectBrowserElement(page, 'https://old.example/', 'old-element')
      await note.fill('description for the old element')
      await page.evaluate(() => window.probe.frame('https://new.example/'))
      await note.waitFor({ state: 'hidden' })
      await selectBrowserElement(page, 'https://new.example/', 'new-element')
      assert.equal(await note.inputValue(), '')
      assert.equal(await page.getByRole('button', { name: 'browserAddNote' }).isDisabled(), true)
    }),
    run('late element selections cannot appear on a new browser page', 'browser#race', async page => {
      const address = page.getByRole('textbox', { name: 'browserAddress' })
      await address.waitFor()
      await page.evaluate(() => window.probe.frame('https://old.example/'))
      await startBrowserSelection(page)
      await page.evaluate(() => window.probe.frame('https://new.example/'))
      await page.waitForFunction(() => document.querySelector('[aria-label="browserAddress"]').value === 'https://new.example/')
      await page.evaluate(() => window.probe.finish('https://old.example/', 'old-element'))
      await page.waitForFunction(() => window.probe.finished)
      // Allow the selection promise and React update to settle before asserting its absence.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await page.getByText('old-element', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('textbox', { name: 'browserNote' }).count(), 0)
    }),
  ])
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)) }
