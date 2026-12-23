import React, { useMemo, useSyncExternalStore } from 'react';
import { workspaceApi } from './remote.js';
export { descriptors } from './remote.js';
import { featureView } from '../ui/boundary.js';
import { conversationNavigation } from '../ui/navigation.js';
import { NS, zh, en, errorText } from './locales.js';
import { createChanges, reviewCandidates, stagedSnapshot } from './git/changes.js';
import stylesheet from './style.css';
import fontStyles from './fonts/style.js';
import { createWorkbenchPreference, createEditorPreference } from './preference.js';
import { createLayoutPreference } from './layout.js';
import { closingFileMentions, registerFileNavigation, WORKBENCH_VIEW, FILE_FOCUS } from './file-links.js';
export { createWorkbenchPreference } from './preference.js';

export function SafeMarkdown(props) {
  const { SafeMarkdown: Markdown } = require('./windows/markdown.jsx');
  return <Markdown {...props} />;
}

export function apply(ctx, { Button, Select, MarkdownText, Conversation, preference = createWorkbenchPreference(localStorage) }) {
  const workspaces = new Map(), projects = new Map();
  const workspaceListeners = new Set();
  const subscribeWorkspaces = listener => { workspaceListeners.add(listener); return () => workspaceListeners.delete(listener); };
  const editorPreference = createEditorPreference(localStorage);
  const layoutPreference = createLayoutPreference(localStorage);
  let mentions;
  ctx.inject(['chatFileMentions'], ready => {
    mentions = ready.chatFileMentions;
    ready.effect(() => () => { mentions = undefined; });
  });
  function Workbench(props) {
    const { Workbench: WorkbenchView } = require('./components/Workbench.jsx');
    return featureView(WorkbenchView, { ...props, openView: props.navigateView || props.openView, t: props.t || ctx.locale.bind('dshSuperCode') });
  }
  function WorkbenchButton({ title, ...props }) { return React.createElement(Button, { ...props, title, 'aria-label': props['aria-label'] || title }); }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'super-code: workbench locale');
  const t = ctx.locale.bind(NS);
  const translationLanguage = () => {
    const locale = ctx.locale.getLocale();
    return locale.locales.find(item => item.id === locale.active).label;
  };
  function workspace(remote, sessionId) {
    let workbench = workspaces.get(sessionId);
    if (!workbench) {
      const { createWorkbench } = require('./controller.js');
      const { createWorkspaceSession } = require('./session.js');
      const { createDraftStore } = require('./draft-store.js');
      const { createStudyStore } = require('./study-store.js');
      workbench = createWorkbench(workspaceApi(remote, sessionId), t, { projects, translationLanguage, settings: editorPreference, layout: layoutPreference, session: createWorkspaceSession(localStorage, sessionId), draftStore: createDraftStore(sessionId), studyStore: createStudyStore(sessionId) });
      workspaces.set(sessionId, workbench);
      // Other tabs can create the editor while the task sidebar only displays the count.
      if (workspaceListeners.size) queueMicrotask(() => { for (const listener of workspaceListeners) listener(); });
    }
    return workbench;
  }
  function Changes({ remote, sessionId, revision, visible = true, expanded, toggle, compare, onCompared }) {
    const current = useSyncExternalStore(subscribeWorkspaces, () => workspaces.get(sessionId));
    const workbench = useMemo(() => {
      if (!sessionId || current) return current;
      if (!visible) return;
      if (expanded) return workspace(remote, sessionId);
      // The collapsed header needs the real Git status and palette, but no editor or draft recovery.
      const changes = createChanges(workspaceApi(remote, sessionId).git, error => errorText(error, t));
      return { changes, subscribe: editorPreference.subscribe, snapshot: editorPreference.snapshot };
    }, [current, remote, sessionId, visible, expanded]);
    if (!workbench) return null;
    const { FileChanges } = require('./git/Changes.jsx');
    return <FileChanges key={sessionId} workbench={workbench} Button={WorkbenchButton} Select={Select} t={t} revision={revision} visible={visible} expanded={expanded} toggle={toggle} compare={compare} onCompared={onCompared} standalone />;
  }
  function GlobalSettings({ remote }) {
    const { Settings } = require('./components/Settings.jsx');
    const state = useSyncExternalStore(editorPreference.subscribe, editorPreference.snapshot);
    const workbench = useMemo(() => ({
      models: workspaceApi(remote, '').models,
      fonts: workspaceApi(remote, '').fonts,
      layout: layoutPreference,
      settings: value => editorPreference.save(value),
      snapshot: () => ({ preferences: editorPreference.snapshot().preferences }),
    }), [remote]);
    return <div className="sc-workbench sc-wb-global-settings" data-palette={state.preferences.palette}>
      {state.invalid && <p role="alert">{t('settingInvalid')}</p>}
      <Settings workbench={workbench} preferences={state.preferences} Button={WorkbenchButton} Select={Select} t={t} general />
    </div>;
  }
  ctx.effect(() => {
    const style = document.createElement('style'); style.textContent = fontStyles + stylesheet; style.dataset.superCodeWorkbench = 'true'; document.head.append(style);
    return () => { style.remove(); for (const workspace of workspaces.values()) workspace.dispose(); for (const project of projects.values()) project.dispose(); workspaces.clear(); workspaceListeners.clear(); projects.clear(); };
  }, 'super-code: workbench lifecycle');
  function fileContext(sessionId) {
    const cwd = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd;
    const projections = ctx.sessions.binding?.(sessionId)?.session.projections;
    const current = projections?.faceOf?.('workingDirectory').getSnapshot();
    return { cwd, current: typeof current === 'string' && current ? current : cwd };
  }
  const navigation = registerFileNavigation(ctx, { preference, fileContext, t });
  ctx.inject(['uiConversation'], ready => {
    ready.uiConversation.views.register({ target: WORKBENCH_VIEW, accepts: [FILE_FOCUS],
      create: () => ({ empty: null, replace: () => null, apply: () => null }) });
  });
  ctx.inject(['remote.superCodeWorkbench', 'remote.session'], ready => {
    ready.slots.inject('conversation.view', () => {
      const navigation = conversationNavigation(ready.slots);
      const contribution = {
        name: 'conversation.view', id: 'super-code-workbench', order: 20, locale: NS, label: () => t('title'),
        store: navigation.store,
        inject: (sessionId, actions) => {
          const workbench = workspace(ready.remote.superCodeWorkbench, sessionId);
          return { ...navigation.inject(sessionId, actions), workbench, Button: WorkbenchButton, Select, MarkdownText, Conversation, conversationRemote: ready.remote,
            conversationT: ctx.locale.bind('dshSuperCode'), fileContext: () => fileContext(sessionId),
            fileMentions: (chat, openFile) => closingFileMentions(chat, mentions, sessionId, openFile) };
        },
      };
      // Some hosts expose the content factory without the frame that mounts the workbench.
      const hostFrame = navigation.store && ready.slots.registerFactory
        && ready.slots.snapshot?.('factory:conversation.content')?.length
        && ready.slots.snapshot('conversation.hero.frame').length;
      if (hostFrame) {
        const { registerWorkbenchFrame } = require('./components/HostChat.jsx');
        registerWorkbenchFrame(ready, contribution, Workbench, preference);
      }
      let dispose = () => {};
      let enabled;
      const update = () => {
        if (enabled === preference.snapshot().enabled) return;
        enabled = preference.snapshot().enabled;
        dispose();
        if (enabled) {
          // 启用后先准备编辑器，避免把模块初始化留到首次点击文件时。
          require('./controller.js');
          require('./components/Workbench.jsx');
        }
        if (!enabled) for (const workspace of workspaces.values()) workspace.reading.stop();
        dispose = enabled ? ready.slots.register(contribution, hostFrame ? () => null : Workbench) : () => {};
      };
      update(); const unsubscribe = preference.subscribe(update);
      return () => { unsubscribe(); dispose(); };
    });
  });
  ctx.effect(() => {
    const refreshEnvironment = event => { for (const project of projects.values()) project.environment?.refresh(event); };
    window.addEventListener('storage', refreshEnvironment);
    window.addEventListener('storage', preference.refresh);
    window.addEventListener('storage', editorPreference.refresh);
    return () => { window.removeEventListener('storage', refreshEnvironment); window.removeEventListener('storage', preference.refresh); window.removeEventListener('storage', editorPreference.refresh); };
  });
  async function reviewFiles(remote, sessionId, signal, staged = false) {
    if (staged) return stagedSnapshot(workspaceApi(remote, sessionId).git, signal);
    const { state } = await workspaceApi(remote, sessionId).git({ action: 'status' }, signal);
    return reviewCandidates(state, workspaces.get(sessionId)?.snapshot().panel);
  }
  function reviewBuffers(cwd, notify) {
    const read = () => {
      const project = projects.get(cwd);
      return project && [...project.documents.values()].filter(doc => doc.dirty).map(doc => doc.path);
    };
    if (!notify) return read();
    let stop;
    const bind = () => {
      stop?.();
      stop = projects.get(cwd)?.subscribe(() => notify(read()));
      notify(read());
    };
    bind();
    const unsubscribe = subscribeWorkspaces(bind);
    return () => { stop?.(); unsubscribe(); };
  }
  return { Changes, Settings: GlobalSettings, reviewBuffers, reviewFiles, openSource: (sessionId, target) =>
    preference.snapshot().enabled && navigation.open(sessionId, target) };
}
