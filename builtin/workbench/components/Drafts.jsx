import React, { useRef, useState, useSyncExternalStore } from 'react';
import { errorText, message } from '../locales.js';
import { keyOf, matchesShortcut } from '../editor/preferences.js';

export function Drafts({ workbench, Button, t }) {
  const { unsaved = [], drafts, saveBatch, preferences } = useSyncExternalStore(workbench.subscribe, workbench.snapshot);
  const [action, setAction] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const active = useRef(false);
  const run = async (name, execute, result) => {
    if (active.current || saveBatch?.busy) return;
    active.current = true; setAction(name); setError(''); setNotice('');
    try { await execute(); if (result) setNotice(t(result)); }
    catch (failure) { setError(errorText(failure, t)); }
    finally { active.current = false; setAction(''); }
  };
  const busy = !!action || saveBatch?.busy;
  const canSave = !busy && unsaved.length > 0;
  const saveAll = () => { if (canSave) void run('saveAll', workbench.saveAll); };
  const download = (path, currentDraft) => run('draftDownloading', async () => {
    const draft = await workbench.draftText(path, currentDraft), text = typeof draft === 'string' ? draft : draft.text;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url;
    link.download = path.split('/').at(-1) + (typeof draft === 'string' ? '' : draft.extension); link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'draftDownloadStarted');
  function saveShortcut(event) {
    if (event.nativeEvent.isComposing || !matchesShortcut(event, keyOf(preferences, 'saveAll'))) return;
    event.preventDefault(); event.stopPropagation();
    saveAll();
  }
  return <div className="sc-wb-drafts" onKeyDown={saveShortcut}>
    <header><strong>{message(t, 'draftCount', { count: unsaved.length })}</strong><Button className="sc-wb-primary" aria-disabled={!canSave} tabIndex={canSave ? undefined : -1} onClick={saveAll}>{t('saveAll')}</Button></header>
    {error && <p role="alert">{error}</p>}
    {action && (action !== 'saveAll' || !saveBatch?.busy) ? <p role="status"><span className="sc-action-wait">{t(action === 'saveAll' ? 'saving' : action)}</span></p>
      : notice && <p role="status" className="sc-action-result">{notice}</p>}
    {saveBatch && <SaveResult result={saveBatch} unsaved={unsaved} workbench={workbench} busy={busy} Button={Button} t={t} />}
    <ul>{unsaved.map(item => <li key={item.path}><Button className="sc-wb-draft-path" title={item.path} disabled={busy} onClick={() => { void run('loading', () => workbench.visit({ file: item.path })); }}>{item.path}</Button>
      {item.review && <small>{t('draftReview')}</small>}<div>
        {item.large && <Button disabled={busy} onClick={() => { void download(item.path, true); }}>{t('draftDownloadBlocks')}</Button>}
        <Button disabled={busy} onClick={() => { void run('saving', () => workbench.save(item.path), 'saved'); }}>{t('save')}</Button>
      </div></li>)}</ul>
    {!unsaved.length && <p>{t('draftClean')}</p>}
    {drafts && <RecoveryCopies state={drafts} unsaved={unsaved} workbench={workbench} busy={busy} run={run} download={download} Button={Button} t={t} />}
  </div>;
}

function SaveResult({ result, unsaved, workbench, busy, Button, t }) {
  return <section aria-label={t('saveAll')}><p role="status" className={result.busy ? 'sc-action-wait' : ''}>{message(t, result.busy ? 'draftSaving' : 'draftSaveFinished', { completed: result.completed, total: result.total })}</p>
    {result.failures.filter(item => unsaved.some(draft => draft.path === item.path)).map(item => <p key={item.path} role="alert"><code>{item.path}</code> · {item.error}
      {item.conflict && <Button disabled={busy} onClick={() => workbench.panel({ kind: 'saveConflict', path: item.path })}>{t('saveConflict')}</Button>}</p>)}
  </section>;
}

function RecoveryCopies({ state, unsaved, workbench, busy, run, download, Button, t }) {
  const status = state.loading ? 'loading' : state.busy ? 'draftBackingUp' : state.updatedAt ? 'draftBackedUp' : 'draftNoBackup';
  const retryingBlocked = busy || state.busy || state.loading;
  return <section className="sc-wb-draft-backups"><header><strong>{t('draftRecovery')}</strong><Button aria-disabled={retryingBlocked} onClick={() => { if (!retryingBlocked) void run('draftCheckingBackups', workbench.retryDrafts); }}>{t('resumeRetry')}</Button></header>
    <p role={state.error ? 'alert' : 'status'}>{state.error || t(status)}</p>
    {state.candidates.some(path => unsaved.some(item => item.path === path)) && <p role="alert">{t('draftPendingCollision')}</p>}
    <ul>{state.candidates.map(path => <RecoveryCopy key={path} path={path} blocked={state.blocked} workbench={workbench} busy={busy} run={run} download={download} Button={Button} t={t} />)}</ul>
    {!state.candidates.length && <p>{t('draftNoCandidate')}</p>}
    <p className="sc-wb-draft-hint">{t('draftStorageHint')}</p>
  </section>;
}

function RecoveryCopy({ path, blocked, workbench, busy, run, download, Button, t }) {
  const [confirm, setConfirm] = useState(false);
  return <li><code className="sc-wb-draft-path">{path}</code><div>
    <Button disabled={busy || blocked} onClick={() => { void run('draftRestoring', () => workbench.recoverDraft(path), 'draftRestored'); }}>{t('draftRestore')}</Button>
    <Button disabled={busy} onClick={() => { void download(path, false); }}>{t('draftDownload')}</Button>
    {confirm ? <><Button disabled={busy || blocked} onClick={() => { void run('draftDiscarding', () => workbench.discardDraft(path), 'draftDiscarded'); }}>{t('draftDiscardConfirm')}</Button><Button disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</Button></>
      : <Button disabled={busy || blocked} onClick={() => setConfirm(true)}>{t('draftDiscard')}</Button>}
  </div></li>;
}
