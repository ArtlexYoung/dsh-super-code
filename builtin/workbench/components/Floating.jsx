import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { centerRect, fitRect, moveRect, resizeRect } from '../editor/geometry.js';
import { defaults, keyOf, matchesShortcut } from '../editor/preferences.js';
import { useWindowMode } from '../windows/presentation.js';
import { useWindowLaunch, WindowLaunchButton, WindowLaunchNotice } from './WindowLaunch.jsx';
import { Icon } from './Icon.jsx';
import { usePointerDrag } from './usePointerDrag.js';
import { useContentMotion } from '../../ui/motion.js';

const Boundary = createContext(null), dialogs = new Set();
let sequence = 0;
const rank = entry => (entry.pinned ? 1000000 : 1000) + entry.order;
const topDialog = () => [...dialogs].sort((a, b) => rank(b) - rank(a))[0];

export function useDialogKeyboard(entry, active) {
  useEffect(() => {
    if (!active) return;
    const keydown = event => {
      if (topDialog() !== entry || event.defaultPrevented || !matchesShortcut(event, entry.shortcut)) return;
      event.preventDefault(); event.stopImmediatePropagation(); entry.close();
    };
    dialogs.add(entry); window.addEventListener('keydown', keydown);
    return () => { dialogs.delete(entry); window.removeEventListener('keydown', keydown); };
  }, [entry, active]);
}

export function FloatingBoundary({ children, preferences }) {
  const [element, setElement] = useState(null);
  const value = useMemo(() => ({ element, preferences }), [element, preferences]);
  return <Boundary.Provider value={value}><div className="sc-wb-window-layer" ref={setElement} />{children}</Boundary.Provider>;
}

