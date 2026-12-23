import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FileList } from './FileList.jsx';
import { GitDiff } from './Diff.jsx';
import { Floating } from '../components/Floating.jsx';
import { errorText, message } from '../locales.js';
import { matchFiles } from '../file-search.js';
import { Icon } from '../components/Icon.jsx';
import { Conflict } from './Conflict.jsx';
import { uniqueId } from '../id.js';

function ChangeStat({ stat, t }) {
  if (!stat) return '…';
  if (stat.binary) return t('changesBinary');
  if (stat.limited) return '…';
  return <><b>+{stat.added}</b><em>−{stat.removed}</em></>;
}

async function readComparison(workbench, comparison, signal, t, refresh = false) {
  const { id, path } = comparison;
  const current = () => {
    const panel = workbench.snapshot().panel;
    return !signal.aborted && panel?.id === id ? panel : null;
  };
  const update = patch => {
    const panel = current();
    if (panel) workbench.panel({ ...panel, ...patch });
  };
  try {
    let { version, exists } = comparison;
    if (refresh) {
      const { state } = await workbench.git({ action: 'status' }, signal);
      if (!current()) return;
      if (!state.exists) throw new Error('WORKBENCH_GIT_MISSING');
      const file = state.changes.find(item => item.path === path);
      if (!file) { update({ clean: true }); return; }
      version = state.version;
      exists = file.worktree !== 0;
      if (file.conflict) { update({ version, exists, conflict: true }); return; }
    }
    const { diff } = await workbench.git({ action: 'diff', path, side: 'total', version }, signal);
    update({ diff, version, exists });
  } catch (error) {
    update({ error: error.message.includes('WORKBENCH_GIT_STALE') ? t('gitComparisonStale') : errorText(error, t) });
  }
}

export function Comparison({ comparison, workbench, Button, t, palette }) {
  const snapshot = useSyncExternalStore(workbench.changes.subscribe, workbench.changes.snapshot);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), request = useRef(null);
  useEffect(() => () => request.current?.abort(), [comparison.id]);
  useEffect(() => {
    if (!comparison.target || comparison.diff || comparison.error || comparison.clean || comparison.conflict) return;
    const abort = new AbortController();
    void readComparison(workbench, comparison, abort.signal, t);
    return () => abort.abort();
  }, [comparison.id]);
  async function retry(trigger) {
    const active = workbench.snapshot().panel;
    if (request.current || active?.id !== comparison.id || !active.error) return;
    const abort = new AbortController(); request.current = abort;
    trigger.closest('[data-workbench-dialog]')?.focus({ preventScroll: true });
    workbench.panel({ ...active, target: undefined, error: '' });
    try { await readComparison(workbench, active, abort.signal, t, true); }
    finally { if (request.current === abort) request.current = null; }
  }
  async function restore(hunk) {
    const abort = new AbortController(); request.current = abort; setBusy(true); setError('');
    const update = patch => { if (!abort.signal.aborted && workbench.snapshot().panel?.id === comparison.id) workbench.panel({ ...workbench.snapshot().panel, ...patch }); };
    try {
      const result = await workbench.git({ action: 'restoreHunk', path: comparison.path, side: 'total', hunk, version: comparison.version }, abort.signal);
      if (!result.state.changes.some(file => file.path === comparison.path)) { if (!abort.signal.aborted) workbench.panel(null); return; }
      const next = await workbench.git({ action: 'diff', path: comparison.path, side: 'total', version: result.state.version }, abort.signal);
      update({ diff: next.diff, target: undefined, version: result.state.version, exists: result.state.changes.some(file => file.path === comparison.path && file.worktree !== 0) });
    } catch (failure) { if (!abort.signal.aborted) setError(errorText(failure, t)); }
    finally { if (request.current === abort) { request.current = null; setBusy(false); } }
  }
  const change = snapshot.state?.changes.find(file => file.path === comparison.path);
  if (comparison.conflict) return <Conflict workbench={workbench} path={comparison.path} Button={Button} t={t} palette={palette} close={() => workbench.panel(null)} />;
  return comparison.diff ? <>{error && <p role="alert" className="sc-wb-error">{error}</p>}<GitDiff diff={comparison.diff} labels={[t('gitHead'), t('gitDisk')]} palette={palette} t={t} Button={Button}
    review={{ workbench, side: 'total', version: comparison.version, current: snapshot.state?.version,
      missingBase: change?.head === 0,
      jump: target => {
        const file = snapshot.state?.changes.find(item => item.path === target.path);
        if (target.side !== 'total' || !file || file.conflict || busy) return false;
        const panel = { kind: 'diff', id: uniqueId(), origin: comparison.origin, path: file.path, exists: file.worktree !== 0, version: comparison.version, target };
        workbench.panel(panel);
        return true;
      } }} target={comparison.target}
    restore={comparison.version && change && !change.conflict ? restore : undefined} restoring={busy || !snapshot.state?.writable || comparison.version !== snapshot.state?.version}
    open={workbench.view() && comparison.exists ? line => { workbench.panel(null); void workbench.visit({ file: comparison.path, line: comparison.version === snapshot.state?.version ? line : undefined }).catch(workbench.fail); } : undefined} /></>
    : <div className="sc-wb-git-empty">{comparison.error ? <><span role="alert">{comparison.error}</span>
      <Button className="sc-wb-primary" onClick={event => { void retry(event.currentTarget); }}>{t('retryOperation')}</Button></>
      : <span role="status" className={comparison.clean ? undefined : 'sc-action-wait'}>{comparison.clean ? t('gitComparisonClean') : message(t, 'gitComparisonLoading', { path: comparison.path })}</span>}</div>;
}

