import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { message } from '../locales.js';
import { checkReviewFiles, comparisonDigest, coordinates } from './review-files.js';
import { DRAFT_APPEND_LIMIT } from '../windows/browser.js';
import { createReviewStore } from './review-store.js';

// Keep in-progress comments while the diff is unmounted between file selections.
const workingReviews = new WeakMap(), branchReviews = new WeakMap();
function reviewKey(workbench, branch) {
  const key = workbench.reviewKey?.();
  return key && branch ? key + ':branches' : key;
}
function reviewFor(workbench, branch) {
  const reviews = branch ? branchReviews : workingReviews;
  const changes = workbench.changes, key = reviewKey(workbench, branch);
  if (reviews.has(changes) && reviews.get(changes).key === key) return reviews.get(changes);
  let storage;
  try { storage = window.localStorage; } catch { /* Browser storage may be disabled. */ }
  const store = createReviewStore(key, storage);
  reviews.set(changes, store);
  return store;
}

function commentBatch(notes, intro) {
  let content = intro, count = 0;
  for (const { location, value } of notes) {
    const entry = '\n\n' + location + '\n' + value.trim();
    if (content.length + entry.length > DRAFT_APPEND_LIMIT) break;
    content += entry;
    count++;
  }
  return { content, count };
}

export function PendingReviewNotes({ workbench, branch, Button, t }) {
  const store = reviewFor(workbench, branch);
  const notes = useSyncExternalStore(store.subscribe, store.snapshot);
  const [expanded, setExpanded] = useState(false);
  if (!notes.length) return null;
  return <div className="sc-wb-review-notes">
    <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t('gitPendingNotes')} ({notes.length})</Button>
    {expanded && <div className="sc-wb-review-editor">
      {notes.map(item => <div key={item.id}>
        <label>{item.location}<textarea rows={3} readOnly value={item.value} onFocus={event => event.target.select()} /></label>
        <Button aria-label={t('gitRemoveNote') + ' ' + item.location}
          onClick={() => store.update(notes.filter(other => other !== item))}>{t('gitRemoveNote')}</Button>
      </div>)}
      {store.failed() && <p role="alert">{t('gitNotesUnsaved')}</p>}
    </div>}
  </div>;
}

