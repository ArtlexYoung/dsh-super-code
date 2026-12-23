import React, { useEffect, useRef, useState } from 'react';

export async function excerpts(workbench, items, signal, t) {
  const files = new Map();
  for (const item of items) {
    const lines = await workbench.searchContext({ ...item, quote: true }, signal);
    signal.throwIfAborted();
    if (!lines?.length) throw new Error('Changed');
    if (!files.has(item.file)) files.set(item.file, new Map());
    const group = files.get(item.file);
    for (const line of lines) {
      if (group.has(line.number) && group.get(line.number) !== line.text) throw new Error('Changed');
      group.set(line.number, line.text);
    }
  }
  const dirty = new Set(workbench.snapshot().unsaved?.map(row => row.path));
  const value = [...files].map(([path, lines]) => path + (dirty.has(path) ? ' (' + t('unsaved') + ')' : '') + '\n' +
    [...lines].sort(([a], [b]) => a - b).map(([n, line]) => '> ' + n + '  ' + line).join('\n')).join('\n\n');
  if (value.length > 20000) throw new Error('Too long');
  return value;
}

export function SearchExcerpts({ active, workbench, Button, t }) {
  const [items, setItems] = useState([]), [preview, setPreview] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const request = useRef();
  useEffect(() => () => request.current?.abort(), []);
  const picked = active && items.some(item => item.key === active.key);
  async function apply() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller; setBusy(true); setError(false);
    try {
      const current = await excerpts(workbench, items, controller.signal, t);
      if (!preview || current !== preview) { setPreview(current); return; }
      await workbench.browser.appendDraft(current);
      setItems([]); setPreview('');
    } catch { if (!controller.signal.aborted) { setError(true); setPreview(''); } }
    finally { request.current = null; setBusy(false); }
  }
  return <>
    <Button disabled={busy || !active || !picked && items.length >= 12} aria-pressed={!!picked} onClick={() => {
      setItems(picked ? items.filter(item => item.key !== active.key) : [...items, active]); setPreview(''); setError(false);
    }}>{t('quoteHits')} {items.length || ''}</Button>
    {!!items.length && <Button disabled={busy} onClick={apply}>{t(preview ? 'quoteAppend' : 'quoteReady')}</Button>}
    {preview && <><small>{preview.length} / 20000</small><pre className="sc-wb-excerpts">{preview}</pre></>}
    {error && <small role="alert">{t('quoteError')}</small>}
  </>;
}
