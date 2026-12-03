import React, { memo, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FileList } from '../git/FileList.jsx';
import { matchFiles } from '../file-search.js';
import { errorText, message } from '../locales.js';
import { FileIcon } from './FileIcon.jsx';
import { Icon } from './Icon.jsx';

function File({ path, current, workbench, Button, children, tree = false, ...props }) {
  return <Button {...props} className="sc-wb-file" title={path} aria-current={current === path ? 'page' : undefined}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); workbench.menu({ path, type: 'file', x: event.clientX, y: event.clientY }); }}
    onDoubleClick={() => { void workbench.visit({ file: path, keep: true }).catch(workbench.fail); }}
    onClick={event => { if (event.detail <= 1) void workbench.visit({ file: path }).catch(workbench.fail); }}>
    {tree && <span className="sc-wb-tree-arrow" aria-hidden />}<FileIcon path={path} />{children}
  </Button>;
}

function Directory({ currentFile, directories, workbench, listDirectory, Button, t, following, directory, filtering, children }) {
  const [open, setOpen] = useState(new Set(['']));
  const [focus, setFocus] = useState(null);
  const focusedRequest = useRef(null), keyboardTarget = useRef(null);
  const pending = useRef(new Map());
  const [requests, setRequests] = useState(new Map());
  const isOpen = path => open.has(path) && (directories.has(path) || requests.get(path)?.loading);
  useEffect(() => {
    const active = pending.current;
    return () => active.clear();
  }, [listDirectory]);
  function updateRequest(path, state) {
    setRequests(previous => {
      const next = new Map(previous);
      if (state) next.set(path, state);
      else next.delete(path);
      return next;
    });
  }
  async function load(path) {
    if (pending.current.has(path)) return;
    const request = {};
    pending.current.set(path, request);
    updateRequest(path, { loading: true });
    let failure;
    try { await listDirectory(path); }
    catch (error) { if (error.name !== 'AbortError') failure = { error }; }
    if (pending.current.get(path) !== request) return;
    pending.current.delete(path);
    updateRequest(path, failure);
  }
  useEffect(() => {
    setFocus(following ? currentFile : null);
    if (!following) return;
    const folders = currentFile?.split('/').slice(0, -1).map((_name, i, parts) => parts.slice(0, i + 1).join('/')) || [];
    if (!folders.length) return;
    setOpen(previous => new Set([...previous, ...folders]));
    for (const path of folders) if (!directories.has(path)) void load(path);
  }, [currentFile, listDirectory, following]);
  useEffect(() => {
    if (!directory) return;
    const folders = ['', ...directory.path.split('/').filter(Boolean).map((_name, i, parts) => parts.slice(0, i + 1).join('/'))];
    setOpen(previous => new Set([...previous, ...folders]));
    setFocus(directory.file || directory.path || null);
    for (const path of folders) if (!directories.has(path)) void load(path);
  }, [directory, listDirectory]);
  const { rows, truncated } = useMemo(() => {
    const rows = [], stack = (directories.get('')?.entries || []).map(entry => ({ ...entry, depth: 0 })).reverse();
    let truncated = !!directories.get('')?.truncated;
    while (stack.length) {
      const entry = stack.pop(); rows.push({ ...entry, key: entry.path });
      if (entry.type !== 'directory' || !open.has(entry.path)) continue;
      const list = directories.get(entry.path); truncated ||= !!list?.truncated;
      for (const child of [...(list?.entries || [])].reverse()) stack.push({ ...child, depth: entry.depth + 1 });
    }
    return { rows, truncated };
  }, [directories, open]);
  function toggleDirectory(path, retry = false) {
    const next = new Set(open);
    if (!retry && isOpen(path)) next.delete(path);
    else { next.add(path); void load(path); }
    setOpen(next);
  }
  function navigateTree(event, entry, index) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let target;
    switch (event.key) {
      case 'ArrowUp': target = rows[index - 1]; break;
      case 'ArrowDown': target = rows[index + 1]; break;
      case 'Home': target = rows[0]; break;
      case 'End': target = rows.at(-1); break;
      case 'ArrowRight':
        if (entry.type === 'directory') {
          const failure = requests.get(entry.path)?.error;
          if (failure || !isOpen(entry.path)) toggleDirectory(entry.path, Boolean(failure));
          else if (rows[index + 1]?.depth > entry.depth) target = rows[index + 1];
        }
        break;
      case 'ArrowLeft':
        if (entry.type === 'directory' && isOpen(entry.path)) toggleDirectory(entry.path);
        else if (entry.depth) target = { path: entry.path.slice(0, entry.path.lastIndexOf('/')) };
        break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
    if (!target || target.path === entry.path) return;
    keyboardTarget.current = target.path;
    setFocus(target.path);
    // The target may already be mounted, even when the scroll key has not changed.
    const row = event.currentTarget.closest('.sc-wb-file-tree').querySelector(`[data-tree-path="${CSS.escape(target.path)}"] button`);
    if (row) { keyboardTarget.current = null; row.focus(); }
  }
  function collapseFolders(event) {
    event.currentTarget.closest('.sc-wb-files').querySelector('.sc-wb-file-tree').scrollTop = 0;
    const first = rows[0]?.path;
    keyboardTarget.current = first;
    setFocus(first);
    setOpen(new Set(['']));
  }
  return <><div className="sc-wb-file-tools">{children}
    {!filtering && <Button disabled={open.size <= 1} title={t('collapseFolders')} aria-label={t('collapseFolders')} onClick={collapseFolders}><Icon name="collapseFolders" /></Button>}
  </div><div className="sc-wb-file-list" hidden={filtering}>{truncated && <small>{t('fileSearchLimit')}</small>}<FileList className="sc-wb-file-tree" items={rows} rowHeight={30} focusKey={focus} focusRequest={directory}>{(entry, index) => {
    const path = entry.path, expanded = Boolean(isOpen(path)), request = requests.get(path);
    const loading = open.has(path) && request?.loading, empty = expanded && directories.get(path)?.entries.length === 0;
    const error = request?.error && message(t, 'directoryReadFailed', { path, error: errorText(request.error, t) });
    return <div onKeyDown={event => navigateTree(event, entry, index)} ref={node => {
      const reveal = directory?.file === path && focusedRequest.current !== directory;
      if (node && (reveal || keyboardTarget.current === path) && node.getClientRects().length) {
        if (reveal) focusedRequest.current = directory;
        keyboardTarget.current = null;
        node.querySelector('button')?.focus({ preventScroll: true });
      }
    }} data-tree-path={path} data-tree-type={entry.type} data-depth={entry.depth} style={{ paddingLeft: entry.depth * 16 }}>
      {entry.type === 'directory' ? <Button aria-expanded={expanded} aria-busy={loading || undefined} title={error || path} className="sc-wb-file"
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); workbench.menu({ path, type: 'directory', x: event.clientX, y: event.clientY }); }} onClick={() => {
          setFocus(null);
          toggleDirectory(path, Boolean(error));
        }}><Icon name="chevron" /><FileIcon path={path} directory open={expanded} /><span className="sc-wb-directory-name">{entry.name}</span>
          {loading && <i className="sc-action-wait" aria-hidden="true" />}
          {error && <small className="sc-wb-directory-state" data-error>{t('retryOperation')}</small>}
          {empty && !loading && !error && <small className="sc-wb-directory-state">{t('directoryEmpty')}</small>}
        </Button>
        : <File path={path} current={currentFile} workbench={workbench} Button={Button} tree><span>{entry.name}</span></File>}
      {(loading || error) && <span className="sc-action-announcement" role="status">{error || message(t, 'directoryLoading', { path })}</span>}
    </div>;
  }}</FileList></div></>;
}