const skipSubscription = () => () => {};

export function FileChanges({ workbench, Button, Select, t, revision, expanded, toggle, compare, onCompared, standalone = false, visible = true }) {
  const [localOpen, setOpen] = useState(false), [text, setText] = useState('');
  const [source, setSource] = useState('all');
  // The workbench hides the entire closed pane. Only the task sidebar keeps its count in view.
  const active = visible && (standalone || expanded !== false);
  const open = active && (expanded ?? localOpen);
  const store = workbench.changes;
  const snapshot = useSyncExternalStore(active ? store.subscribe : skipSubscription, store.snapshot);
  const readView = useMemo(() => {
    let view;
    return () => {
      const { preferences, panel } = workbench.snapshot();
      if (!view || view.preferences !== preferences || view.panel !== panel) view = { preferences, panel };
      return view;
    };
  }, [workbench]);
  const { panel, preferences } = useSyncExternalStore(active || standalone ? workbench.subscribe : skipSubscription, readView);
  const comparison = standalone && panel?.kind === 'diff' && panel.origin === 'sidebar' ? panel : null;
  const query = useDeferredValue(text), id = useId();
  const request = useRef(null), owner = useRef(Symbol());
  useEffect(() => { if (request.current && request.current.id !== panel?.id) request.current.abort(); }, [panel?.id]);
  useEffect(() => () => request.current?.abort(), [store]);
  useEffect(() => {
    if (open && source !== 'all' && source !== 'unknown' && !snapshot.sources.some(item => item.id === source)) setSource('all');
  }, [open, source, snapshot.sources]);
  useEffect(() => {
    if (!active) return;
    if (!compare) void store.refresh();
    const refresh = () => store.invalidate(); window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [store, active]);
  const previous = useRef({ store, revision, open, active });
  useEffect(() => {
    const last = previous.current;
    previous.current = { store, revision, open, active };
    if (!active || !last.active || last.store !== store) return;
    if (open && !last.open && !compare) { store.invalidate({ immediate: true }); return; }
    if (revision !== last.revision) store.invalidate();
  }, [store, revision, open, active]);
  useEffect(() => {
    if (open) return () => store.forget(owner.current);
  }, [store, open]);
  const associated = useMemo(() => {
    if (!open) return;
    const result = new Map();
    for (const source of snapshot.sources) for (const path of source.files) {
      if (!result.has(path)) result.set(path, []);
      result.get(path).push(source);
    }
    return result;
  }, [open, snapshot.sources]);
  const rows = useMemo(() => {
    if (!open) return;
    const changes = snapshot.state?.changes || [], matches = query.trim() ? new Set(matchFiles(changes.map(file => file.path), query)) : null;
    return changes.filter(file => (!matches || matches.has(file.path)) && (source === 'all' || (source === 'unknown' ? !associated.has(file.path) : associated.get(file.path)?.some(item => item.id === source))))
      .map(file => ({ ...file, key: file.path }));
  }, [open, snapshot.state?.changes, source, associated, query]);
  const visibleRows = useCallback(items => store.visible(items.map(file => file.path), owner.current), [store, snapshot.state?.version]);
  useEffect(() => {
    if (!open || !standalone || !compare) return;
    // A task records an operation, not a repository version. Resolve the current change on demand.
    onCompared();
    void show(compare.path, true);
  }, [open, standalone, compare]);
  if (!active && !comparison) return null;
  const { palette } = preferences;
  const readError = snapshot.error || snapshot.statsError;
  async function show(path, refresh = false) {
    request.current?.abort(); const abort = new AbortController();
    const panel = { kind: 'diff', id: uniqueId(), origin: standalone ? 'sidebar' : 'workbench', path, conflict: !refresh && rows.some(file => file.path === path && file.conflict), version: snapshot.state?.version, exists: rows.some(file => file.path === path && file.worktree !== 0) };
    request.current = { id: panel.id, abort: () => abort.abort() }; workbench.panel(panel);
    if (panel.conflict) return;
    await readComparison(workbench, panel, abort.signal, t, refresh);
  }
  function close() { request.current?.abort(); workbench.panel(null); }
  return <section className="sc-workbench sc-wb-changes" data-open={open} data-palette={palette} aria-label={t('changesTitle')}>
    <Button className="sc-wb-section" aria-expanded={open} aria-controls={id} title={t('changesTitle')} onClick={toggle ?? (() => setOpen(!open))}>
      <Icon name="chevron" /><strong>{t('changesTitle')}</strong><small className={snapshot.busy ? 'sc-action-wait' : undefined}>{snapshot.state?.changes.length ?? '—'}</small></Button>
    <div id={id} className="sc-wb-changes-content" hidden={!open}>
    {open && <>
    {standalone && <p>{t('changesProjectHint')}</p>}
    <div className="sc-wb-changes-tools"><div className="sc-wb-file-search"><input aria-label={t('changesSearch')} placeholder={t('fileSearchPlaceholder')} value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && text) { event.preventDefault(); event.stopPropagation(); setText(''); } }} />
      {text && <Button title={t('clearFileSearch')} aria-label={t('clearFileSearch')} onClick={() => setText('')}><Icon name="close" /></Button>}</div>
      <Button title={t('changesRefresh')} disabled={snapshot.busy} aria-busy={snapshot.busy} data-action-refresh="" onClick={() => { void store.refresh(); }}><Icon name="refresh" /></Button></div>
    {snapshot.sources.length > 0 && <div className="sc-wb-changes-filter"><Select label={t('gitSource')} value={source} onChange={setSource}
      choices={[["all", t('gitAll')], ['unknown', t('gitUnknown')], ...snapshot.sources.map(item => [item.id, item.name])]} /></div>}
    {readError && <p className="sc-wb-error" role="alert">{readError}</p>}
    <FileList items={rows} rowHeight={38} visible={visibleRows} className="sc-wb-changes-list">{file => {
      const stat = snapshot.stats.get(file.path), sources = associated.get(file.path) || [];
      const status = file.conflict ? 'U' : !file.worktree ? 'D' : !file.head ? 'A' : 'M';
      return <Button className="sc-wb-change" title={`${file.path}\n${sources.map(item => item.name).join(' · ') || t('gitUnknown')}`}
        onClick={() => { void show(file.path); }}>
        <i data-status={status}>{status}</i><span><strong>{file.path.split('/').at(-1)}</strong><small>{file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : sources.map(item => item.name).join(' · ') || t('gitUnknown')}</small></span>
        <span className="sc-wb-change-stat"><ChangeStat stat={stat} t={t} /></span>
      </Button>;
    }}</FileList>
    {!rows.length && <p>{snapshot.busy ? t('loading') : !snapshot.state ? '' : snapshot.state.exists ? t(!snapshot.state.changes.length ? 'gitClean' : 'noResults') : t('gitNoRepository')}</p>}
    </>}
    </div>
    {comparison && <Floating key={comparison.id} title={comparison.path} close={close} t={t} Button={Button} palette={palette} preferences={preferences} openWindow={workbench.openWindow ? () => workbench.openWindow({ kind: 'panel' }) : undefined} className="sc-wb-git-window" initialSize={{ width: 1100, height: 680 }}>
      <Comparison comparison={comparison} workbench={workbench} t={t} palette={palette} Button={Button} />
    </Floating>}
  </section>;
}
