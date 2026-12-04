import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { resizeSidebar, sidebarMinimum } from '../layout.js';
import { FileChanges } from '../git/Changes.jsx';
import { QuickConversations } from './QuickConversations.jsx';
import { Icon } from './Icon.jsx';
import { message } from '../locales.js';
import { usePointerDrag } from './usePointerDrag.js';
import { adaptSidebarConversation } from './conversation-layout.js';
import { ConversationTypography } from './ConversationTypography.jsx';

export const rightPanels = [
  { key: 'conversation', label: 'conversation', icon: 'conversation' },
  { key: 'quick', label: 'quickConversations', icon: 'quick' },
  { key: 'changes', label: 'changesTitle', icon: 'changes' },
  { key: 'learning', label: 'readingTitle', icon: 'reading' },
];

export function Sidebar({ workbench, Button, Select, t, layout, persistLayout, conversation, learning, open, toggle, expandedPane, expand, items, hidden, id, tools = rightPanels }) {
  const root = useRef(null), drag = usePointerDrag();
  const conversationPane = useRef(null);
  const [historyTarget, setHistoryTarget] = useState(null);
  const settingsOpen = useSyncExternalStore(layout.subscribe, () => layout.snapshot().conversationSettingsOpen === true);
  const settingsId = `${id}-conversation-settings`;
  const settingsLabel = t('conversationTextSettings');
  const hasConversation = tools.some(panel => panel.key === 'conversation');
  useLayoutEffect(() => {
    if (hasConversation) return adaptSidebarConversation(conversationPane.current, layout);
  }, [hasConversation, layout]);
  const sizes = useSyncExternalStore(layout.subscribe, () => layout.snapshot().right);
  const keys = tools.map(panel => panel.key), active = keys.filter(key => open[key]);
  const labels = Object.fromEntries(tools.map(panel => [panel.key, t(panel.label)]));
  const geometry = (first, second) => ({
    before: root.current.querySelector(`[data-pane="${first}"]`).getBoundingClientRect().height,
    after: root.current.querySelector(`[data-pane="${second}"]`).getBoundingClientRect().height,
  });
  return <aside ref={root} className="sc-wb-right" hidden={hidden} style={{ '--wb-pane-min-height': `${sidebarMinimum}px` }}>{keys.map(key => {
    const next = !expandedPane && open[key] ? active[active.indexOf(key) + 1] : null;
    const enlarged = expandedPane === key;
    const enlargeLabel = message(t, enlarged ? 'restoreToolArea' : 'expandToolArea', { name: labels[key] });
    const collapse = <Button className="sc-wb-section" aria-expanded={open[key]} aria-controls={`${id}-${key}-content`} title={labels[key]}
      onClick={() => toggle(key)}><Icon name="chevron" /><strong>{labels[key]}</strong></Button>;
    const expandButton = active.length > 1 && <Button className="sc-wb-pane-expand" aria-pressed={enlarged} title={enlargeLabel} aria-label={enlargeLabel} onClick={() => expand(enlarged ? null : key)}><Icon name={enlarged ? 'restore' : 'maximize'} /></Button>;
    return <React.Fragment key={key}><section id={`${id}-${key}`} className="sc-wb-right-pane" data-pane={key} data-open={open[key]} hidden={!open[key] || Boolean(expandedPane && !enlarged)}
      style={{ flex: `${sizes[key]} 1 0px` }}>
      {key === 'quick' ? <QuickConversations items={items} workbench={workbench} Button={Button} t={t} open={open.quick} toggle={() => toggle(key)} />
        : key === 'changes' ? <FileChanges workbench={workbench} Button={Button} Select={Select} t={t} expanded={open.changes} toggle={() => toggle(key)} />
        : <>{key === 'conversation' ? <div className="sc-wb-conversation-heading">{collapse}
          <div ref={setHistoryTarget} className="sc-wb-conversation-history" />{expandButton}
          <Button className="sc-wb-conversation-settings" title={settingsLabel} aria-label={settingsLabel} aria-expanded={settingsOpen}
            aria-controls={settingsOpen ? settingsId : undefined} onClick={() => {
              layout.change({ conversationSettingsOpen: !layout.snapshot().conversationSettingsOpen }); persistLayout();
            }}><Icon name="settings" /></Button>
        </div> : collapse}
          {key === 'conversation' && open[key] && settingsOpen && <ConversationTypography id={settingsId} layout={layout} persist={persistLayout} t={t} />}
          <div id={`${id}-${key}-content`} hidden={!open[key]} ref={key === 'conversation' ? conversationPane : undefined}
            className={key === 'conversation' ? 'sc-wb-right-content sc-wb-conversation-pane' : 'sc-wb-right-content'}>{key === 'conversation' ? conversation(historyTarget) : learning}</div></>}
      {key !== 'conversation' && expandButton}
    </section>{open[key] && next && <div className="sc-wb-splitter sc-wb-splitter-rows" role="separator" tabIndex={0}
      aria-orientation="horizontal" aria-label={`${t('resizeSections')} · ${labels[key]}`}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * sizes[key] / (sizes[key] + sizes[next]))}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const position = event.clientY, pair = geometry(key, next);
        const target = event.currentTarget;
        let previous = sizes;
        if (drag.start(event, (_, y) => {
          const right = resizeSidebar(sizes, key, next, { ...pair, delta: y - position });
          if (right[key] === previous[key] && right[next] === previous[next]) return;
          previous = right;
          layout.change({ right });
        }, () => { delete target.dataset.dragging; persistLayout(); })) target.dataset.dragging = '';
      }} {...drag.events}
      onKeyDown={event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const pair = geometry(key, next);
        const right = resizeSidebar(sizes, key, next, { ...pair, delta: event.key === 'Home' ? -pair.before : event.key === 'End' ? pair.after : event.key === 'ArrowUp' ? -10 : 10 });
        layout.change({ right });
        persistLayout();
      }} />}</React.Fragment>;
  })}</aside>;
}
