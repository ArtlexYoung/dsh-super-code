import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { matchFiles } from '../file-search.js';
import { FileList } from '../git/FileList.jsx';
import { GitDiff } from '../git/Diff.jsx';
import { errorText, message } from '../locales.js';
import { usePanelState } from './panel-state.js';
import { uniqueId } from '../id.js';

export function FileCompare({ panel, workbench, Button, t, palette }) {
  const files = workbench.files, consumer = useId();
  const catalog = useSyncExternalStore(files.subscribe, files.snapshot);
  const [target, setTarget] = usePanelState(workbench, 'compareTarget', '');
  const [savedDiff, setDiff] = usePanelState(workbench, 'compareDiff', null);
  const [read, setRead] = usePanelState(workbench, 'compareRead', null);
  const diff = savedDiff?.target === target && savedDiff.path === panel.path ? savedDiff : null;
  const [error, setError] = useState(null), [pending, setPending] = useState(null), request = useRef(null);
  const [selection, setSelection] = useState(null);
  const busy = pending?.id === read && pending?.path === target;
  const failure = error?.id === read ? error.text : '';
  const filter = selection?.id === read ? selection.query : target;
  const query = useDeferredValue(filter);
  const rows = useMemo(() => (query.trim() ? matchFiles(catalog.files, query) : catalog.files).filter(path => path !== panel.path).map(path => ({ key: path, path })), [catalog.files, query, panel.path]);
  useEffect(() => { files.activate(true, consumer); return () => files.activate(false, consumer); }, [files, consumer]);
  useEffect(() => () => request.current?.abort.abort(), [panel.id, panel.path]);
  useEffect(() => {
    if (request.current && request.current.id !== read) request.current.abort.abort();
  }, [read]);
  async function compare(path = target) {
    if (!path || path === panel.path || (busy && path === target)) return;
    request.current?.abort.abort();
    const abort = new AbortController(), id = uniqueId();
    const current = () => {
      const active = workbench.snapshot().panel;
      return active?.id === panel.id && active.path === panel.path && active.state?.compareRead === id;
    };
    request.current = { id, abort };
    setPending({ id, path }); setError(null); setSelection({ id, query: filter });
    setTarget(path); setRead(id); setDiff(null);
    try {
      const result = await workbench.compareFiles(panel.path, path, abort.signal);
      if (!abort.signal.aborted && current()) setDiff({ ...result, target: path });
    } catch (failure) { if (!abort.signal.aborted && current()) setError({ id, text: errorText(failure, t) }); }
    finally {
      if (request.current?.id === id) { request.current = null; setPending(null); }
    }
  }
  return <div className="sc-wb-file-compare">
    <form className="sc-wb-compare-picker" onSubmit={event => { event.preventDefault(); void compare(); }}>
      <span title={panel.path}>{panel.path}</span><span aria-hidden>⇄</span>
      <input aria-label={t('fileCompareTarget')} placeholder={t('fileCompareTarget')} value={target} autoFocus onChange={event => { request.current?.abort.abort(); setRead(null); setPending(null); setError(null); setSelection(null); setTarget(event.target.value); setDiff(null); }} />
      <Button type="submit" disabled={busy || !target || target === panel.path}>{t(busy ? 'working' : 'fileCompare')}</Button>
    </form>
    {failure && <p role="alert">{failure}</p>}
    {catalog.error && <p role="alert">{errorText(catalog.error, t)}{' '}<Button onClick={files.reset}>{t('fileSearchRetry')}</Button></p>}
    {diff ? <GitDiff diff={diff} labels={[panel.path, diff.target]} palette={palette} t={t} Button={Button} /> : <>
      <p className="sc-wb-setting-note" role="status">{busy ? <span className="sc-action-wait sc-wb-diff-wait"><span title={target}>{message(t, 'fileCompareReading', { path: target })}</span></span> : t(catalog.searching ? 'loading' : 'fileCompareHint')}</p>
      {catalog.truncated && <small>{t('fileSearchLimit')}</small>}
      {!catalog.searching && !catalog.error && !catalog.truncated && !rows.length && <p>{t('noResults')}</p>}
      <FileList items={rows} rowHeight={30} className="sc-wb-compare-files">{({ path }) => <Button title={path} disabled={busy && target === path} onClick={() => { void compare(path); }}>{path}</Button>}</FileList>
    </>}
  </div>;
}
