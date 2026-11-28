import React, { useSyncExternalStore } from 'react';
import { Icon } from '../workbench/components/Icon.jsx';
import { workspacePages } from './workspace-navigation.js';
import stylesheet from './workspace.css';

const empty = [], fallback = { subscribe: () => () => {}, snapshot: () => empty };

export function WorkspaceFrame({ children, navigation = fallback, page = 'workbench', language = 'zh', openView, project, hasWorkbench = true, settings, focused = false }) {
  const enabled = useSyncExternalStore(navigation.subscribe, navigation.snapshot);
  const english = language === 'en', pages = workspacePages(enabled, navigation.hasWorkbench?.() ?? hasWorkbench);
  const label = english ? 'Workspace navigation' : '工作空间导航';
  const firstWorkflow = pages.find(item => item.setting)?.id;
  if (focused) return <>{children}</>;
  return <div className="sc-workspace-host"><style>{stylesheet}</style><div className="sc-workspace-frame" lang={english ? 'en' : 'zh-CN'} data-page={page}>
    <aside className="sc-workspace-navigation" aria-label={label}>
      <div className="sc-workspace-brand"><span className="sc-workspace-mark" aria-hidden="true"><Icon name="complete" /></span><strong>Super Code</strong></div>
      {project && <div className="sc-workspace-project" title={project}><Icon name="folder" /><span>{project.replaceAll('\\', '/').split('/').filter(Boolean).at(-1)}</span></div>}
      <nav aria-label={label}>{pages.map(item => <React.Fragment key={item.id}>
        {item.id === firstWorkflow && <span className="sc-workspace-section-label">{english ? 'Workflows' : '工作流'}</span>}
        {item.id === 'skills' && <span className="sc-workspace-section-divider" aria-hidden="true" />}
        <button type="button" key={item.id} data-workspace-page={item.id} aria-current={page === item.id ? 'page' : undefined} disabled={page !== item.id && !openView}
        onClick={() => { if (page !== item.id) openView?.(item.view); }} title={english ? item.en : item.zh}><Icon name={item.icon} /><span>{english ? item.en : item.zh}</span>{page === item.id && <span className="sc-workspace-active" aria-hidden="true" />}</button></React.Fragment>)}</nav>
      <div className="sc-workspace-navigation-bottom">
        {settings && <button type="button" onClick={settings} title={english ? 'Settings' : '设置'}><Icon name="settings" /><span>{english ? 'Settings' : '设置'}</span></button>}
        {openView && <button type="button" onClick={() => openView('chat')} title={english ? 'Back to conversation' : '返回对话'}><Icon name="conversation" /><span>{english ? 'Conversation' : '返回对话'}</span></button>}
      </div>
    </aside>
    <div className="sc-workspace-surface">{children}</div>
  </div></div>;
}
