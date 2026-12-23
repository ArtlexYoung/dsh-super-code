import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { message } from '../locales.js';
import { uniqueId } from '../id.js';
import { Icon } from './Icon.jsx';
import { tabsToClose } from '../tabs.js';

const menuIcons = { callRelations: 'definition', savedVersions: 'history', revealFile: 'locate', closeFile: 'close', closeOtherTabs: 'close', closeRightTabs: 'close', closeSavedTabs: 'close', reopenTab: 'back', splitRight: 'splitRight', splitDown: 'splitDown', tabWindow: 'window', fileNew: 'newFile', fileNewDirectory: 'folder', fileCopy: 'copy', filePaste: 'paste', fileRename: 'edit', fileMove: 'folder', filePin: 'pin', fileUnpin: 'unpin', fileCompare: 'diff', openAsGbk: 'files', fileRelativePath: 'link', fileAbsolutePath: 'link', fileTrash: 'trash' };

function Menu({ target, entries, close, palette, Button, t }) {
  const menu = useRef(null), [position, setPosition] = useState({ left: target.x, top: target.y });
  useLayoutEffect(() => {
    const node = menu.current, previous = document.activeElement, rect = node.getBoundingClientRect();
    const scale = rect.width / node.offsetWidth, maxHeight = window.innerHeight - 16;
    setPosition({ left: Math.max(8, Math.min(target.x, window.innerWidth - rect.width - 8)) / scale,
      top: Math.max(8, Math.min(target.y, window.innerHeight - Math.min(rect.height, maxHeight) - 8)) / scale, maxHeight: maxHeight / scale });
    node.querySelector('[role=menuitem]:not(:disabled)')?.focus();
    return () => { if (previous?.isConnected && node.contains(document.activeElement)) previous.focus({ preventScroll: true }); };
  }, [target]);
  useEffect(() => {
    const outside = event => { if (!menu.current.contains(event.target)) close(); };
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); } };
    window.addEventListener('pointerdown', outside, true); window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', escape, true); };
  }, [close]);
  return createPortal(<div ref={menu} role="menu" aria-label={t('fileMenu')} className="sc-workbench sc-wb-file-menu" data-palette={palette} style={position}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onKeyDown={event => {
      event.stopPropagation();
      const items = [...menu.current.querySelectorAll('[role=menuitem]:not(:disabled)')], at = items.indexOf(document.activeElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      } else if (event.key === 'Tab') close();
    }}>{entries.map(entry => <Button key={entry.id} role="menuitem" disabled={entry.disabled} className={entry.id === 'fileTrash' ? 'sc-wb-danger' : ''}
      data-action={entry.id} onClick={entry.run}><Icon name={menuIcons[entry.id]} /><span>{t(entry.id)}</span></Button>)}</div>, document.body);
}

export function FileAction({ dialog, workbench, Button, t }) {
  const { name, error, busy } = dialog;
  const update = patch => { if (workbench.snapshot().panel?.id === dialog.id) workbench.panel({ ...workbench.snapshot().panel, ...patch }); };
  const close = () => { if (!busy) workbench.panel(null); };
  const naming = !['trash', 'copyPath'].includes(dialog.action);
  return <form onSubmit={event => { event.preventDefault(); void workbench.submitFileAction().catch(workbench.fail); }}>
    <FileActionInput dialog={dialog} update={update} t={t} />
    {['move', 'rename'].includes(dialog.action) && workbench.importPreview && /\.[mc]?[jt]sx?$/.test(dialog.path) && !!name &&
      <MoveReferences key={name} dialog={dialog} workbench={workbench} Button={Button} t={t} />}
    {error && <p role="alert">{error}</p>}
    <footer><Button type="button" disabled={busy} onClick={close}>{t('fileCancel')}</Button>
      {dialog.action !== 'copyPath' && <Button type="submit" className="sc-wb-primary" disabled={busy || naming && !name.trim()}>{busy ? <span role="status" className="sc-action-wait">{t(`fileActionWorking_${dialog.action}`)}</span> : t(naming ? 'fileConfirm' : 'fileTrash')}</Button>}</footer>
  </form>;
}

