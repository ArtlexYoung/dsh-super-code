import React, { useEffect, useState } from 'react';
import { searchMatches } from '../../../src/workbench/search-query.ts';
import { GitDiff } from '../git/Diff.jsx';
import { errorText, message } from '../locales.js';

export function ReplacementPreview({ review, preview, workbench, palette, Button, t }) {
  const row = preview.rows.find(item => item.path === preview.active);
  if (!row) return <div className="sc-wb-replace-empty">{t('replaceChooseFile')}</div>;
  return <ReplacementDiff review={review} key={`${preview.id}:${row.path}`} row={row} query={preview.query} workbench={workbench} palette={palette} Button={Button} t={t} />;
}

function ReplacementDiff({ review, row, query, workbench, palette, Button, t }) {
  const [opened, setOpened] = useState(false);
  const [result, setResult] = useState(null), [attempt, setAttempt] = useState(0);
  // The preview ID and path key change when this file needs a new snapshot.
  useEffect(() => {
    const abort = new AbortController();
    void workbench.previewReplacement(row, query, abort.signal)
      .then(diff => { if (!abort.signal.aborted) setResult({ diff, selection: row.skippedMatches }); })
      .catch(error => { if (!abort.signal.aborted) setResult({ error }); });
    return () => abort.abort();
  }, [workbench, attempt, row.skippedMatches]);
  if (!result) return <div className="sc-wb-replace-empty" role="status"><span className="sc-action-wait sc-wb-diff-wait"><span title={row.path}>{message(t, 'replacePreviewReading', { path: row.path })}</span></span></div>;
  if (result.error) {
    const changed = /WORKBENCH_CONFLICT|FS_STALE_VERSION/.test(result.error.message);
    return <div className="sc-wb-replace-empty"><div role="alert">{errorText(result.error, t)}{changed && <small>{t('replaceRecheckHint')}</small>}</div>
      {!changed && <Button type="button" onClick={() => { setResult(null); setAttempt(value => value + 1); }}>{t('retryOperation')}</Button>}</div>;
  }
  const excluded = new Set(row.skippedMatches);
  return <section className="sc-replacement-detail">
    {row.count > 1 && <details onToggle={event => setOpened(event.currentTarget.open)}><summary>{t('pickReplacements')} · {row.count - excluded.size}/{row.count}</summary>
      {opened && <MatchChoices row={row} query={query} source={result.diff.before} review={review} excluded={excluded} />}
    </details>}
    {result.selection === row.skippedMatches ? <GitDiff diff={result.diff} palette={palette} Button={Button} t={t} /> : <small role="status">{t('loading')}</small>}
  </section>;
}

function MatchChoices({ source, row, query, review, excluded }) {
  const [page, setPage] = useState(0);
  const items = [];
  let index = 0;
  for (const match of searchMatches(source, query)) {
    if (index >= page * 50) items.push({ index, text: source.slice(Math.max(0, match.index - 22), match.index + Math.min(match[0].length, 80) + 22) });
    if (++index >= (page + 1) * 50) break;
  }
  return <div>{items.map(({ index, text }) => <label key={index}><input type="checkbox" disabled={review.busy}
    checked={!excluded.has(index)} onChange={event => review.chooseMatch(row.path, index, event.target.checked)} />{index + 1} · {text}</label>)}
    {page > 0 && <button type="button" onClick={() => setPage(page - 1)}>←</button>}
    {row.count > (page + 1) * 50 && <button type="button" onClick={() => setPage(page + 1)}>→</button>}</div>;
}
