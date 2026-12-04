import React, { useLayoutEffect, useRef, useState } from 'react';
import { panelMinimum, panelWidth } from '../layout.js';
import { usePointerDrag } from './usePointerDrag.js';

function hasLongConversation(sidebar) {
  const flow = sidebar.querySelector('.sc-wb-conversation-pane [data-chat-flow]');
  const rows = flow?.querySelector(':scope > [data-slot="conversation.chat.flow"]') ?? flow;
  const journal = sidebar.querySelector('.sc-wb-conversation-pane .dsh-super-code-detail-log');
  return (rows?.childElementCount ?? journal?.childElementCount ?? 0) >= 200;
}

function readingPreviewMaximum(grid, gridWidth, maximum) {
  const style = getComputedStyle(grid);
  const number = name => parseFloat(style.getPropertyValue(`--wb-${name}`));
  const code = Math.min(gridWidth * number('code-ratio'), number('code-width'));
  const budget = Math.max(0, gridWidth - code - 2 * number('rail-width') - number('left-divider') - number('right-divider'));
  const explorer = grid.dataset.leftOpen === 'false' ? 0 : Math.min(gridWidth * number('explorer-ratio'), number('explorer-width'), budget * number('explorer-budget-share'));
  // Match the grid's side-panel budget without laying out the conversation at a trial width.
  return Math.min(maximum, Math.round(budget - explorer));
}

export function Splitter({ panel, label, value, ratio, contentSelector, change, commit }) {
  const ref = useRef(null), drag = usePointerDrag();
  const horizontal = panel === 'files', dimension = horizontal ? 'height' : 'width';
  const layoutDimension = horizontal ? 'offsetHeight' : 'offsetWidth';
  const direction = panel === 'reading' ? -1 : 1;
  const minimum = panelMinimum[panel], [maximum, setMaximum] = useState(minimum);
  const dragMaximum = useRef(minimum), gridWidth = useRef(0);
  useLayoutEffect(() => {
    const grid = ref.current.parentElement;
    const observer = new ResizeObserver(([entry]) => {
      gridWidth.current = entry.contentRect.width;
      dragMaximum.current = Math.max(minimum, Math.floor(entry.contentRect[dimension] * ratio));
      setMaximum(dragMaximum.current);
    });
    observer.observe(grid);
    return () => { observer.disconnect(); if (panel === 'reading') grid.style.removeProperty('--wb-reading-drag-width'); };
  }, [minimum, ratio, dimension, panel]);
  return <div ref={ref} className={`sc-wb-splitter sc-wb-splitter-${panel}`} role="separator" tabIndex={0} aria-label={label}
    aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={panelWidth(value, minimum, maximum)}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const neighbor = panel === 'reading' ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
      const content = contentSelector ? neighbor?.querySelector(contentSelector) : neighbor;
      if (!content) return;
      const size = content[layoutDimension];
      const scale = size ? content.getBoundingClientRect()[dimension] / size : 1;
      const position = horizontal ? event.clientY : event.clientX;
      const target = event.currentTarget;
      const grid = panel === 'reading' ? target.parentElement : null;
      // 长对话实时换行会同时挤占鼠标反馈和编辑器布局。拖动时先移动分隔线，松手再调整内容。
      const previewOnly = grid && hasLongConversation(content);
      const previewMaximum = previewOnly ? readingPreviewMaximum(grid, gridWidth.current, dragMaximum.current) : null;
      let previous = previewOnly ? size : value, pending = false;
      if (drag.start(event, (x, y) => {
        const delta = (horizontal ? y : x) - position;
        const requested = panelWidth(size + delta * direction / scale, minimum, dragMaximum.current);
        const next = previewOnly ? Math.min(requested, previewMaximum) : requested;
        if (next === previous) return;
        previous = next;
        if (grid) {
          if (previewOnly) target.style.transform = `translateX(${size - next}px)`;
          else grid.style.setProperty('--wb-reading-drag-width', `${next}px`);
          target.setAttribute('aria-valuenow', String(next));
          pending = true;
          return;
        }
        change(next);
      }, () => {
        if (pending) {
          if (previewOnly) target.style.removeProperty('transform');
          // Keep the live width until React applies the committed preference.
          if (!previewOnly || previous !== size) change(previous);
          if (previewOnly && previous === size) target.setAttribute('aria-valuenow', String(panelWidth(value, minimum, dragMaximum.current)));
          if (!previewOnly) requestAnimationFrame(() => {
            if (!target.hasAttribute('data-dragging')) grid.style.removeProperty('--wb-reading-drag-width');
          });
        }
        delete target.dataset.dragging; commit();
      })) target.dataset.dragging = '';
    }} {...drag.events}
    onKeyDown={event => {
      const keys = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (![...keys, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const step = (event.key === keys[1] ? 1 : -1) * direction;
      change(panelWidth(event.key === 'Home' ? minimum : event.key === 'End' ? maximum : Math.min(value, maximum) + step * 10, minimum, maximum));
      commit();
    }} />;
}
