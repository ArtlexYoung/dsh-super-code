import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { matchesShortcut } from '../editor/preferences.js';
import { openTabTarget } from '../tabs.js';
import { FileIcon } from './FileIcon.jsx';
import { Icon } from './Icon.jsx';

export function useTabSwitcher(snapshot, workbench, enabled, t) {
  const recent = useRef([]), origin = useRef(null), list = useRef(null);
  const [session, setSession] = useState(null);
  const id = useId();
  const active = snapshot.tabs.find(tab => tab.path === snapshot.file && tab.kind === snapshot.editorKind)?.id;
  useLayoutEffect(() => {
    if (active) recent.current = [active, ...recent.current.filter(id => id !== active && snapshot.tabs.some(tab => tab.id === id))];
  }, [active]);
  useLayoutEffect(() => {
    if (!session) return;
    const box = list.current, win = box.ownerDocument.defaultView;
    box.focus({ preventScroll: true });
    box.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
    const cancel = () => setSession(null);
    win.addEventListener('blur', cancel);
    return () => win.removeEventListener('blur', cancel);
  }, [session]);
  useLayoutEffect(() => { setSession(null); }, [active, enabled]);
  const finish = item => {
    setSession(null);
    origin.current?.focus({ preventScroll: true });
    if (item && workbench.snapshot().tabs.some(tab => tab.id === item.id)) void workbench.visit(openTabTarget(item)).catch(workbench.fail);
  };
  function keydown(event) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || !enabled) return;
    if (session && ['Escape', 'Enter'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); finish(event.key === 'Enter' ? session.items[session.index] : null); return;
    }
    if (!event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== 'Tab' && !(session && ['ArrowDown', 'ArrowUp'].includes(event.key))) return;
    if (!session && (snapshot.tabs.length < 2 || event.target.closest('input,textarea,select,[data-workbench-dialog],.cm-panels') || Object.values(snapshot.preferences.shortcuts).some(key => matchesShortcut(event, key)))) return;
    event.preventDefault(); event.stopPropagation();
    if (!session) origin.current = event.target;
    const order = new Map(recent.current.map((id, index) => [id, index]));
    const items = session?.items || [...snapshot.tabs].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    const step = event.shiftKey || event.key === 'ArrowUp' ? -1 : 1;
    setSession({ items, index: ((session?.index ?? 0) + step + items.length) % items.length });
  }
  const overlay = session && <div ref={list} className="sc-wb-tab-switcher" role="listbox" tabIndex={-1} aria-label={t('switchOpenTab')} aria-activedescendant={`${id}-${session.index}`}
    onBlur={() => setSession(null)} onKeyUp={event => { if (event.key === 'Control') { event.stopPropagation(); finish(session.items[session.index]); } }}>
    {session.items.map((item, index) => <div key={item.id} role="option" id={`${id}-${index}`} aria-selected={index === session.index} onMouseDown={event => event.preventDefault()} onClick={() => finish(item)}>
      {item.kind === 'browser' ? <Icon name="browser" /> : <FileIcon path={item.path} />}
      <span>{item.kind === 'browser' ? t('browserTitle') : item.path.split('/').at(-1)}{item.kind === 'markdown' && ` · ${t('markdownPreview')}`}</span>
      <small>{item.path.includes('/') && item.kind !== 'browser' ? item.path.slice(0, item.path.lastIndexOf('/')) : ''}</small>
    </div>)}
  </div>;
  return { keydown, overlay };
}