function FileActionInput({ dialog, update, t }) {
  if (dialog.action === 'copyPath') return <input aria-label={t('fileCopyPath')} value={dialog.path} readOnly autoFocus onFocus={event => event.target.select()} />;
  if (dialog.action === 'trash') return <p>{message(t, 'fileTrashConfirm', { path: dialog.path })}</p>;
  const moving = ['rename', 'move'].includes(dialog.action), label = t(dialog.action === 'move' ? 'fileDestination' : 'fileName');
  return <><small>{moving ? dialog.path : dialog.parent || '.'}</small><label>{label}<input aria-label={label} value={dialog.name} disabled={dialog.busy} autoFocus
    onFocus={event => event.target.select()} onChange={event => update({ name: event.target.value })} /></label>{moving && <small>{t('fileMoveHint')}</small>}</>;
}

export function FileActions({ snapshot, workbench, Button, t, splitTab, detachTab, revealFile, pathCopyStatus }) {
  const copyRequest = useRef(0);
  useLayoutEffect(() => () => { copyRequest.current++; }, [workbench]);
  const target = snapshot.fileMenu, palette = snapshot.preferences.palette;
  if (!target) return null;
  const closeMenu = () => workbench.menu(null);
  const showDialog = (action, values) => workbench.panel({ kind: 'fileAction', id: uniqueId(), action, name: '', error: '', busy: false,
    title: t(({ createFile: 'fileNew', createDirectory: 'fileNewDirectory', copy: 'filePaste', rename: 'fileRename', move: 'fileMove', trash: 'fileTrash', copyPath: 'fileCopyPath' })[action]), ...values });
  function show(action) {
    const parent = target.type === 'directory' ? target.path : target.path.split('/').slice(0, -1).join('/');
    const source = snapshot.fileClipboard;
    const names = { copy: source?.path.split('/').at(-1), rename: target.path.split('/').at(-1), move: target.path };
    showDialog(action, { parent, path: target.path, source, name: names[action] || '' }); closeMenu();
  }
  async function copyPath(absolute) {
    const request = ++copyRequest.current, panel = workbench.snapshot().panel;
    closeMenu();
    pathCopyStatus?.('filePathCopying');
    let path;
    try {
      path = absolute ? (await workbench.fileOperation({ action: 'absolutePath', path: target.path })).path : target.path || '.';
      if (request !== copyRequest.current) return;
      await navigator.clipboard.writeText(path);
      if (request === copyRequest.current) pathCopyStatus?.('filePathCopied');
    } catch (error) {
      if (request !== copyRequest.current) return;
      pathCopyStatus?.('');
      if (!path) throw error;
      if (workbench.snapshot().panel?.id === panel?.id) showDialog('copyPath', { path, error: t('fileClipboardManual') });
      else pathCopyStatus?.('filePathCopyRetry');
    }
  }
  const act = callback => () => { Promise.resolve().then(callback).catch(workbench.fail); };
  const pinned = snapshot.tabs.some(tab => tab.path === target.path && tab.kind === (target.kind || 'file') && tab.pinned);
  const pin = { id: pinned ? 'fileUnpin' : 'filePin', disabled: !['file', 'browser'].includes(target.type), run: act(async () => { closeMenu(); await workbench.pinFile(target.path, target.kind); }) };
  const entries = [
    ...(target.source === 'tab' && target.type === 'file' && revealFile ? [{ id: 'revealFile', disabled: snapshot.panel?.busy, run: () => { closeMenu(); revealFile(target.path); } }] : []),
    ...(target.source === 'tab' ? [
      { id: 'closeFile', run: act(async () => { closeMenu(); await workbench.closeFile(target.path, 'check', target.kind); }) },
      ...[['closeOtherTabs', 'others'], ['closeRightTabs', 'right'], ['closeSavedTabs', 'saved']].map(([id, mode]) => ({
        id, disabled: !tabsToClose(snapshot.tabs, mode, target.path, target.kind).length,
        run: act(async () => { closeMenu(); await workbench.closeTabs(mode, target.path, target.kind); }),
      })),
      { id: 'reopenTab', disabled: !snapshot.canReopenTab, run: act(async () => { closeMenu(); await workbench.reopenTab(); }) },
    ] : []),
    ...(target.source === 'tab' && splitTab ? [
      { id: 'splitRight', run: () => { closeMenu(); splitTab(target, 'right'); } },
      { id: 'splitDown', run: () => { closeMenu(); splitTab(target, 'down'); } },
    ] : []),
    ...(target.source === 'tab' && detachTab ? [{ id: 'tabWindow', run: () => { closeMenu(); detachTab(target); } }] : []),
    pin,
    ...(target.path === snapshot.file && target.type === 'file' && workbench.currentSymbol && /\.[mc]?[jt]sx?$/.test(target.path) ? [
      { id: 'callRelations', run: act(async () => { closeMenu(); const focus = await workbench.currentSymbol();
        workbench.panel({ kind: 'callRelations', id: uniqueId(), title: t('callRelations'), focus });
      }) }] : []),
    ...(target.type === 'file' && workbench.savedVersions?.() ? [{ id: 'savedVersions', run: () => {
      closeMenu(); workbench.panel({ kind: 'savedVersions', id: uniqueId(), title: t('savedVersions'), path: target.path });
    } }] : []),
    ...(target.kind === 'browser' ? [] : fileEntries({ target, snapshot, workbench, closeMenu, show, copyPath, act, t })),
  ];
  return <Menu target={target} entries={entries} close={closeMenu} palette={palette} Button={Button} t={t} />;
}

