import React, { useEffect, useState } from 'react';
import { diffBlocks, stageTextHunk } from '../../../src/workbench/git/text-diff.ts';
import { GitDiff } from '../git/Diff.jsx';
import { errorText } from '../locales.js';

export function SavedVersions({ workbench, path, Button, t, palette }) {
  const [history, setHistory] = useState(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [preview, setPreview] = useState(null), [draft, setDraft] = useState(''), [confirm, setConfirm] = useState(false);
  const store = workbench.savedVersions?.();
  async function run(fn) {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (failure) { setError(errorText(failure, t)); } finally { setBusy(false); }
  }
  useEffect(() => { if (store) void run(async () => setHistory(await store.list())); }, [store]);
  if (!store) return <p>{t('WORKBENCH_PROJECT_CHANGED')}</p>;
  const rows = history?.rows.filter(row => row.path === path) || [];
  return <section className="sc-versions">
    <strong>{path}</strong>
    {history && <div><label><input type="checkbox" disabled={busy} checked={history.enabled} onChange={event => {
      const enabled = event.target.checked; void run(async () => setHistory(await store.configure(enabled)));
    }} />{t('enableVersions')}</label>
      {!!history.rows.length && <Button disabled={busy} onClick={() => {
        if (!confirm) { setConfirm(true); return; }
        void run(async () => { setHistory(await store.configure(history.enabled, true)); setPreview(null); setDraft(''); setConfirm(false); });
      }}>{t(confirm ? 'confirmVersions' : 'clearVersions')}</Button>}
      {confirm && <Button onClick={() => setConfirm(false)}>{t('fileCancel')}</Button>}</div>}
    {error && <p role="alert">{error}</p>}
    {history && !rows.length && <small>{t('noVersions')}</small>}
    <nav>{rows.map((row, i) => <Button key={i} disabled={busy} onClick={() => run(async () => {
      setPreview(await workbench.versionPreview(path, row.text)); setDraft(row.text);
    })}>{new Date(row.time).toLocaleString()}</Button>)}</nav>
    {preview && <><GitDiff diff={preview.diff} Button={Button} t={t} palette={palette} />
      {diffBlocks(preview.diff.lines).length > 1 && <nav>{diffBlocks(preview.diff.lines).map((block, index) =>
        <Button key={index} onClick={() => setDraft(stageTextHunk(preview.diff, index))}>{t('oneVersionHunk')} · L{block.before}</Button>)}</nav>}
      <textarea value={draft} aria-label={t('restoreVersion')} onChange={event => setDraft(event.target.value)} />
      <Button disabled={busy} onClick={() => run(async () => {
        await workbench.restoreVersion(path, preview, draft);
        if (workbench.snapshot().panel?.kind === 'savedVersions') workbench.panel(null);
      })}>{t('restoreVersion')}</Button></>}
  </section>;
}
