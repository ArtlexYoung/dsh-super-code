import { BrowserDraftBridge } from '../browser/Notes.jsx';
import { WorkspaceFrame } from '../../ui/WorkspaceFrame.jsx';
import { useAmbientMotion } from '../../ui/motion.js';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { navigationPointer, workbenchKeydown } from '../editor/input.js';
import { FileFormatStatus } from './FileFormat.jsx';
import { Floating, FloatingBoundary, useDialogKeyboard } from './Floating.jsx';
import { Selection } from './Selection.jsx';
import { message } from '../locales.js';
import { ReadingPanel } from '../reading/Panel.jsx';
import { ExplorerFiles, PanelSplitter, WorkbenchGrid, usePanelVisibility } from './PanelLayout.jsx';
import { Outline } from './Outline.jsx';
import { Files } from './Files.jsx';
import { acceptFileDrag, dropFiles } from './drop-files.js';
import { FileActions } from './FileActions.jsx';
import { CloseFile } from './Tabs.jsx';
import { EditorGroups, useTabLayout } from './EditorGroups.jsx';
import { Sidebar, rightPanels } from './Sidebar.jsx';
import { HostConversation } from './HostConversation.jsx';
import { FileChanges } from '../git/Changes.jsx';
import { Icon } from './Icon.jsx';
import { actions, keyOf, matchesShortcut } from '../editor/preferences.js';
import { workbenchTheme } from '../editor/themes.js';
import { panelPlacement } from '../presentation.js';
import { isSavingCurrentFile, workbenchCommands } from '../commands.js';
import { changeTarget, fileTarget, fileFocusTarget, WORKBENCH_VIEW } from '../file-links.js';
import { Toolbar } from './Toolbar.jsx';
import { useWindowLaunch, WindowLaunchButton, WindowLaunchNotice } from './WindowLaunch.jsx';
import { PanelContent } from './PanelContent.jsx';
import { RecoveryNotice } from './WorkspaceRecovery.jsx';


function EditorPosition({ workbench, kind, large, Button, t }) {
  const cursor = useSyncExternalStore(workbench.subscribe, () => workbench.snapshot().cursor);
  const label = cursor && (message(t, 'position', { line: cursor.line + 1, column: cursor.character + 1 }) +
    (cursor.length ? ` · ${message(t, 'selected', { count: cursor.length })}` : ''));
  if (!label && !large) return null;
  if (kind !== 'file') return <span>{label}</span>;
  return <Button className="sc-wb-position" title={t('goToLine')} onClick={() => workbenchCommands(workbench, workbench.snapshot(), t).goToLine.run()}>{label || t('goToLine')}</Button>;
}

