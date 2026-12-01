import React, { useRef } from 'react';
import { useSlidingSelection } from '../ui/motion.js';
import { Icon } from '../workbench/components/Icon.jsx';
import { localized } from './recipes.js';

export function WorkflowHeader({ definition, title, conversationAction, openLibrary, refresh, loading, t }) {
  return <header className="sc-flow-header">
    <div className="sc-flow-brand"><span className="sc-flow-logomark" aria-hidden="true">{definition?.mark || 'S'}</span><div><h1>{title}</h1>{definition && <p className="sc-flow-caption">{localized(definition.description, t('language'))}</p>}</div></div>
    <div className="sc-flow-header-actions">{conversationAction}{openLibrary && <button type="button" className="sc-flow-open-library" onClick={openLibrary}><Icon name="reading" />{t('skills')}</button>}<button type="button" className="sc-flow-refresh" onClick={refresh} disabled={loading} aria-label={t('refresh')} title={t('refresh')}><Icon name="refresh" /></button></div>
  </header>;
}

export function WorkflowRoutes({ routes, selected, select, t }) {
  const navigation = useRef(null);
  useSlidingSelection(navigation, routes.length > 1 ? selected : null, '[aria-current=page]');
  if (routes.length < 2) return null;
  return <nav ref={navigation} className="sc-flow-routes sc-sliding-selection" aria-label={t('routes')}>{routes.map(route => <button type="button" key={route.id} aria-current={selected === route.id ? 'page' : undefined} onClick={() => select(route)}>{localized(route.title, t('language'))}</button>)}</nav>;
}

export function WorkflowGoal({ value, fallback, update, save, t }) {
  return <section className="sc-flow-goal"><div><span className="sc-flow-eyebrow">{t('goal')}</span><h2>{value || fallback || t('noGoal')}</h2></div>
    <details><summary>{t('editGoal')}</summary><form onSubmit={event => { event.preventDefault(); save(); }}><label>{t('goal')}<textarea aria-label={t('goal')} rows={2} maxLength={4000} value={value} placeholder={fallback || t('goalHint')} onChange={event => update(event.target.value)} /></label><button type="submit">{t('saveRecord')}</button></form></details>
  </section>;
}
