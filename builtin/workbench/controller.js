import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { SymbolIndex } from './analysis/index.js';
import { createEditor } from './editor/view.js';
import { readingScopeHead } from './editor/scope.js';
import { defaults } from './editor/preferences.js';
import { createEditorPreference } from './preference.js';
import { createLayoutPreference } from './layout.js';
import { wordAt } from './editor/code-info.js';
import { createSelectionAssistant } from './assistant/controller.js';
import { message, errorText } from './locales.js';
import { createReading } from './reading/controller.js';
import { createAnalyzer } from './analysis/background.js';
import { createBuffer } from './buffer.js';
import { createLargeBuffer } from './editing/large-buffer.js';
import { createChanges, isGitRead } from './git/changes.js';
import { createFileSearch } from './file-search.js';
import { createProject } from './editing/project.js';
import { asText, textChanges } from './editing/history.js';
import { createAutosave } from './editing/autosave.js';
import { undoEdit, replaceFiles, operateFiles } from './editing/actions.js';
import { moveMapEntry } from './editing/move.js';
import { readReplacement, remainingReplacements } from './editing/replace.js';
import { readSaveConflict, applySaveConflict } from './editing/save-conflict.js';
import { createWorkspaceRecovery } from './recovery.js';
import { createDraftRecovery } from './draft-recovery.js';
import { connectStudy } from './study-store.js';
import { captureDraft, restoreDraft } from './editing/drafts.js';
import { readTextFile } from './editing/file-format.js';
import { BROWSER_TAB, createTabs, createClosedTabs, tabsToClose } from './tabs.js';
import { createEditorGroups } from './editor/groups.js';
import { createWindowRoute } from './windows/route.js';
import { createPanelWindowView, createWindowView } from './windows/view.js';
import { diffLines } from 'diff';
import { compareText, MAX_DIFF_LINES } from '../../src/workbench/git/text-diff.ts';
import { uniqueId } from './id.js';
import { untilAborted } from './until-aborted.js';
import { locationBatches, projectSearchDefaults } from '../../src/workbench/search-query.ts';
import { externalDefinitions } from './analysis/environment.js';
import { createSharedBrowser } from './browser/session.js';
import { createEnvironmentPreference } from './environment-preference.js';

const projectViews = new WeakMap();
const detachedIndexes = new Set();
const isSaveConflict = error => /\b(?:WORKBENCH_CONFLICT|FS_STALE_VERSION)\b/.test(error.message);

function collectBuffers(project, paths) {
  for (const path of paths) {
    const doc = project.documents.get(path);
    if (!doc || doc.dirty || doc.pinned || [...project.conversationScopes.values()].some(store => store.files.get(path)?.length)) continue;
    if ([...(projectViews.get(project) || [])].some(documents => documents.has(path))) continue;
    project.documents.delete(path);
  }
}

