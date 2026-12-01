import React, { useEffect, useState } from 'react';
import { GitDiff } from '../git/Diff.jsx';
import { errorText, message } from '../locales.js';

export function ReplacementPreview({ preview, workbench, palette, Button, t }) {
  const row = preview.rows.find(item => item.path === preview.active);
  if (!row) return <div className="sc-wb-replace-empty">{t('replaceChooseFile')}</div>;
  return <ReplacementDiff key={`${preview.id}:${row.path}`} row={row} query={preview.query} workbench={workbench} palette={palette} Button={Button} t={t} />;
}

function ReplacementDiff({ row, query, workbench, palette, Button, t }) {
  const [result, setResult] = useState(null), [attempt, setAttempt] = useState(0);
  // The preview ID and path key change when this file needs a new snapshot.
  useEffect(() => {
    const abort = new AbortController();
    void workbench.previewReplacement(row, query, abort.signal)
      .then(diff => { if (!abort.signal.aborted) setResult({ diff }); })
      .catch(error => { if (!abort.signal.aborted) setResult({ error }); });
    return () => abort.abort();
  }, [workbench, attempt]);
  if (!result) return <div className="sc-wb-replace-empty" role="status"><span className="sc-action-wait sc-wb-diff-wait"><span title={row.path}>{message(t, 'replacePreviewReading', { path: row.path })}</span></span></div>;
  if (result.error) {
    const changed = /WORKBENCH_CONFLICT|FS_STALE_VERSION/.test(result.error.message);
    return <div className="sc-wb-replace-empty"><div role="alert">{errorText(result.error, t)}{changed && <small>{t('replaceRecheckHint')}</small>}</div>
      {!changed && <Button type="button" onClick={() => { setResult(null); setAttempt(value => value + 1); }}>{t('retryOperation')}</Button>}</div>;
  }
  return <GitDiff diff={result.diff} palette={palette} Button={Button} t={t} />;
}
