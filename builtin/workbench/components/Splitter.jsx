import React, { useLayoutEffect, useRef, useState } from 'react';
import { panelMinimum, panelWidth } from '../layout.js';
import { usePointerDrag } from './usePointerDrag.js';

export function Splitter({ panel, label, value, ratio, contentSelector, change, commit }) {
  const ref = useRef(null), drag = usePointerDrag();
  const horizontal = panel === 'files', dimension = horizontal ? 'height' : 'width';
  const layoutDimension = horizontal ? 'offsetHeight' : 'offsetWidth';
  const direction = panel === 'reading' ? -1 : 1;
  const minimum = panelMinimum[panel], [maximum, setMaximum] = useState(minimum);
  const dragMaximum = useRef(minimum);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      dragMaximum.current = Math.max(minimum, Math.floor(entry.contentRect[dimension] * ratio));
      setMaximum(dragMaximum.current);
    });
    observer.observe(ref.current.parentElement);
    return () => observer.disconnect();
  }, [minimum, ratio, dimension]);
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
      let previous = value;
      if (drag.start(event, (x, y) => {
        const delta = (horizontal ? y : x) - position;
        const next = panelWidth(size + delta * direction / scale, minimum, dragMaximum.current);
        if (next === previous) return;
        previous = next;
        change(next);
      }, () => { delete target.dataset.dragging; commit(); })) target.dataset.dragging = '';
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