export function createWorkbench(api, t, { projects = new Map(), translationLanguage, settings: preference = createEditorPreference(localStorage), layout = createLayoutPreference(localStorage), sharedIndex, historyOwner, sharedBrowser, pane = false, session, draftStore, draftRecovery, stopRecovery, closedTabs = createClosedTabs(), studyStore, studyScope = studyStore } = {}) {
  const analyzer = createAnalyzer(), documents = new Map(), states = new Map(), subscribers = new Set(), directories = new Map(), listings = new Map();
  const index = sharedIndex || new SymbolIndex(analyzer.analyze, { read: async (file, signal) => project.documents.get(file)?.text ?? (await api.read(file, signal)).text,
    external: async (file, name, offset, source, signal) => {
      await binding;
      const target = project, state = target.environment.snapshot(), paths = state.paths;
      if (state.invalid) throw new Error(t('settingInvalid'));
      const result = await externalDefinitions(api, analyzer.analyze, paths, file, name, offset, source, signal);
      if (project !== target || paths !== target.environment.snapshot().paths) throw new DOMException('Workspace changed', 'AbortError');
      return result;
    } });
  let editor, current = null, generation = 0, opening, loadingFile, diskRequest, scanning, timer, preferences = defaults(), disposed = false;
  let scannedProject, indexedProjectRevision, projectWatcher, refreshPending = false;
  const diskSymbols = new Map();
  const discardIndex = () => { index.clear(); diskSymbols.clear(); scannedProject = undefined; indexedProjectRevision = undefined; };
  let history = [], at = -1, moving = false, navigation = Promise.resolve(), binding = Promise.resolve(), requested = 0;
  let saving, operation, pendingClose, jsonFormatting;
  let projectPath, resuming;
  let studyReading, previousStudyWrite;
  const studyPins = new Map(), studyErrors = new Map();
  const locations = new Map(), readingViewports = new Map(), mountedReadingViewports = new Map();
  let kept = false, retainedParent, retainedHost;
  const editorSubscribers = new Set();
  const locationSubscribers = new Set();
  const viewportChanged = () => { for (const listener of locationSubscribers) listener(); };
  // 同会话窗口共用撤销记录，编辑通知仍按视图区分，保证其他窗口收到修改。
  const owner = historyOwner || Symbol('workbench'), origin = Symbol('workbench-view');
  let project, unsubscribeProject = () => {}, synchronizing = false, receiving = false;
  const openAsGbk = api.openEncodedFile ? file => visit({ file, kind: 'file', encoding: 'gbk' }) : undefined;
  let snapshot = { searchQuery: { ...projectSearchDefaults }, file: null, openingFile: null, diskCheck: null, editorKind: 'file', tabs: [], canReopenTab: Boolean(closedTabs.peek()), canOpenAsGbk: Boolean(openAsGbk), recentFiles: [], saveConflict: null, directories, rootListingError: '', symbols: [], cursor: null, status: t('ready'), error: '', preferences, environmentPaths: {}, panel: null, assistant: null, indexing: false, indexed: 0, back: false, forward: false, fileMenu: null, fileClipboard: null, closingFile: null };
  let editorSnapshot, cursorFrame;
  const notify = () => {
    if (cursorFrame !== undefined) { cancelAnimationFrame(cursorFrame); cursorFrame = undefined; }
    for (const listener of subscribers) listener();
  };
  const publish = patch => { if (disposed) return; snapshot = editorSnapshot = { ...snapshot, unsaved: [...(project?.documents.values() || [])].filter(doc => doc.dirty).map(doc => ({ path: doc.path, review: doc.saveReview, large: Boolean(doc.large) })), ...patch }; notify(); };
  const unsubscribeIndex = index.subscribe(() => publish(index.snapshot()));
  snapshot = editorSnapshot = { ...snapshot, ...index.snapshot() };
  const fail = error => { if (error.name !== 'AbortError') publish({ error: errorText(error, t) }); };
  const drafts = draftRecovery || (draftStore ? createDraftRecovery(draftStore, t) : null);
  const unsubscribeDrafts = drafts?.subscribe(() => publish({ drafts: drafts.snapshot(projectPath) }));
  const fileTabs = createTabs(documents), tabs = fileTabs.list;
  function limitTabs(path, kind, selectedPreferences = preferences) {
    fileTabs.touch(path, kind);
    if (!selectedPreferences.closeUnusedTabs) return;
    const items = tabs().filter(item => item.kind !== 'browser');
    const candidates = items.filter(item => !item.pinned && !item.dirty && item.path !== path && !documents.get(item.path)?.dirty)
      .sort((first, second) => fileTabs.lastUsed(first) - fileTabs.lastUsed(second));
    for (const item of candidates.slice(0, Math.max(0, items.length - selectedPreferences.tabLimit))) {
      fileTabs.close(item.path, item.kind);
      closedTabs.record({ file: item.path, kind: item.kind, location: locations.get(item.path) });
    }
  }
  const browser = sharedBrowser || (api.browser && createSharedBrowser(api.browser));
  const unsubscribeClosedTabs = closedTabs.subscribe(() => publish({ canReopenTab: Boolean(closedTabs.peek()) }));
  const assistant = createSelectionAssistant({ editor: { file: () => current, view: () => editor?.view }, api, t, changed: (value, progress) => {
    if (!progress) { publish({ assistant: value }); return; }
    if (!disposed) { snapshot = { ...snapshot, assistant: value }; notify(); }
  },
    stores: () => project?.conversationScopes.values(), modelOptions: kind => ({ ...(preferences[`${kind}Model`] ? { model: preferences[`${kind}Model`] } : {}), reasoningEffort: preferences[`${kind}Reasoning`] }), translationLanguage });
  const reading = createReading({ api, documents, currentFile: () => current, visit, t, locale: () => t('readingLanguage') });
  const changes = createChanges(async (input, signal) => {
    const target = project;
    try { return await api.git(input, signal); }
    finally { if (!isGitRead(input.action)) target?.publish({ kind: 'git' }); }
  }, error => errorText(error, t));
  const files = createFileSearch(api.list);
  const autosave = createAutosave(async path => {
    const target = project;
    let ready;
    do {
      ready = binding;
      await ready;
      if (operation) await operation.finished;
    } while (ready !== binding || operation);
    if (!disposed && project === target && preferences.autoSave !== 'manual') await save(path, true);
  }, fail);
  const unsubscribeSettings = preference.subscribe(loadSettings);
  loadSettings();

  function loadSettings() {
    const value = preference.snapshot();
    configureSettings(value.preferences);
    if (value.invalid) publish({ error: t('settingInvalid') });
    else if ([t('settingsFailed'), t('settingInvalid')].includes(snapshot.error)) publish({ error: '' });
  }

  function position(reading = false) {
    if (snapshot.editorKind === 'browser') return { file: BROWSER_TAB, kind: 'browser' };
    if (current && documents.get(current)?.large) return { file: current, kind: 'file', line: 0, character: 0, length: 0 };
    const view = editor?.view;
    if (!view || !current) return null;
    const range = view.state.selection.main, head = reading && preferences.readerMode && snapshot.editorKind === 'file' ? readingScopeHead(view) : null;
    const from = head ?? range.from, line = view.state.doc.lineAt(from);
    return { file: current, kind: snapshot.editorKind, line: line.number - 1, character: from - line.from, length: head === null ? range.to - range.from : 0 };
  }
  let selectionGroup = null;
  function cursor(update, patch) {
    const value = position(), previous = history[at];
    if (!moving && at >= 0 && value) {
      const pointer = update?.transactions.some(transaction => transaction.isUserEvent('select.pointer'));
      const group = pointer ? update.state.selection.main.anchor : null;
      const distinct = previous && ['file', 'kind', 'line', 'character', 'length'].some(key => previous[key] !== value[key]);
      if (update?.selectionSet && !update.docChanged && distinct && !(pointer && selectionGroup === group)) {
        history.splice(at + 1); history.push(value); at++;
      } else history[at] = value;
      selectionGroup = group;
    }
    const cursor = snapshot.editorKind === 'browser' || snapshot.largeFile ? null : value;
    const back = at > 0, forward = at < history.length - 1;
    if (patch || back !== snapshot.back || forward !== snapshot.forward) { publish({ ...patch, cursor, back, forward }); return; }
    const previousCursor = snapshot.cursor;
    if (previousCursor === cursor || previousCursor && cursor && previousCursor.file === cursor.file && previousCursor.kind === cursor.kind &&
        previousCursor.line === cursor.line && previousCursor.character === cursor.character && previousCursor.length === cursor.length) return;
    if (disposed) return;
    snapshot = { ...snapshot, cursor };
    if (typeof requestAnimationFrame !== 'function') { notify(); return; }
    cursorFrame ??= requestAnimationFrame(() => { cursorFrame = undefined; notify(); });
  }
  async function updateIndex(file = current) {
    if (!editor) return;
    const doc = project?.documents.get(file);
    if (!doc || doc.large) return;
    const text = doc.text;
    await index.change(file, text);
    if (file === current && text === documents.get(file)?.text) publish({ symbols: index.declarations(file) });
  }
  function changed(update) {
    if (current) states.set(current, update.state);
    for (const listener of editorSubscribers) listener({ file: current, update });
    if (update.docChanged) {
      history = history.map(item => {
        if (item.file !== current) return item;
        const before = update.startState.doc.line(Math.min(item.line + 1, update.startState.doc.lines));
        const from = Math.min(before.to, before.from + item.character), end = Math.min(update.startState.doc.length, from + item.length);
        const mapped = update.changes.mapPos(from, -1), line = update.state.doc.lineAt(mapped);
        return { ...item, line: line.number - 1, character: mapped - line.from, length: update.changes.mapPos(end, 1) - mapped };
      });
      const doc = documents.get(current);
      fileTabs.keep(current);
      doc.state = update.state;
      if (!synchronizing) {
        doc.saveReview = false;
        doc.writers.add(owner);
        for (const transaction of update.transactions) if (transaction.docChanged) project.history.record(owner, {
          kind: 'text', path: current, before: transaction.startState.doc, after: transaction.newDoc, changes: transaction.changes,
          group: transaction.isUserEvent('input.type') ? 'input' : transaction.isUserEvent('delete') ? 'delete' : null,
        });
        project.publish({ kind: 'text', path: current, changes: update.changes, source: origin });
        autosave.change(current);
      }
      reading.changed(current);
      const dirty = doc.dirty, tab = snapshot.tabs.find(item => item.kind === 'file' && item.path === current);
      const tabsChanged = tab?.dirty !== dirty || tab.preview;
      cursor(update, { ...(tabsChanged ? { tabs: tabs() } : {}), status: t(dirty ? 'unsaved' : 'saved') });
      clearTimeout(timer); timer = setTimeout(() => { void updateIndex().catch(fail); }, 180);
      return;
    }
    if (update.selectionSet) cursor(update);
  }
  function rememberEditor() {
    // Markdown 预览会隐藏源码，隐藏后的编辑器不能测量原来的滚动位置。
    if (!current || !editor?.view || snapshot.editorKind !== 'file') return;
    locations.set(current, editor.location?.() || position());
    const state = editor.capture();
    documents.get(current).state = state; states.set(current, state);
  }
  function cancelDiskCheck() {
    diskRequest?.abort();
    diskRequest = undefined;
    if (snapshot.diskCheck) publish({ diskCheck: null });
  }
  async function checkCurrentFile() {
    const file = current, doc = documents.get(file);
    if (!doc || diskRequest) return;
    const target = project, version = doc.version, request = new AbortController();
    diskRequest = request;
    publish({ diskCheck: { file } });
    const stillCurrent = () => diskRequest === request && current === file && project === target && target.documents.get(file) === doc && doc.version === version;
    try {
      const encoding = doc.large?.encoding ?? doc.encoding;
      const result = await untilAborted(async () => {
        const changed = await api.openChangedFile?.(file, version, encoding === 'gbk' ? encoding : undefined, request.signal);
        return changed === undefined ? readForRefresh(file, doc, encoding, request.signal) : changed;
      }, request.signal);
      if (!stillCurrent() || !result || result.version === version) return;
      // A keystroke or another view can change the buffer while the disk read is in flight.
      // Keep those edits on their original save version so the normal comparison can merge them.
      if (doc.dirty) {
        if (doc.large) throw new Error('WORKBENCH_LARGE_DRAFT_CHANGED');
        publish({ saveConflict: file, error: errorText(new Error('WORKBENCH_CONFLICT'), t) });
        return;
      }
      acceptOpenedFile(target, { ...result, path: file });
      reading.changed(file);
      void updateIndex(file).catch(fail);
    } catch (error) {
      if (stillCurrent()) publish({ diskCheck: { file, error: message(t, 'diskCheckFailed', { error: errorText(error, t) }) } });
    } finally {
      if (diskRequest === request) {
        diskRequest = undefined;
        if (!snapshot.diskCheck?.error) publish({ diskCheck: null });
      }
    }
  }
  function openLoadedFileTab(file, fresh) {
    const previousPreview = tabs().find(tab => tab.preview)?.path;
    fileTabs.open(file, preferences.previewTabs, fresh);
    if (previousPreview && fileTabs.isClosed(previousPreview) && !tabs().some(tab => tab.path === previousPreview)) {
      documents.delete(previousPreview); states.delete(previousPreview); fileTabs.forget(path => path === previousPreview);
      collectBuffers(project, [previousPreview]);
    }
  }
  async function loadFile({ file, source, encoding, large: jump, version: expectedVersion }, signal, useOpenBuffer) {
    const turn = ++generation, abort = new AbortController();
    const pending = { file, controller: abort }, loadingStatus = t('loading');
    opening?.controller.abort();
    cancelDiskCheck();
    opening = loadingFile = pending;
    const cancel = () => abort.abort(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    if (!useOpenBuffer) publish({ openingFile: file, status: loadingStatus, error: '' });
    const targetProject = project;
    try {
      let doc = documents.get(file) || targetProject.documents.get(file);
      if (encoding && doc?.dirty) throw new Error('WORKBENCH_ENCODING_SAVE_FIRST');
      if (jump && doc?.dirty) throw new Error('WORKBENCH_SEARCH_FILE_CHANGED');
      if (jump || !useOpenBuffer && !doc?.dirty && (source || encoding || !doc?.large || fileTabs.isClosed(file))) {
        const previous = doc, version = previous?.version;
        let result;
        const requestedEncoding = jump ? undefined : encoding ?? doc?.large?.encoding ?? doc?.encoding;
        try { result = (!jump && source) || await untilAborted(() => readOpenFile(file, requestedEncoding, abort.signal), abort.signal); }
        catch (error) { if (abort.signal.aborted) return false; throw error; }
        if (turn !== generation || abort.signal.aborted) return false;
        doc = targetProject.documents.get(file);
        if (jump && (!result.large || result.version !== expectedVersion || doc?.dirty)) throw new Error('WORKBENCH_SEARCH_FILE_CHANGED');
        if (encoding && doc?.dirty) throw new Error('WORKBENCH_ENCODING_SAVE_FIRST');
        if (!doc || doc === previous && doc.version === version && !doc.dirty) {
          acceptOpenedFile(targetProject, { ...result, path: file }, origin);
          doc = targetProject.documents.get(file);
        } else if (encoding) throw new Error('WORKBENCH_TAB_CHANGED');
      }
      if (jump && (!doc?.large || doc.version !== expectedVersion)) throw new Error('WORKBENCH_SEARCH_FILE_CHANGED');
      const fresh = !documents.has(file);
      documents.set(file, doc);
      if (doc.large) {
        rememberEditor(); assistant.switchFile(); editor.dispose(); clearTimeout(timer);
        current = file; openLoadedFileTab(file, fresh);
        return true;
      }
      const abandon = () => {
        if (fresh && documents.get(file) === doc) { documents.delete(file); fileTabs.forget(path => path === file); publish({ tabs: tabs() }); }
        collectBuffers(targetProject, [file]);
      };
      let state;
      try { state = await untilAborted(() => editor.state(file, () => ({ text: doc.text, saved: states.get(file), format: doc.format }), preferences), abort.signal); }
      catch (error) { abandon(); if (abort.signal.aborted) return false; throw error; }
      if (turn !== generation || abort.signal.aborted) { abandon(); return false; }
      rememberEditor();
      doc.state = state;
      states.set(file, state);
      assistant.switchFile(); current = file; openLoadedFileTab(file, fresh); editor.show(state); editor.preferences(preferences); editor.readonly(project.locked);
      void updateIndex(file).catch(fail);
      if (turn !== generation || !editor) return false;
      publish({ file, openingFile: null, recentFiles: [file, ...snapshot.recentFiles.filter(path => path !== file)].slice(0, 50), tabs: tabs(), status: doc.dirty ? t('unsaved') : t('saved'), error: '' });
      return true;
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (opening === pending) opening = undefined;
      if (loadingFile === pending) {
        loadingFile = undefined;
        if (snapshot.openingFile) {
          const status = !current ? 'ready' : documents.get(current)?.dirty ? 'unsaved' : 'saved';
          publish({ openingFile: null, ...(snapshot.status === loadingStatus ? { status: t(status) } : {}) });
        }
      }
    }
  }
  async function display(target, signal) {
    if (signal?.aborted) return false;
    if (operation) throw new Error('WORKBENCH_FILE_BUSY');
    const file = target.file;
    if (target.kind === 'browser') {
      if (!browser || file !== BROWSER_TAB) throw new Error('WORKBENCH_BROWSER_UNAVAILABLE');
      cancelDiskCheck(); rememberEditor(); assistant.switchFile(); current = null; editor?.dispose(); clearTimeout(timer);
      fileTabs.browser();
      publish({ file: BROWSER_TAB, largeFile: null, editorKind: 'browser', tabs: tabs(), cursor: null, symbols: [], status: t('ready'), error: '' });
      return true;
    }
    if (!editor) return false;
    const previousFile = current, previousKind = snapshot.editorKind;
    const cached = documents.get(file);
    if (target.source && cached && !cached.large && cached.text === cached.original && cached.version !== target.source.version) {
      acceptDisk(cached, target.source);
      await updateIndex(file); reading.changed(file);
    }
    const useOpenBuffer = current !== file && target.useOpenBuffer && !target.source && cached && !fileTabs.isClosed(file);
    if (signal?.aborted || (current !== file || target.encoding || target.large) && !await loadFile(target, signal, useOpenBuffer)) return false;
    const document = documents.get(file);
    if (document?.large && !signal?.aborted && current === file) {
      const jump = target.large;
      if (jump && (document.version !== target.version || document.dirty)) throw new Error('WORKBENCH_SEARCH_FILE_CHANGED');
      if (jump) document.block = jump.block;
      if (target.keep) fileTabs.keep(file);
      limitTabs(file, 'file');
      publish({ file, recentFiles: [file, ...snapshot.recentFiles.filter(path => path !== file)].slice(0, 50), largeFile: { buffer: document, version: document.version, jump }, editorKind: 'file', markdownMode: undefined, tabs: tabs(), symbols: [], cursor: null, fileFormat: null, status: t(document.dirty ? 'unsaved' : 'saved'), error: '' });
      if (useOpenBuffer && !document.dirty) void checkCurrentFile();
      return true;
    }
    const view = editor?.view;
    if (signal?.aborted || current !== file || !view) return false;
    const markdownFile = /\.(md|markdown|mdown)$/i.test(file);
    const openMarkdownMode = preferences.markdownOpen === 'recent' ? preferences.lastMarkdownMode : preferences.markdownOpen;
    const currentMarkdownMode = (!target.kind && file === previousFile ? snapshot.markdownMode : undefined) ?? fileTabs.markdownMode(file);
    const markdownMode = !markdownFile ? undefined : target.markdownMode ?? (target.kind === 'markdown' ? 'preview' :
      (target.useOpenBuffer || (!target.kind && file === previousFile)) ? currentMarkdownMode ?? 'edit' : target.kind ? undefined : openMarkdownMode);
    const editorKind = target.kind === 'markdown' || markdownMode === 'preview' ? 'markdown' : 'file';
    if (file === previousFile && previousKind === 'file' && editorKind === 'markdown') {
      rememberEditor();
      editor.cancelViewportRestore?.();
    }
    if (editorKind === 'markdown') fileTabs.render(file);
    else if (fileTabs.isClosed(file)) fileTabs.open(file, preferences.previewTabs);
    if (target.keep) fileTabs.keep(file);
    if (markdownMode && editorKind === 'file') fileTabs.markdownMode(file, markdownMode);
    if (target.rememberMarkdownMode && markdownMode && preferences.lastMarkdownMode !== markdownMode) settings({ ...preferences, lastMarkdownMode: markdownMode });
    limitTabs(file, editorKind);
    const status = target.afterSaveConflict && document.saveReview
      ? document.dirty ? 'conflictApplied' : 'conflictAppliedClean'
      : document.dirty ? 'unsaved' : 'saved';
    publish({ editorKind, markdownMode, largeFile: null, fileFormat: { ...document.format, encoding: document.encoding }, tabs: tabs(), status: t(status) });
    assistant.validateRestored(file, view.state);
    const thread = target.threadId && assistant.threads(file).find(item => item.id === target.threadId);
    const location = thread && !thread.stale ? { line: thread.line, character: thread.character, length: thread.to - thread.from } : target;
    if (location.line !== undefined || location.character !== undefined || location.length !== undefined) {
      editor.cancelViewportRestore?.();
      const line = view.state.doc.line(Math.min((location.line ?? 0) + 1, view.state.doc.lines));
      const from = Math.min(line.to, line.from + (location.character ?? 0));
      view.dispatch({ selection: { anchor: from, head: Math.min(view.state.doc.length, from + (location.length ?? 0)) }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    }
    if (editorKind === 'file') view.focus();
    if (editorKind === 'file' && location.line === undefined && location.character === undefined && location.length === undefined) {
      // 浏览器聚焦编辑器时可能把滚动位置移到光标。切回标签后以已保存的视口为准。
      const restoring = file === previousFile && previousKind === 'markdown'
        ? editor.restoreViewport?.(locations.get(file)?.viewport, signal)
        : file !== previousFile && target.useOpenBuffer ? editor.restoreCapturedViewport?.(signal) : undefined;
      if (signal) await restoring;
    }
    if (useOpenBuffer && !cached.dirty) void checkCurrentFile();
    cursor(); return true;
  }
  function stopRestoring() { recovery?.stop(); stopRecovery?.(); resuming?.abort(); }
  function visit(target, restoring = false, { reportError = !restoring, signal } = {}) {
    if (signal?.aborted) return Promise.resolve(false);
    if (!restoring) stopRestoring();
    if (target.library) { controller.panel({ kind: 'library', title: target.file, target }); return Promise.resolve(true); }
    const ready = binding, request = ++requested;
    opening?.controller.abort();
    const work = navigation.then(async () => {
      await ready;
      if (signal?.aborted || binding !== ready || request !== requested) return false;
      const previous = position(true); if (at >= 0 && previous) history[at] = previous;
      moving = true;
      try {
        if (!await display(target, signal)) return false;
        history.splice(at + 1); history.push(position()); at++;
        return binding === ready && request === requested;
      }
      finally { moving = false; cursor(); }
    });
    navigation = work.catch(reportError ? fail : () => {}); return work;
  }
  function move(direction) {
    stopRestoring();
    const ready = binding;
    requested++;
    opening?.controller.abort();
    const work = navigation.then(async () => {
      await ready;
      if (binding !== ready) return;
      const next = at + direction; if (next < 0 || next >= history.length) return;
      const before = position(true); if (before) history[at] = before;
      moving = true;
      try { if (await display(history[next])) at = next; } finally { moving = false; cursor(); }
    });
    navigation = work.catch(fail); return work;
  }
  async function selectNeighbor(items, index) {
    const next = items[index + 1] || items[index - 1];
    if (next) {
      moving = true;
      try {
        if (!await display({ file: next.path, kind: next.kind, useOpenBuffer: true })) return false;
        history.splice(at + 1); history.push(position()); at++;
      } finally { moving = false; }
      return true;
    }
    cancelDiskCheck(); rememberEditor();
    assistant.switchFile(); current = null; editor?.dispose(); clearTimeout(timer);
    publish({ file: null, largeFile: null, editorKind: 'file', cursor: null, symbols: [], status: t('ready') });
    return true;
  }
  async function confirmClose(path, mode) {
    const doc = documents.get(path);
    if (mode === 'check' && doc.dirty) { publish({ closingFile: path }); return false; }
    if (mode === 'save') { await save(path); if (doc.dirty) throw new Error('WORKBENCH_TAB_CHANGED'); }
    return true;
  }
  async function removeTab({ path, kind }, mode, ready) {
    const items = tabs(), index = items.findIndex(item => item.path === path && item.kind === kind);
    if (index < 0) return true;
    rememberEditor();
    const location = locations.get(path), doc = documents.get(path);
    if (snapshot.file === path && snapshot.editorKind === kind && !await selectNeighbor(items, index)) return false;
    if (binding !== ready || disposed) return false;
    fileTabs.close(path, kind);
    if (mode !== 'move') closedTabs.record({ file: path, kind, location });
    publish({ tabs: tabs(), closingFile: null, status: doc?.dirty ? t('tabClosedWithEdits') : snapshot.status, error: '' });
    cursor(); return true;
  }
  async function closeTab(item, mode, request) {
    const ready = binding, currentTab = tabs().find(tab => tab.path === item.path && tab.kind === item.kind);
    if (!currentTab || request.preservePinned && currentTab.pinned) return true;
    if (item.kind === 'file' && !await confirmClose(item.path, mode)) return false;
    if (binding !== ready || disposed || pendingClose !== request) return false;
    return removeTab(item, mode, ready);
  }
  function runClose(request, mode = 'check') {
    stopRestoring();
    const ready = binding, confirmed = request.items[0];
    if (pendingClose !== request) { pendingClose = request; publish({ closingFile: null }); }
    const work = navigation.then(async () => {
      await ready; await saving;
      if (mode !== 'check' && request.items[0] !== confirmed) return;
      while (pendingClose === request && request.items.length && binding === ready && !disposed) {
        if (operation || project?.locked) throw new Error('WORKBENCH_FILE_BUSY');
        if (!await closeTab(request.items[0], mode, request)) return;
        request.items.shift(); mode = 'check';
      }
    });
    navigation = work.catch(fail); return work;
  }
  function closeFile(path, mode = 'check', kind = 'file') {
    const head = pendingClose?.items[0];
    const request = mode !== 'check' && head?.path === path && head.kind === kind ? pendingClose : { items: [{ path, kind }], preservePinned: false };
    return runClose(request, mode);
  }
  function closeTabs(mode, path, kind) {
    return runClose({ items: tabsToClose(tabs(), mode, path, kind), preservePinned: true });
  }
  function reopenTab() {
    stopRestoring();
    const ready = binding;
    const work = navigation.then(async () => {
      await ready;
      if (!closedTabs.peek() || disposed || binding !== ready) return;
      const previous = position(true); if (at >= 0 && previous) history[at] = previous;
      moving = true;
      try {
        while (!disposed && binding === ready) {
          const entry = closedTabs.peek();
          if (!entry) return;
          const sourceOpen = tabs().some(item => item.path === entry.file && item.kind === 'file');
          const location = states.has(entry.file) ? undefined : entry.location;
          try { if (!await display({ ...location, file: entry.file, kind: entry.kind })) return; }
          catch (error) {
            if (!/\bWORKBENCH_NOT_FILE\b/.test(error.message)) throw error;
            closedTabs.remove(entry);
            continue;
          }
          if (entry.kind === 'markdown' && !sourceOpen) fileTabs.close(entry.file);
          fileTabs.keep(entry.file); closedTabs.remove(entry);
          history.splice(at + 1); history.push(position()); at++;
          await editor.restoreViewport?.(location?.viewport);
          publish({ tabs: tabs() });
          return;
        }
      } finally { moving = false; cursor(); }
    });
    navigation = work.catch(fail); return work;
  }
  async function list(path = '', signal) {
    const request = {}; listings.set(path, request);
    try {
      const result = await api.list(path, signal);
      signal?.throwIfAborted();
      if (listings.get(path) === request) {
        directories.set(path, result);
        publish({ directories: new Map(directories), ...(!path ? { rootListingError: '' } : {}) });
      }
      return result;
    } catch (error) {
      if (!path && listings.get(path) === request && !signal?.aborted && error.name !== 'AbortError') {
        publish({ rootListingError: errorText(error, t) });
      }
      throw error;
    } finally { if (listings.get(path) === request) listings.delete(path); }
  }
  async function readProject(force, signal) {
    if (api.projectSnapshot) {
      const changes = new Map(), removed = [], cached = Object.create(null);
      const previous = scannedProject;
      let completed;
      for await (const event of api.projectSnapshot({ revision: previous?.revision, force }, signal)) {
        if (event.kind === 'done') completed = event;
        if (event.kind === 'files') {
          for (const { path, version, cached: entry } of event.files) {
            changes.set(path, version);
            if (entry) cached[path] = entry;
          }
        }
        if (event.kind === 'removed') removed.push(...event.paths);
      }
      signal.throwIfAborted();
      if (completed) {
        if (!completed.reset && !previous) throw new Error('WORKBENCH_REMOTE');
        let versions = changes;
        if (!completed.reset) {
          versions = previous.versions;
          if (changes.size || removed.length) {
            versions = new Map(versions);
            for (const [path, version] of changes) versions.set(path, version);
            for (const path of removed) versions.delete(path);
          }
        }
        scannedProject = { revision: completed.revision, versions };
        const delta = !completed.reset && previous.revision === indexedProjectRevision ? { changed: changes.keys(), removed } : undefined;
        return { ...scannedProject, cached, delta, deferredIndexWrite: true };
      }
    }
    return api.project(signal);
  }
  function refreshFromWatcher() {
    if (!editor || !projectWatcher || disposed) return;
    if (scanning || operation || project?.locked) { refreshPending = true; return; }
    refreshPending = false;
    void refresh(false).catch(fail);
  }
  function watchProject() {
    if (!api.projectChanges || pane || historyOwner) return;
    projectWatcher?.abort();
    const abort = new AbortController();
    projectWatcher = abort;
    let watching = false, ready = false;
    const focused = () => { if (ready && !watching) { files.reset(); refreshFromWatcher(); } };
    globalThis.addEventListener?.('focus', focused, { signal: abort.signal });
    void (async () => {
      try {
        for await (const event of api.projectChanges(abort.signal)) {
          if (event.kind === 'ready') { ready = true; watching = event.watching; }
          if (event.kind === 'invalidate') {
            watching = event.watching ?? watching;
            if (event.names) files.invalidate(event.names);
            else files.reset();
            if (event.indexChanged !== false) refreshFromWatcher();
          }
        }
      } catch { /* 刷新仍可通过窗口焦点和手动入口向宿主请求当前状态。 */ }
      if (!abort.signal.aborted) watching = false;
    })();
  }
  async function refresh(force = true) {
    if (operation) throw new Error('WORKBENCH_FILE_BUSY');
    if (sharedIndex) { await list(''); await updateIndex(); return; }
    if (force) files.reset();
    scanning?.abort(); const abort = new AbortController(); scanning = abort;
    const target = project;
    const waitForFileChanges = async () => {
      while (target.locked) await untilAborted(() => target.run(() => {}), abort.signal);
    };
    index.progress({ indexing: true, indexPartial: true });
    if (snapshot.error) publish({ error: '' });
    try {
      if (target.locked) await waitForFileChanges();
      try { await list('', abort.signal); } catch { return; }
      if (target.locked) await waitForFileChanges();
      const listing = await readProject(force, abort.signal), retained = new Set(); let partial = false;
      const cached = listing.cached || {}, metadata = []; let yielding = performance.now();
      abort.signal.throwIfAborted();
      for (const path of [...directories.keys()].filter(Boolean)) {
        if (target.locked) await waitForFileChanges();
        try { await list(path, abort.signal); }
        catch (error) { if (abort.signal.aborted) throw error; partial = true; }
      }
      if (listing.delta) {
        for (const path of listing.delta.removed) {
          diskSymbols.delete(path);
          if (!project.documents.has(path)) index.remove(path);
        }
      } else {
        const paths = listing.versions ?? new Set(listing.files);
        for (const path of index.files.keys()) if (!paths.has(path) && !documents.has(path)) index.remove(path);
      }
      const scanPaths = [...new Set([...(listing.delta?.changed ?? listing.versions?.keys() ?? listing.files), ...project.documents.keys()])];
      const freshDocument = (path, doc) => doc && !doc.large && !doc.dirty && listing.versions?.get(path) === doc.version && doc.version !== undefined;
      const canRestore = (path, doc) => cached[path] && (!doc || freshDocument(path, doc) && doc.encoding !== 'gbk');
      const currentDiskEntry = (path, doc) => {
        const version = listing.versions?.get(path), remembered = diskSymbols.get(path);
        return version !== undefined && remembered?.version === version && (!doc || doc.version === version) &&
          remembered.encoding === (doc?.encoding ?? 'utf8') && index.files.get(path)?.key === remembered.key;
      };
      const reads = new Map();
      let nextRead = 0, scanAt = 0;
      // 已发出的读取可以结束。前台写入期间不再补充预读，完成后从原进度继续。
      function queueReads() {
        abort.signal.throwIfAborted();
        while (!target.locked && reads.size < 8 && nextRead < Math.min(scanPaths.length, scanAt + 24)) {
          const path = scanPaths[nextRead++], doc = project.documents.get(path);
          if (doc?.dirty || canRestore(path, doc) || freshDocument(path, doc) || currentDiskEntry(path, doc)) continue;
          const version = doc?.version, encoding = doc?.large?.encoding ?? doc?.encoding;
          const result = Promise.resolve().then(() => readForRefresh(path, doc, encoding, abort.signal)).then(file => ({ file }), error => ({ error }));
          reads.set(path, { doc, version, encoding, result });
        }
      }
      queueReads();
      for (const [offset, path] of scanPaths.entries()) {
        scanAt = offset;
        if (performance.now() - yielding >= 8) {
          await new Promise(resolve => setTimeout(resolve, 0));
          yielding = performance.now();
        }
        if (target.locked) await waitForFileChanges();
        abort.signal.throwIfAborted();
        queueReads();
        let doc = project.documents.get(path), text;
        const opened = doc, version = doc?.version, encoding = doc?.large?.encoding ?? doc?.encoding;
        const queued = reads.get(path);
        try {
          if (!doc?.dirty && currentDiskEntry(path, doc)) {
            retained.add(path);
            continue;
          }
          if (canRestore(path, doc)) {
            index.restore(path, cached[path]); retained.add(path);
            diskSymbols.set(path, { version: cached[path].version, key: cached[path].key, encoding: encoding ?? 'utf8' });
            continue;
          }
          let disk;
          if (doc?.dirty || freshDocument(path, doc)) {
            if (doc.large) continue;
            if (!doc.dirty) disk = doc;
            text = doc.text;
          }
          else {
            let loaded;
            if (queued && queued.doc === opened && queued.version === version && queued.encoding === encoding) {
              const outcome = await queued.result;
              if ('error' in outcome) throw outcome.error;
              loaded = outcome.file;
            } else {
              if (queued) await queued.result;
              abort.signal.throwIfAborted();
              loaded = await readForRefresh(path, doc, encoding, abort.signal);
            }
            abort.signal.throwIfAborted();
            if (reads.delete(path)) queueReads();
            disk = loaded;
            doc = target.documents.get(path);
            const sameBuffer = doc === opened && doc?.version === version && (doc?.large?.encoding ?? doc?.encoding) === encoding;
            if (doc && sameBuffer && !doc.dirty && doc.version !== loaded.version) {
              acceptOpenedFile(target, { ...loaded, path });
              doc = target.documents.get(path);
              reading.changed(path);
            }
            if (doc?.large) continue;
            text = doc && (!sameBuffer || doc.dirty) ? doc.text : loaded.text;
            if (loaded.large) continue;
          }
          await index.change(path, text);
          retained.add(path);
          abort.signal.throwIfAborted();
          const latest = project.documents.get(path), entry = index.files.get(path);
          if (entry && disk && (!latest || !latest.dirty && latest.text === text && latest.version === disk.version)) {
            diskSymbols.set(path, { version: disk.version, key: entry.key, encoding: encoding ?? 'utf8' });
            if (api.storeIndex && encoding !== 'gbk' && /^[a-z]+:[a-f0-9]{64}$/.test(entry.key)) metadata.push({ path, version: disk.version, key: entry.key });
          }
        } catch (error) {
          if (abort.signal.aborted) throw error;
          doc = target.documents.get(path);
          if (error.message.includes('WORKBENCH_NOT_FILE') && doc && doc === opened && !doc.dirty && doc.version === version && (doc.large?.encoding ?? doc.encoding) === encoding) {
            project.documents.delete(path); project.publish({ kind: 'files', path, source: origin }); forgetFiles(path);
          } else partial = true;
        } finally {
          if (reads.delete(path) && !abort.signal.aborted) queueReads();
        }
      }
      const checked = listing.delta ? scanPaths : index.files.keys();
      for (const path of checked) {
        if (retained.has(path)) continue;
        if (path !== current) index.remove(path);
        diskSymbols.delete(path);
      }
      if (target.locked) await waitForFileChanges();
      await updateIndex();
      abort.signal.throwIfAborted();
      indexedProjectRevision = partial || listing.truncated ? undefined : listing.revision;
      index.progress({ indexing: false, indexPartial: listing.truncated || partial });
      publish({ tabs: tabs(), indexed: index.files.size, status: listing.truncated ? t('indexLimit') : partial ? message(t, 'indexPartial', { count: index.files.size }) : message(t, 'indexed', { count: index.files.size }) });
      if (!metadata.length) return;
      // 让索引状态先呈现，再为缓存上传分批编码，避免同时保留多批符号副本。
      await new Promise(resolve => setTimeout(resolve, 0));
      if (target.locked) await waitForFileChanges();
      const encoder = new TextEncoder(), uploadLimit = 8 * 1024 * 1024;
      const deferWrite = listing.deferredIndexWrite === true;
      const batchTarget = deferWrite ? 1024 * 1024 : uploadLimit;
      let batch = [], bytes = 2;
      yielding = performance.now();
      for (const { path, version, key } of metadata) {
        if (performance.now() - yielding >= 8) {
          await new Promise(resolve => setTimeout(resolve, 0));
          yielding = performance.now();
        }
        abort.signal.throwIfAborted();
        const entry = index.files.get(path);
        if (entry?.key !== key) continue;
        const value = { path, version, key, filter: Array.from(entry.filter), symbols: index.declarations(path).map(({ name, offset, line, character, kind }) => ({ name, offset, line, character, kind })) };
        const serialized = JSON.stringify(value), size = encoder.encode(serialized).length;
        if (size + 2 > uploadLimit) continue;
        // RPC 会再编码整个请求。支持延迟落盘时，分小批传输，最后一批统一写入。
        if (batch.length && bytes + size + 1 > batchTarget) {
          if (target.locked) await waitForFileChanges();
          const encoded = `[${batch.join(',')}]`;
          await api.storeIndex(deferWrite ? `{"pending":${encoded}}` : encoded, abort.signal);
          batch = []; bytes = 2;
          yielding = performance.now();
        }
        bytes += size + Number(batch.length > 0); batch.push(serialized);
      }
      abort.signal.throwIfAborted();
      if (batch.length) {
        if (target.locked) await waitForFileChanges();
        await api.storeIndex(`[${batch.join(',')}]`, abort.signal);
      }
    } catch (error) { if (!abort.signal.aborted) fail(error); }
    finally {
      if (scanning === abort) {
        scanning = null;
        if (index.snapshot().indexing) index.progress({ indexing: false });
        if (refreshPending) refreshFromWatcher();
      }
    }
  }
  async function persist(path) {
    const target = project, doc = target.documents.get(path);
    if (!doc || !doc.dirty) return;
    publish({ savingPath: path, error: '' });
    let result;
    try {
      if (doc.large) {
        const writing = doc.save();
        target.publish({ kind: 'largeSaving', path, source: origin });
        await writing;
      } else result = await api.save({ path, text: doc.text, version: doc.version, ...(doc.encoding !== 'utf8' ? { encoding: doc.encoding } : {}) });
    }
    catch (error) {
      if (doc.large) target.publish({ kind: 'largeSaving', path, source: origin });
      if (project === target) publish({ savingPath: null, ...(!doc.large && isSaveConflict(error) ? { saveConflict: path } : {}) });
      throw error;
    }
    if (result) { doc.original = result.text; doc.version = result.version; doc.saveReview = false; }
    if (!doc.dirty) doc.writers.clear();
    target.publish({ kind: 'saved', path, source: origin });
    if (project === target) {
      publish({ savingPath: null, ...(current === path ? {
        ...(doc.large ? { largeFile: { buffer: doc, version: doc.version } } : {}), status: t(doc.dirty ? 'unsaved' : 'saved'),
      } : {}), tabs: tabs(), error: '', ...clearSaveFailure(path) });
      changes.invalidate();
    }
  }
  async function save(path = current, automatic = false) {
    if (operation) throw new Error('WORKBENCH_FILE_BUSY');
    if (!project || !path) return;
    autosave.cancel(path);
    const target = project, ready = binding;
    const result = target.run(() => {
      if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
      if (automatic && target.documents.get(path)?.saveReview) return;
      return persist(path);
    });
    // Operations waiting for the file queue only need completion; the save caller gets its own error.
    const settled = result.catch(() => {});
    saving = settled;
    try { await result; } finally { if (saving === settled) saving = null; }
  }
  function clearSaveFailure(path) {
    const { saveBatch, saveConflict } = snapshot;
    return {
      ...(saveConflict === path ? { saveConflict: null } : {}),
      ...(saveBatch?.failures.some(item => item.path === path) ? { saveBatch: { ...saveBatch, failures: saveBatch.failures.filter(item => item.path !== path) } } : {}),
    };
  }
  async function saveAll() {
    if (!project || snapshot.saveBatch?.busy) return;
    const target = project, ready = binding, paths = [...target.documents.values()].filter(doc => doc.dirty).map(doc => doc.path);
    const active = () => project === target && binding === ready;
    publish({ saveBatch: { busy: true, completed: 0, total: paths.length, failures: [] } });
    try {
      for (const [index, path] of paths.entries()) {
        if (!active()) throw new Error('WORKBENCH_PROJECT_CHANGED');
        let failure;
        try { await save(path); }
        catch (error) {
          const conflict = isSaveConflict(error), large = target.documents.get(path)?.large;
          failure = { path, error: conflict && large ? t('WORKBENCH_LARGE_DRAFT_CHANGED') : errorText(error, t), conflict: conflict && !large };
        }
        if (active()) {
          const batch = snapshot.saveBatch;
          publish({ saveBatch: { ...batch, completed: index + 1, failures: failure ? [...batch.failures, failure] : batch.failures } });
        }
      }
    } finally { if (active()) publish({ saveBatch: { ...snapshot.saveBatch, busy: false } }); }
  }
  function readOpenFile(path, encoding, signal) {
    return encoding === 'gbk' && api.openEncodedFile ? api.openEncodedFile(path, 'gbk', signal) : (api.openFile || api.read)(path, signal);
  }
  async function readForRefresh(path, doc, encoding, signal) {
    if (doc?.large || encoding === 'gbk' && api.openEncodedFile) return readOpenFile(path, encoding, signal);
    try { return await readTextFile(api, path, encoding, signal); }
    catch (error) {
      if (!doc || !api.openFile || !error.message.includes('WORKBENCH_FILE_SIZE')) throw error;
      return readOpenFile(path, encoding, signal);
    }
  }
  async function syncGitFile(target, path) {
    const ready = binding;
    try {
      const doc = target.documents.get(path);
      const encoding = doc?.large?.encoding ?? doc?.encoding;
      const loaded = await readOpenFile(path, encoding);
      if (doc) {
        acceptOpenedFile(target, { ...loaded, path });
        target.publish({ kind: 'saved', path });
      }
      if (project !== target || binding !== ready) return;
      if (loaded.large) index.remove(path);
      else await index.change(path, loaded.text);
    } catch (error) {
      if (!error.message.includes('WORKBENCH_NOT_FILE')) throw error;
      target.documents.delete(path); target.publish({ kind: 'files', path, source: origin });
      if (project === target && binding === ready) forgetFiles(path);
    }
  }
  async function syncGitFiles(target, paths) {
    const ready = binding, failures = [];
    for (const path of paths) {
      if (project !== target || binding !== ready) return;
      try { await syncGitFile(target, path); }
      catch (error) { failures.push(`${path} · ${errorText(error, t)}`); }
    }
    for (const path of new Set(paths.map(path => path.split('/').slice(0, -1).join('/')))) {
      if (project !== target || binding !== ready) return;
      try { await list(path); }
      catch (error) { failures.push(`${path || '.'}/ · ${errorText(error, t)}`); }
    }
    if (project !== target || binding !== ready) return;
    publish({ tabs: tabs(), ...(failures.length ? { error: message(t, 'gitSyncFailed', { error: failures.join(' / ') }) } : { status: t('saved') }) });
  }
  async function git(input, signal) {
    const fileEdit = input.action === 'resolveConflict' || input.action === 'restoreHunk' && input.side !== 'staged';
    if (!fileEdit && !['checkout', 'pull', 'merge', 'abortMerge'].includes(input.action)) return changes.run(input, signal);
    const ready = binding;
    await ready;
    if (binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
    const target = project;
    return target.exclusive(async () => {
      if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
      signal?.throwIfAborted();
      if (fileEdit ? target.documents.get(input.path)?.dirty : [...target.documents.values()].some(doc => doc.dirty)) throw new Error('WORKBENCH_GIT_UNSAVED');
      publish({ error: '' });
      try { return await changes.run(input, signal); }
      finally {
        if (project === target && binding === ready) {
          const paths = fileEdit ? [input.path] : [...target.documents.keys()];
          try { await syncGitFiles(target, paths); }
          catch (error) { if (project === target && binding === ready) publish({ error: message(t, 'gitSyncFailed', { error: errorText(error, t) }) }); }
          finally {
            if (project === target && binding === ready) {
              if (fileEdit) files.invalidate(paths); else files.reset();
            }
          }
        }
      }
    });
  }
  async function definition() {
    const file = current, view = editor?.view;
    if (!file || !view) return;
    const offset = view.state.selection.main.head, { word } = wordAt(view.state.doc, offset);
    if (!word) return;
    const abort = new AbortController(), pending = { file, controller: abort };
    opening?.controller.abort(); opening = pending;
    try { await locateDefinition(file, view, { offset, word }, abort.signal); }
    catch (error) { if (!abort.signal.aborted) throw error; }
    finally { if (opening === pending) opening = undefined; }
  }
  async function locateDefinition(file, view, { offset, word }, signal) {
    const { doc, selection } = view.state;
    const stillCurrent = () => !signal.aborted && file === current && editor?.view === view && view.state.doc === doc && view.state.selection.eq(selection);
    await untilAborted(() => updateIndex(file), signal);
    if (!stillCurrent()) return;
    const result = await untilAborted(() => index.navigate(file, word, offset, signal), signal);
    if (!stillCurrent()) return;
    if (result.kind === 'definitions' && result.matches.length === 1) {
      opening = undefined;
      await visit(result.matches[0]);
      return;
    }
    controller.panel({ kind: 'locations', title: `${word} · ${t(result.kind === 'usages' ? 'occurrences' : 'definitions')}`, ...result });
  }
  function configureSettings(value) {
    preferences = value; editor?.preferences(preferences); autosave.configure(preferences.autoSave);
    if (!preferences.previewTabs) for (const path of documents.keys()) fileTabs.keep(path);
    if (snapshot.file) limitTabs(snapshot.file, snapshot.editorKind, value);
    if (project) { const target = project; void target.run(() => target.history.limit(value.undoLimit)).catch(fail); }
    publish({ preferences, tabs: tabs() });
    for (const [path, doc] of documents) if (doc.dirty) autosave.change(path);
  }
  function settings(value) {
    try { preference.save(value); }
    catch (error) {
      if (error.message === 'WORKBENCH_SETTINGS_WRITE') throw new Error(t('settingsFailed'), { cause: error });
      throw error;
    }
  }
  async function submitFileAction() {
    const dialog = snapshot.panel;
    if (dialog?.kind !== 'fileAction' || dialog.busy) return;
    const ready = binding;
    const update = patch => { if (snapshot.panel?.id === dialog.id) publish({ panel: { ...snapshot.panel, ...patch } }); };
    update({ busy: true, error: '' });
    try {
      const { name } = dialog;
      const path = dialog.action === 'trash' ? dialog.path : dialog.action === 'move' ? name : [dialog.parent, name].filter(Boolean).join('/');
      if (!['trash', 'move'].includes(dialog.action) && (!name.trim() || /[/\\\0]/.test(name) || ['.', '..'].includes(name))) throw new Error('WORKBENCH_FILE_NAME');
      const input = ['rename', 'move'].includes(dialog.action) ? { action: 'move', path: dialog.path, destination: path }
        : dialog.action === 'copy' ? { action: 'copy', path: dialog.source.path, destination: path } : { action: dialog.action, path };
      const result = await fileOperation(input);
      if (disposed || binding !== ready) return;
      if (snapshot.panel?.id === dialog.id) {
        publish({ panel: null });
        if (dialog.action === 'createFile') {
          await visit({ file: result.path });
          if (!disposed && binding === ready) controller.keepTab(result.path);
        }
      }
      if (!disposed && binding === ready) publish({ status: message(t, `fileActionDone_${dialog.action}`, { path }) });
    } catch (error) {
      if (disposed || binding !== ready) return;
      if (snapshot.panel?.id === dialog.id) update({ error: errorText(error, t) });
      else fail(error);
    }
    finally { update({ busy: false }); }
  }
  function forgetFiles(path) {
    const affected = value => value === path || value.startsWith(`${path}/`);
    const cancelled = opening && affected(opening.file);
    if (cancelled) { opening.controller.abort(); generation++; }
    if (snapshot.diskCheck && affected(snapshot.diskCheck.file)) cancelDiskCheck();
    fileTabs.forget(affected); closedTabs.forget(affected);
    for (const path of [...documents.keys()]) if (affected(path)) { documents.delete(path); autosave.cancel(path); }
    for (const path of states.keys()) if (affected(path)) states.delete(path);
    for (const path of locations.keys()) if (affected(path)) locations.delete(path);
    for (const path of readingViewports.keys()) if (affected(path)) readingViewports.delete(path);
    for (const path of [...index.versions.keys()]) if (affected(path)) index.remove(path);
    for (const directory of listings.keys()) if (affected(directory) || !directory || path.startsWith(`${directory}/`)) listings.delete(directory);
    for (const [directory, result] of directories) {
      if (affected(directory)) directories.delete(directory);
      else { const entries = result.entries.filter(entry => !affected(entry.path)); if (entries.length !== result.entries.length) directories.set(directory, { ...result, entries }); }
    }
    publish({ directories: new Map(directories), recentFiles: snapshot.recentFiles.filter(file => !affected(file)),
      saveConflict: snapshot.saveConflict && affected(snapshot.saveConflict) ? null : snapshot.saveConflict });
    const next = history.slice(0, at + 1).filter(item => !affected(item.file)).length - 1;
    history = history.filter(item => !affected(item.file)); at = next;
    if (current && affected(current)) { assistant.switchFile(); current = null; editor?.dispose(); publish({ file: null, largeFile: null, cursor: null, symbols: [] }); }
    if (snapshot.fileClipboard && affected(snapshot.fileClipboard.path)) publish({ fileClipboard: null });
    if (snapshot.closingFile && affected(snapshot.closingFile)) publish({ closingFile: null });
    cursor();
    if (cancelled) publish({ status: t(current ? documents.get(current).dirty ? 'unsaved' : 'saved' : 'ready') });
  }
  async function fileOperation(input) {
    if (input.action === 'absolutePath') return api.fileOperation(input);
    const ready = binding;
    await ready;
    if (binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
    if (operation) throw new Error('WORKBENCH_FILE_BUSY');
    let finish;
    const abort = new AbortController(), finished = new Promise(resolve => { finish = resolve; });
    operation = { abort, finished };
    const target = project, destination = 'destination' in input ? input.destination : input.path;
    let attempted = false, completed = false;
    try {
      await navigation; await saving; abort.signal.throwIfAborted();
      if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
      if (['trash', 'move'].includes(input.action)) {
        scanning?.abort(); clearTimeout(timer); publish({ indexing: false });
        assistant.switchFile(); editor?.readonly(true);
      }
      attempted = true;
      const result = await operateFiles(editing, input, abort.signal);
      completed = true;
      return result;
    } finally {
      if (attempted && !abort.signal.aborted && project === target && binding === ready &&
          !(completed && ['trash', 'move'].includes(input.action))) {
        for (const path of new Set([input.path, destination].map(path => path.split('/').slice(0, -1).join('/')))) {
          try { await list(path, abort.signal); } catch (error) { fail(error); }
          if (input.action !== 'move') target.publish({ kind: 'directory', path, names: input.action === 'format' ? undefined : [destination], source: origin });
        }
        if (input.action === 'move') files.invalidate([input.path, destination]);
        else if (input.action !== 'format') files.invalidate([destination]);
      }
      if (attempted && project === target && binding === ready) changes.invalidate();
      operation = null;
      if (editor?.view) editor.readonly(project?.locked);
      publish({ tabs: tabs(), back: at > 0, forward: at < history.length - 1 });
      finish();
      if (refreshPending) refreshFromWatcher();
    }
  }
  async function reconfigureMovedEditor(path) {
    const attached = editor, view = editor?.view, target = project, doc = documents.get(path);
    if (!view || !doc) return;
    const state = await attached.state(path, () => ({ text: doc.text, saved: states.get(path) }), preferences);
    if (current !== path || documents.get(path) !== doc || project !== target || editor?.view !== view) return;
    states.set(path, state); doc.state = state; attached.show(state); attached.readonly(project.locked);
    cursor();
  }
  async function reindexMovedFile(path) {
    if (project.documents.has(path)) { await updateIndex(path); publish({ indexed: index.files.size }); return; }
    const target = project, ready = binding, marker = Symbol();
    index.versions.set(path, marker);
    let text;
    try { text = (await api.read(path)).text; }
    catch (error) { if (/WORKBENCH_NOT_TEXT|WORKBENCH_FILE_SIZE/.test(error.message)) return; throw error; }
    if (project !== target || binding !== ready || index.versions.get(path) !== marker) return;
    await index.change(path, text);
    if (project === target) publish({ indexed: index.files.size, symbols: index.declarations(current) });
  }
  function moveViewFile(from, to) {
    if (current === from) cancelDiskCheck();
    stopRestoring(); scanning?.abort(); opening?.controller.abort(); clearTimeout(timer); generation++;
    rememberEditor();
    for (const map of [documents, states, locations, readingViewports]) moveMapEntry(map, from, to);
    fileTabs.rename(from, to); closedTabs.rename(from, to); autosave.cancel(from);
    history = history.map(item => item.file === from ? { ...item, file: to } : item);
    if (pendingClose) pendingClose.items = pendingClose.items.map(item => item.path === from ? { ...item, path: to } : item);
    if (current === from) { current = to; void reconfigureMovedEditor(to).catch(fail); }
    index.remove(from); void reindexMovedFile(to).catch(fail);
    reading.stop(); reading.changed(from);
    const remap = path => path === from ? to : path;
    publish({ file: current, tabs: tabs(), recentFiles: snapshot.recentFiles.map(remap), indexing: false, symbols: index.declarations(current),
      saveConflict: remap(snapshot.saveConflict), closingFile: remap(snapshot.closingFile), fileMenu: null,
      fileClipboard: snapshot.fileClipboard && { ...snapshot.fileClipboard, path: remap(snapshot.fileClipboard.path) } });
    if (documents.get(to)?.dirty) autosave.change(to);
    cursor();
  }
  function applyText(path, changes, target = project) {
    const doc = target.documents.get(path), attached = project === target;
    synchronizing = true;
    try {
      if (attached && path === current && editor?.view) editor.view.dispatch({ changes });
      else {
        const transaction = (attached && states.get(path) || doc.state || EditorState.create({ doc: doc.text })).update({ changes });
        doc.state = transaction.state;
        if (attached && states.has(path)) states.set(path, transaction.state);
        assistant.update({ docChanged: transaction.docChanged, transactions: [transaction], state: doc.state }, path, target.conversationScopes.values());
      }
    } finally { synchronizing = false; }
    doc.writers.add(owner); if (!doc.dirty) doc.writers.clear();
    target.publish({ kind: 'text', path, changes, source: origin });
    if (attached) { reading.changed(path); publish({ tabs: tabs() }); }
  }
  function acceptDisk(doc, loaded, target = project, knownChanges) {
    const before = doc.state?.doc || asText(doc.text), after = asText(loaded.text);
    doc.original = loaded.text; doc.version = loaded.version; doc.encoding = loaded.encoding || 'utf8'; doc.saveReview = false;
    doc.writers.clear();
    if (!before.eq(after)) {
      let changes;
      try { changes = knownChanges ?? textChanges(before, after); }
      catch (error) { if (error.message !== 'WORKBENCH_UNDO_CONFLICT') throw error; changes = { from: 0, to: before.length, insert: after }; }
      applyText(doc.path, changes, target);
    }
    if (project === target && doc.path === current) {
      editor?.fileFormat(doc.format);
      publish({ fileFormat: { ...doc.format, encoding: doc.encoding } });
    }
  }
  function acceptOpenedFile(target, loaded, source) {
    const { path } = loaded, previous = target.documents.get(path);
    const previousEncoding = previous?.large?.encoding ?? previous?.encoding ?? 'utf8';
    const encoding = loaded.large?.encoding ?? loaded.encoding ?? 'utf8';
    if (previous?.version === loaded.version && Boolean(previous.large) === Boolean(loaded.large) && previousEncoding === encoding) return;
    if (previous && !previous.large && !loaded.large) { acceptDisk(previous, loaded, target); return; }
    const buffer = loaded.large ? createLargeBuffer(loaded, api) : createBuffer(loaded);
    if (previous?.pinned) buffer.pinned = true;
    if (buffer.large && previous?.large) buffer.block = Math.max(0, Math.min(previous.block, Math.ceil(buffer.large.size / buffer.large.blockBytes) - 1));
    target.documents.set(path, buffer);
    if (project === target && source === origin) states.delete(path);
    target.publish({ kind: 'largeEdit', path, source });
  }
  async function showTextBuffer(path, buffer) {
    const target = project, attached = editor, turn = generation;
    if (!attached) return;
    const state = await attached.state(path, () => ({ text: buffer.text, format: buffer.format }), preferences);
    if (disposed || target !== project || attached !== editor || turn !== generation || path !== current || documents.get(path) !== buffer) return;
    const latest = asText(buffer.text);
    const ready = state.doc.eq(latest) ? state : state.update({ changes: { from: 0, to: state.doc.length, insert: latest } }).state;
    states.set(path, ready); buffer.state = ready;
    attached.show(ready); attached.preferences(preferences); attached.readonly(project.locked);
    reading.changed(path);
    publish({ largeFile: null, fileFormat: { ...buffer.format, encoding: buffer.encoding } });
    cursor();
    void updateIndex(path).catch(fail);
  }
  function projectChanged(event) {
    if (event.kind === 'beforeMove') { scanning?.abort(); clearTimeout(timer); publish({ indexing: false }); return; }
    if (event.kind === 'move') { moveViewFile(event.from, event.to); files.invalidate([event.from, event.to]); return; }
    if (event.kind === 'environment') { publish({ environmentPaths: project.environment.snapshot().paths }); return; }
    if (event.kind === 'fileFormat') {
      const doc = documents.get(event.path);
      if (!doc) return;
      if (event.path !== current) { if (!event.error) states.delete(event.path); return; }
      if (event.error) {
        publish({ diskCheck: { file: event.path, error: message(t, 'diskCheckFailed', { error: errorText(event.error, t) }) } });
        return;
      }
      editor?.fileFormat(doc.format);
      publish({ fileFormat: { ...doc.format, encoding: doc.encoding }, ...(snapshot.diskCheck?.error && !diskRequest ? { diskCheck: null } : {}) });
      return;
    }
    if (event.kind === 'lock') {
      if (event.locked) assistant.switchFile();
      editor?.readonly(event.locked);
      if (!event.locked && refreshPending) refreshFromWatcher();
      return;
    }
    if (event.source === origin) return;
    if (event.kind === 'largeSaving' && event.path !== current) return;
    if (event.kind === 'largeEdit' && documents.has(event.path)) {
      const buffer = project.documents.get(event.path);
      if (buffer && buffer !== documents.get(event.path)) {
        if (current === event.path && buffer.large) {
          rememberEditor(); editor?.dispose();
          index.remove(event.path);
        }
        documents.set(event.path, buffer);
        states.delete(event.path);
        if (!buffer.large && current === event.path) void showTextBuffer(event.path, buffer).catch(fail);
      }
    }
    if (event.kind === 'files') { forgetFiles(event.path); files.invalidate([event.path]); }
    if (event.kind === 'directory') {
      if (directories.has(event.path) || listings.has(event.path)) void list(event.path).catch(fail);
      if (event.names) files.invalidate(event.names);
    }
    if (['files', 'directory', 'saved', 'git'].includes(event.kind)) changes.invalidate();
    if (event.kind === 'text' && current === event.path && editor?.view) {
      const view = editor.view, previous = view.state.doc;
      synchronizing = true; receiving = true;
      try { view.dispatch({ changes: event.changes }); } finally { synchronizing = false; receiving = false; }
      if (view.state.doc !== previous) return; // changed() 已更新当前文件的界面和索引。
    }
    if (event.kind === 'text' && current !== event.path && states.has(event.path)) states.set(event.path, states.get(event.path).update({ changes: event.changes }).state);
    if (event.kind === 'text') { reading.changed(event.path); if (event.path !== current) void updateIndex(event.path).catch(fail); }
    const large = current === event.path ? documents.get(current) : null;
    publish({ tabs: tabs(), ...(large?.large ? { largeFile: { buffer: large, version: large.version, revision: large.editRevision }, cursor: null, symbols: [], fileFormat: null } : {}),
      ...(event.kind === 'saved' ? { ...(snapshot.saveConflict === event.path ? { error: '' } : {}), ...clearSaveFailure(event.path) } : {}),
      ...(event.kind === 'saved' && event.path === current ? { status: documents.get(current)?.dirty ? t('unsaved') : t('saved') } : {}) });
  }
  const editing = {
    api, owner, documents, get project() { return project; }, get current() { return current; }, get binding() { return binding; },
    applyText, acceptDisk, persist,
    async formatChanged(paths, target, gbkPaths = []) {
      const gbk = new Set(gbkPaths);
      // Read each file once while the project's write queue is locked. All panes share this buffer.
      for (const path of paths) {
        const doc = target.documents.get(path);
        if (!doc || doc.dirty) continue;
        const version = doc.version;
        try {
          const value = await readTextFile(api, path, gbk.has(path) ? 'gbk' : undefined);
          if (target.documents.get(path) !== doc || doc.version !== version || doc.dirty) continue;
          acceptDisk(doc, value, target);
          target.publish({ kind: 'fileFormat', path });
        } catch (error) { target.publish({ kind: 'fileFormat', path, error }); }
      }
    }, schedule: path => autosave.change(path), cancel: path => autosave.cancel(path),
    async remove(path, target = project) {
      const affected = value => value === path || value.startsWith(`${path}/`);
      for (const file of target.documents.keys()) if (affected(file)) target.documents.delete(file);
      target.publish({ kind: 'files', path, source: origin });
      target.publish({ kind: 'directory', path: path.split('/').slice(0, -1).join('/'), source: origin });
      if (project !== target) return;
      forgetFiles(path);
      try { await list(path.split('/').slice(0, -1).join('/')); } catch (error) { fail(error); }
      files.invalidate([path]);
    },
  };
  async function undo(direction = 'undo') {
    if (!project || operation) throw new Error('WORKBENCH_FILE_BUSY');
    const target = project, ready = binding;
    await navigation; await saving;
    if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
    publish({ error: '' });
    const entry = await undoEdit(editing, direction);
    if (project !== target || binding !== ready) return;
    changes.invalidate();
    publish({ tabs: tabs(), status: t(!entry ? 'undoEmpty' : direction === 'undo' ? 'undone' : 'redone') });
    if (entry?.kind === 'text') { if (entry.path !== current) await visit({ file: entry.path }); else void updateIndex().catch(fail); }
  }
  function showStudyError() {
    const errors = studyErrors.get(projectPath);
    publish({ studyError: errors?.pins || errors?.reading || '' });
  }
  function bindStudy(root, kind, state, after) {
    return connectStudy(studyStore(root, kind), state, error => {
      const errors = studyErrors.get(root) || {};
      errors[kind] = error ? errorText(error, t) : '';
      studyErrors.set(root, errors);
      if (projectPath === root) showStudyError();
    }, after);
  }
  function bindProject(root) {
    if (projectPath !== root.path) {
      recovery?.flush();
      previousStudyWrite = studyReading?.close() || previousStudyWrite; studyReading = null;
    }
    if (!projects.has(root.path)) projects.set(root.path, createProject(api, fail, createEnvironmentPreference(localStorage, root.path)));
    unsubscribeProject(); const previous = project; project = projects.get(root.path); unsubscribeProject = project.subscribe(projectChanged);
    if (previous && previous !== project) {
      cancelDiskCheck(); scanning?.abort(); controller.groups?.reset();
      if (!sharedIndex) discardIndex();
      jsonFormatting = null;
      const paths = [...documents.keys()]; projectViews.get(previous)?.delete(documents); documents.clear(); collectBuffers(previous, paths);
      states.clear(); locations.clear(); readingViewports.clear(); fileTabs.clear(); closedTabs.clear(); pendingClose = null; directories.clear(); listings.clear(); current = null; history = []; at = -1; editor?.dispose();
      changes.reset();
      publish({ file: null, largeFile: null, openingFile: null, searchQuery: { ...projectSearchDefaults }, recentFiles: [], tabs: [], symbols: [], cursor: null, closingFile: null, fileClipboard: null, fileMenu: null, panel: null, saveConflict: null, saveBatch: null, savingPath: null, formattingProperties: false, formattingJson: null, directories: new Map(directories), rootListingError: '', error: '', status: t('ready') });
    }
    if (!projectViews.has(project)) projectViews.set(project, new Set());
    projectViews.get(project).add(documents);
    project.environment.refresh();
    publish({ environmentPaths: project.environment.snapshot().paths });
    for (const path of documents.keys()) { const doc = project.documents.get(path); if (doc) documents.set(path, doc); else documents.delete(path); }
    const conversations = project.conversationsFor(studyScope);
    assistant.bind(conversations); reading.bind(project.documents); configureSettings(preferences);
    projectPath = root.path; recovery?.bind(root.path);
    drafts?.bind(root.path, project, owner); publish({ drafts: drafts?.snapshot(root.path) });
    if (!studyStore) return;
    showStudyError();
    if (!studyPins.has(root.path)) studyPins.set(root.path, bindStudy(root.path, 'pins', conversations));
    studyReading ||= bindStudy(root.path, 'reading', reading, previousStudyWrite);
    return Promise.all([studyPins.get(root.path).ready, studyReading.ready]);
  }
  async function restoreTab(item, signal) {
    const { path: file, kind, markdownMode, previewViewport, largeViewport } = item;
    const location = kind === 'file' ? item.location : undefined;
    if (previewViewport || largeViewport) readingViewports.set(file, { ...readingViewports.get(file),
      ...(previewViewport && { preview: previewViewport }), ...(largeViewport && { large: largeViewport }) });
    await visit({ ...location, file, kind, markdownMode }, true, { signal });
    signal.throwIfAborted();
    if (snapshot.file !== item.path) throw new Error('WORKBENCH_PROJECT_CHANGED');
    fileTabs.keep(item.path);
    if (item.kind === 'browser') fileTabs.browser(item.pinned);
    else documents.get(item.path).pinned ||= item.pinned;
    if (kind === 'file' && !documents.get(file)?.large) await editor.restoreViewport?.(location?.viewport, signal);
  }
  async function* searchProject(query, signal) {
    await binding;
    signal?.throwIfAborted();
    const target = project, buffers = new Map();
    if (query.locations) for (const [path, doc] of target.documents) if (doc.dirty) buffers.set(path, doc.text);
    const input = buffers.size ? { ...query, buffers: [...buffers.keys()] } : query;
    for await (const event of api.searchProject(input, signal)) {
      signal?.throwIfAborted();
      if (project !== target) return;
      if (event.kind !== 'matches' || event.invalidated || !buffers.has(event.path)) yield event;
      else for (const matches of locationBatches(buffers.get(event.path), query.search, query.caseSensitive, query)) {
        signal?.throwIfAborted();
        yield { ...event, matches };
      }
    }
  }
  const controller = {
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); },
    snapshot: () => snapshot, editorSnapshot: () => editorSnapshot, documents, index, assistant, reading, changes, files, layout, t,
    git,
    browser,
    openBrowser: () => visit({ file: BROWSER_TAB, kind: 'browser' }),
    attach(parent, tooltipParent) {
      if (editor && parent === retainedParent) return binding;
      detachedIndexes.delete(discardIndex);
      binding = (async () => {
        if (editor && kept) {
          editor.move(parent, tooltipParent); retainedParent = parent;
          if (current && editor.view) {
            const file = current, doc = documents.get(file), attached = editor;
            const state = await attached.state(file, () => ({ text: doc.text, saved: states.get(file), format: doc.format }), preferences);
            if (editor !== attached || current !== file) return;
            editor.show(state); editor.readonly(project.locked);
          }
          retainedHost?.remove(); retainedHost = null; return;
        }
        rememberEditor();
        editor?.dispose(); retainedHost?.remove(); retainedHost = null; retainedParent = parent;
        preference.refresh(); loadSettings();
        editor = createEditor({ parent, tooltipParent, index, t, changed, assistant, receiving: () => receiving, currentFile: () => current,
          viewportChanged,
          commands: { visit: target => { void visit(target).catch(fail); },
            definition: () => { void definition().catch(fail); return true; }, project: () => { controller.panel({ kind: 'search' }); return true; },
            save: () => { void save().catch(fail); return true; },
            projectReplace: () => { controller.panel({ kind: 'projectReplace' }); return true; },
            undo: () => { void undo().catch(fail); return true; }, redo: () => { void undo('redo').catch(fail); return true; },
            back: () => { void move(-1).catch(fail); return true; }, forward: () => { void move(1).catch(fail); return true; } },
        });
        const attached = editor;
        publish({ preferences });
        await operation?.finished;
        if (editor !== attached) return;
        const root = await api.fileOperation({ action: 'absolutePath', path: '' });
        if (editor !== attached) return;
        await bindProject(root);
        if (editor !== attached) return;
        if (current) { const target = { file: current, kind: snapshot.editorKind }; current = null; await display(target); }
        if (editor === attached && !pane) {
          watchProject();
          void refresh(false).catch(fail);
        }
      })();
      return binding;
    },
    detach() {
      recovery?.flush();
      resuming?.abort();
      rememberEditor();
      if (kept) {
        if (!retainedHost) { retainedHost = document.createElement('div'); retainedHost.hidden = true; document.body.append(retainedHost); }
        if (retainedParent && !retainedParent.isConnected) retainedHost.append(retainedParent);
        return;
      }
      opening?.controller.abort(); cancelDiskCheck(); scanning?.abort(); listings.clear(); files.activate(false); generation++; clearTimeout(timer); assistant.switchFile(); analyzer.dispose();
      projectWatcher?.abort(); projectWatcher = undefined; refreshPending = false;
      if (!sharedIndex && scannedProject) {
        detachedIndexes.add(discardIndex);
        if (detachedIndexes.size > 2) {
          const oldest = detachedIndexes.values().next().value;
          detachedIndexes.delete(oldest);
          oldest();
        }
      } else if (!sharedIndex) discardIndex();
      editor?.dispose(); editor = null; retainedHost?.remove(); retainedHost = null;
      publish({ fileMenu: null, indexed: index.files.size, indexing: false, symbols: [] });
    },
    dispose() {
      recovery?.dispose();
      studyReading?.close(); for (const connection of studyPins.values()) connection.close(); studyPins.clear();
      unsubscribeDrafts?.(); if (!historyOwner) drafts?.dispose();
      this.groups?.reset(); unsubscribeIndex();
      windowRoute.dispose(); kept = false; this.detach(); detachedIndexes.delete(discardIndex); if (!sharedIndex) discardIndex();
      autosave.dispose(); unsubscribeProject(); unsubscribeSettings(); unsubscribeClosedTabs(); disposed = true; assistant.dispose(); reading.dispose(); changes.dispose(); files.dispose();
      const paths = [...documents.keys()]; projectViews.get(project)?.delete(documents); documents.clear(); if (project) collectBuffers(project, paths);
      states.clear(); subscribers.clear(); editorSubscribers.clear(); locationSubscribers.clear();
    },
    visit, checkCurrentFile, move, list, refresh, save, saveAll, settings, definition, fail, fileOperation, submitFileAction, undo, closeFile, closeTabs, reopenTab, models: api.models, fonts: api.fonts, searchProject,
    async recoverDraft(path) {
      const root = projectPath, target = project, ready = binding, entry = drafts?.entry(root, path);
      if (!entry) throw new Error('WORKBENCH_RECOVERY_CHANGED');
      await restoreDraft(editing, entry);
      try { await drafts.consume(root, path, entry); }
      finally {
        if (project === target && binding === ready && await visit({ file: path }) && entry.kind === 'large') {
          const buffer = documents.get(path);
          publish({ largeFile: { buffer, version: buffer.version, jump: { block: buffer.block, line: 0 } } });
        }
      }
    },
    async discardDraft(path) {
      const entry = drafts?.entry(projectPath, path);
      if (!entry) throw new Error('WORKBENCH_RECOVERY_CHANGED');
      await drafts.consume(projectPath, path, entry);
    },
    draftText(path, currentDraft = false) {
      const doc = currentDraft && project?.documents.get(path);
      const entry = currentDraft ? (doc?.dirty ? captureDraft(doc) : null) : drafts?.entry(projectPath, path);
      if (!entry) throw new Error('WORKBENCH_RECOVERY_CHANGED');
      return entry.kind === 'large' ? { text: JSON.stringify(entry, null, 2), extension: '.super-code-draft.json' } : entry.text;
    },
    retryDrafts: () => drafts?.retry(projectPath),
    async readSaveConflict(path, signal) {
      await binding;
      if (!project) throw new Error('WORKBENCH_WORKSPACE');
      return readSaveConflict(editing, path, signal);
    },
    async applySaveConflict(entry, text) {
      if (!project || operation) throw new Error('WORKBENCH_FILE_BUSY');
      const target = project, ready = binding;
      await applySaveConflict(editing, entry, text);
      if (project !== target || binding !== ready) return;
      const status = target.documents.get(entry.path)?.dirty ? 'conflictApplied' : 'conflictAppliedClean';
      publish({ saveConflict: snapshot.saveConflict === entry.path ? null : snapshot.saveConflict, error: '', status: t(status), tabs: tabs() });
      void updateIndex(entry.path).catch(fail);
    },
    async environmentPaths(value) {
      const target = project, ready = binding;
      await ready;
      if (disposed || target !== project || ready !== binding) throw new Error('WORKBENCH_PROJECT_CHANGED');
      if (!target) throw new Error('WORKBENCH_WORKSPACE');
      try { target.environment.save(value); }
      catch (error) { if (error.message === 'WORKBENCH_SETTINGS_WRITE') throw new Error(t('settingsFailed'), { cause: error }); throw error; }
    },
    async environments(signal) {
      await binding;
      if (!project) throw new Error('WORKBENCH_WORKSPACE');
      if (!api.environments) throw new Error('WORKBENCH_ENV_UNAVAILABLE');
      const target = project, state = target.environment.snapshot();
      if (state.invalid) throw new Error(t('settingInvalid'));
      const result = await api.environments(state.paths, signal);
      signal?.throwIfAborted();
      if (target !== project || state !== target.environment.snapshot()) throw new DOMException('Workspace changed', 'AbortError');
      return result;
    },
    async searchContext(item, signal) {
      const buffer = project.documents.get(item.file);
      const doc = buffer?.state?.doc ?? asText(buffer?.text ?? (await api.read(item.file, signal)).text);
      signal?.throwIfAborted();
      if (item.line >= doc.lines) return null;
      const number = item.line + 1, start = item.sampleStart || 0;
      if (doc.line(number).text.slice(start, start + item.lineText.length) !== item.lineText) return null;
      const lines = [];
      for (let n = Math.max(1, number - 2); n <= Math.min(doc.lines, number + 2); n++) lines.push({ number: n, text: doc.line(n).text.slice(0, 240) });
      return lines;
    },
    async compareFiles(left, right, signal) {
      if (left === right) throw new Error('WORKBENCH_COMPARE_SAME');
      const values = await Promise.all([left, right].map(async path => project?.documents.get(path)?.text ?? (await api.read(path, signal)).text));
      signal?.throwIfAborted();
      return compareText(left, values[0], values[1], diffLines(values[0], values[1], { timeout: 500, maxEditLength: MAX_DIFF_LINES }));
    },
    setSearchQuery(patch) {
      const panel = snapshot.panel?.kind === 'projectReplace' ? { ...snapshot.panel, state: { ...snapshot.panel.state, replaceRead: null, replacePreview: null, replaceResult: null } } : snapshot.panel;
      publish({ searchQuery: { ...snapshot.searchQuery, ...patch }, panel });
    },
    cancelCloseFile() { pendingClose = null; publish({ closingFile: null }); },
    openAsGbk,
    async formatFileProperties(path, format, recursive = false, panelId) {
      if (!project || snapshot.formattingProperties) throw new Error('WORKBENCH_FILE_BUSY');
      const ready = binding;
      publish({ formattingProperties: true, error: '' });
      try {
        const result = await fileOperation({ action: 'format', path, format, recursive });
        if (binding === ready) publish({
          status: message(t, 'fileFormatApplied', { count: result.paths.length, skipped: result.skipped }),
          ...(panelId && snapshot.panel?.id === panelId ? { panel: null } : {}),
        });
      } catch (error) {
        if (panelId && binding === ready && snapshot.panel?.id !== panelId) fail(error);
        throw error;
      } finally { if (binding === ready) publish({ formattingProperties: false }); }
    },
    async formatJson() {
      const path = current, target = project, doc = documents.get(path), style = preferences.jsonStyle;
      if (!doc || jsonFormatting || !api.formatJson || operation || target.locked) return;
      if (doc.large && doc.dirty) throw new Error('WORKBENCH_JSON_SAVE_FIRST');
      const view = editor?.view, start = view?.state.doc;
      const text = doc.large ? null : doc.text, version = doc.version, ready = binding;
      const request = Symbol('json formatting');
      jsonFormatting = request;
      const ownsStatus = () => !disposed && jsonFormatting === request;
      publish({ formattingJson: path, error: '' });
      try {
        if (!doc.large) {
          try {
            const result = await api.formatJson(path, { kind: 'buffer', text, style, ...(doc.encoding && doc.encoding !== 'utf8' ? { encoding: doc.encoding } : {}) });
            if (!ownsStatus()) return;
            if (binding !== ready || path !== current || !view || editor?.view !== view || view.state.doc !== start || doc.text !== text) throw new Error('WORKBENCH_TAB_CHANGED');
            const formatted = asText(result.text);
            if (!start.eq(formatted)) view.dispatch({ changes: { from: 0, to: start.length, insert: formatted } });
            return;
          } catch (failure) {
            if (!ownsStatus()) return;
            if (!failure.message.includes('WORKBENCH_FILE_SIZE')) throw failure;
            if (doc.dirty) throw new Error('WORKBENCH_JSON_SAVE_FIRST');
          }
        }
        await target.exclusive(async () => {
          if (!ownsStatus()) return;
          if (binding !== ready || doc.dirty || doc.version !== version || target.documents.get(path) !== doc) throw new Error('WORKBENCH_TAB_CHANGED');
          const result = await api.formatJson(path, { kind: 'file', version, style, ...(doc.encoding === 'gbk' || doc.large?.encoding === 'gbk' ? { encoding: 'gbk' } : {}) });
          acceptOpenedFile(target, { ...result, path });
          target.publish({ kind: 'saved', path });
        });
      } catch (error) {
        if (ownsStatus()) throw error;
      } finally {
        if (ownsStatus()) { jsonFormatting = null; publish({ formattingJson: null }); }
      }
    },
    async locateLargeLine(path, line, signal) {
      const doc = documents.get(path);
      if (path !== current || !doc?.large) throw new Error('WORKBENCH_TAB_CHANGED');
      const jump = await doc.locate(line, signal);
      signal?.throwIfAborted();
      if (path !== current || documents.get(path) !== doc) throw new Error('WORKBENCH_TAB_CHANGED');
      doc.block = jump.block;
      publish({ largeFile: { buffer: doc, version: doc.version, jump } });
    },
    readLarge(path, block) {
      const doc = documents.get(path);
      if (!doc?.large) throw new Error('WORKBENCH_FILE_SIZE');
      return doc.read(block);
    },
    editLarge(path, version, block, previous, text) {
      const doc = documents.get(current);
      if (path !== current || doc?.version !== version) throw new Error('WORKBENCH_TAB_CHANGED');
      if (!doc.large?.writable || snapshot.savingPath === current || operation || project.locked) throw new Error('WORKBENCH_FILE_BUSY');
      doc.edit(block, previous, text); if (doc.dirty) doc.writers.add(owner); else doc.writers.clear();
      project.publish({ kind: 'largeEdit', path: current, source: origin });
      publish({ tabs: tabs(), status: t(doc.dirty ? 'unsaved' : 'saved') });
    },
    keepTab(path) { fileTabs.keep(path); publish({ tabs: tabs() }); },
    moveTab(path, target, after) { fileTabs.move(path, target, after); publish({ tabs: tabs() }); },
    async previewReplacement(match, query, signal) {
      const target = project, ready = binding;
      const result = await readReplacement(api, target, match, query, signal);
      if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
      const before = result.before.toString(), after = result.after.toString();
      return compareText(match.path, before, after, diffLines(before, after, { timeout: 500, maxEditLength: MAX_DIFF_LINES }));
    },
    async replaceProject(matches, query, progress, signal, previewId) {
      if (!project || operation) throw new Error('WORKBENCH_FILE_BUSY');
      const target = project, ready = binding;
      await saving;
      if (project !== target || binding !== ready) throw new Error('WORKBENCH_PROJECT_CHANGED');
      const report = result => {
        const panel = snapshot.panel, state = panel?.state;
        if (previewId && state?.replacePreview?.id === previewId) {
          controller.panel({ ...panel, state: { ...state, replacePreview: remainingReplacements(state.replacePreview, result.changed), replaceResult: result } });
        }
        progress(result);
      };
      try { return await replaceFiles(editing, matches, query, report, signal); }
      finally { if (project === target && binding === ready) { changes.invalidate(); publish({ tabs: tabs() }); void updateIndex().catch(fail); } }
    },
    async openConversation(row, show = true) {
      const ready = binding;
      const openingConversation = visit({ file: row.file, threadId: row.id }, false, { reportError: false });
      const request = requested;
      const currentRequest = () => ready === binding && request === requested;
      try { if (!await openingConversation || !currentRequest()) return false; }
      catch (error) {
        if (!currentRequest()) return false;
        if (error.message !== 'WORKBENCH_NOT_FILE') throw error;
        assistant.validateRestored(row.file);
        if (!show) throw error;
      }
      if (show) assistant.open(row.id);
      return true;
    },
    menu(value) { publish({ fileMenu: value }); },
    copyFile({ path, type }) { publish({ fileClipboard: { path, type }, status: t('fileCopied'), error: '' }); },
    async pinFile(path, kind = 'file') { if (kind === 'browser') { fileTabs.pinBrowser(); publish({ tabs: tabs() }); return; } await visit({ file: path }); const doc = documents.get(path); if (doc) { fileTabs.keep(path); doc.pinned = !doc.pinned; publish({ tabs: tabs() }); } },
    view: () => editor?.view,
    readingViewport(file, surface) {
      const mounted = mountedReadingViewports.get(surface);
      return (mounted?.file === file ? mounted.read() : undefined) ?? readingViewports.get(file)?.[surface];
    },
    attachReadingViewport(file, surface, read) {
      const mounted = { file, read };
      mountedReadingViewports.set(surface, mounted);
      return () => {
        if (mountedReadingViewports.get(surface) !== mounted) return;
        mountedReadingViewports.delete(surface);
        const viewport = read();
        if (viewport) controller.rememberReadingViewport(file, surface, viewport);
      };
    },
    rememberReadingViewport(file, surface, viewport) {
      if (!documents.has(file)) return;
      const saved = readingViewports.get(file), previous = saved?.[surface];
      if (previous?.top === viewport.top && previous.left === viewport.left && previous.block === viewport.block) return;
      readingViewports.set(file, { ...saved, [surface]: viewport }); viewportChanged();
    },
    captureSession() {
      const active = snapshot.editorKind === 'file' && (editor?.location?.() || position());
      return { tabs: tabs().map(({ path, kind, pinned, dirty, markdownMode }) => {
        const location = kind === 'file' ? (path === current ? active || locations.get(path) : locations.get(path)) : undefined;
        const previewViewport = kind === 'markdown' || markdownMode === 'split' ? controller.readingViewport(path, 'preview') : undefined;
        const largeViewport = kind === 'file' && documents.get(path)?.large ? controller.readingViewport(path, 'large') : undefined;
        return { path, kind, pinned, dirty, location, markdownMode, previewViewport, largeViewport };
      }),
        current: snapshot.file ? { file: snapshot.file, kind: snapshot.editorKind } : null, recent: snapshot.recentFiles };
    },
    async restoreSession(value, signal) {
      const abort = new AbortController(), cancel = () => { abort.abort(); opening?.controller.abort(); generation++; };
      resuming = abort; signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      const failures = [];
      try {
        for (const item of value.tabs) {
          abort.signal.throwIfAborted();
          try {
            await restoreTab(item, abort.signal);
          } catch (error) { abort.signal.throwIfAborted(); failures.push({ path: item.path, error: errorText(error, t) }); }
        }
        abort.signal.throwIfAborted();
        for (const item of value.tabs) if (item.kind === 'markdown' && !value.tabs.some(tab => tab.path === item.path && tab.kind === 'file')) fileTabs.close(item.path);
        if (value.current && tabs().some(item => item.path === value.current.file && item.kind === value.current.kind)) await visit({ ...value.current, useOpenBuffer: true }, true, { signal: abort.signal });
        abort.signal.throwIfAborted();
        publish({ tabs: tabs(), recentFiles: value.recent });
        return failures;
      } finally { signal.removeEventListener('abort', cancel); if (resuming === abort) resuming = null; }
    },
    createPane: () => createWorkbench(api, t, { projects, translationLanguage, settings: preference, layout, sharedIndex: index, historyOwner: owner, sharedBrowser: browser, draftRecovery: drafts, closedTabs, pane: true, stopRecovery: () => recovery?.stop(), studyScope }),
    hasUnsavedFiles: () => project && [...project.documents.values()].some(doc => doc.dirty),
    keepPaneEdits(pane) {
      for (const [path, doc] of pane.documents) if (doc.dirty && project?.documents.get(path) === doc) autosave.change(path);
    },
    panel(value) { publish({ panel: value ? value.id ? value : { ...value, id: uniqueId() } : null }); },
    subscribeEditor(listener) { editorSubscribers.add(listener); return () => editorSubscribers.delete(listener); },
    subscribeLocation(listener) { locationSubscribers.add(listener); return () => locationSubscribers.delete(listener); },
    keepAlive(value) { kept = value; },
    windowState(value) { publish({ window: value }); },
    openWindow: launchWindow,
    openFileWindow: launchWindow,
    returnWindow: () => windowRoute.close(),
  };
  if (!pane) controller.groups = createEditorGroups(controller);
  const recovery = session && !pane ? createWorkspaceRecovery(controller, session, patch => publish(patch), t) : null;
  controller.recovery = recovery;
  const windowRoute = createWindowRoute(controller, api.windows, t, presentation => {
    if (presentation.kind === 'closeFile') return { workbench: controller, dispose() {} };
    if (presentation.kind === 'panel') return createPanelWindowView(controller);
    return createWindowView(createWorkbench(api, t, { projects, translationLanguage, settings: preference, layout, sharedIndex: index, historyOwner: owner, sharedBrowser: browser, draftRecovery: drafts, studyScope }), controller, presentation);
  });
  function launchWindow(presentation, native) {
    if (snapshot.error === t('WORKBENCH_WINDOW_FALLBACK')) publish({ error: '' });
    return windowRoute.launch(presentation, native);
  }
  return controller;
}
