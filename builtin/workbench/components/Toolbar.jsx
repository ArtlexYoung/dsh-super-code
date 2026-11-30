import { panelPlacement } from '../presentation.js';
import { workbenchTheme } from '../editor/themes.js';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { keyOf, keyLabel } from '../editor/preferences.js';
import { toolbarActions } from '../toolbar.js';
import { Icon } from './Icon.jsx';
import { workbenchCommands } from '../commands.js';

const WHEEL_LINE_PIXELS = 16;
const TOOLBAR_REVEAL_EDGE = 6;
const TOOLBAR_COLLAPSE_BUFFER = 16;
const PANEL_ACTIONS = { project: 'search', projectReplace: 'projectReplace', git: 'git', settings: 'settings', drafts: 'drafts' };

export function Toolbar({ workbench, snapshot, current, secondLevel, autoHide, Button, t, toggleFocus }) {
  const scroll = useRef(null), [edges, setEdges] = useState({ overflow: false, start: true, end: true });
  const toolbarId = useId(), toolbar = useRef(null), toolbarArea = useRef(null);
  const [pinned, setPinned] = useState(false), [hovered, setHovered] = useState(false), [keyboardFocus, setKeyboardFocus] = useState(false);
  const { toolbarHoverDelay } = snapshot.preferences;
  const expanded = !autoHide || pinned || hovered || keyboardFocus;
  useLayoutEffect(() => { toolbar.current.inert = !expanded; }, [expanded]);
  useLayoutEffect(() => {
    if (!autoHide || pinned) return;
    const area = toolbarArea.current, owner = area.ownerDocument.defaultView;
    let timer, measurementFrame, bounds;
    const cancel = () => { owner.clearTimeout(timer); timer = undefined; };
    const schedule = next => {
      if (next === hovered) { cancel(); return; }
      if (timer === undefined) timer = owner.setTimeout(() => setHovered(next), toolbarHoverDelay);
    };
    const move = event => {
      if (event.pointerType !== 'mouse') return;
      if (!bounds) {
        const { left, right, top } = area.getBoundingClientRect();
        const bottom = expanded ? toolbar.current.getBoundingClientRect().bottom + TOOLBAR_COLLAPSE_BUFFER : top + TOOLBAR_REVEAL_EDGE;
        bounds = { left, right, top, bottom };
        measurementFrame = owner.requestAnimationFrame(() => { bounds = undefined; measurementFrame = undefined; });
      }
      schedule(event.clientX >= bounds.left && event.clientX < bounds.right && event.clientY >= bounds.top && event.clientY < bounds.bottom);
    };
    const leave = event => {
      if (event.pointerType === 'mouse' && (!expanded || !event.relatedTarget)) schedule(false);
    };
    // Track the collapse buffer without covering any part of the editor.
    const target = expanded ? owner : area;
    const exitEvent = expanded ? 'pointerout' : 'pointerleave';
    target.addEventListener('pointermove', move, { capture: true, passive: true });
    if (!expanded) area.addEventListener('pointerenter', move);
    target.addEventListener(exitEvent, leave);
    const leaveWindow = () => schedule(false);
    owner.addEventListener('blur', leaveWindow);
    return () => {
      cancel();
      if (measurementFrame !== undefined) owner.cancelAnimationFrame(measurementFrame);
      target.removeEventListener('pointermove', move, true);
      area.removeEventListener('pointerenter', move);
      target.removeEventListener(exitEvent, leave);
      owner.removeEventListener('blur', leaveWindow);
    };
  }, [autoHide, pinned, hovered, expanded, toolbarHoverDelay]);
  useLayoutEffect(() => {
    const element = scroll.current;
    const measure = () => setEdges({ overflow: element.scrollWidth > element.clientWidth + 1, start: element.scrollLeft <= 1, end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 1 });
    const observer = new ResizeObserver(measure);
    const wheel = event => {
      if (event.ctrlKey || element.scrollWidth <= element.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const unit = event.deltaMode === 1 ? WHEEL_LINE_PIXELS : event.deltaMode === 2 ? element.clientWidth : 1;
      const next = Math.max(0, Math.min(element.scrollWidth - element.clientWidth, element.scrollLeft + delta * unit));
      if (next === element.scrollLeft) return;
      event.preventDefault(); event.stopPropagation(); element.scrollLeft = next;
    };
    observer.observe(element); observer.observe(element.firstElementChild);
    element.addEventListener('scroll', measure, { passive: true }); measure();
    element.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); element.removeEventListener('scroll', measure); element.removeEventListener('wheel', wheel); };
  }, []);
  const commands = workbenchCommands(workbench, snapshot, t, toggleFocus, current);
  const shift = direction => scroll.current.scrollBy({ left: direction * Math.max(160, scroll.current.clientWidth * .7), behavior: 'smooth' });
  const theme = workbenchTheme(snapshot.preferences.palette);
  const panelControls = Object.fromEntries(Object.entries(PANEL_ACTIONS).map(([id, kind]) => [id, {
    'aria-expanded': snapshot.panel?.kind === kind,
    'aria-haspopup': panelPlacement(theme, { kind }, { secondLevel }) === 'dialog' ? 'dialog' : undefined,
    'data-panel-toggle': kind,
  }]));
  const renderAction = item => {
    const command = commands[item.id], label = item.id === 'window' && workbench.external ? 'windowReturn' : item.label;
    const shortcut = item.shortcut && keyOf(snapshot.preferences, item.shortcut);
    const hint = [t(item.title || label), shortcut && keyLabel(shortcut, t('space'))].filter(Boolean).join(' · ');
    return <Button key={item.id} data-toolbar-action={item.id} data-emphasis={item.id === 'save' && Boolean(current?.dirty)} {...panelControls[item.id]} aria-label={hint} title={hint} disabled={command.disabled}
      onClick={() => {
        if (PANEL_ACTIONS[item.id] && snapshot.panel?.kind === PANEL_ACTIONS[item.id]) {
          if (!snapshot.panel.busy) workbench.panel(null);
          return;
        }
        void Promise.resolve().then(command.run).catch(workbench.fail);
      }}>
      {item.icon && <Icon name={item.icon} />}<span className="sc-wb-toolbar-label">{t(label)}</span>{snapshot.preferences.showToolbarShortcuts && item.shortcut && <kbd>{keyLabel(keyOf(snapshot.preferences, item.shortcut), t('space'))}</kbd>}
    </Button>;
  };
  const content = <header ref={toolbar} id={toolbarId} className="sc-wb-toolbar" aria-hidden={expanded ? undefined : true}
    onFocus={autoHide ? event => setKeyboardFocus(event.target.matches(':focus-visible')) : undefined}
    onBlur={autoHide ? event => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false); } : undefined}>
    <Button className="sc-wb-toolbar-arrow" title={t('toolbarScrollLeft')} hidden={!edges.overflow} disabled={edges.start} onClick={() => shift(-1)}><Icon name="scrollLeft" /></Button>
    <div ref={scroll} className="sc-wb-toolbar-scroll" role="toolbar" aria-label={t('toolbar')} tabIndex={0}>
      <div className="sc-wb-toolbar-content">{snapshot.preferences.toolbar.filter(item => item.visible).map(({ id }) => renderAction(toolbarActions.find(item => item.id === id)))}</div>
    </div>
    <Button className="sc-wb-toolbar-arrow" title={t('toolbarScrollRight')} hidden={!edges.overflow} disabled={edges.end} onClick={() => shift(1)}><Icon name="scrollRight" /></Button>
    <nav className="sc-wb-nav sc-wb-toolbar-fixed" aria-label={t('toolbarFixed')}>
      {toolbarActions.filter(item => item.fixed).map(renderAction)}
    </nav>
  </header>;
  if (!autoHide) return content;
  const toggleLabel = t(pinned ? 'toolbarUnpin' : 'toolbarExpand');
  return <div ref={toolbarArea} className="sc-wb-toolbar-area" data-expanded={expanded} data-pinned={pinned}
    style={{ '--wb-toolbar-reveal-edge': `${TOOLBAR_REVEAL_EDGE}px` }}>
    <Button className="sc-wb-toolbar-toggle" aria-expanded={expanded} aria-controls={toolbarId} title={toggleLabel} aria-label={toggleLabel}
      onClick={() => { setPinned(!pinned); setHovered(false); setKeyboardFocus(false); }}>
      <Icon name="chevron" />
    </Button>
    <div className="sc-wb-toolbar-reveal">
      <div className="sc-wb-toolbar-clip">{content}</div>
    </div>
  </div>;
}