export function ReviewNotes({ review, diff, block, Button, t, jump, focused }) {
  const path = diff.path;
  const { workbench, version, side, branch } = review;
  const store = reviewFor(workbench, branch);
  const notes = useSyncExternalStore(store.subscribe, store.snapshot);
  const [expanded, setExpanded] = useState(focused), [error, setError] = useState('');
  const [verified, setVerified] = useState(null);
  const checking = expanded && version === review.current && (verified?.diff !== diff || verified.side !== side || verified.version !== version);
  const [pending, setPending] = useState(false), sending = useRef(null);
  useEffect(() => () => sending.current?.abort(), []);
  useEffect(() => {
    if (!expanded || version !== review.current) { setVerified(null); return; }
    const controller = new AbortController();
    const state = workbench.changes.snapshot().state;
    const verify = async () => {
      const digest = branch ? undefined : await comparisonDigest(diff, side).catch(() => undefined);
      if (!branch && state?.version === version && store.snapshot().some(item => item.version !== version && item.digest)) {
        await checkReviewFiles(store, workbench, state, controller.signal);
      }
      if (!controller.signal.aborted) setVerified({ diff, side, version, digest });
    };
    void verify();
    return () => controller.abort();
  }, [expanded, version, review.current, store, workbench, diff, side, branch]);
  const location = block && path + ':' + (block.added ? block.after : block.before)
    + ' · ' + (branch ? branch.base.slice(0, 8) + ' → ' + branch.oid.slice(0, 8) : t(side === 'staged' ? 'gitIndex' : side === 'total' ? 'gitReviewTotal' : 'gitDisk'))
    + (block.added ? '' : ' · ' + t('gitBefore'));
  const id = block && JSON.stringify([version, path, side, block.before, block.after]);
  const note = notes.find(item => item.id === id);
  const current = notes.filter(item => item.version === review.current);
  const outdated = current.length !== notes.length;
  const { content, count } = expanded ? commentBatch(current, t('gitNotesIntro')) : { count: 0 };
  const batch = current.slice(0, count);
  const remaining = current.length - count;
  function createNote(value) {
    return { id, location, value, version, digest: verified?.digest };
  }
  function edit(value) {
    setError('');
    const others = notes.filter(item => item.id !== id);
    store.update(value ? [...others, createNote(value)] : others);
  }
  async function append() {
    if (sending.current || !count) return;
    const controller = new AbortController();
    sending.current = controller;
    setPending(true); setError('');
    try {
      const result = await workbench.git({ action: 'status' }, controller.signal);
      if (controller.signal.aborted) return;
      let verifiedVersion = result.state?.version;
      if (branch && verifiedVersion) {
        const latest = await workbench.git({ action: 'branchDiff', branch: branch.branch, version: verifiedVersion }, controller.signal);
        if (controller.signal.aborted) return;
        verifiedVersion = 'branch:' + latest.base + ':' + latest.oid;
      }
      if (result.kind !== 'state' || batch.some(item => item.version !== verifiedVersion)
        || store.key !== reviewKey(workbench, branch) || batch.some(item => !store.snapshot().includes(item))) {
        setError(t('gitNotesStale')); return;
      }
      await workbench.browser.appendDraft(content);
      store.update(store.snapshot().filter(item => !batch.includes(item)));
      setExpanded(store.snapshot().length > 0);
    } catch (error) {
      if (!controller.signal.aborted) setError(t(error.message === 'WORKBENCH_DRAFT_LOCKED' ? 'draftLocked' : 'gitNotesError'));
    } finally {
      sending.current = null; setPending(false);
    }
  }
  return <div className="sc-wb-review-notes">
    <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t('gitNotes')}{notes.length ? ' (' + notes.length + ')' : ''}</Button>
    {expanded && <div className="sc-wb-review-editor">
      {!block && <p role="status">{t('gitChooseHunk')}</p>}
      {block && <label>{location}<textarea aria-label={t('gitNotes')} rows={2} maxLength={3000} placeholder={t('gitNotesHint')}
        disabled={checking || pending || version !== review.current} value={note?.value || ''} onChange={event => edit(event.target.value)} /></label>}
      {notes.map(item => <div className="sc-wb-review-row" key={item.id}>
        {item.version === review.current && version === review.current && item.id !== id && coordinates(item)
          ? <Button className="sc-wb-review-jump" title={item.value} disabled={checking || pending} onClick={() => {
            if (!jump(coordinates(item))) setError(t('gitNoteUnavailable'));
          }}>{item.location} · {item.value}</Button>
          : <span title={item.value}>{item.version !== review.current && t('gitNotesOld') + ' · '}{item.location} · {item.value}</span>}
        {block && item.version !== review.current && version === review.current && !note &&
          <Button disabled={checking || pending} onClick={() => {
            store.update(notes.map(other => other === item ? createNote(item.value) : other));
            setError('');
          }}>{t('gitNotesMove')}</Button>}
        <Button disabled={checking || pending} onClick={() => { store.update(notes.filter(other => other !== item)); setError(''); }}
          aria-label={t('gitRemoveNote') + ' ' + item.location}>{t('gitRemoveNote')}</Button>
      </div>)}
      {checking ? <p role="status">{t('gitNotesChecking')}</p> : (outdated || error || version !== review.current) && <p role="alert">{error || t('gitNotesStale')}</p>}
      {store.failed() && <p role="alert">{t('gitNotesUnsaved')}</p>}
      <Button className="sc-wb-primary" disabled={checking || pending || !count || batch.some(item => !item.value.trim())}
        onClick={append}>{message(t, remaining ? 'gitNotesBatch' : 'gitNotesAppend', { count, remaining })}</Button>
    </div>}
  </div>;
}
