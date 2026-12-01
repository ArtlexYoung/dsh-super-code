import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileIcon } from './FileIcon.jsx';
import { Icon } from './Icon.jsx';
import { Floating, useDialogKeyboard } from './Floating.jsx';
import { keyOf } from '../editor/preferences.js';
import { errorText, message } from '../locales.js';
import { tabDirectories } from '../tabs.js';

export function CloseFile({ path, workbench, snapshot, Button, t, inline }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const close = () => { if (!busy) workbench.cancelCloseFile(); };
  const dialog = useRef({ order: -1 });
  Object.assign(dialog.current, { shortcut: keyOf(snapshot.preferences, 'close'), close });
  useDialogKeyboard(dialog.current, inline);
  const confirm = mode => async () => {
    setBusy(true); setError('');
    try { await workbench.closeFile(path, mode); }
    catch (failure) { setError(errorText(failure, t)); }
    finally { setBusy(false); }
  };
  const content = <>
    <p>{message(t, 'tabCloseQuestion', { path })}</p>
    {error && <p role="alert">{error}</p>}
    {snapshot.saveConflict === path && <Button disabled={busy} onClick={() => { workbench.cancelCloseFile(); workbench.panel({ kind: 'saveConflict', path }); }}>{t('saveConflict')}</Button>}
    <footer><Button disabled={busy} onClick={close}>{t('fileCancel')}</Button>
      <Button disabled={busy} onClick={confirm('keep')}>{t('tabKeepAndClose')}</Button>
      <Button className="sc-wb-primary" disabled={busy} onClick={confirm('save')}>{t(busy ? 'working' : 'tabSaveAndClose')}</Button></footer>
  </>;
  return inline ? <div className="sc-wb-close-file sc-wb-inline-confirm" role="dialog" aria-label={t('closeFile')} data-workbench-dialog>{content}</div> : <Floating title={t('closeFile')} close={close} t={t} Button={Button} palette={snapshot.preferences.palette}
    openWindow={workbench.openWindow ? () => workbench.openWindow({ kind: 'closeFile' }) : undefined}
    className="sc-wb-close-file" initialSize={{ width: 530, height: 240 }}>{content}</Floating>;
}

