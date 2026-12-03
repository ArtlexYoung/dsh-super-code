import { workbenchTheme } from '../editor/themes.js';
import { useContentMotion } from '../../ui/motion.js';
import React, { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BrowserPanel } from '../browser/Browser.jsx';
import { useTabSwitcher } from './TabSwitcher.jsx';
import { Tabs } from './Tabs.jsx';
import { Icon } from './Icon.jsx';
import { FileIcon } from './FileIcon.jsx';
import { BreadcrumbPicker } from './BreadcrumbPicker.jsx';
import { message } from '../locales.js';
import { ScopePath } from './ScopePath.jsx';
import { LargeEditor } from './LargeEditor.jsx';
import { MarkdownPreview } from './MarkdownPreview.jsx';
import { EmptyWorkspace } from './WorkspaceRecovery.jsx';
import { groupRect } from '../editor/groups.js';
import { isSavingCurrentFile } from '../commands.js';

export async function openGroupTab(pane, item) {
  const workbench = pane.workbench;
  await pane.ready;
  await workbench.visit({ ...item.cursor, file: item.path, kind: item.kind, markdownMode: item.markdownMode });
  const { file, editorKind } = workbench.snapshot();
  if (file !== item.path || editorKind !== item.kind) return false;
  workbench.keepTab(item.path);
  return true;
}

