import React, { useEffect, useRef, useState } from 'react';
import { errorText, message } from '../locales.js';

export function GoToLine({ workbench, panel, Button, t }) {
  const { cursor, largeFile } = workbench.snapshot();
  const request = useRef(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);
  const [text, setText] = useState(() => String((cursor?.line ?? 0) + 1));
  const view = workbench.view(), doc = view?.state.doc;
  const match = /^([1-9]\d*)(?::([1-9]\d*))?$/.exec(text.trim());
  const line = Number(match?.[1]), column = Number(match?.[2] || 1);
  const maxColumn = doc && line <= doc.lines ? doc.line(line).length + 1 : 0;
  const valid = Boolean(match && Number.isSafeInteger(line) && (largeFile ? !match[2] : column <= maxColumn));
  const hint = largeFile ? t('largeLineHint') : message(t, maxColumn && column > maxColumn ? 'columnRange' : 'lineRange', { count: maxColumn && column > maxColumn ? maxColumn : doc?.lines || 0 });
  return <form className="sc-wb-line-form" onSubmit={async event => {
    event.preventDefault();
    if (!valid || request.current) return;
    const pending = new AbortController(); request.current = pending;
    setBusy(true); setError('');
    try {
      if (largeFile) await workbench.locateLargeLine(panel.path, line, pending.signal);
      else await workbench.visit({ file: panel.path, line: line - 1, character: column - 1 });
      if (!pending.signal.aborted && workbench.snapshot().panel?.id === panel.id) workbench.panel(null);
    } catch (failure) { if (!pending.signal.aborted) setError(errorText(failure, t)); }
    finally { request.current = null; if (!pending.signal.aborted) setBusy(false); }
  }}>
    <label>{t(largeFile ? 'largeLineInput' : 'lineInput')}<input autoFocus value={text} aria-invalid={!valid} onFocus={event => event.target.select()} disabled={busy} onChange={event => { setText(event.target.value); setError(''); }} /></label>
    <small role={error ? 'alert' : undefined}>{error || hint}</small>
    <Button type="submit" disabled={!valid || busy} aria-busy={busy}>{t(busy ? 'loading' : 'jump')}</Button>
  </form>;
}
