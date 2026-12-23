import React, { useEffect, useState } from 'react';

export function Bookmarks({ workbench, t, Button, query }) {
  const [open, setOpen] = useState(false), [rows, setRows] = useState([]), [label, setLabel] = useState('');
  const [revision, setRevision] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [store] = useState(() => workbench.bookmarkStore());
  const current = open && workbench.currentBookmark();
  useEffect(() => {
    if (!open || !store) return;
    let active = true;
    setRevision(null); setError('');
    store.read().then(value => {
      if (active) { setRows(value?.data || []); setRevision(value?.revision || 0); }
    }).catch(() => { if (active) setError(t('WORKBENCH_STUDY_STORAGE')); });
    return () => { active = false; };
  }, [open, store]);
  async function save(next) {
    setBusy(true); setError('');
    try {
      setRevision(await store.save(JSON.stringify(next), revision)); setRows(next); setLabel('');
    } catch { setError(t('WORKBENCH_STUDY_CHANGED')); }
    finally { setBusy(false); }
  }
  async function visit(item) {
    const panel = workbench.snapshot().panel;
    try {
      const target = await workbench.resolveBookmark(item);
      if (panel === workbench.snapshot().panel && await workbench.visit(target)) workbench.panel(null);
    } catch { setError(t('bookmarkMoved')); }
  }
  if (!store) return null;
  return <details className="sc-bookmarks" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('bookmarks')}</summary>
    {open && <><input value={label} maxLength={100} aria-label={t('bookmarkNote')} placeholder={t('bookmarkNote')} onChange={event => setLabel(event.target.value)} />
      <Button disabled={busy || !current || revision === null || rows.length >= 100} onClick={() => save([...rows, { ...current, label: label.trim() }])}>{t('bookmarkHere')}</Button>
      {error && <p role="alert">{error}</p>}
      {rows.filter(item => (item.label + ' ' + item.file).toLowerCase().includes(query.trim().toLowerCase())).map((item, i) => <div key={i}>
        <Button onClick={() => visit(item)}>{item.file}:{item.line + 1} · {item.label || item.quote.slice(0, 40)}</Button>
        <Button disabled={busy || revision === null} onClick={() => save(rows.filter(row => row !== item))}>{t('remove')}</Button>
      </div>)}</>}
  </details>;
}
