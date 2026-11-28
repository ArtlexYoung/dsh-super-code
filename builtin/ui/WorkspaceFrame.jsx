import React from 'react';
import stylesheet from './workspace.css';

export function WorkspaceFrame({ children, page = 'workbench', language = 'zh', focused = false }) {
  if (focused) return <>{children}</>;
  return <div className="sc-workspace-host"><style>{stylesheet}</style><div className="sc-workspace-frame" lang={language === 'en' ? 'en' : 'zh-CN'} data-page={page}>
    <div className="sc-workspace-surface">{children}</div>
  </div></div>;
}
