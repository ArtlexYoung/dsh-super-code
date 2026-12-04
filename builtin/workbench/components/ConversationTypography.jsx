import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { conversationTextLimits } from '../layout.js';
import { message } from '../locales.js';
import { Icon } from './Icon.jsx';

function TypographyInput({ label, value, limit, automaticValue, change, t }) {
  const [draft, setDraft] = useState(null);
  const field = useRef(null);
  const { min, max, step } = limit;
  const commit = useCallback(value => {
    setDraft(null);
    if (value === null || Number.isFinite(value)) {
      change(value === null ? null : Number(Math.min(max, Math.max(min, Math.round(value / step) * step)).toFixed(1)));
    }
  }, [change, min, max, step]);
  const adjust = useCallback(direction => {
    const parsed = draft?.trim() ? Number(draft.replace(',', '.')) : NaN;
    const current = Number.isFinite(parsed) ? parsed : value ?? automaticValue();
    commit(current + direction * step);
  }, [draft, value, automaticValue, commit, step]);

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
    <label><span>{label}</span><input ref={field} inputMode={step < 1 ? 'decimal' : 'numeric'}
      title={t('conversationTextInputHint')} placeholder={t('conversationTextAuto')} value={draft ?? value ?? ''}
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

export function ConversationTypography({ layout, pane, persist, t }) {
  const typography = useSyncExternalStore(layout.subscribe, () => layout.snapshot().conversationText);
  const update = (patch) => {
    const current = layout.snapshot().conversationText;
    if (Object.entries(patch).every(([key, value]) => current[key] === value)) return;
    layout.change({ conversationText: patch });
    persist();
  };
  const automaticValue = (property, fallback) => () => parseFloat(pane.current.style.getPropertyValue(property)) || fallback;
  return <div className="sc-wb-conversation-typography" role="group" aria-label={t('conversationTextSettings')}>
    <TypographyInput label={t('conversationFontSize')} value={typography.fontSize} limit={conversationTextLimits.fontSize}
      automaticValue={automaticValue('--wb-conversation-font-size', 14)} change={fontSize => update({ fontSize })} t={t} />
    <TypographyInput label={t('conversationLineHeight')} value={typography.lineHeight} limit={conversationTextLimits.lineHeight}
      automaticValue={automaticValue('--wb-conversation-line-height', 1.6)} change={lineHeight => update({ lineHeight })} t={t} />
    {(typography.fontSize !== null || typography.lineHeight !== null) && <button type="button" className="sc-wb-conversation-auto"
      title={t('conversationTextReset')} aria-label={t('conversationTextReset')} onClick={() => update({ fontSize: null, lineHeight: null })}><Icon name="refresh" /></button>}
  </div>;
}
