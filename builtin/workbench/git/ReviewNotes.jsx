import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { message } from '../locales.js';

// Keep in-progress comments while the diff is unmounted between file selections.
// The change store belongs to a single workbench and is discarded with it.
const reviews = new WeakMap();
function reviewFor(changes) {
  if (reviews.has(changes)) return reviews.get(changes);
  let notes = [];
  const listeners = new Set();
  const store = {
    snapshot: () => notes,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    update(next) { notes = next; for (const notify of listeners) notify(); },
  };
  reviews.set(changes, store);
  return store;
}

export function ReviewNotes({ review, path, block, Button, t }) {
  const { workbench, version, side } = review;
  const store = reviewFor(workbench.changes);
  const notes = useSyncExternalStore(store.subscribe, store.snapshot);
  const [expanded, setExpanded] = useState(false), [error, setError] = useState('');
  const [pending, setPending] = useState(false), sending = useRef(null);
  useEffect(() => () => sending.current?.abort(), []);
  const line = block.added ? block.after : block.before;
  const location = path + ':' + line + ' · ' + t(side === 'staged' ? 'gitIndex' : side === 'total' ? 'gitReviewTotal' : 'gitDisk')
    + (block.added ? '' : ' · ' + t('gitBefore'));
  const id = JSON.stringify([version, path, side, block.before, block.after]);
  const note = notes.find(item => item.id === id);
  const outdated = notes.some(item => item.version !== review.current);
  function edit(value) {
    setError('');
    const others = notes.filter(item => item.id !== id);
    store.update(value ? [...others, { id, location, value, version }] : others);
  }
  async function append() {
    if (sending.current) return;
    const controller = new AbortController();
    sending.current = controller;
    setPending(true); setError('');
    try {
      const result = await workbench.git({ action: 'status' }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind !== 'state' || notes.some(item => item.version !== result.state.version)) {
        setError(t('gitNotesStale')); return;
      }
      const text = notes.map(item => item.location + '\n' + item.value.trim()).join('\n\n');
      if (text.length > 24000) { setError(t('gitNotesLong')); return; }
      await workbench.browser.appendDraft(t('gitNotesIntro') + '\n\n' + text);
      store.update(store.snapshot().filter(item => !notes.includes(item)));
      setExpanded(false);
    } catch {
      if (!controller.signal.aborted) setError(t('gitNotesError'));
    } finally {
      sending.current = null; setPending(false);
    }
  }
  return <div className="sc-wb-review-notes">
    <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t('gitNotes')}{notes.length ? ' (' + notes.length + ')' : ''}</Button>
    {expanded && <div className="sc-wb-review-editor">
      <label>{location}<textarea aria-label={t('gitNotes')} rows={2} maxLength={3000} placeholder={t('gitNotesHint')}
        disabled={pending || version !== review.current} value={note?.value || ''} onChange={event => edit(event.target.value)} /></label>
      {notes.map(item => <div className="sc-wb-review-row" key={item.id}>
        <span title={item.value}>{item.location} · {item.value}</span>
        <Button disabled={pending} onClick={() => { store.update(notes.filter(other => other !== item)); setError(''); }}
          aria-label={t('gitRemoveNote') + ' ' + item.location}>{t('gitRemoveNote')}</Button>
      </div>)}
      {(outdated || error || version !== review.current) && <p role="alert">{error || t('gitNotesStale')}</p>}
      <Button className="sc-wb-primary" disabled={pending || outdated || !notes.length || notes.some(item => !item.value.trim())}
        onClick={append}>{message(t, 'gitNotesAppend', { count: notes.length })}</Button>
    </div>}
  </div>;
}
