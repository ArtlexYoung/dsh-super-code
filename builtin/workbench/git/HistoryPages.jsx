import React, { useEffect, useRef, useState } from 'react';
import { errorText } from '../locales.js';

export function HistoryPages({ state, workbench, Button, t, commit, command, busy }) {
  const [filter, setFilter] = useState(''), [file, setFile] = useState('');
  const [result, setResult] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const active = useRef(null);
  const rows = result?.rows || state.history;
  useEffect(() => () => active.current?.abort(), [state.version]);
  async function scan(offset) {
    active.current?.abort();
    const abort = new AbortController(); active.current = abort; setLoading(true); setError('');
    try {
      const collected = offset ? rows.slice() : [];
      for (;;) {
        const page = await workbench.git({ action: 'historyPage', offset, version: state.version, filter, ...(file ? { file } : {}) }, abort.signal);
        if (abort.signal.aborted) return;
        collected.push(...page.rows.map(row => ({ ...row, offset: page.offset })));
        offset += 30;
        setResult({ rows: collected.slice(), offset, more: page.more });
        if (!page.more || page.rows.length || !filter && !file) break;
      }
    } catch (failure) { if (!abort.signal.aborted) setError(errorText(failure, t)); }
    finally { if (active.current === abort) setLoading(false); }
  }
  function clear() { active.current?.abort(); setResult(null); setError(''); }
  return <div className="sc-wb-git-history">
    <form className="sc-history-search" onSubmit={event => { event.preventDefault(); void scan(0); }}>
      <input aria-label={t('historyFilter')} placeholder={t('historyFilter')} value={filter} maxLength={200} onChange={event => { clear(); setFilter(event.target.value); }} />
      <input aria-label={t('historyPath')} placeholder={t('historyPath')} value={file} onChange={event => { clear(); setFile(event.target.value); }} />
      <Button type="submit" disabled={loading}>{t('search')}</Button>
      {loading && <Button type="button" onClick={() => active.current?.abort()}>{t('stop')}</Button>}
    </form>
    {error && <small role="alert">{error}</small>}
    {rows.map(item => <Button key={item.oid} title={item.message} aria-pressed={!commit?.base && commit?.oid === item.oid} disabled={busy}
      onClick={command({ action: 'commitFiles', oid: item.oid, ...(item.offset ? { offset: item.offset } : {}) })}>
      <code>{item.oid.slice(0, 8)}</code><span><strong>{item.message.split('\n')[0]}</strong><small>{item.author} · {new Date(item.timestamp * 1000).toLocaleString()}</small></span></Button>)}
    {!rows.length && !loading && <p>{t(result ? 'noResults' : 'gitNoHistory')}</p>}
    {(result?.more ?? state.history.length === 30) && <Button disabled={loading} onClick={() => scan(result?.offset ?? (file || filter ? 0 : 30))}>{t('historyMore')}</Button>}
  </div>;
}
