import React from 'react';
import stylesheet from './workspace.css';
import themeStyle from './theme.css';

export function WorkspaceFrame({ children, page = 'workbench', language = 'zh', focused = false }) {
  if (focused) return <><style>{themeStyle}</style>{children}</>;
  return <div className="sc-workspace-host"><style>{themeStyle}{stylesheet}</style><div className="sc-workspace-frame" lang={language === 'en' ? 'en' : 'zh-CN'} data-page={page}>
    <div className="sc-workspace-surface">{children}</div>
  </div></div>;
}
