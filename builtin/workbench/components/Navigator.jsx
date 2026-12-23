import { Bookmarks } from './Bookmarks.jsx';
import React, { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FileList } from '../git/FileList.jsx';
import { navigationItems, navigationMode, symbolItems } from '../navigation.js';
import { workbenchCommands } from '../commands.js';
import { toolbarActions } from '../toolbar.js';
import { keyLabel, keyOf } from '../editor/preferences.js';
import { openTabTarget } from '../tabs.js';
import { errorText, message } from '../locales.js';
import { usePanelState } from './panel-state.js';

const pendingSymbols = { matches: [], busy: true };
const noSymbols = { matches: [] };

function NavigationStatus({ mode, catalog, snapshot, error, opening, waiting, count, truncated, retrySymbols, workbench, Button, t }) {
  return <>
    <div className="sc-wb-navigator-status" role="status">
      <span>{t('navigateHint')}</span>
      <span className={opening || waiting ? 'sc-action-wait' : undefined}>{opening ? message(t, 'openingFile', { file: opening }) : waiting ? t('fileSearching') : message(t, 'navigateCount', { count })}</span>
    </div>
    {error && <div role="alert" className="sc-wb-navigator-error">{error}{retrySymbols && <Button onClick={retrySymbols}>{t('retryOperation')}</Button>}</div>}
    {mode === 'files' && catalog.error && <p role="alert">{errorText(catalog.error, t)} <Button onClick={workbench.files.reset}>{t('fileSearchRetry')}</Button></p>}
    {mode === 'files' && catalog.truncated && <p>{t('fileSearchLimit')}</p>}
    {mode === 'symbols' && snapshot.indexing && <p role="status">{t('indexing')}</p>}
    {mode === 'projectSymbols' && <p className="sc-wb-symbol-source" role="status">{message(t, 'navigateSymbolSource', { count: snapshot.indexed })} · {t(snapshot.indexing ? 'indexing' : snapshot.indexPartial ? 'navigateIndexPartial' : 'navigateIndexReady')}
      {snapshot.indexPartial && <Button disabled={snapshot.indexing} onClick={() => { void workbench.refresh().catch(workbench.fail); }}>{t('refreshShort')}</Button>}</p>}
    {truncated && <p>{t('navigateSymbolLimit')}</p>}
  </>;
}

function NavigationResults({ id, rows, index, active, mode, busy, showEmpty, openingKey, setVisible, open, query, Button, t }) {
  return <div id={id} role="listbox" aria-label={t('navigate')} aria-busy={busy} className="sc-wb-navigator-list">
    {!rows.length && showEmpty && <p>{t(mode === 'symbols' ? 'outlineEmpty' : 'noResults')}</p>}
    <FileList key={query} items={rows} rowHeight={46} focusKey={active?.key} visible={setVisible}>{(item, row) =>
      <Button id={`${id}-${row}`} role="option" aria-selected={row === index} aria-disabled={!!item.disabled || item.key === openingKey} aria-posinset={row + 1} aria-setsize={rows.length} tabIndex={-1}
        title={item.detail} onClick={() => { void open(item); }}><span>{item.label}</span><small>{item.detail}</small></Button>}
    </FileList>
  </div>;
}

function useProjectSymbols(query, workbench) {
  const [result, setResult] = useState(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (navigationMode(query) !== 'projectSymbols') return;
    const abort = new AbortController();
    let revision = -1, timer, running = false;
    function schedule() {
      if (running || timer || revision === workbench.snapshot().indexRevision) return;
      timer = setTimeout(async () => {
        timer = null; running = true; revision = workbench.snapshot().indexRevision;
        try {
          const value = await workbench.index.symbols(query.slice(1), 1000, abort.signal);
          if (!abort.signal.aborted) setResult({ ...value, query, workbench, attempt });
        } catch (error) {
          if (!abort.signal.aborted) setResult({ matches: [], error, query, workbench, attempt });
        } finally {
          running = false;
          if (!abort.signal.aborted) schedule();
        }
      }, 100);
    }
    const unsubscribe = workbench.subscribe(schedule);
    schedule();
    return () => { unsubscribe(); clearTimeout(timer); abort.abort(); };
  }, [query, workbench, attempt]);
  if (navigationMode(query) !== 'projectSymbols') return noSymbols;
  if (result?.query !== query || result.workbench !== workbench || result.attempt !== attempt) return pendingSymbols;
  return { ...result, retry: () => setAttempt(value => value + 1) };
}