export function Files({ snapshot, t, ...props }) {
  return <FileExplorer {...props} t={t} lang={t('languageTag')} currentFile={snapshot.file} directories={snapshot.directories} followFile={snapshot.preferences.followFile}
    palette={snapshot.preferences.palette} editorKind={snapshot.editorKind} rootError={snapshot.rootListingError} indexing={snapshot.indexing} />;
}

const FileExplorer = memo(function FileExplorer({ currentFile, directories, followFile, palette, editorKind, rootError, indexing, workbench, listDirectory = workbench.list, Button, t, lang, visible, directory, revealFile }) {
  const [text, setText] = useState(''), input = useRef(null), list = useRef(null), query = useDeferredValue(text), id = useId();
  const [selection, setSelection] = useState(null), [rendered, setRendered] = useState([]);
  const search = useSyncExternalStore(workbench.files.subscribe, workbench.files.snapshot);
  const filtering = Boolean(text.trim());
  const searching = search.searching || query !== text;
  const matches = useMemo(() => matchFiles(search.files, query).map(path => ({ key: path, path })), [search.files, query]);
  const index = selection?.query === query ? Math.max(0, matches.findIndex(item => item.path === selection.path)) : 0;
  const active = filtering && query === text ? matches[index] : null;
  const activeId = active && rendered.some(item => item.path === active.path) ? `${id}-${index}` : undefined;
  const [lastDirectory, setLastDirectory] = useState(directory);
  if (directory !== lastDirectory) {
    setLastDirectory(directory);
    if (directory) { setText(''); setSelection(null); }
  }
  const choose = next => setSelection({ query, path: matches[Math.max(0, Math.min(matches.length - 1, next))].path });
  useEffect(() => {
    workbench.files.activate(visible && filtering);
    return () => workbench.files.activate(false);
  }, [workbench.files, visible, filtering]);
  const clear = () => { setText(''); setSelection(null); input.current?.focus(); };
  function keydown(event) {
    if (event.nativeEvent.isComposing || ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].some(key => event[key]) || !active) return;
    const actions = { ArrowUp: () => choose(index - 1), ArrowDown: () => choose(index + 1), Enter: () => { void workbench.visit({ file: active.path }).catch(workbench.fail); } };
    if (event.currentTarget === list.current) { actions.Home = () => choose(0); actions.End = () => choose(matches.length - 1); }
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault(); event.stopPropagation(); action();
  }
  const incomplete = Boolean(search.error || search.truncated);
  return <div className="sc-wb-files" lang={lang} onContextMenu={event => {
    if (event.target.closest('input')) return;
    event.preventDefault(); event.stopPropagation(); workbench.menu({ path: '', type: 'directory', x: event.clientX, y: event.clientY });
  }}>
    {!filtering && rootError && <div className="sc-wb-file-search-status" role="alert">
      {message(t, 'rootDirectoryReadFailed', { error: rootError })}
      <Button disabled={indexing} onClick={() => void workbench.refresh().catch(workbench.fail)}>{t('retryOperation')}</Button>
    </div>}
    <Directory currentFile={currentFile} directories={directories} workbench={workbench} listDirectory={listDirectory} Button={Button} t={t} directory={directory} following={followFile && visible && !filtering} filtering={filtering}>
    <div className="sc-wb-file-search">
      <Icon name="find" />
      <input ref={input} role="combobox" aria-expanded={filtering} aria-autocomplete="list" aria-controls={filtering ? id : undefined} aria-activedescendant={activeId}
        aria-label={t('fileSearch')} placeholder={t('fileSearchPlaceholder')} autoComplete="off" spellCheck={false}
        value={text} onChange={event => { setText(event.target.value); setSelection(null); }} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clear(); return; }
          keydown(event);
        }} />
      {revealFile && palette !== 'vscode' && currentFile && editorKind !== 'browser' && <Button aria-label={t('revealFile')} title={t('revealFile')} onClick={() => revealFile(currentFile)}><Icon name="locate" /></Button>}
      {text && <Button title={t('clearFileSearch')} aria-label={t('clearFileSearch')} onClick={clear}><Icon name="close" /></Button>}
    </div>
    </Directory>
    {filtering && <>
      <div className="sc-wb-file-search-status sc-wb-file-search-info"><span role="status" className={searching ? 'sc-action-wait' : undefined}>{searching ? t('fileSearching') : message(t, incomplete ? 'fileSearchPartialCount' : 'fileSearchCount', { count: matches.length })}</span><small>{t('locationKeys')}</small></div>
      {search.error && <div className="sc-wb-file-search-status" role="alert" title={errorText(search.error, t)}>{t('fileSearchFailed')}<Button title={t('fileSearchRetry')} onClick={() => workbench.files.reset()}>{t('fileSearchRetry')}</Button></div>}
      {search.truncated && <div className="sc-wb-file-search-status">{t('fileSearchLimit')}</div>}
      {!searching && !incomplete && !matches.length && <p className="sc-wb-file-search-status">{t('noResults')}</p>}
      <div ref={list} id={id} role="listbox" aria-label={t('fileSearch')} aria-busy={searching} aria-activedescendant={activeId} tabIndex={0} className="sc-wb-file-results" onKeyDown={keydown}>
      <FileList key={query} className="sc-wb-file-matches" items={matches} rowHeight={42} focusKey={active?.path} visible={setRendered}>{({ path }, row) => <File path={path} current={currentFile} workbench={workbench} Button={Button}
        id={`${id}-${row}`} role="option" aria-selected={active?.path === path} aria-posinset={row + 1} aria-setsize={matches.length} tabIndex={-1} onFocus={() => choose(row)}>
        <span className="sc-wb-file-match"><span>{path.split('/').at(-1)}</span><small>{path}</small></span>
      </File>}</FileList></div>
    </>}
  </div>;
});
