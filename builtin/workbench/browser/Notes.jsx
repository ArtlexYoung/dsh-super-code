import React, { useEffect, useRef, useState } from 'react';
import { draftLocked } from '../../ui/quote.js';

export function elementNote(element, note, t) {
  return `${t('browserNoteContext')}\n${element.url}\n${element.tag}${element.text ? ` · ${element.text}` : ''}\n${t('browserLocator')}: ${element.selector}\n\n${note.trim()}`;
}

/** 在主工作台读取当前草稿；独立窗口通过已有窗口通道调用同一入口。 */
export function BrowserDraftBridge({ api, useInput, inputActions, revealConversation }) {
  const input = useInput(value => value), current = useRef(input), reveal = useRef(revealConversation);
  reveal.current = revealConversation;
  current.current = input;
  useEffect(() => {
    const append = text => {
      if (draftLocked(current.current)) throw new Error('WORKBENCH_DRAFT_LOCKED');
      const previous = current.current.draft;
      const gap = !previous || /\r?\n\r?\n$/.test(previous) ? '' : previous.endsWith('\n') ? '\n' : '\n\n';
      const draft = previous + gap + text;
      inputActions.setDraft(draft); current.current = { ...current.current, draft };
      reveal.current();
    };
    api.appendDraft = append;
    return () => { if (api.appendDraft === append) api.appendDraft = undefined; };
  }, [api, inputActions]);
  return null;
}

export function BrowserNote({ api, element, close, added, Button, t }) {
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="sc-browser-note" onSubmit={event => {
    event.preventDefault(); if (!note.trim() || busy || !api.appendDraft) return;
    setBusy(true); setError('');
    void Promise.resolve().then(() => api.appendDraft(elementNote(element, note, t))).then(added)
      .catch(error => setError(t(error.message === 'WORKBENCH_DRAFT_LOCKED' ? 'draftLocked' : 'browserDraftFailed'))).finally(() => setBusy(false));
  }}><header><strong>{t('browserElement')}</strong><code>{element.tag}</code><span>{element.text}</span>
    <Button type="button" disabled={busy} onClick={close}>{t('close')}</Button></header><code title={element.selector}>{element.selector}</code>
    <textarea autoFocus maxLength={8000} aria-label={t('browserNote')} placeholder={t('browserNotePlaceholder')} value={note} onChange={event => setNote(event.target.value)} />
    {api.appendDraft ? <div className="sc-browser-note-actions">{error && <span role="alert">{error}</span>}<small>{t('browserDraftHint')}</small>
      {busy && <span className="sc-action-announcement" role="status">{t('browserAddingNote')}</span>}
      <Button type="submit" disabled={!note.trim() || busy} aria-busy={busy}>{busy ? <span className="sc-action-wait">{t('browserAddingNote')}</span> : t('browserAddNote')}</Button></div> : <small>{t('browserDraftUnavailable')}</small>}
  </form>;
}