export function Workbench({ workbench: primary, Button, Select, MarkdownText, Conversation, conversationRemote, conversationT, sessionId, useSessions, hostChat, useSessionStatus, useInput, inputActions, useChat, useConversation, fileContext, fileMentions, openView, viewRequest, completeViewRequest, presentation = { kind: 'workbench' }, t }) {
  const groups = primary.groups, groupLayout = useSyncExternalStore(groups.subscribe, groups.snapshot), { active } = groupLayout;
  const workbench = useMemo(() => {
    const view = active.workbench;
    return view === primary ? primary : { ...view, list: primary.list, files: primary.files, changes: primary.changes, refresh: primary.refresh,
      returnToHost: primary.returnToHost,
      reading: primary.reading.forView?.({ currentFile: () => view.snapshot().file, visit: view.visit }) || view.reading };
  }, [primary, active]);
  const base = useSyncExternalStore(primary.subscribe, primary.editorSnapshot ?? primary.snapshot);
  const currentView = useSyncExternalStore(workbench.subscribe, workbench.editorSnapshot ?? workbench.snapshot);
  const snapshot = workbench === primary ? base : { ...currentView, directories: base.directories, rootListingError: base.rootListingError, indexed: base.indexed, indexing: base.indexing };
  const [pathCopy, setPathCopyStatus] = useState('');
  useLayoutEffect(() => { setPathCopyStatus(''); }, [workbench]);
  useEffect(() => {
    if (pathCopy !== 'filePathCopied' && pathCopy !== 'filePathCopyRetry') return;
    const timer = setTimeout(() => setPathCopyStatus(''), 3000);
    return () => clearTimeout(timer);
  }, [pathCopy]);
  const panel = snapshot.panel, theme = workbenchTheme(snapshot.preferences.palette);
  const storedLayout = usePanelVisibility(primary.layout);
  const container = useRef(null), [compact, setCompact] = useState(false), [compactPane, setCompactPane] = useState('editor');
  useLayoutEffect(() => {
    const element = container.current;
    let previous;
    const measure = () => {
      const narrow = element.clientWidth <= 700;
      if (narrow === previous) return;
      previous = narrow;
      setCompact(narrow);
      // 宽屏下结束临时切页，再缩小时从当前编辑内容开始。
      if (!narrow) setCompactPane('editor');
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const compactExplorer = ['filesOpen', 'outlineOpen'].includes(compactPane);
  const explorerSections = theme.explorer === 'sections';
  const layout = compact ? { ...storedLayout, explorerOpen: compactExplorer,
    filesOpen: explorerSections ? storedLayout.filesOpen : compactPane === 'filesOpen',
    outlineOpen: explorerSections ? storedLayout.outlineOpen : compactPane === 'outlineOpen',
    panes: Object.fromEntries(Object.keys(storedLayout.panes).map(key => [key, compactPane === key])) } : storedLayout;
  const sourceControlOnLeft = theme.changes === 'left';
  const rightTools = sourceControlOnLeft ? rightPanels.filter(item => item.key !== 'changes') : rightPanels;
  const rightOpen = sourceControlOnLeft ? { ...layout.panes, changes: false } : layout.panes;
  const [readingFocus, setReadingFocus] = useState(false), [directory, setDirectory] = useState(null);
  const [expandedTool, setExpandedTool] = useState(null);
  const expandedPane = rightOpen[expandedTool] ? expandedTool : null;
  const sidebarId = useId();
  const explorerOpen = layout.explorerOpen && (explorerSections || layout.filesOpen || layout.outlineOpen), rightVisible = Object.values(rightOpen).some(Boolean);
  const fileOnly = ['file', 'browser'].includes(presentation.kind), panelOnly = presentation.kind === 'panel', selectionOnly = presentation.kind === 'selection', closeOnly = presentation.kind === 'closeFile', focused = fileOnly || panelOnly || selectionOnly || closeOnly;
  useAmbientMotion(container, snapshot.preferences.palette === 'idea-new' && !focused);
  const secondLevel = focused || Boolean(primary.external);
  const autoHideToolbar = Boolean(theme.collapsibleToolbar && snapshot.preferences.autoHideToolbar);
  const searchInSidebar = !focused && theme.panels.search === 'sidebar';
  const sidebarSearchOpen = !focused && panelPlacement(theme, panel) === 'sidebar';
  const sourceControlOpen = !focused && sourceControlOnLeft && layout.panes.changes && !sidebarSearchOpen;
  const placement = panelPlacement(theme, panel, { focused, secondLevel, changesVisible: sourceControlOpen, external: workbench.external });
  const panelInEditor = placement === 'editor';
  const settingsInEditor = panelInEditor && panel.kind === 'settings';
  const diffInEditor = panelInEditor && panel.kind === 'diff';
  const quickInput = placement === 'top';
  const inlinePanel = panelOnly || placement === 'inline';
  const closingConflict = closeOnly && snapshot.panel?.kind === 'saveConflict';
  const canSplit = !focused && Boolean(primary.createPane);
  const openTabWindow = primary.external ? undefined : primary.openFileWindow || primary.openWindow;
  const tabLayout = useTabLayout(groups, openTabWindow, canSplit);
  const dialog = useRef({ order: 0 });
  Object.assign(dialog.current, { shortcut: keyOf(snapshot.preferences, 'close'), close: () => {
    if (snapshot.panel?.busy) return;
    if (!panelOnly && !closeOnly) { workbench.panel(null); workbench.view()?.focus(); return; }
    if (closeOnly && !closingConflict) workbench.cancelCloseFile(); else workbench.panel(null);
    void workbench.returnToHost().catch(workbench.fail);
  } });
  useDialogKeyboard(dialog.current, secondLevel && Boolean(inlinePanel || panelOnly || closeOnly));
  const openFile = useCallback((file, options) => {
    const target = fileTarget(file, options, fileContext?.() || {});
    const pane = groups.snapshot().active;
    void Promise.resolve(pane.ready).then(() => pane.workbench.visit(target)).catch(pane.workbench.fail);
  }, [groups, fileContext]);
  const changeLayout = primary.layout.change;
  const persistLayout = useCallback(() => { void Promise.resolve().then(primary.layout.save).catch(() => workbench.fail(new Error(t('settingsFailed')))); }, [primary.layout, workbench, t]);
  const revealDirectory = useCallback(path => {
    setDirectory({ path });
    if (!fileOnly) changeLayout({ explorerOpen: true, filesOpen: true });
  }, [changeLayout, fileOnly]);
  useEffect(() => {
    const warn = event => {
      if (!primary.external && primary.hasUnsavedFiles()) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => { if (!primary.snapshot().window) primary.reading.stop(); window.removeEventListener('beforeunload', warn); };
  }, [primary]);
  useEffect(() => {
    if (viewRequest?.view !== WORKBENCH_VIEW || !viewRequest.focus) return;
    const controller = new AbortController();
    const pane = groups.snapshot().active;
    void Promise.resolve(pane.ready).then(async () => {
      const target = fileFocusTarget(viewRequest.focus);
      if (controller.signal.aborted || !target) return;
      if (target.changeSeq === undefined) return pane.workbench.visit(target);
      const before = pane.workbench.snapshot(), selection = pane.workbench.view()?.state.selection;
      const resolved = await changeTarget(target, conversationRemote?.session, sessionId, fileContext?.(), controller.signal);
      const now = pane.workbench.snapshot();
      if (controller.signal.aborted || groups.snapshot().active !== pane || before.file !== now.file || now.openingFile
        || selection !== pane.workbench.view()?.state.selection) return;
      return pane.workbench.visit(resolved);
    }).catch(pane.workbench.fail).finally(() => { if (!controller.signal.aborted) completeViewRequest(); });
    return () => controller.abort();
  }, [groups, viewRequest, completeViewRequest]);
  const recoveryCandidate = base.recovery?.candidate;
  useEffect(() => {
    if (primary.recovery && !focused && recoveryCandidate && !(viewRequest?.view === WORKBENCH_VIEW && fileFocusTarget(viewRequest.focus))) {
      void primary.recovery.restore().catch(primary.fail);
    }
  }, [primary, focused, recoveryCandidate, viewRequest]);
  useEffect(() => { if (rightOpen.learning) void workbench.reading.verify(); }, [workbench, rightOpen.learning]);
  useEffect(() => setCompactPane('editor'), [snapshot.file]);
  const current = snapshot.tabs.find(item => item.path === snapshot.file && item.kind === 'file');
  useEffect(() => { if (fileOnly) setDirectory(null); }, [fileOnly, snapshot.file]);
  const readingFocusActive = Boolean(snapshot.file && !focused && readingFocus && !sidebarSearchOpen && !sourceControlOpen);
  const toggleFocus = useCallback(() => setReadingFocus(value => !value), []);
  const closeLeftChanges = useCallback(() => {
    if (compact || !sourceControlOnLeft || !layout.panes.changes) return;
    changeLayout({ panes: { changes: false } }); persistLayout();
  }, [compact, sourceControlOnLeft, layout.panes.changes, changeLayout, persistLayout]);
  const revealFile = useCallback(file => {
    if (!fileOnly) {
      if (sidebarSearchOpen || (compact && panelInEditor)) workbench.panel(null);
      closeLeftChanges();
      setReadingFocus(false);
      if (compact) setCompactPane('filesOpen');
      changeLayout({ explorerOpen: true, filesOpen: true });
    }
    setDirectory({ path: file.split('/').slice(0, -1).join('/'), file });
  }, [fileOnly, sidebarSearchOpen, compact, panelInEditor, workbench, closeLeftChanges, changeLayout]);
  const toggleExplorer = key => {
    if (explorerSections) {
      if (panel?.busy) return;
      if (sidebarSearchOpen || diffInEditor) workbench.panel(null);
      closeLeftChanges();
      const open = leftViewOpen || !explorerOpen;
      if (compact) { setCompactPane(open ? 'filesOpen' : 'editor'); return; }
      changeLayout({ explorerOpen: open }); persistLayout();
      return;
    }
    if (sidebarSearchOpen || sourceControlOpen) {
      if (panel?.busy) return;
      if (sidebarSearchOpen || diffInEditor) workbench.panel(null);
      closeLeftChanges();
      if (compact) setCompactPane(key);
      else if (!explorerOpen || !layout[key]) { changeLayout({ [key]: true, explorerOpen: true }); persistLayout(); }
      return;
    }
    if (compact) { setCompactPane(current => current === key ? 'editor' : key); return; }
    const next = { filesOpen: layout.explorerOpen && layout.filesOpen, outlineOpen: layout.explorerOpen && layout.outlineOpen };
    next[key] = !next[key];
    changeLayout({ ...next, explorerOpen: Object.values(next).some(Boolean) }); persistLayout();
  };
  const toggleExplorerSection = key => {
    if (!explorerSections) { toggleExplorer(key); return; }
    changeLayout({ [key]: !layout[key] }); persistLayout();
  };
  const toggleRight = key => {
    setExpandedTool(null);
    if (compact) {
      if (sidebarSearchOpen && panel.busy) return;
      if (sidebarSearchOpen || diffInEditor) workbench.panel(null);
      setCompactPane(current => current === key ? 'editor' : key); return;
    }
    if (expandedPane && rightOpen[key]) return;
    changeLayout({ panes: { [key]: !rightOpen[key] } }); persistLayout();
  };
  const searchDocked = !focused && !sidebarSearchOpen && panel?.kind === 'search' && !!panel.docked;
  const leftViewOpen = sidebarSearchOpen || sourceControlOpen;
  const leftOpen = explorerOpen || leftViewOpen;
  const filesVisible = leftOpen && !leftViewOpen && layout.filesOpen;
  const closeWorkbenchPanel = useCallback(() => {
    if (workbench.snapshot().panel?.busy) return;
    workbench.panel(null);
    requestAnimationFrame(() => { if (!workbench.snapshot().panel) workbench.view()?.focus(); });
  }, [workbench]);
  const revealSearchResult = useCallback(() => { setCompactPane('editor'); closeWorkbenchPanel(); }, [closeWorkbenchPanel]);
  const toggleSourceControl = () => {
    if (sidebarSearchOpen && panel.busy) return;
    if (sidebarSearchOpen || diffInEditor) closeWorkbenchPanel();
    if (compact) { setCompactPane(sourceControlOpen ? 'editor' : 'changes'); return; }
    changeLayout({ panes: { changes: !sourceControlOpen } }); persistLayout();
  };
  const openPanelWindow = !secondLevel && workbench.openWindow ? () => workbench.openWindow({ kind: 'panel' }) : undefined;
  const panelWindow = useWindowLaunch(panel?.id), workbenchWindow = useWindowLaunch(primary);
  const launchWorkbenchWindow = workbenchWindow.launch;
  const openWorkbenchWindow = useCallback(() => launchWorkbenchWindow(primary.openWindow), [launchWorkbenchWindow, primary]);
  const mainWindow = !secondLevel && primary.openWindow ? openWorkbenchWindow : undefined;
  const searchTitle = t(panel?.kind === 'projectReplace' ? 'projectReplace' : 'search');
  const localWindowWaiting = workbenchWindow.status?.pending || panelWindow.status?.pending || tabLayout.windowLaunch.status?.pending;
  const savingCurrent = isSavingCurrentFile(snapshot);
  const waitingStatus = snapshot.savingPath || savingCurrent ? 'saving' : base.window?.opening && !localWindowWaiting ? 'windowLaunching' : pathCopy === 'filePathCopying' ? pathCopy : '';
  const actionStatus = waitingStatus || pathCopy;
  const diskCheck = snapshot.diskCheck?.file === snapshot.file ? snapshot.diskCheck : null;
  const rootError = !filesVisible || focused ? snapshot.rootListingError : '';
  const statusError = actionStatus ? '' : snapshot.error || diskCheck?.error || rootError || base.studyError;
  const openingText = snapshot.openingFile ? message(t, 'openingFile', { file: snapshot.openingFile }) : diskCheck && t('checkingDisk');
  const statusText = actionStatus ? t(actionStatus) : statusError || openingText || snapshot.status;
  const action = callback => () => { Promise.resolve().then(callback).catch(workbench.fail); };
  return <WorkspaceFrame focused={focused || Boolean(primary.external)} language={t('languageTag').startsWith('en') ? 'en' : 'zh'}><section ref={container} className="sc-workbench sc-wb-main" lang={t('languageTag')} tabIndex={-1} data-conversation-composer-overlay="" data-palette={snapshot.preferences.palette} data-density={snapshot.preferences.density} data-search-docked={searchDocked} data-tool-names={snapshot.preferences.showToolNames} aria-label={t('title')}
    onDragOverCapture={acceptFileDrag} onDropCapture={event => dropFiles(event, groups, t, fileContext)}
    onKeyDownCapture={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.target.closest('.sc-wb-conversation,[data-workbench-dialog],.sc-wb-shortcut [aria-pressed=true]')) return;
      if (event.target.closest('.sc-wb-search-sidebar,.sc-wb-settings-editor,.sc-wb-diff-editor') && matchesShortcut(event, keyOf(snapshot.preferences, 'close'))) {
        event.preventDefault(); event.stopPropagation(); closeWorkbenchPanel(); return;
      }
      if (sidebarSearchOpen && event.target.closest('.sc-wb-search-sidebar')) {
        const id = ['project', 'projectReplace'].find(id => matchesShortcut(event, keyOf(snapshot.preferences, id)));
        if (id) {
          event.preventDefault(); event.stopPropagation(); if (!panel.busy) workbench.panel({ kind: id === 'project' ? 'search' : 'projectReplace' }); return;
        }
      }
      const action = actions.find(item => item.surface && matchesShortcut(event, keyOf(snapshot.preferences, item.id)));
      if (!action) return;
      const command = workbenchCommands(workbench, snapshot, t, !focused ? toggleFocus : undefined)[action.id];
      event.preventDefault(); event.stopPropagation();
      if (!command.disabled) void Promise.resolve().then(command.run).catch(workbench.fail);
    }}
    onKeyDown={event => {
      if (event.target.closest('.sc-wb-conversation,.sc-wb-file-search,.sc-wb-file-menu,.sc-wb-file-dialog')) return;
      if (event.target.closest('input,textarea,[contenteditable]') && !event.target.closest('.cm-editor')) return;
      if (!workbench.view() && !event.target.closest('[data-workbench-dialog]')) {
        const commands = { undo: () => workbench.undo(), redo: () => workbench.undo('redo'), project: () => workbench.panel({ kind: 'search' }), projectReplace: () => workbench.panel({ kind: 'projectReplace' }) };
        const id = Object.keys(commands).find(id => matchesShortcut(event, keyOf(snapshot.preferences, id)));
        if (id && !event.defaultPrevented) { event.preventDefault(); void Promise.resolve().then(commands[id]).catch(workbench.fail); }
      }
      workbenchKeydown(event, workbench.view());
    }} onPointerDownCapture={event => {
      if (event.button === 0 && event.target.classList.contains('sc-wb-editor') && !workbench.view()) event.currentTarget.focus({ preventScroll: true });
      navigationPointer(event, direction => { void workbench.move(direction).catch(workbench.fail); });
    }}
    onPointerUpCapture={event => navigationPointer(event)}>
    <div className="sc-wb-window-content">
    <FloatingBoundary preferences={snapshot.preferences}>
    {focused ? <header className="sc-wb-focused-toolbar"><strong>{fileOnly && !inlinePanel ? snapshot.file : inlinePanel || closingConflict ? panel?.title || panel?.path || t(panel?.kind || 'title') : t(closeOnly ? 'closeFile' : 'selection')}</strong><nav>
      {fileOnly && inlinePanel && <Button disabled={panel?.busy} onClick={() => { workbench.panel(null); workbench.view()?.focus(); }}><Icon name="back" />{t('editorReturn')}</Button>}
      {fileOnly && !inlinePanel && <Button disabled={!current?.dirty || savingCurrent} aria-busy={savingCurrent} onClick={action(() => workbench.save())}><Icon name="save" />{t('save')}</Button>}
      <Button onClick={workbench.returnToHost}><Icon name="back" />{t('windowReturn')}</Button></nav></header>
      : <Toolbar key={String(autoHideToolbar)} autoHide={autoHideToolbar} workbench={workbench} snapshot={snapshot} current={current} secondLevel={secondLevel} Button={Button} t={t} toggleFocus={toggleFocus} launchWindow={mainWindow} windowPending={workbenchWindow.status?.pending} />}
    <RecoveryNotice workbench={primary} state={base.recovery} Button={Button} t={t} />
    {compact && !focused && !leftViewOpen && compactPane !== 'editor' && <div className="sc-wb-compact-return"><Button onClick={() => setCompactPane('editor')}><Icon name="back" />{t('editorReturn')}</Button></div>}
    {primary.browser && useInput && inputActions && <BrowserDraftBridge api={primary.browser} useInput={useInput} inputActions={inputActions} revealConversation={() => { changeLayout({ panes: { conversation: true } }); if (compact) setCompactPane('conversation'); }} />}
    <WorkbenchGrid layout={primary.layout} className="sc-wb-body" data-compact-view={compact ? panelInEditor ? 'editor' : leftViewOpen ? 'explorer' : compactExplorer ? 'explorer' : compactPane === 'editor' ? 'editor' : 'conversation' : undefined} data-focused={focused} data-reading-focus={readingFocusActive || searchDocked} data-left-open={leftOpen} data-right-open={rightVisible} hidden={panelOnly || selectionOnly || closeOnly || inlinePanel}>
      {!focused && <div className="sc-wb-tools sc-wb-tools-left"><nav className="sc-wb-side-rail" aria-label={t('explorerBar')}>{[{ key: 'filesOpen', label: 'files', icon: 'files' }, { key: 'outlineOpen', label: 'symbols', icon: 'outline' }].filter(item => !explorerSections || item.key === 'filesOpen').map(item =>
        <Button key={item.key} aria-pressed={!leftViewOpen && explorerOpen && (explorerSections || layout[item.key])} title={t(item.label)} onClick={() => toggleExplorer(item.key)}><Icon name={item.icon} /><span>{t(item.label)}</span></Button>)}
        {searchInSidebar && <Button aria-pressed={sidebarSearchOpen} title={t('search')} onClick={() => sidebarSearchOpen ? closeWorkbenchPanel() : workbench.panel({ kind: 'search' })}><Icon name="find" /><span>{t('search')}</span></Button>}
        {sourceControlOnLeft && <Button aria-pressed={sourceControlOpen} title={t('changesTitle')} onClick={toggleSourceControl}><Icon name="changes" /><span>{t('changesTitle')}</span></Button>}
      </nav>
      <aside className="sc-wb-explorer" hidden={!leftOpen} data-files-open={!leftViewOpen && layout.filesOpen} data-outline-open={!leftViewOpen && layout.outlineOpen}>
      {sidebarSearchOpen ? <section className="sc-wb-search-sidebar" aria-label={searchTitle}>
        <header className="sc-wb-view-heading"><strong>{searchTitle}</strong><nav>
          <WindowLaunchButton feedback={panelWindow} open={openPanelWindow} Button={Button} t={t} />
          <Button disabled={panel.busy} aria-label={t(panel.kind === 'search' ? 'projectReplace' : 'search')} title={t(panel.kind === 'search' ? 'projectReplace' : 'search')} onClick={() => workbench.panel({ kind: panel.kind === 'search' ? 'projectReplace' : 'search' })}><Icon name={panel.kind === 'search' ? 'replace' : 'find'} /></Button>
          <Button disabled={panel.busy} aria-label={t('close')} title={t('close')} onClick={closeWorkbenchPanel}><Icon name="close" /></Button>
        </nav></header>
        <WindowLaunchNotice feedback={panelWindow} Button={Button} t={t} />
        <PanelContent key={panel.id} panel={panel} workbench={workbench} Button={Button} Select={Select} t={t} sidebar onVisit={compact ? revealSearchResult : undefined} />
      </section> : null}
      {sourceControlOnLeft && <div className="sc-wb-source-control" hidden={!sourceControlOpen}>
        <FileChanges workbench={workbench} Button={Button} Select={Select} t={t} expanded={sourceControlOpen} toggle={toggleSourceControl} />
      </div>}
      <ExplorerFiles layout={primary.layout} className="sc-wb-explorer-files" data-open={layout.filesOpen} hidden={leftViewOpen || (!explorerSections && !layout.filesOpen)}>
        <Button className="sc-wb-section" aria-expanded={layout.filesOpen} aria-controls="sc-wb-file-list" title={t('files')}
          onClick={() => toggleExplorerSection('filesOpen')}><Icon name="chevron" /><strong>{t('files')}</strong><small>{snapshot.indexing ? t('indexing') : snapshot.indexed}</small></Button>
        <div id="sc-wb-file-list" hidden={!layout.filesOpen} className="sc-wb-explorer-content"><Files snapshot={snapshot} workbench={workbench} listDirectory={primary.list} Button={Button} t={t} revealFile={revealFile} visible={filesVisible} directory={directory} /></div>
      </ExplorerFiles>
      {!leftViewOpen && layout.filesOpen && layout.outlineOpen && <PanelSplitter layout={primary.layout} panel="files" label={t('resizeFiles')} ratio={.85} commit={persistLayout} />}
      <section className="sc-wb-explorer-outline" data-open={layout.outlineOpen} hidden={leftViewOpen || (!explorerSections && !layout.outlineOpen)}>
        <Button className="sc-wb-section" aria-expanded={layout.outlineOpen} aria-controls="sc-wb-outline" title={t('symbols')}
          onClick={() => toggleExplorerSection('outlineOpen')}><Icon name="chevron" /><strong>{t('symbols')}</strong></Button>
        {layout.outlineOpen && <Outline key={snapshot.file} symbols={snapshot.symbols} readerMode={snapshot.preferences.readerMode} workbench={workbench} Button={Button} t={t} />}
      </section>
    </aside></div>}{!focused && leftOpen && <PanelSplitter layout={primary.layout} panel="explorer" label={t('resizeExplorer')} ratio={.3} contentSelector=".sc-wb-explorer" commit={persistLayout} />}<EditorGroups groups={groups} layout={groupLayout} tabLayout={tabLayout} canSplit={canSplit} Button={Button} t={t}
      fileOnly={fileOnly} closeOnly={closeOnly} secondary={secondLevel} focus={readingFocusActive} toggleFocus={!focused ? toggleFocus : undefined}
      editorViewTitle={settingsInEditor ? t('settings') : diffInEditor ? panel.path : undefined} closeEditorView={panelInEditor ? closeWorkbenchPanel : undefined} openEditorView={panelInEditor && openPanelWindow ? () => panelWindow.launch(openPanelWindow) : undefined} editorWindowPending={panelWindow.status?.pending} cwd={fileContext?.()?.cwd} list={primary.list} revealDirectory={revealDirectory}
      initialPreview={presentation.markdownSplit ? presentation.file : undefined} revealConversation={() => { changeLayout({ panes: { conversation: true } }); if (compact) setCompactPane('conversation'); }}>
      {panelInEditor && <section className={settingsInEditor ? 'sc-wb-settings-editor' : 'sc-wb-diff-editor'} aria-label={settingsInEditor ? t('settings') : panel.path}>
        <WindowLaunchNotice feedback={panelWindow} Button={Button} t={t} />
        <PanelContent key={panel.id} panel={panel} workbench={workbench} Button={Button} Select={Select} t={t} />
      </section>}
    </EditorGroups>{!focused && rightVisible && <PanelSplitter layout={primary.layout} panel="reading" label={t('resizeReading')} ratio={.48} contentSelector=".sc-wb-right" commit={persistLayout} />}{!focused && <div className="sc-wb-tools sc-wb-tools-right"><Sidebar key={sessionId} hidden={!rightVisible} id={sidebarId}
      workbench={workbench} Button={Button} Select={Select} t={t} layout={primary.layout} persistLayout={persistLayout}
      tools={rightTools} open={rightOpen} toggle={toggleRight} expandedPane={expandedPane} expand={setExpandedTool} items={snapshot.assistant?.conversations}
      learning={<ReadingPanel workbench={workbench} file={snapshot.file} Button={Button} MarkdownText={MarkdownText} t={t} />}
      conversation={historyTarget => hostChat ? (rightOpen.conversation && (!expandedPane || expandedPane === 'conversation') && <HostConversation historyTarget={historyTarget} t={conversationT ?? t}>{hostChat}</HostConversation>) : <Conversation key={sessionId} sessionId={sessionId} historyTarget={historyTarget} visible={rightOpen.conversation && (!expandedPane || expandedPane === 'conversation')} useSessions={useSessions} useSessionStatus={useSessionStatus} useInput={useInput} inputActions={inputActions}
          remote={conversationRemote} detailT={conversationT} openView={openView} openFile={openFile} useChat={useChat} useConversation={useConversation} fileMentions={fileMentions} t={t} />} />
      <nav className="sc-wb-side-rail sc-wb-side-rail-right" aria-label={t('conversationBar')}>{rightTools.map(item =>
        <Button key={item.key} aria-pressed={rightOpen[item.key]} aria-controls={`${sidebarId}-${item.key}`} title={t(item.label)} onClick={() => toggleRight(item.key)}><Icon name={item.icon} /><span>{t(item.label)}</span></Button>)}</nav></div>}
    </WorkbenchGrid>
    {inlinePanel && !focused && <header className="sc-wb-focused-toolbar"><strong>{panel?.title || panel?.path || t(panel?.kind || 'title')}</strong><Button disabled={panel?.busy} onClick={() => { workbench.panel(null); workbench.view()?.focus(); }}><Icon name="back" />{t('editorReturn')}</Button></header>}
    {(panelOnly || closingConflict || inlinePanel) && <section className={`sc-wb-focused-panel${panel?.kind === 'fileAction' ? ' sc-wb-file-dialog' : ''}`} data-workbench-dialog>{panel ? <PanelContent key={panel.id} panel={panel} workbench={workbench} Button={Button} Select={Select} t={t} /> : <div className="sc-wb-empty">{t('windowContentClosed')}</div>}</section>}
    {closeOnly && !closingConflict && <section className="sc-wb-focused-panel" data-workbench-dialog>{snapshot.closingFile ? <CloseFile path={snapshot.closingFile} workbench={workbench} snapshot={snapshot} Button={Button} t={t} inline /> : <p>{t('windowContentClosed')}</p>}</section>}
    <WindowLaunchNotice feedback={workbenchWindow} Button={Button} t={t} />
    <WindowLaunchNotice feedback={tabLayout.windowLaunch} Button={Button} t={t} />
    <footer className="sc-wb-status" role="status"><span className={statusError || actionStatus === 'filePathCopyRetry' ? 'sc-wb-error' : ''} title={statusText}>{waitingStatus ? <span className="sc-action-wait">{statusText}</span> : pathCopy ? <span className="sc-action-result">{statusText}</span> : statusText}</span>
      {(snapshot.unsaved?.length > 0 || snapshot.drafts?.candidates.length > 0 || snapshot.drafts?.error) && <Button onClick={() => workbench.panel({ kind: 'drafts' })}>{message(t, 'draftCount', { count: snapshot.unsaved?.length || 0 })}{snapshot.drafts?.error ? ' !' : snapshot.drafts?.candidates.length ? ` · ${t('draftAvailable')}` : ''}</Button>}
      {diskCheck?.error && <Button onClick={action(() => { workbench.view()?.focus(); return workbench.checkCurrentFile(); })}>{t('retryOperation')}</Button>}
      {snapshot.saveConflict && <Button className="sc-wb-conflict-link" onClick={() => workbench.panel({ kind: 'saveConflict', path: snapshot.saveConflict })}>{t('saveConflict')}</Button>}
      <EditorPosition workbench={workbench} kind={snapshot.editorKind} large={Boolean(snapshot.largeFile)} Button={Button} t={t} /><FileFormatStatus workbench={workbench} snapshot={snapshot} t={t} /></footer>
    {(placement === 'dialog' || quickInput) && <Floating key={panel.id || panel.kind} openWindow={workbench.openWindow ? () => workbench.openWindow({ kind: 'panel' }) : undefined} title={panel.kind === 'goToLine' ? t('goToLine') : panel.title || panel.path || t(panel.kind)} close={() => { if (panel.busy) return; workbench.panel(null); if (panel.kind === 'navigate' || panel.kind === 'goToLine' || quickInput) workbench.view()?.focus(); }} t={t} Button={Button} palette={snapshot.preferences.palette} quickInput={quickInput || panel.kind === 'goToLine'}
      docked={searchDocked} toggleDock={!focused && panel.kind === 'search' ? () => workbench.panel({ ...panel, docked: !searchDocked }) : undefined}
      className={panel.kind === 'goToLine' ? 'sc-wb-line-dialog' : ['git', 'diff', 'lineHistory', 'fileCompare', 'saveConflict'].includes(panel.kind) ? 'sc-wb-git-window' : panel.kind === 'fileAction' ? 'sc-wb-file-dialog' : ''}
      initialSize={panel.kind === 'goToLine' ? { width: 440, height: 160 } : quickInput ? { width: 620, height: 360 } : ['git', 'diff', 'lineHistory', 'fileCompare', 'saveConflict'].includes(panel.kind) ? { width: 1180, height: 720 } : panel.kind === 'settings' ? { width: 920, height: 680 } : panel.kind === 'fileAction' ? { width: 470, height: 260 } : undefined}>
      <PanelContent panel={panel} workbench={workbench} Button={Button} Select={Select} t={t} toggleFocus={!focused ? toggleFocus : undefined} launchWindow={mainWindow} />
    </Floating>}
    {fileOnly && directory && <section className="sc-wb-inline-directory" aria-label={t('files')}><header><strong>{t('files')}</strong><Button onClick={() => setDirectory(null)}>{t('close')}</Button></header>
      <Files snapshot={snapshot} workbench={workbench} Button={Button} t={t} visible directory={directory} />
    </section>}
    <FileActions revealFile={!focused || fileOnly ? revealFile : undefined} snapshot={snapshot} workbench={workbench} Button={Button} t={t} pathCopyStatus={setPathCopyStatus}
      splitTab={canSplit ? (item, direction) => tabLayout.split(active, item, direction) : undefined}
      detachTab={openTabWindow ? item => tabLayout.detach(active, item) : undefined} />
    {(!focused || fileOnly || selectionOnly) && <Selection workbench={workbench} Button={Button} t={t} palette={snapshot.preferences.palette} preferences={snapshot.preferences} inline={selectionOnly || secondLevel} />}
    </FloatingBoundary></div>
  </section></WorkspaceFrame>;
}
