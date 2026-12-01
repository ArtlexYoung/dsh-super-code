import { useRef } from 'react';
import { usePageState } from './page-state.js';

export function useConversationLayout(memory) {
  const [layout, setLayout] = usePageState(memory, 'conversationLayout', { mode: 'closed' });
  const panel = useRef(null), chatButton = useRef(null), launcher = useRef(null);
  const reveal = (focus = true, trigger) => {
    if (trigger !== undefined || layout.mode === 'closed') launcher.current = trigger;
    setLayout(previous => previous.mode === 'closed' ? { mode: 'split' } : previous);
    if (!focus) return;
    requestAnimationFrame(() => {
      const target = panel.current?.querySelector('.sc-wb-conversation-input textarea:not(:disabled)') || panel.current?.querySelector('h2');
      target?.focus({ preventScroll: true });
      if (target?.tagName === 'TEXTAREA') { target.setSelectionRange(target.value.length, target.value.length); target.scrollTop = target.scrollHeight; }
      panel.current?.scrollIntoView({ block: 'nearest' });
    });
  };
  const close = () => {
    const work = panel.current.parentElement.querySelector('.sc-flows');
    const trigger = launcher.current;
    launcher.current = null;
    setLayout({ mode: 'closed' });
    requestAnimationFrame(() => {
      if (layout.mode === 'focus') work.scrollTop = layout.workScroll;
      const origin = trigger?.closest('details:not([open])')?.querySelector('summary') || trigger;
      const source = work.contains(origin) && !origin?.disabled && origin?.getClientRects().length ? origin : work.querySelector('.sc-flow-agents [aria-pressed=true]') || chatButton.current;
      source?.focus({ preventScroll: true });
      if (source === origin) source.scrollIntoView({ block: 'nearest' });
    });
  };
  const toggle = () => {
    const work = panel.current.parentElement.querySelector('.sc-flows'), restoreReading = preserveReadingPosition(panel.current);
    setLayout(layout.mode === 'focus' ? { mode: 'split' } : { mode: 'focus', workScroll: work.scrollTop });
    requestAnimationFrame(() => {
      if (layout.mode === 'focus') work.scrollTop = layout.workScroll;
      restoreReading();
    });
  };
  return { mode: layout.mode, panel, chatButton, reveal, close, toggle };
}

function preserveReadingPosition(panel) {
  const log = panel.querySelector('.dsh-super-code-detail-log');
  if (!log) return () => {};
  const following = log.scrollHeight - log.clientHeight - log.scrollTop < 32, top = log.getBoundingClientRect().top;
  const anchor = [...log.querySelectorAll('.dsh-super-code-detail-content :is(p,pre,li,h1,h2,h3,h4,h5,h6), .dsh-super-code-detail-entry-label, .sc-wb-tool-group>summary')]
    .find(element => element.getBoundingClientRect().bottom > top + 8);
  const offset = anchor?.getBoundingClientRect().top - top;
  return () => {
    if (following) { log.scrollTop = log.scrollHeight; return; }
    if (anchor?.isConnected) log.scrollTop += anchor.getBoundingClientRect().top - log.getBoundingClientRect().top - offset;
  };
}
