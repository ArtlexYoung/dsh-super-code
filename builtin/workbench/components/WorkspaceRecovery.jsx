import React from 'react';
import { Icon } from './Icon.jsx';
import { message } from '../locales.js';
import { workbenchCommands } from '../commands.js';
import { keyLabel, keyOf } from '../editor/preferences.js';

export function EmptyWorkspace({ workbench, snapshot, Button, t }) {
  const candidate = workbench.recovery && snapshot.recovery?.candidate;
  const count = candidate?.panes.reduce((total, pane) => total + pane.tabs.length, 0);
  const commands = workbenchCommands(workbench, snapshot, t);
  const actions = [
    { id: 'navigateFiles', label: 'navigateFiles', icon: 'files' },
    { id: 'project', label: 'search', icon: 'search' },
    ...(workbench.browser ? [{ id: 'browser', label: 'browserTitle', icon: 'browser' }] : []),
  ];
  return <div className="sc-wb-empty sc-wb-start">
    <div className="sc-wb-start-content">
    <div className="sc-wb-start-mark" aria-hidden="true"><Icon name="files" /></div>
    <strong>{t(candidate ? 'title' : 'startTitle')}</strong>
    <span>{t(candidate ? 'resumeHint' : 'startHint')}</span>
    <div className="sc-wb-start-actions">
      {candidate && <Button className="sc-wb-primary" disabled={snapshot.recovery.busy} onClick={() => { void workbench.recovery.restore().catch(workbench.fail); }}>
        <Icon name="back" />{message(t, 'resumeWorkspace', { count })}</Button>}
      {actions.map(({ id, label, icon }) => {
        const shortcut = id !== 'browser' && keyOf(snapshot.preferences, id);
        return <Button key={id} className={!candidate && id === 'navigateFiles' ? 'sc-wb-primary' : undefined} aria-label={t(label)} disabled={commands[id].disabled}
          onClick={() => { void Promise.resolve().then(commands[id].run).catch(workbench.fail); }}>
          <Icon name={icon} /><span>{t(label)}</span>{shortcut && <kbd aria-hidden="true">{keyLabel(shortcut, t('space'))}</kbd>}
        </Button>;
      })}
    </div>
    {candidate && <small>{t('resumeMetadata')}</small>}
    </div>
  </div>;
}

export function RecoveryNotice({ workbench, state, Button, t }) {
  if (!workbench.recovery || !state || !state.busy && !state.error && !state.failures.length) return null;
  return <aside className="sc-wb-recovery-notice" aria-busy={state.busy}>
    {state.busy ? <><span role="status">{t('resumeWorking')}</span><Button onClick={() => workbench.recovery.stop()}>{t('stop')}</Button></> : <>
      {state.error && <p role="alert">{state.error} <Button onClick={() => workbench.recovery.retry()}>{t('resumeRetry')}</Button></p>}
      {!!state.failures.length && <details open><summary>{message(t, 'resumeFailures', { count: state.failures.length })}</summary><ul>{state.failures.map((item, index) => <li key={index}><code>{item.path}</code>：{item.error}</li>)}</ul></details>}
      <Button onClick={() => workbench.recovery.dismiss()}>{t('close')}</Button>
    </>}
  </aside>;
}
