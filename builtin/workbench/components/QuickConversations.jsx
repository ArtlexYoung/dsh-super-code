import React, { useId, useMemo, useRef, useState } from 'react';
import { FileList } from '../git/FileList.jsx';
import { FileIcon } from './FileIcon.jsx';
import { errorText, message } from '../locales.js';
import { Icon } from './Icon.jsx';

export function QuickConversations({ items = [], workbench, Button, t, open, toggle }) {
  const id = useId(), pending = useRef(null);
  const [action, setAction] = useState(null);
  const rows = useMemo(() => items.map(item => ({ ...item, key: item.id })), [items]);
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
  return <section className="sc-wb-quick" data-open={open} aria-label={t('quickConversations')}>
    <Button className="sc-wb-section" title={t('quickConversations')} aria-expanded={open} aria-controls={id} onClick={toggle}>
      <Icon name="chevron" /><strong>{t('quickConversations')}</strong><small>{items.length}</small>
    </Button>
    {open && <div id={id} className="sc-wb-quick-content">{rows.length ? <FileList items={rows} rowHeight={60}>{row => {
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
        <Button title={t('quickFile')} aria-disabled={status && !status.show && !status.error || undefined} aria-describedby={status && !status.show ? detailId : undefined} onClick={() => void navigate(row, false)}>
          <FileIcon path={row.file} /><span>{row.file}:{row.line + 1}</span>{status && !status.show ? feedbackBadge : row.count > 0 && <small>{message(t, 'quickMessages', { count: row.count })}</small>}
        </Button>
        {status && <small id={detailId} className="sc-wb-quick-announcement" role={status.error ? 'alert' : 'status'}>{feedback}{status.error && ` ${status.error}`}</small>}
      </div>;
    }}</FileList> : <p>{t('quickEmpty')}</p>}</div>}
  </section>;
}
