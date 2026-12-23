import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keyLabel, keyOf, matchesShortcut } from '../editor/preferences.js';
import { FileList } from '../git/FileList.jsx';
import { FileIcon } from './FileIcon.jsx';
import { errorText, message } from '../locales.js';
import { Icon } from './Icon.jsx';

export function QuickConversations({ items = [], workbench, Button, t, open, toggle }) {
  const id = useId(), pending = useRef(null);
  const [action, setAction] = useState(null);
  const root = useRef(null), input = useRef(null), scroll = useRef(null);
  const [query, setQuery] = useState(null);
  const find = keyOf(workbench.snapshot().preferences, 'find');
  const term = query?.trim().toLocaleLowerCase();
  const rows = useMemo(() => {
    const matches = term ? items.filter(item => item.file.toLocaleLowerCase().includes(term)
      || item.preview.toLocaleLowerCase().includes(term)) : items;
    return matches.map(item => ({ ...item, key: item.id }));
  }, [items, term]);
  const list = () => root.current.querySelector('.sc-wb-git-file-list');
  function search() {
    if (input.current) { input.current.select(); return; }
    scroll.current = list()?.scrollTop ?? 0;
    setQuery('');
  }
  function keydown(event) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    const findHere = matchesShortcut(event, find);
    const close = query !== null && event.key === 'Escape';
    const first = event.target === input.current && event.key === 'Enter' && rows[0];
    if (!findHere && !close && !first) return;
    event.preventDefault(); event.stopPropagation();
    if (findHere) return search();
    if (close) return setQuery(null);
    void navigate(first, true);
  }
  useLayoutEffect(() => {
    if (!open) { scroll.current = null; setQuery(null); return; }
    if (scroll.current === null) return;
    const viewport = list();
    if (viewport) viewport.scrollTop = term ? 0 : scroll.current;
    if (query === null) {
      scroll.current = null;
      root.current.querySelector('.sc-wb-section').focus({ preventScroll: true });
    }
  }, [term, query, open]);
  async function navigate(row, show) {
    if (pending.current?.id === row.id && pending.current.show === show) return;
    const request = { id: row.id, show };
    pending.current = request; setAction(request);
    try {
      await workbench.openConversation(row, show);
      if (pending.current === request) setAction(null);
    } catch (error) {
      if (pending.current === request) setAction({ ...request, error: errorText(error, t) });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }
  return <section ref={root} onKeyDown={keydown} className="sc-wb-quick" data-open={open} aria-label={t('quickConversations')}>
    <Button className="sc-wb-section" title={t('quickConversations')} aria-expanded={open} aria-controls={id} onClick={toggle}>
      <Icon name="chevron" /><strong>{t('quickConversations')}</strong>{items.length < 2 && <small>{items.length}</small>}
    </Button>
    {items.length >= 2 && <Button className="sc-wb-quick-count" title={t('quickFind') + ' · ' + keyLabel(find)}
      aria-label={t('quickFind') + ' · ' + items.length} onClick={search}>
      <small>{term ? rows.length + ' / ' : ''}{items.length}</small><Icon name="find" />
    </Button>}
    {open && <div id={id} className="sc-wb-quick-content">
      {query !== null && <div className="sc-wb-file-search">
        <input ref={input} autoFocus type="search" aria-label={t('quickFind')} placeholder={t('quickFind')}
          autoComplete="off" spellCheck={false} value={query} onChange={event => setQuery(event.target.value)} />
        <Button title={t('close')} aria-label={t('close')} onClick={() => setQuery(null)}><Icon name="close" /></Button>
      </div>}
      {rows.length ? <FileList items={rows} rowHeight={60}>{row => {
      const status = action?.id === row.id ? action : null;
      const feedback = status && t(status.show
        ? status.error ? 'quickOpenRetry' : 'quickOpening'
        : status.error ? 'quickJumpRetry' : 'quickJumping');
      const detailId = `${id}-${row.id}-status`;
      const feedbackBadge = status && <small className={`sc-wb-quick-feedback${status.error ? '' : ' sc-action-wait'}`} aria-hidden="true" data-error={Boolean(status.error)}><span>{feedback}</span></small>;
      return <div className="sc-wb-quick-row">
        <Button title={t('quickOpen')} aria-disabled={status?.show && !status.error || undefined} aria-describedby={status?.show ? detailId : undefined} onClick={() => void navigate(row, true)}>
          <span>{row.preview}</span>{status?.show ? feedbackBadge : <small className="sc-wb-quick-state" data-status={row.status}>
            {row.pinned && <span title={t('quickPinned')} aria-label={t('quickPinned')}><Icon name="pin" /></span>}
            {row.status === 'running' && <i className="sc-wb-answer-spinner" aria-hidden="true" />}{t(row.status === 'running' ? 'quickRunning' : row.status === 'error' ? 'quickFailed' : row.status === 'stopped' ? 'quickStopped' : row.count > 1 ? 'quickCompleted' : 'quickReady')}
          </small>}
        </Button>
        <Button title={row.stale ? message(t, 'quickOriginalLine', { line: row.line + 1 }) : t('quickFile')} aria-disabled={status && !status.show && !status.error || undefined} aria-describedby={status && !status.show ? detailId : undefined} onClick={() => void navigate(row, false)}>
          <FileIcon path={row.file} /><span>{row.file}{!row.stale && ':' + (row.line + 1)}</span>{status && !status.show ? feedbackBadge : row.stale ? <small>{t('quickStale')}</small> : row.count > 0 && <small>{message(t, 'quickMessages', { count: row.count })}</small>}
        </Button>
        {status && <small id={detailId} className="sc-wb-quick-announcement" role={status.error ? 'alert' : 'status'}>{feedback}{status.error && ` ${status.error}`}</small>}
      </div>;
    }}</FileList> : <p role="status">{t(term ? 'findNoMatch' : 'quickEmpty')}</p>}</div>}
  </section>;
}
