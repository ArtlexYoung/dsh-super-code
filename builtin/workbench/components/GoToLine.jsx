import React, { useState } from 'react';
import { message } from '../locales.js';

export function GoToLine({ workbench, panel, Button, t }) {
  const cursor = workbench.snapshot().cursor;
  const [text, setText] = useState(() => String((cursor?.line ?? 0) + 1));
  const view = workbench.view(), doc = view?.state.doc;
  const match = /^([1-9]\d*)(?::([1-9]\d*))?$/.exec(text.trim());
  const line = Number(match?.[1]), column = Number(match?.[2] || 1);
  const maxColumn = doc && line <= doc.lines ? doc.line(line).length + 1 : 0;
  const valid = Boolean(match && column <= maxColumn);
  const hint = message(t, maxColumn && column > maxColumn ? 'columnRange' : 'lineRange', { count: maxColumn && column > maxColumn ? maxColumn : doc?.lines || 0 });
  return <form className="sc-wb-line-form" onSubmit={async event => {
    event.preventDefault();
    if (!valid) return;
    try {
      await workbench.visit({ file: panel.path, line: line - 1, character: column - 1 });
      if (workbench.snapshot().panel?.id === panel.id) workbench.panel(null);
    } catch (error) { workbench.fail(error); }
  }}>
    <label>{t('lineInput')}<input autoFocus value={text} aria-invalid={!valid} onFocus={event => event.target.select()} onChange={event => setText(event.target.value)} /></label>
    <small>{hint}</small>
    <Button type="submit" disabled={!valid}>{t('jump')}</Button>
  </form>;
}