function fileEntries({ target, snapshot, workbench, closeMenu, show, copyPath, act, t }) {
  return [
    ...(target.type === 'directory' && workbench.formatFileProperties ? [{ id: 'directoryFormat', run: () => { closeMenu(); workbench.panel({ kind: 'directoryFormat', path: target.path, title: t('directoryFormat') }); } }] : []),
    { id: 'fileNew', run: () => show('createFile') }, { id: 'fileNewDirectory', run: () => show('createDirectory') },
    { id: 'fileCopy', disabled: !target.path, run: () => { workbench.copyFile(target); closeMenu(); } },
    { id: 'filePaste', disabled: !snapshot.fileClipboard, run: () => show('copy') },
    { id: 'fileRename', disabled: target.type !== 'file', run: () => show('rename') },
    { id: 'fileMove', disabled: target.type !== 'file', run: () => show('move') },
    ...(target.type === 'file' && workbench.openAsGbk ? [{ id: 'openAsGbk', run: act(() => { closeMenu(); return workbench.openAsGbk(target.path); }) }] : []),
    { id: 'fileCompare', disabled: target.type !== 'file', run: () => { workbench.panel({ kind: 'fileCompare', path: target.path, title: t('fileCompare') }); closeMenu(); } },
    { id: 'fileRelativePath', run: act(() => copyPath(false)) }, { id: 'fileAbsolutePath', run: act(() => copyPath(true)) },
    { id: 'fileTrash', disabled: !target.path, run: () => show('trash') }
  ];
}

function MoveReferences({ dialog, workbench, Button, t }) {
  const [rows, setRows] = useState(), request = useRef();
  useEffect(() => () => request.current?.abort(), []);
  async function preview() {
    const abort = new AbortController(); request.current?.abort(); request.current = abort;
    const path = dialog.action === 'rename' && dialog.parent ? dialog.parent + '/' + dialog.name : dialog.name;
    try {
      const result = await workbench.importPreview(dialog.path, path, abort.signal);
      if (!abort.signal.aborted) setRows(result);
    } catch { if (!abort.signal.aborted) setRows(false); }
  }
  return <div><Button type="button" onClick={preview}>{t('importPreview')}</Button>
    {rows && <small>{t('importHint')} · {rows.length}</small>}
    {rows === false && <small role="alert">{t('projectSearchFailed')}</small>}
    {rows && <pre className="sc-wb-excerpts">{rows.map(row => row.file + ' · ' + row.original + ' → ' + row.next).join('\n')}</pre>}</div>;
}
