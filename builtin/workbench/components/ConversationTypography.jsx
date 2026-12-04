import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActionButton } from '../../ui/controls.js';
import { conversationTextLimits } from '../layout.js';
import { message } from '../locales.js';
import { Icon } from './Icon.jsx';

export function TypographyInput({ value, limit, change, t, showLabel = true }) {
  const [draft, setDraft] = useState(null);
  const field = useRef(null);
  const { min, max, step } = limit;
  const label = t(limit.label);
  const commit = useCallback(value => {
    setDraft(null);
    if (value === null || Number.isFinite(value)) {
      change(value === null ? null : Number(Math.min(max, Math.max(min, Math.round(value / step) * step)).toFixed(1)));
    }
  }, [change, min, max, step]);
  const adjust = useCallback(direction => {
    const parsed = draft?.trim() ? Number(draft.replace(',', '.')) : NaN;
    const current = Number.isFinite(parsed) ? parsed : value;
    if (current === null) return commit(direction > 0 ? min : max);
    const minimumStep = Math.round(min / step);
    const maximumStep = Math.round(max / step);
    const currentStep = Math.max(minimumStep, Math.min(maximumStep, Math.round(current / step)));
    const nextStep = currentStep + direction;
    commit(nextStep < minimumStep || nextStep > maximumStep ? null : nextStep * step);
  }, [draft, value, commit, min, max, step]);

  useEffect(() => {
    const element = field.current;
    function wheel(event) {
      if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      event.stopPropagation();
      adjust(event.deltaY < 0 ? 1 : -1);
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [adjust]);

  const decrease = message(t, 'conversationTextDecrease', { name: label });
  const increase = message(t, 'conversationTextIncrease', { name: label });
  return <div className="sc-wb-conversation-adjustment">
    <label>{showLabel && <span>{label}</span>}<input ref={field} inputMode={step < 1 ? 'decimal' : 'numeric'}
      aria-label={label} title={t(limit.hint)} placeholder={t('conversationTextAuto')} value={draft ?? value ?? ''}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={() => { if (draft !== null) commit(draft.trim() ? Number(draft.replace(',', '.')) : null); }}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault(); event.stopPropagation(); adjust(event.key === 'ArrowUp' ? 1 : -1);
        }
      }} /></label>
    <div className="sc-wb-conversation-steps">
      <button type="button" aria-label={increase} title={increase} onClick={() => adjust(1)}><Icon name="plus" /></button>
      <button type="button" aria-label={decrease} title={decrease} onClick={() => adjust(-1)}><Icon name="minus" /></button>
    </div>
  </div>;
}

export function ConversationTypography({ id, layout, persist, t }) {
  const typography = useSyncExternalStore(layout.subscribe, () => layout.snapshot().conversationText);
  const isAutomatic = typography.fontSize === null && typography.lineHeight === null;
  const resetLabel = t('conversationTextReset');
  const update = (patch) => {
    const current = layout.snapshot().conversationText;
    if (Object.entries(patch).every(([key, value]) => current[key] === value)) return;
    layout.change({ conversationText: patch });
    persist();
  };
  return <div id={id} className="sc-wb-conversation-typography" role="group" aria-label={t('conversationTextSettings')}>
    <ActionButton type="button" className="sc-wb-conversation-auto" aria-label={resetLabel} aria-disabled={isAutomatic || undefined} tooltipDelay={0}
      onClick={() => update({ fontSize: null, lineHeight: null })}><Icon name="refresh" /></ActionButton>
    {Object.entries(conversationTextLimits).map(([key, limit]) => <TypographyInput key={key} value={typography[key]} limit={limit}
      change={value => update({ [key]: value })} t={t} />)}
  </div>;
}
