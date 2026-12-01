import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorText, message } from '../locales.js';
import { FileList } from '../git/FileList.jsx';
import { Icon } from './Icon.jsx';

export function BreadcrumbPicker({ target, list, workbench, close, Button, t }) {
  const popup = useRef(null), input = useRef(null), id = useId();
  const [directory, setDirectory] = useState(target.directory), [result, setResult] = useState(null);
  const [query, setQuery] = useState(''), [chosen, setChosen] = useState(0);
  const [retry, setRetry] = useState(0), [readError, setReadError] = useState('');
  const action = useRef(null), [opening, setOpening] = useState(null), [openError, setOpenError] = useState('');
  useLayoutEffect(() => {
    const node = popup.current, anchor = target.anchor;
    const place = () => {
      const box = anchor.getBoundingClientRect(), bounds = node.getBoundingClientRect();
      node.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - bounds.width - 4))}px`;
      node.style.top = `${Math.max(4, box.bottom + bounds.height < window.innerHeight ? box.bottom : box.top - bounds.height)}px`;
    };
    node.showPopover(); place(); input.current.focus();
    const toggled = event => { if (event.newState === 'closed') close(); };
    node.addEventListener('toggle', toggled); window.addEventListener('resize', place);
    return () => { action.current?.controller.abort(); action.current = null; node.removeEventListener('toggle', toggled); window.removeEventListener('resize', place); };
  }, [target, close]);
  useEffect(() => {
    if (directory === undefined) return;
    const abort = new AbortController();
    void list(directory, abort.signal).then(value => { if (!abort.signal.aborted) setResult(value); })
      .catch(failure => { if (!abort.signal.aborted) setReadError(errorText(failure, t)); });
    return () => abort.abort();
  }, [directory, list, retry, t]);
  const ready = Boolean(target.symbols || result);
  const rows = useMemo(() => {
    const entries = target.symbols || result?.entries || [];
    return entries.filter(entry => entry.name.toLowerCase().includes(query.trim().toLowerCase())).map(entry => ({ ...entry, key: entry.path ?? String(entry.offset) }));
  }, [target, result, query]);
  const index = Math.min(chosen, rows.length - 1), active = rows[index];
  function enterDirectory(path) {
    action.current?.controller.abort(); action.current = null; setOpening(null); setOpenError('');
    setDirectory(path); setResult(null); setReadError(''); setQuery(''); setChosen(0); input.current.focus();
  }
  async function open(item) {
    if (!item) return;
    if (item.type === 'directory') { enterDirectory(item.path); return; }
    if (action.current?.item.key === item.key) return;
    action.current?.controller.abort();
    const request = { item, controller: new AbortController() };
    action.current = request; setOpening(item); setOpenError('');
    try {
      const opened = await workbench.visit(target.symbols ? item : { file: item.path }, false, { reportError: false, signal: request.controller.signal });
      if (action.current !== request || !opened) return;
      close(); workbench.view()?.focus();
    } catch (failure) {
      if (action.current === request) setOpenError(errorText(failure, t));
    } finally {
      if (action.current === request) { action.current = null; setOpening(null); }
    }
  }
  function keydown(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter' && event.target !== input.current) return;
    const actions = { ArrowDown: () => setChosen(Math.max(0, Math.min(rows.length - 1, index + 1))), ArrowUp: () => setChosen(Math.max(0, index - 1)), Enter: () => void open(active), Escape: () => { close(); target.anchor.focus(); } };
    if (actions[event.key]) { event.preventDefault(); event.stopPropagation(); actions[event.key](); }
  }
  return <section ref={popup} popover="auto" className="sc-wb-crumb-picker" aria-label={t('breadcrumbChoose')} data-workbench-dialog onKeyDown={keydown}>
    <header>{directory && <Button title={t('parentDirectory')} aria-label={t('parentDirectory')} onClick={() => enterDirectory(directory.split('/').slice(0,-1).join('/'))}><Icon name="up" /></Button>}<strong>{target.symbols ? t('siblingSymbols') : directory || t('files')}</strong></header>
    <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={active ? `${id}-${index}` : undefined} aria-label={t('breadcrumbFilter')} value={query} onChange={event => { setQuery(event.target.value); setChosen(0); }} />
    {readError && <div className="sc-wb-crumb-error"><small role="alert">{readError}</small>
      <Button onClick={() => { setReadError(''); setRetry(value => value + 1); input.current.focus(); }}>{t('navigationRetry')}</Button></div>}
    {openError && <small role="alert">{openError}</small>}
    {opening && <small className="sc-action-wait" role="status">{message(t, target.symbols ? 'openingSymbol' : 'openingFile', { file: opening.name })}</small>}
    {!opening && !readError && !rows.length && <small role="status" className={ready ? undefined : 'sc-action-wait'}>{t(ready ? 'noResults' : 'loading')}</small>}
    <div id={id} role="listbox" aria-label={t('breadcrumbChoose')}><FileList items={rows} rowHeight={30} focusKey={active?.key}>{(item, index) => <Button id={`${id}-${index}`} role="option" tabIndex={-1} aria-selected={item === active} aria-disabled={opening?.key === item.key || undefined} title={item.path || item.name} onClick={() => void open(item)}>
      <Icon name={item.type === 'directory' ? 'folder' : item.kind || 'files'} /><span>{item.name}</span>{target.symbols && <small>{item.line + 1}</small>}
    </Button>}</FileList></div>{result?.truncated && <small>{t('fileSearchLimit')}</small>}
  </section>;
}