export function Navigator({ panel, workbench, Button, t, toggleFocus }) {
  const snapshot = useSyncExternalStore(workbench.subscribe, workbench.snapshot), catalog = useSyncExternalStore(workbench.files.subscribe, workbench.files.snapshot);
  const [text, setText] = usePanelState(workbench, 'navigationQuery', panel.query || '');
  const [chosen, setChosen] = useState(null), [visible, setVisible] = useState([]), [opening, setOpening] = useState(null), [error, setError] = useState(null);
  const pending = useRef(null);
  const deferredQuery = useDeferredValue(text), mode = navigationMode(text), id = useId(), input = useRef(null);
  // 命令表很小，立即匹配，避免快速回车被延迟结果吞掉。
  const query = mode === 'commands' ? text : deferredQuery;
  const project = useProjectSymbols(query, workbench);
  const commands = workbenchCommands(workbench, snapshot, t, toggleFocus);
  const actions = toolbarActions.map(item => ({ ...commands[item.id], id: item.id, label: t(item.id === 'window' && workbench.external ? 'windowReturn' : item.label), shortcut: item.shortcut ? keyLabel(keyOf(snapshot.preferences, item.shortcut), t('space')) : '' }));
  const openedFiles = snapshot.tabs.filter(tab => tab.kind === 'file').map(tab => ({ id: `file:${tab.path}`, label: tab.path, shortcut: t(tab.dirty ? 'unsavedFile' : 'openFileTab'), target: openTabTarget(tab) }));
  const rows = useMemo(() => navigationMode(query) === 'projectSymbols' ? symbolItems(project.matches) : navigationItems(query, snapshot, catalog.files, [...actions, ...openedFiles]), [query, snapshot, catalog.files, project.matches, t, toggleFocus]);
  const index = chosen?.query === query ? Math.max(0, rows.findIndex(item => item.key === chosen.key)) : 0, active = rows[index];
  const waiting = query !== text || !!project.busy, searching = mode === 'files' && catalog.searching || mode === 'projectSymbols' && project.busy;
  const activeId = !waiting && visible.some(item => item.key === active?.key) ? `${id}-${index}` : undefined;
  useEffect(() => {
    workbench.files.activate(mode === 'files', id);
    return () => workbench.files.activate(false, id);
  }, [workbench.files, mode, id]);
  useLayoutEffect(() => () => { pending.current?.abort.abort(); pending.current = null; }, [workbench, panel.id, text]);
  const change = value => { setText(value); setChosen(null); setOpening(null); setError(null); input.current?.focus(); };
  async function open(item) {
    if (!item || item.disabled || waiting || pending.current?.key === item.key) return;
    const ownsPanel = () => workbench.snapshot().panel?.id === panel.id;
    if (!ownsPanel()) return;
    if (!item.target) {
      workbench.panel(null);
      void Promise.resolve().then(item.run).catch(workbench.fail);
      return;
    }
    const request = { key: item.key, abort: new AbortController(), target: item.target, text };
    pending.current?.abort.abort();
    pending.current = request;
    setChosen({ query, key: item.key }); setOpening(request); setError(null);
    try {
      const opened = await workbench.visit(item.target, false, { reportError: false, signal: request.abort.signal });
      if (opened && pending.current === request && ownsPanel()) workbench.panel(null);
    } catch (failure) {
      if (pending.current === request && !request.abort.signal.aborted) setError({ text, file: item.target.file, failure });
    } finally {
      if (pending.current === request) { pending.current = null; setOpening(null); }
    }
  }
  function keydown(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Enter') { void open(active); return; }
    const next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (next) setChosen({ query, key: next.key });
  }
  const activeOpening = opening?.text === text ? opening : null;
  const navigationError = error?.text === text ? message(t, 'navigateOpenFailed', { file: error.file, error: errorText(error.failure, t) }) : '';
  const symbolError = mode === 'projectSymbols' && !waiting ? project.error : null;
  const incomplete = mode === 'files' && (catalog.error || catalog.truncated)
    || mode === 'projectSymbols' && (snapshot.indexing || snapshot.indexPartial || symbolError || project.truncated);
  const showEmpty = !searching && !waiting && !incomplete;
  return <div className="sc-wb-navigator">
    <nav aria-label={t('navigate')} className="sc-wb-navigator-modes">{[['files', '', 'navigateFiles'], ['symbols', '@', 'navigateSymbols'], ['projectSymbols', '#', 'navigateProjectSymbols'], ['commands', '>', 'commandPalette']].map(([key, prefix, label]) =>
      <Button key={key} aria-pressed={mode === key} onClick={() => change(prefix)}>{t(label)}</Button>)}</nav>
    <input ref={input} autoFocus role="combobox" aria-label={t('navigate')} placeholder={t('navigateHint')} value={text} autoComplete="off" spellCheck={false}
      aria-autocomplete="list" aria-expanded={true} aria-controls={id} aria-activedescendant={activeId} onChange={event => change(event.target.value)} onKeyDown={keydown} />
    {mode === 'files' && workbench.bookmarkStore && <Bookmarks workbench={workbench} Button={Button} t={t} query={query} />}
    <NavigationStatus mode={mode} catalog={catalog} snapshot={snapshot} error={navigationError || (symbolError ? errorText(symbolError, t) : '')} opening={activeOpening?.target.file} retrySymbols={!navigationError && symbolError ? () => { project.retry(); input.current?.focus(); } : null} waiting={searching || waiting} count={rows.length} truncated={mode === 'projectSymbols' && project.truncated} workbench={workbench} Button={Button} t={t} />
    <NavigationResults id={id} rows={rows} index={index} active={active} mode={mode} busy={Boolean(activeOpening) || waiting || searching} showEmpty={showEmpty} openingKey={activeOpening?.key} setVisible={setVisible} open={open} query={query} Button={Button} t={t} />
    <footer>{t('locationKeys')} · {t('navigateClose')}</footer>
  </div>;
}
