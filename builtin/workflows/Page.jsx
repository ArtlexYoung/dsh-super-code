import React, { useLayoutEffect, useRef } from 'react';
import { useSlidingSelection } from '../ui/motion.js';
import { Icon } from '../workbench/components/Icon.jsx';
import { localized } from './recipes.js';

export function WorkflowHeader({ definition, title, conversationAction, openLibrary, refresh, loading, t }) {
  return <header className="sc-flow-header">
    <div className="sc-flow-brand"><span className="sc-flow-logomark" aria-hidden="true">{definition?.mark || 'S'}</span><div><h1>{title}</h1>{definition && <p className="sc-flow-caption">{localized(definition.description, t('language'))}</p>}</div></div>
    <div className="sc-flow-header-actions">{conversationAction}{openLibrary && <button type="button" className="sc-flow-open-library" onClick={openLibrary}><Icon name="reading" />{t('skills')}</button>}<button type="button" className="sc-flow-refresh" onClick={refresh} disabled={loading} aria-busy={loading} data-action-refresh="" aria-label={t('refresh')} title={t('refresh')}><Icon name="refresh" /></button></div>
  </header>;
}

export function WorkflowRoutes({ routes, selected, select, t }) {
  const navigation = useRef(null);
  useSlidingSelection(navigation, routes.length > 1 ? selected : null, '[aria-current=page]');
  useLayoutEffect(() => {
    const strip = navigation.current, button = strip?.querySelector('[aria-current=page]');
    if (!button) return;
    // Only scroll the route strip. Restoring a workflow must not move the page.
    const reveal = () => {
      const left = button.offsetLeft - strip.scrollLeft;
      const right = left + button.offsetWidth - strip.clientWidth;
      if (left < 0) strip.scrollLeft += left;
      if (right > 0) strip.scrollLeft += right;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(strip);
    for (const item of strip.children) resize.observe(item);
    return () => resize.disconnect();
  }, [selected, routes.length]);
  if (routes.length < 2) return null;
  return <nav ref={navigation} className="sc-flow-routes sc-sliding-selection" aria-label={t('routes')}>{routes.map(route => <button type="button" key={route.id} aria-current={selected === route.id ? 'page' : undefined} onClick={() => select(route)}>{localized(route.title, t('language'))}</button>)}</nav>;
}

export function WorkflowGoal({ value, fallback, update, save, t }) {
  const editor = useRef(null), disclosure = useRef(null), trigger = useRef(null);
  const collapse = () => {
    disclosure.current.open = false;
    trigger.current.focus({ preventScroll: true });
  };
  return <section className="sc-flow-goal"><div><span className="sc-flow-eyebrow">{t('goal')}</span><h2>{value || fallback || t('noGoal')}</h2></div>
    <details ref={disclosure} onToggle={event => { if (event.currentTarget.open) editor.current.focus(); }}>
      <summary ref={trigger}>{t('editGoal')}</summary>
      <form onSubmit={event => { event.preventDefault(); if (save()) collapse(); }}>
        <label>{t('goal')}<textarea ref={editor} aria-label={t('goal')} rows={2} maxLength={4000} value={value} placeholder={fallback || t('goalHint')} onChange={event => update(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault(); event.currentTarget.form.requestSubmit();
          }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); collapse(); }
        }} /></label>
        <button type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" title="Ctrl / ⌘ + Enter">{t('saveGoal')}</button>
      </form>
    </details>
  </section>;
}