export function Floating({ title, children, close, t, Button, anchor, className = '', initialSize, palette, openWindow, preferences, docked = false, toggleDock, quickInput = false }) {
  const boundary = useContext(Boundary), container = boundary?.element || document.body;
  const panel = useRef(null), drag = usePointerDrag(), minimizedFrom = useRef('normal');
  const detach = quickInput ? undefined : openWindow;
  const windowLaunch = useWindowLaunch();
  useWindowMode(detach ? () => windowLaunch.launch(detach) : undefined, (preferences || boundary?.preferences)?.windowMode);
  const viewport = () => container === document.body ? { width: window.innerWidth, height: window.innerHeight } : { width: container.clientWidth, height: container.clientHeight };
  const initialRect = () => {
    const centered = centerRect(viewport(), initialSize);
    const offset = container === document.body ? { left: 0, top: 0 } : container.getBoundingClientRect();
    return anchor ? fitRect({ ...centered, x: anchor.right - offset.left, y: anchor.top - offset.top - centered.height - 12 }, viewport()) : centered;
  };
  const [rect, setRect] = useState(initialRect);
  const [mode, setMode] = useState('normal'), [pinned, setPinned] = useState(false);
  const [order, setOrder] = useState(() => ++sequence), [entry] = useState(() => ({}));
  Object.assign(entry, { order, pinned, docked, close, shortcut: keyOf(preferences || boundary?.preferences || defaults(), 'close') });
  useDialogKeyboard(entry, !docked);
  useLayoutEffect(() => { if (!boundary || boundary.element) setRect(initialRect()); }, [container]);
  useEffect(() => {
    const resize = () => setRect(value => fitRect(value, viewport()));
    const outside = event => {
      // 工具栏负责自身入口的开关，避免 pointerdown 先关闭、click 又重新打开。
      if (container.closest('.sc-wb-main')?.contains(event.target.closest('[data-panel-toggle]'))) return;
      if (topDialog() === entry && !entry.pinned && !entry.docked && !panel.current?.contains(event.target) && !event.target.closest('[data-workbench-dialog],[role=listbox],.selection-action,.selection-mark')) entry.close();
    };
    const previous = document.activeElement;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(resize); observer.observe(container);
    window.addEventListener('resize', resize); document.addEventListener('pointerdown', outside);
    return () => {
      const restore = document.activeElement === document.body || panel.current?.contains(document.activeElement);
      observer.disconnect();
      window.removeEventListener('resize', resize); document.removeEventListener('pointerdown', outside);
      if (restore && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [container, entry]);
  const contentMotion = useContentMotion((!boundary || boundary.element) && !docked && mode !== 'minimized' ? mode : '');
  const shown = mode === 'maximized' ? { x: 0, y: 0, ...viewport() } : rect;
  function pointerDown(event) {
    const edge = event.target.closest('[data-resize]')?.dataset.resize;
    if (docked || event.button !== 0 || mode !== 'normal') return;
    if (!edge && (!event.target.closest('.sc-wb-dialog-heading') || event.target.closest('button'))) return;
    event.preventDefault();
    const { clientX, clientY, currentTarget: target } = event;
    let previous = rect;
    if (drag.start(event, (x, y) => {
      const delta = { x: x - clientX, y: y - clientY };
      const bounds = viewport();
      const next = edge ? resizeRect(rect, delta, edge, bounds) : moveRect(rect, delta, bounds);
      if (next.x === previous.x && next.y === previous.y && next.width === previous.width && next.height === previous.height) return;
      previous = next;
      setRect(next);
    }, () => { delete target.dataset.gesture; })) target.dataset.gesture = edge ? 'resize' : 'move';
  }
  if (boundary && !boundary.element) return null;
  return createPortal(<section ref={panel} role="dialog" tabIndex={-1} aria-label={title} data-workbench-dialog data-palette={palette}
    className={`sc-workbench sc-wb-dialog ${className}`} data-mode={docked ? 'docked' : mode} data-pinned={pinned} data-quick-input={quickInput || undefined}
    style={docked ? { zIndex: 1 } : { left: shown.x, top: quickInput ? 8 : shown.y, width: shown.width, height: quickInput ? undefined : mode === 'minimized' ? 42 : shown.height, zIndex: rank(entry) }}
    onPointerDownCapture={() => { const next = ++sequence; entry.order = next; setOrder(next); }}
    onPointerDown={quickInput ? undefined : pointerDown} {...drag.events}>
    <header className="sc-wb-dialog-heading" onDoubleClick={event => { if (!quickInput && !docked && !event.target.closest('button')) setMode(mode === 'maximized' ? 'normal' : 'maximized'); }}>
      <strong>{title}</strong><nav>
        <WindowLaunchButton feedback={windowLaunch} open={detach} Button={Button} t={t} />
        {toggleDock && <Button title={t(docked ? 'searchFloat' : 'searchDock')} aria-label={t(docked ? 'searchFloat' : 'searchDock')} aria-pressed={docked} onClick={toggleDock}><Icon name="splitRight" /></Button>}
        {!quickInput && !docked && <><Button title={t(pinned ? 'unpin' : 'pin')} aria-label={t(pinned ? 'unpin' : 'pin')} aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Icon name={pinned ? 'unpin' : 'pin'} /></Button>
        <Button title={t(mode === 'minimized' ? 'expand' : 'collapse')} onClick={() => {
          if (mode === 'minimized') setMode(minimizedFrom.current); else { minimizedFrom.current = mode; setMode('minimized'); }
        }} aria-label={t(mode === 'minimized' ? 'expand' : 'collapse')}><Icon name={mode === 'minimized' ? 'restore' : 'minimize'} /></Button>
        <Button title={t(mode === 'maximized' ? 'restore' : 'maximize')} aria-label={t(mode === 'maximized' ? 'restore' : 'maximize')} onClick={() => setMode(mode === 'maximized' ? 'normal' : 'maximized')}><Icon name={mode === 'maximized' ? 'restore' : 'maximize'} /></Button>
        </>}<Button className="sc-wb-window-close" title={t('close')} aria-label={t('close')} onClick={close}><Icon name="close" /></Button>
      </nav>
    </header>
    {mode !== 'minimized' && <WindowLaunchNotice feedback={windowLaunch} Button={Button} t={t} />}
    <div ref={contentMotion} className="sc-wb-dialog-body" hidden={!docked && mode === 'minimized'}>{children}</div>
    {!quickInput && !docked && mode === 'normal' && ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(edge => <div key={edge} data-resize={edge} className={`sc-wb-resize sc-wb-resize-${edge}`} aria-hidden />)}
  </section>, container);
}