export function EditorPane({ pane, rect, groups, active, hidden, drop, drag, split, Button, t, fileOnly, closeOnly, secondary, focus, toggleFocus, cwd, list, revealDirectory, initialPreview, revealConversation, editorViewTitle, closeEditorView, openEditorView, editorWindowPending, children }) {
  const workbench = pane.workbench;
  const snapshot = useSyncExternalStore(workbench.subscribe, workbench.snapshot);
  const currentTab = useRef(null);
  useLayoutEffect(() => {
    const { file, editorKind } = snapshot;
    const previous = currentTab.current;
    currentTab.current = { file, editorKind };
    if (previous && (file !== previous.file || editorKind !== previous.editorKind)) closeEditorView?.();
  }, [snapshot.file, snapshot.editorKind]);
  const switcher = useTabSwitcher(snapshot, workbench, active && !hidden && !children && !fileOnly && !closeOnly && !snapshot.closingFile && !snapshot.fileMenu, t);
  const editor = useRef(null), tooltips = useRef(null), opened = useRef(false);
  const [picker, setPicker] = useState(null), closePicker = useCallback(() => setPicker(null), []);
  const pickerSequence = useRef(0);
  const choosePicker = useCallback(target => setPicker({ ...target, key: ++pickerSequence.current }), []);
  useLayoutEffect(closePicker, [snapshot.file, hidden, closePicker]);
  const contentMotion = useContentMotion(!hidden && !children ? snapshot.file : '');
  const browser = snapshot.editorKind === 'browser';
  const markdown = snapshot.editorKind === 'markdown';
  const file = snapshot.file, parts = !browser && file?.split('/') || [], name = parts.pop();
  const isMarkdown = !snapshot.largeFile && /\.(md|markdown|mdown)$/i.test(name || '');
  const markdownMode = markdown ? 'preview' : snapshot.markdownMode ?? (pane.previews?.has(file) || initialPreview === file ? 'split' : 'edit');
  const showBoth = isMarkdown && markdownMode === 'split';
  const { fileMenu, panel, closingFile, assistant } = snapshot;

  useLayoutEffect(() => {
    const ready = workbench.attach(editor.current, tooltips.current);
    pane.ready = ready;
    const initial = pane.initial;
    if (!initial) void ready.catch(workbench.fail);
    else void ready.then(async () => {
      if (pane.ready !== ready) return;
      const success = initial.restore ? await initial.restore(workbench) : await openGroupTab(pane, initial.item);
      if (pane.ready !== ready) return;
      pane.initial = null;
      if (success) await initial.opened(pane);
      else if (!workbench.snapshot().file) groups.remove(pane);
    }).catch(error => {
      if (pane.ready !== ready) return;
      pane.initial = null; initial.fail(error);
      if (!initial.restore) groups.remove(pane);
    });
    return () => { pane.ready = null; if (!pane.closed) workbench.detach(); };
  }, [groups, pane, workbench]);
  useLayoutEffect(() => {
    if (snapshot.tabs.length) opened.current = true;
    else if (!hidden && !pane.initial && opened.current) groups.remove(pane);
  }, [groups, pane, hidden, snapshot.tabs.length]);
  useLayoutEffect(() => { workbench.view()?.requestMeasure(); }, [workbench, rect.width, rect.height, focus, showBoth]);

  const inlineScope = workbenchTheme(snapshot.preferences.palette).scope === 'top';
  const view = name && !markdown && !browser && workbench.view();
  const scope = view && <ScopePath view={view} file={file} workbench={workbench} inline={inlineScope} pick={choosePicker} Button={Button} t={t} />;
  const act = callback => () => { Promise.resolve().then(callback).catch(workbench.fail); };
  const preview = name && (markdown || showBoth) && <MarkdownPreview key={file} document={workbench.view()?.state.doc} file={file}
    cwd={cwd} workbench={workbench} list={list} revealDirectory={revealDirectory} t={t} />;
  return <section className="sc-wb-editor-group" data-editor-group={pane.id} data-group-active={active} style={groupRect(rect)} hidden={hidden}
    onKeyDownCapture={switcher.keydown} onFocusCapture={() => groups.activate(pane)} onPointerDownCapture={() => groups.activate(pane)}>
    {!closeOnly && <Tabs snapshot={snapshot} workbench={workbench} Button={Button} t={t} onlyFile={fileOnly} secondary={secondary} drag={drag} editorViewTitle={editorViewTitle} closeEditorView={children ? closeEditorView : undefined} openEditorView={openEditorView} editorWindowPending={editorWindowPending} />}
    {!children && !browser && Boolean(name) && <div className="sc-wb-path">
      <div className="sc-wb-path-row">
        <div className="sc-wb-path-location">
          {parts.length > 0 && <span className="sc-wb-path-folders" title={parts.join('/')}>{parts.map((part, index) => <React.Fragment key={index}><Button aria-haspopup="listbox" aria-label={message(t, 'browseSiblings', { name: part })} onClick={event => choosePicker({ file, anchor: event.currentTarget, directory: parts.slice(0, index).join('/') })}>{part}</Button><i className="sc-wb-path-separator" aria-hidden="true" /></React.Fragment>)}</span>}
          {name ? <><FileIcon path={name} /><Button className="sc-wb-path-name" title={file} aria-haspopup="listbox" aria-label={message(t, 'browseSiblings', { name })} onClick={event => choosePicker({ file, anchor: event.currentTarget, directory: parts.join('/') })}>{name}</Button></> : <span>{t('title')}</span>}
        </div>
        {inlineScope && scope}
        {/\.json$/i.test(name) && workbench.formatJson && <Button title={t('formatJson')} aria-label={t('formatJson')} aria-busy={snapshot.formattingJson === file} disabled={Boolean(snapshot.formattingJson) || snapshot.largeFile?.buffer.large.writable === false} onClick={act(() => workbench.formatJson())}><Icon name="edit" /><span>{t('formatJson')}</span></Button>}
        {isMarkdown && ['edit', 'split', 'preview'].map((mode, index) => {
          const label = ['markdownSource', 'markdownSplit', 'markdownPreview'][index];
          return <Button key={mode} className="sc-wb-markdown-mode" title={t(label)} aria-label={t(label)} aria-pressed={markdownMode === mode} onClick={act(() => workbench.visit({ file, markdownMode: mode, rememberMarkdownMode: true }))}>
            <Icon name={['edit', 'splitRight', 'reading'][index]} /><span>{t(label)}</span>
          </Button>;
        })}
        {name && (!markdown || isMarkdown) && toggleFocus && active && <Button className="sc-wb-reading-focus" title={t('readingFocus')} aria-label={t('readingFocus')} aria-pressed={focus}
          onClick={toggleFocus}><Icon name={focus ? 'focusReturn' : 'focus'} /><span>{t('readingFocus')}</span></Button>}
        {name && (!markdown || isMarkdown) && <Button className="sc-wb-reader-toggle" title={t('readerMode')} aria-label={t('readerMode')} aria-pressed={snapshot.preferences.readerMode}
          onClick={act(async () => {
            if (markdown) await workbench.visit({ file, markdownMode: 'edit', rememberMarkdownMode: true });
            const { preferences } = workbench.snapshot();
            workbench.settings({ ...preferences, readerMode: !preferences.readerMode });
          })}><Icon name="reader" /><span>{t('readerMode')}</span></Button>}
      </div>
    </div>
    }
    {!children && picker?.file === file && picker && <BreadcrumbPicker key={picker.key} target={picker} close={closePicker} list={list} workbench={workbench} Button={Button} t={t} />}
    <div ref={contentMotion} className="sc-wb-editor-area" hidden={!!children} data-markdown-split={showBoth}>
      <div ref={editor} className="sc-wb-editor" hidden={markdown || browser || Boolean(snapshot.largeFile)} />
      {snapshot.tabs.some(tab => tab.kind === 'browser') && <div className="sc-wb-browser-host" hidden={!browser || hidden}>
        <BrowserPanel api={workbench.browser} active={browser && !hidden && !children} resizing={active} Button={Button} t={t} revealConversation={revealConversation} />
      </div>}
      {snapshot.largeFile && <LargeEditor key={file} path={file} {...snapshot.largeFile} saving={isSavingCurrentFile(snapshot)} workbench={workbench} Button={Button} t={t} />}
      {preview}
      {snapshot.openingFile && <div aria-hidden="true" className="sc-wb-file-opening"><span className="sc-action-wait">
        <span>{message(t, 'openingFile', { file: snapshot.openingFile.split('/').at(-1) })}</span>
      </span></div>}
      {!file && <EmptyWorkspace workbench={workbench} snapshot={snapshot} Button={Button} t={t} />}
      {split && drag?.dragging && <div className="sc-wb-editor-drop-zones" aria-hidden="true">
        {['left', 'right', 'up', 'down'].map(direction => <i key={direction} data-direction={direction} />)}
        {drop?.direction && <div className="sc-wb-editor-drop-preview" data-direction={drop.direction} />}
        {drop?.type === 'move' && <div className="sc-wb-editor-drop-preview" />}
      </div>}
    </div>
    {children}
    {switcher.overlay}
    {!children && !inlineScope && scope}
    {createPortal(<div ref={tooltips} className="sc-workbench sc-wb-tooltips" data-palette={snapshot.preferences.palette} data-overlay-open={!active || Boolean(fileMenu || panel || closingFile || assistant?.visible)} />, document.body)}
  </section>;
}