export function Tabs({ snapshot, workbench, Button, t, onlyFile = false, secondary = false, drag, editorViewTitle, closeEditorView, openEditorView, editorWindowPending }) {
  const container = useRef(null), gesture = useRef(null), suppressClick = useRef(false), [drop, setDrop] = useState(null);
  const [overflow, setOverflow] = useState(false);
  const directories = useMemo(() => tabDirectories(snapshot.tabs), [snapshot.tabs]);
  useLayoutEffect(() => () => {
    if (gesture.current?.frame != null) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
  }, []);
  useLayoutEffect(() => {
    const nav = container.current;
    const reveal = () => {
      const active = nav.querySelector('[data-active=true]'); if (!active) return;
      const bounds = nav.getBoundingClientRect(), tab = active.getBoundingClientRect();
      if (tab.left < bounds.left || tab.width > nav.clientWidth) nav.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) nav.scrollLeft += tab.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal); observer.observe(nav);
    return () => observer.disconnect();
  }, [snapshot.file, snapshot.editorKind, snapshot.tabs.length, Boolean(closeEditorView)]);
  useLayoutEffect(() => {
    const nav = container.current;
    const measure = () => setOverflow(nav.scrollWidth > nav.parentElement.clientWidth + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(nav.parentElement);
    for (const tab of nav.children) observer.observe(tab);
    measure();
    const wheel = event => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const before = nav.scrollLeft;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? nav.clientWidth : 1;
      nav.scrollLeft += event.deltaY * unit;
      if (nav.scrollLeft !== before) event.preventDefault();
    };
    nav.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); nav.removeEventListener('wheel', wheel); };
  }, [snapshot.tabs, closeEditorView]);
  const isActive = item => !closeEditorView && snapshot.file === item.path && (snapshot.editorKind || 'file') === item.kind;
  const act = callback => () => { Promise.resolve().then(callback).catch(workbench.fail); };
  const close = item => { void workbench.closeFile(item.path, 'check', item.kind).catch(workbench.fail); };
  const reset = event => {
    const start = gesture.current;
    if (start?.pointer !== event.pointerId) return;
    if (start.frame !== null) cancelAnimationFrame(start.frame);
    gesture.current = null;
    if (start.moved) drag?.end();
    if (event.type === 'pointercancel') suppressClick.current = false;
    setDrop(null);
  };
  const targetAt = (nav, clientX, hit) => {
    const target = hit?.closest('[data-file-tab]');
    if (!target || !nav.contains(target)) return null;
    const item = snapshot.tabs.find(item => item.id === target.dataset.tabId), source = snapshot.tabs.find(item => item.id === gesture.current?.id);
    if (!item || !source || item.pinned !== source.pinned) return null;
    const { left, width } = target.getBoundingClientRect();
    return { id: item.id, after: clientX > left + width / 2 };
  };
  return <>
    <div className="sc-wb-tab-row">
    <nav ref={container} className="sc-wb-tabs" aria-label={t('files')} onClickCapture={event => {
      if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
    }} onPointerDown={event => {
      if (gesture.current?.target.isConnected) return;
      suppressClick.current = false;
      if (event.button === 1) { event.preventDefault(); return; }
      if (event.button !== 0 || event.target.closest('.sc-wb-tab-close')) return;
      const tab = event.target.closest('[data-file-tab]'); if (!tab) return;
      const target = event.target.closest('button') || tab;
      // 从按下起捕获，快速移出标签栏也能收到后续移动；按钮仍保留正常点击。
      target.setPointerCapture(event.pointerId);
      gesture.current = { path: tab.dataset.fileTab, id: tab.dataset.tabId, kind: tab.dataset.kind, x: event.clientX, y: event.clientY, target, moved: false, pointer: event.pointerId, frame: null };
    }} onPointerMove={event => {
      const start = gesture.current; if (!start || start.pointer !== event.pointerId) return;
      if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
      start.moved = true; suppressClick.current = true; event.preventDefault();
      start.point = { clientX: event.clientX, clientY: event.clientY };
      if (start.frame !== null) return;
      const nav = event.currentTarget;
      start.frame = requestAnimationFrame(() => {
        if (gesture.current !== start) return;
        start.frame = null;
        const { clientX, clientY } = start.point;
        const hit = nav.ownerDocument.elementFromPoint(clientX, clientY);
        const local = nav.contains(hit);
        const next = targetAt(nav, clientX, hit);
        setDrop(previous => previous?.id === next?.id && previous?.after === next?.after ? previous : next);
        drag?.moved(local ? { type: 'tabs' } : drag.targetAt(start.point, hit));
        if (!local) return;
        const { left, right } = nav.getBoundingClientRect();
        if (clientX < left + 24) nav.scrollBy(-24, 0);
        if (clientX > right - 24) nav.scrollBy(24, 0);
      });
    }} onPointerUp={event => {
      const start = gesture.current;
      if (start?.pointer !== event.pointerId) return;
      if (start?.moved) {
        const hit = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        const target = targetAt(event.currentTarget, event.clientX, hit);
        if (target) workbench.moveTab(start.id, target.id, target.after);
        else if (!event.currentTarget.contains(hit) && drag) drag.drop(drag.targetAt(event, hit), start);
      }
      reset(event);
    }} onPointerCancel={reset} onLostPointerCapture={reset}>
      {snapshot.tabs.filter(item => !onlyFile || item.path === snapshot.file).map(item => <div key={item.id} data-file-tab={item.path} data-tab-id={item.id} data-kind={item.kind} data-active={isActive(item)}
        data-preview={item.preview} data-drop={drop?.id === item.id ? drop.after ? 'after' : 'before' : undefined} className="sc-wb-tab"
        onDoubleClick={() => workbench.keepTab(item.path)}
        onContextMenu={event => { event.preventDefault(); workbench.menu({ path: item.path, kind: item.kind, type: item.kind === 'browser' ? 'browser' : 'file', source: 'tab', x: event.clientX, y: event.clientY }); }}
        onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(item); } }}>
        <Button aria-current={isActive(item) ? 'page' : undefined} aria-busy={snapshot.openingFile === item.path || undefined} title={item.kind === 'browser' ? t('browserTitle') : item.kind === 'markdown' ? `${item.path} · ${t('markdownPreview')}` : item.path} onClick={act(() => { closeEditorView?.(); return workbench.visit({ file: item.path, kind: item.kind, useOpenBuffer: true }); })}>
          <>{snapshot.openingFile === item.path ? <span className="sc-wb-tab-loading sc-action-wait" aria-hidden="true" /> : item.kind === 'browser' ? <Icon name="browser" /> : <FileIcon path={item.path} />}</><span className="sc-wb-tab-name">{item.kind === 'browser' ? t('browserTitle') : item.path.split('/').at(-1)}</span>{directories.has(item.path) && <small className="sc-wb-tab-directory">{directories.get(item.path)}</small>}{item.kind === 'markdown' && <small>{t('markdownPreview')}</small>}{item.pinned && <span aria-label={t('filePinned')}><FileIcon pinned /></span>}{item.dirty && <i aria-label={t('unsaved')}>•</i>}
        </Button>
        <Button className="sc-wb-tab-close" title={t('closeTab')} aria-label={message(t, 'tabCloseLabel', { path: item.kind === 'browser' ? t('browserTitle') : item.path })} onClick={event => { event.stopPropagation(); close(item); }}><Icon name="close" /></Button>
      </div>)}
      {closeEditorView && <div className="sc-wb-tab sc-wb-tool-tab" data-active="true">
        <span aria-current="page" className="sc-wb-tab-name">{editorViewTitle}</span>
        {openEditorView && <Button className="sc-wb-tab-window" title={t(editorWindowPending ? 'windowLaunching' : 'windowOpen')} aria-label={t('windowOpen')} aria-busy={editorWindowPending || undefined} aria-disabled={editorWindowPending || undefined} onClick={openEditorView}><Icon name="window" /></Button>}
        <Button className="sc-wb-tab-close" title={t('closeTab')} aria-label={message(t, 'tabCloseLabel', { path: editorViewTitle })} onClick={closeEditorView}><Icon name="close" /></Button>
      </div>}
    </nav>
    {overflow && <label className="sc-wb-tab-picker" title={t('switchOpenTab')}>
      <Icon name="chevron" />
      <select aria-label={t('switchOpenTab')} value={snapshot.tabs.find(isActive)?.id || ''} onChange={event => {
        const item = snapshot.tabs.find(tab => tab.id === event.target.value);
        if (item) { closeEditorView?.(); void workbench.visit({ file: item.path, kind: item.kind, useOpenBuffer: true }).catch(workbench.fail); }
      }}>
        <option hidden disabled value="">{editorViewTitle || t('switchOpenTab')}</option>
        {snapshot.tabs.filter(item => !onlyFile || item.path === snapshot.file).map(item => <option key={item.id} value={item.id}>
          {item.kind === 'browser' ? t('browserTitle') : item.path}{item.kind === 'markdown' && ` · ${t('markdownPreview')}`}{item.dirty && ' •'}
        </option>)}
      </select>
    </label>}
    </div>
    {snapshot.closingFile && <CloseFile key={snapshot.closingFile} path={snapshot.closingFile} workbench={workbench} snapshot={snapshot} Button={Button} t={t} inline={secondary} />}
  </>;
}
