import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HistoryPages } from './HistoryPages.jsx';
import { GitDiff } from './Diff.jsx';
import { GitBranches, GitRemotes, GitConfirmation } from './Controls.jsx';
import { errorText, message } from '../locales.js';
import { FileList } from './FileList.jsx';
import { usePanelState } from '../components/panel-state.js';
import { Conflict } from './Conflict.jsx';
import { uniqueId } from '../id.js';
import { Icon } from '../components/Icon.jsx';
import { FileIcon } from '../components/FileIcon.jsx';
import { isGitRead } from './changes.js';
import { comparisonDigest, checkViewedFiles } from './review-files.js';
import { matchFiles } from '../file-search.js';

const DISK_ACTIONS = ['checkout', 'pull', 'merge', 'abortMerge'];
export function GitPanel({ workbench, Button, Select, palette, t }) {
  const snapshot = useSyncExternalStore(workbench.changes.subscribe, workbench.changes.snapshot), { state, sources } = snapshot;
  const [tab, setTab] = usePanelState(workbench, 'gitTab', 'changes');
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [notice, setNotice] = useState('');
  const [stopping, setStopping] = useState(false);
  const [diff, setDiff] = usePanelState(workbench, 'gitDiff', null), [selected, setSelected] = usePanelState(workbench, 'gitSelected', '');
  const [conflict, setConflict] = usePanelState(workbench, 'gitConflictPath', '');
  const [source, setSource] = usePanelState(workbench, 'gitSource', 'all'), [confirmation, setConfirmation] = useState(null);
  const [fileSearch, setFileSearch] = usePanelState(workbench, 'gitFileSearch', '');
  const [searchOpen, setSearchOpen] = useState(false);
  const filters = useRef(null), searchInput = useRef(null);
  const searching = searchOpen || !!fileSearch;
  const closeSearch = () => {
    setFileSearch('');
    setSearchOpen(false);
    filters.current?.querySelector('button[data-file-search]')?.focus();
  };
  const [summary, setSummary] = usePanelState(workbench, 'gitSummary', ''), [name, setName] = usePanelState(workbench, 'gitName', state?.author.name || ''), [email, setEmail] = usePanelState(workbench, 'gitEmail', state?.author.email || '');
  const [commit, setCommit] = usePanelState(workbench, 'gitCommit', null);
  const [read, setRead] = usePanelState(workbench, 'gitRead', null);
  const [review, setReview] = usePanelState(workbench, 'gitReview', null);
  const active = useRef(null), mounted = useRef(false);

  async function run(input, target) {
    const reading = ['diff', 'commitFiles', 'branchDiff', 'historyDiff'].includes(input.action);
    const selection = input.action === 'commitFiles' ? `commit:${input.oid}` : `${input.side || input.oid || state?.head}:${input.path}`;
    const id = uniqueId();
    const currentRead = () => { const state = workbench.snapshot().panel?.state; return state?.gitRead === id && (!reading || state.gitSelected === selection); };
    if (active.current) { if (!reading || !active.current.reading) return; active.current.abort.abort(); }
    const abort = new AbortController();
    const request = { abort, reading, readOnly: isGitRead(input.action) };
    active.current = request; setBusy(true); setStopping(false); setError(null); setNotice('');
    setRead(id);
    if (reading) { setSelected(selection); if (input.action !== 'commitFiles') setDiff(null); }
    try {
      const version = input.version || state?.version;
      const result = await workbench.git({ ...input, ...(input.action === 'status' || input.action === 'init' ? {} : { version }) }, abort.signal);
      if (!mounted.current || abort.signal.aborted) return;
      if (input.action === 'commit') setSummary(previous => previous === input.message ? '' : previous);
      if (DISK_ACTIONS.includes(input.action)) await workbench.refresh();
      if (abort.signal.aborted || !currentRead()) return;
      if (result.kind === 'diff') { setDiff({ ...result.diff, version, side: input.side, target }); setConflict(''); }
      else if (result.kind === 'commitFiles') { setCommit({ ...result, version, offset: input.offset }); if (result.base) setTab('history'); setDiff(null); setSelected(''); }
      else if (['restoreHunk', 'stageHunk'].includes(input.action)) {
        const side = input.side || 'worktree', file = result.state.changes.find(file => file.path === input.path);
        if (file && (input.action !== 'stageHunk' || file.worktree !== file.stage)) {
          const next = await workbench.git({ action: 'diff', path: input.path, side, version: result.state.version }, abort.signal);
          if (!abort.signal.aborted && currentRead()) setDiff({ ...next.diff, side, version: result.state.version });
        }
        if (abort.signal.aborted) return;
        if (!file || input.action === 'stageHunk' && file.worktree === file.stage) { setDiff(null); setSelected(''); }
        if (input.action === 'stageHunk' && currentRead() && !abort.signal.aborted) setNotice(t('gitHunkStaged'));
      }
      else {
        setDiff(null); setSelected(''); setCommit(null);
        if (input.action !== 'status') setNotice(t('gitDone'));
      }
    } catch (failure) {
      if (mounted.current && active.current === request && !abort.signal.aborted && (!reading || currentRead())) {
        setError({ read: reading ? id : null, text: errorText(failure, t) });
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        if (mounted.current) { setBusy(false); setStopping(false); }
      }
    }
  }
  useEffect(() => {
    mounted.current = true;
    void workbench.changes.refresh();
    return () => { mounted.current = false; active.current?.abort.abort(); active.current = null; };
  }, [workbench]);
  useEffect(() => {
    if (source !== 'all' && source !== 'unknown' && !sources.some(item => item.id === source)) setSource('all');
  }, [source, sources]);
  const failure = (error?.read && error.read !== read ? '' : error?.text) || (!busy ? snapshot.error : '');
  const canWrite = !!state?.writable && !busy;
  const sourcesByFile = useMemo(() => {
    const result = new Map();
    for (const source of sources) for (const path of source.files) {
      if (!result.has(path)) result.set(path, []);
      result.get(path).push(source);
    }
    return result;
  }, [sources]);
  const associated = file => sourcesByFile.get(file.path) || [];
  const filtered = useMemo(() => {
    const changes = state?.changes || [];
    const matches = fileSearch.trim() ? new Set(matchFiles(changes.map(file => file.path), fileSearch)) : null;
    return changes.filter(file => (!matches || matches.has(file.path)) && (source === 'all' ||
      (source === 'unknown' ? !associated(file).length : associated(file).some(item => item.id === source))));
  }, [state?.changes, source, sourcesByFile, fileSearch]);
  const confirm = input => setConfirmation({ ...input, ...(state?.exists ? { version: state.version } : {}) });
  const command = input => () => { void run(input); };
  const author = { name, email }, authorValid = !!name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const change = useMemo(() => diff && state?.changes.find(item => item.path === diff.path), [state?.changes, diff?.path]);
  const openFile = line => {
    const file = diff.path;
    const aligned = change && diff.version === state.version && (diff.side === 'worktree' || change.stage === change.worktree);
    workbench.panel(null);
    void workbench.visit(aligned && line !== undefined ? { file, line } : { file }).catch(workbench.fail);
  };
  const staged = useMemo(() => state?.changes.filter(file => file.head !== file.stage && !file.conflict) || [], [state?.changes]);
  const rows = useMemo(() => ['worktree', 'staged'].flatMap(side => {
    const files = filtered.filter(file => side === 'staged' ? !file.conflict && file.head !== file.stage : file.conflict || file.worktree !== file.stage);
    return [{ key: side, side, files }, ...files.map(file => ({ key: `${side}:${file.path}`, side, file }))];
  }), [filtered]);
  const reviewRows = useMemo(() => rows.filter(row => row.file), [rows]);
  const hiddenStaged = staged.length - rows.find(row => row.key === 'staged').files.length;
  const markers = useMemo(() => (review?.viewed || []).map(entry =>
    typeof entry === 'string' ? { key: entry, version: review.version } : entry), [review]);
  const viewed = useMemo(() => new Set(markers.filter(entry => entry.version === state?.version).map(entry => entry.key)), [markers, state?.version]);
  useEffect(() => {
    if (tab !== 'changes' || !state?.version || markers.length === viewed.size) return;
    const controller = new AbortController();
    void checkViewedFiles(markers, workbench, state, controller.signal).then(kept => {
      if (controller.signal.aborted || workbench.changes.snapshot().state?.version !== state.version) return;
      setReview(previous => previous === review ? { viewed: kept } : previous);
    });
    return () => controller.abort();
  }, [tab, markers, state?.version, workbench]);
  const currentRow = conflict ? `worktree:${conflict}` : selected;
  const rowIndex = reviewRows.findIndex(row => row.key === currentRow);
  const viewCurrent = diff?.side && diff.version === state?.version && rowIndex >= 0;
  const chooseFile = ({ file, side }) => {
    if (!file.conflict) { void run({ action: 'diff', path: file.path, side }); return; }
    if (active.current?.reading) active.current.abort.abort();
    setRead(null); setConflict(file.path); setDiff(null); setSelected('');
  };
  const toggleViewed = () => {
    const remaining = markers.filter(entry => entry.key !== selected);
    if (viewed.has(selected)) { setReview({ viewed: remaining }); return; }
    const marker = { key: selected, version: state.version };
    setReview({ viewed: [...remaining, marker] });
    void comparisonDigest(diff, diff.side).then(digest => {
      if (!digest) return;
      setReview(previous => previous?.viewed.includes(marker)
        ? { viewed: previous.viewed.map(entry => entry === marker ? { ...entry, digest } : entry) } : previous);
    }).catch(() => { /* Without a digest the marker only applies to this version. */ });
  };
  const commitFiles = useMemo(() => commit?.files.map(path => ({ key: path, path })) || [], [commit]);
  const branchReview = commit?.base && {
    workbench, side: 'total', branch: commit,
    version: 'branch:' + commit.base + ':' + commit.oid,
    current: state?.head === commit.oid ? 'branch:' + commit.base + ':' + commit.oid : null,
    jump: target => {
      if (!commit.files.includes(target.path)) return false;
      void run({ action: 'branchDiff', branch: commit.branch, base: commit.base, path: target.path, version: commit.version }, target);
      return true;
    },
  };
  const comparison = (history = false) => <GitDiff diff={history || change ? diff : null} loading={busy && !!selected} palette={palette} t={t} Button={Button}
    review={!history ? { workbench, side: diff?.side, version: diff?.version, current: state?.version,
      missingBase: change?.stage === 0,
      jump: target => {
        if (!reviewRows.some(row => row.key === target.side + ':' + target.path && !row.file.conflict)) return false;
        void run({ action: 'diff', path: target.path, side: target.side }, target);
        return true;
      } } : branchReview || undefined}
    labels={history ? commit?.base && [commit.base.slice(0, 8), commit.oid.slice(0, 8)] : selected.startsWith('staged:') ? [t('gitHead'), t('gitIndex')] : [t(change?.conflict ? 'gitHead' : 'gitIndex'), t('gitDisk')]}
    restore={!history && diff?.side && change && !change.conflict ? hunk => { void run({ action: 'restoreHunk', path: diff.path, side: diff.side, hunk, version: diff.version }); } : undefined}
    stage={!history && diff?.side === 'worktree' && state?.writable ? hunk => { void run({ action: 'stageHunk', path: diff.path, hunk, version: diff.version }); } : undefined}
    restoring={!canWrite || diff?.version !== state?.version}
    open={!history && change && change.worktree !== 0 ? openFile : undefined} />;
  const changeTab = value => { if (active.current?.reading) active.current.abort.abort(); setRead(null); setTab(value); setDiff(null); setSelected(''); setConflict(''); };
  const stop = () => {
    const request = active.current;
    if (!request || request.abort.signal.aborted) return;
    setNotice(t(request.readOnly ? 'gitReadStopped' : 'gitCancelled'));
    if (request.readOnly) { active.current = null; setBusy(false); }
    else setStopping(true);
    request.abort.abort();
  };

  return <div className="sc-wb-git" aria-label={t('git')} aria-busy={busy} onClickCapture={event => event.target.closest('button')?.focus({ preventScroll: true })}>
    <header className="sc-wb-git-toolbar"><div><Icon name="git" /><strong>{state?.branch || (state?.head ? t('gitDetached') : 'Git')}</strong><code>{state?.head?.slice(0, 8)}</code>
      {state && <small className="sc-wb-git-engine">{t(state.backend === 'native' ? 'gitNative' : 'gitBuiltin')}{!state.writable && ` · ${t('gitReadonly')}`}</small>}</div>
      <div>{busy && <Button title={t('stop')} aria-disabled={stopping} onClick={stop}><Icon name="stop" />{t('stop')}</Button>}<Button title={t('refresh')} disabled={busy || !!confirmation} onClick={command({ action: 'status' })}><Icon name="refresh" />{t('refresh')}</Button></div></header>
    {state?.exists && <nav className="sc-wb-git-tabs">{['changes', 'history', 'branches', 'remotes'].map(key => <Button key={key} title={t(`git_${key}`)} aria-pressed={tab === key} onClick={() => changeTab(key)}>{t(`git_${key}`)}{key === 'changes' && <small>{state.changes.length}</small>}</Button>)}</nav>}
    {failure && <div className="sc-wb-git-notice sc-wb-error" role="alert">{failure}</div>}
    {(notice || busy) && <div className="sc-wb-git-notice" role="status">{busy ? <span className="sc-action-wait">{t(stopping ? 'gitStopping' : 'working')}</span> : notice}</div>}
    {state?.merging && <div className="sc-wb-git-merge"><span>{t('gitMerging')}</span><Button title={t('gitAbortMerge')} disabled={!canWrite} onClick={() => confirm({ action: 'abortMerge' })}>{t('gitAbortMerge')}</Button></div>}
    {state && !state.exists && <div className="sc-wb-git-empty"><strong>{t('gitNoRepository')}</strong><p>{t('gitInitHint')}</p><Button title={t('gitInit')} disabled={!canWrite} onClick={() => confirm({ action: 'init', branch: 'main' })}>{t('gitInit')}</Button></div>}
    {state?.exists && tab === 'changes' && <div className="sc-wb-git-split"><aside className="sc-wb-git-files">
      <div className="sc-wb-git-source" ref={filters}><Select label={t('gitSource')} value={source} choices={[["all", t('gitAll')], ['unknown', t('gitUnknown')], ...sources.map(item => [item.id, `${item.parent ? 'Agent' : t('gitSession')} · ${item.name}`])]} onChange={setSource} />
        <Button data-file-search="" title={t('changesSearch')} aria-label={t('changesSearch')} aria-expanded={searching}
          onClick={searching ? closeSearch : () => setSearchOpen(true)}><Icon name="find" /></Button>
      </div>
      {searching && <div className="sc-wb-file-search">
        <input ref={searchInput} autoFocus type="search" aria-label={t('changesSearch')} placeholder={t('fileSearchPlaceholder')}
          value={fileSearch} onChange={event => setFileSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            event.preventDefault(); event.stopPropagation();
            if (fileSearch) { setFileSearch(''); return; }
            closeSearch();
          }} />
        {fileSearch && <Button title={t('clearFileSearch')} aria-label={t('clearFileSearch')}
          onClick={() => { setFileSearch(''); searchInput.current?.focus(); }}><Icon name="close" /></Button>}
      </div>}
      {!!reviewRows.length && <div className="sc-wb-git-review"><small role="status">{message(t, 'gitReviewed', { count: reviewRows.filter(row => viewed.has(row.key)).length, total: reviewRows.length })}</small>
        <Button title={t('gitPreviousFile')} aria-label={t('gitPreviousFile')} disabled={busy || rowIndex <= 0} onClick={() => chooseFile(reviewRows[rowIndex - 1])}><Icon name="up" /></Button>
        <Button title={t('gitNextFile')} aria-label={t('gitNextFile')} disabled={busy || rowIndex >= reviewRows.length - 1} onClick={() => chooseFile(reviewRows[rowIndex + 1])}><Icon name="down" /></Button>
        <Button disabled={busy || !viewCurrent} aria-pressed={!!viewCurrent && viewed.has(selected)} onClick={toggleViewed}>{t('gitMarkViewed')}</Button>
      </div>}
      <FileList items={rows} rowHeight={48} focusKey={currentRow}>{({ side, files, file, key }) => {
        const action = side === 'staged' ? 'unstage' : 'stage';
        if (files) return <h3><span>{t(`git_${side}`)} <small>{files.length}</small></span><Button title={t(side === 'staged' ? 'gitUnstageAll' : 'gitStageAll')} aria-label={t(side === 'staged' ? 'gitUnstageAll' : 'gitStageAll')} disabled={!canWrite || !files.length} onClick={command({ action, paths: files.map(file => file.path) })}><Icon name={side === 'staged' ? 'minus' : 'plus'} /></Button></h3>;
        return <div className="sc-wb-git-file">
            <Button title={file.path} aria-pressed={currentRow === key} disabled={busy && !active.current?.reading} onClick={() => chooseFile({ file, side })}>
              <FileIcon path={file.path} />
              <span><span>{file.path}</span><small>{viewed.has(key) && `${t('gitViewed')} · `}{file.conflict ? t('gitConflict') : associated(file).map(item => item.name).join(' · ') || t('gitUnknown')}</small></span></Button>
            <i data-status={file.conflict ? 'U' : (side === 'staged' ? file.stage : file.worktree) === 0 ? 'D' : file.head === 0 ? 'A' : 'M'}>{file.conflict ? '!' : (side === 'staged' ? file.stage : file.worktree) === 0 ? 'D' : file.head === 0 ? 'A' : 'M'}</i>
            <Button title={t(side === 'staged' ? 'gitUnstage' : 'gitStage')} aria-label={t(side === 'staged' ? 'gitUnstage' : 'gitStage')} disabled={!canWrite} onClick={command({ action, paths: [file.path] })}><Icon name={side === 'staged' ? 'minus' : 'plus'} /></Button>
          </div>;
      }}</FileList>
      {!reviewRows.length && <p role="status" className="sc-wb-git-source-hint">{t(state.changes.length ? 'noResults' : 'gitClean')}</p>}
      <small className="sc-wb-git-source-hint">{t('gitSourceHint')}{sources.some(item => item.partial) && ` ${t('gitSourcePartial')}`}</small>
      <form className="sc-wb-git-commit" onSubmit={event => { event.preventDefault(); confirm({ action: 'commit', message: summary, author }); }}>
        {hiddenStaged > 0 && <small role="status">{message(t, 'gitHiddenStaged', { count: hiddenStaged })}</small>}
        <textarea aria-label={t('gitCommitMessage')} placeholder={t('gitCommitMessage')} value={summary} onChange={event => setSummary(event.target.value)} disabled={busy} />
        <div className="sc-wb-git-author"><input aria-label={t('gitAuthor')} placeholder={t('gitAuthor')} value={name} onChange={event => setName(event.target.value)} autoComplete="off" disabled={busy} />
          <input type="email" aria-label={t('gitEmail')} placeholder={t('gitEmail')} value={email} onChange={event => setEmail(event.target.value)} autoComplete="off" disabled={busy} /></div>
        <Button title={t(state.merging ? 'gitContinueMerge' : 'gitCommit')} type="submit" className="sc-wb-primary" disabled={!canWrite || !summary.trim() || !authorValid || state.changes.some(file => file.conflict) || !state.merging && !staged.length}>{t(state.merging ? 'gitContinueMerge' : 'gitCommit')} <small>{staged.length}</small></Button>
      </form>
    </aside>{conflict ? <Conflict workbench={workbench} path={conflict} Button={Button} t={t} palette={palette} close={() => setConflict('')} /> : comparison()}</div>}
    {state?.exists && tab === 'history' && <div className="sc-wb-git-history-body"><HistoryPages key={state.head} {...{ state, workbench, Button, t, commit, command }} busy={busy && !active.current?.reading} />
      {commit?.base && <p className="sc-wb-git-notice">{commit.branch} · {commit.base.slice(0, 8)} → {commit.oid.slice(0, 8)} · {commit.files.length}</p>}
      {commit && <div className="sc-wb-git-split sc-wb-git-history-diff"><aside className="sc-wb-git-files"><FileList items={commitFiles} rowHeight={30}>{({ path }) => <Button className="sc-wb-git-history-file" title={path} disabled={busy && !active.current?.reading} aria-pressed={selected === `${commit.oid}:${path}`} onClick={command(commit.base ? { action: 'branchDiff', branch: commit.branch, path, base: commit.base, version: commit.version } : { action: 'historyDiff', oid: commit.oid, path, ...(commit.offset ? { offset: commit.offset } : {}) })}>{path}</Button>}</FileList></aside>{comparison(true)}</div>}</div>}
    {state?.exists && tab === 'branches' && <GitBranches workbench={workbench} state={state} canWrite={canWrite} author={author} authorValid={authorValid} setName={setName} setEmail={setEmail} run={run} confirm={confirm} t={t} Button={Button} />}
    {state?.exists && tab === 'remotes' && <GitRemotes workbench={workbench} state={state} canWrite={canWrite} run={run} confirm={confirm} t={t} Button={Button} Select={Select} />}
    {confirmation && <GitConfirmation input={confirmation} state={state} staged={staged} cancel={() => setConfirmation(null)} accept={() => { const input = confirmation; setConfirmation(null); void run(input); }} t={t} Button={Button} />}
  </div>;
}
