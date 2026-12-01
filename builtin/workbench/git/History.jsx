import React, { useEffect, useRef, useState } from 'react';
import { GitDiff } from './Diff.jsx';
import { FileList } from './FileList.jsx';
import { errorText } from '../locales.js';

export function CodeHistory({ workbench, panel, Button, palette, t }) {
  const [history, setHistory] = useState(null), [diff, setDiff] = useState(null), [selected, setSelected] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const active = useRef(null), version = useRef(null), actions = useRef(null);
  const busy = feedback?.kind === 'loading';

  function stop() {
    const request = active.current;
    if (!request) return;
    active.current = null;
    setFeedback({ kind: 'stopped' });
    request.abort();
  }
  async function run(entry) {
    active.current?.abort();
    const abort = new AbortController(); active.current = abort; setFeedback({ kind: 'loading' }); setDiff(null); setSelected(entry);
    if (!entry) { setHistory(null); version.current = null; }
    try {
      let result;
      if (entry) {
        const { oid, parent, before, after } = entry;
        result = await workbench.git({ action: 'lineHistoryDiff', entry: { oid, parent, before, after }, version: version.current }, abort.signal);
      } else {
        const current = await workbench.git({ action: 'status' }, abort.signal);
        abort.signal.throwIfAborted();
        if (!current.state.exists) throw new Error('WORKBENCH_GIT_MISSING');
        version.current = current.state.version;
        result = await workbench.git({ action: 'lineHistory', target: panel.target, text: panel.text, version: version.current }, abort.signal);
      }
      if (active.current !== abort) return;
      if (result.kind === 'lineHistory') setHistory(result.history);
      if (result.kind === 'diff') setDiff(result.diff);
      const action = actions.current?.querySelector('[data-history-request]');
      if (action && action.ownerDocument.activeElement === action) {
        actions.current.querySelector('[data-history-refresh]')?.focus({ preventScroll: true });
      }
      setFeedback(null);
    } catch (failure) {
      if (active.current === abort) setFeedback({ kind: 'error', message: errorText(failure, t) });
    } finally { if (active.current === abort) active.current = null; }
  }
  useEffect(() => {
    void run(null);
    return () => {
      const request = active.current;
      active.current = null;
      request?.abort();
    };
  }, [workbench, panel.id]);
  const rows = history?.entries.map((entry, index) => ({ key: index, entry })) || [];
  const requestLabel = t(busy ? 'stop' : 'historyRetry');
  return <div className="sc-wb-git sc-wb-code-history" aria-label={t('codeHistory')}>
    <header className="sc-wb-git-toolbar"><div><strong>{panel.target.path}</strong><code>{panel.target.start}–{panel.target.end}</code>{history && <small>{rows.length} {t('historyChanges')}</small>}</div><div ref={actions}>
      {feedback && <Button data-history-request title={requestLabel} onClick={busy ? stop : () => { void run(selected); }}>{requestLabel}</Button>}
      <Button data-history-refresh title={t('refresh')} onClick={() => { void run(null); }}>{t('refresh')}</Button>
    </div></header>
    {feedback && <div className={`sc-wb-git-notice ${feedback.kind === 'error' ? 'sc-wb-error' : ''}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
      {busy ? <span className="sc-action-wait">{t(selected ? 'loading' : 'historyLoading')}</span> : feedback.message || t('historyCancelled')}
    </div>}
    {history?.uncommitted && <p className="sc-wb-git-notice">{t('historyUncommitted')}</p>}
    {!!history?.warnings.length && <div className="sc-wb-git-notice" role="status">{t('historyIncomplete')} {history.warnings.map(value => t(`historyWarning_${value}`)).join(' ')}</div>}
    <div className="sc-wb-git-split" aria-busy={busy}>{history && <aside className="sc-wb-git-files"><FileList items={rows} rowHeight={76} className="sc-wb-code-history-list">{({ entry }) =>
      <Button title={entry.message} aria-pressed={selected === entry} onClick={() => { void run(entry); }}>
        <span><code>{entry.oid.slice(0, 8)}</code> <strong>{entry.message.split('\n')[0]}</strong></span>
        <small>{entry.author} · {new Date(entry.timestamp * 1000).toLocaleString()}</small>
        <small>{entry.before ? `${entry.before.path}:${entry.before.start}–${entry.before.end}` : t('historyCreated')} · {entry.after.start}–{entry.after.end}{entry.parent && ` · ${entry.parent.slice(0, 8)}`}</small>
      </Button>}</FileList>{!rows.length && <p className="sc-wb-git-source-hint">{t('historyEmpty')}</p>}</aside>}
      {!!rows.length && (!feedback || busy) && <GitDiff diff={diff} loading={busy && !!selected} emptyLabel={t('historyChooseEntry')} palette={palette} t={t} Button={Button}
        labels={selected ? [selected.before ? `${selected.before.path} · ${selected.parent?.slice(0, 8)}` : t('historyCreated'), `${selected.after.path} · ${selected.oid.slice(0, 8)}`] : undefined} />}
    </div>
    <footer className="sc-wb-git-source-hint">{t('historyScope')}</footer>
  </div>;
}
