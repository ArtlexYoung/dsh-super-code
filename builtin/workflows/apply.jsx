import React, { useMemo } from 'react';
import { workspaceApi } from '../workbench/remote.js';
import { NS, zh, en } from './locales.js';
import { workflows, skillPackages, skillPage } from './definitions.js';
import { featureView } from '../ui/boundary.js';
import { conversationNavigation } from '../ui/navigation.js';
import { watchAgentCatalog } from '../sidebar/catalog.js';

const packages = skillPackages;
const pages = [...workflows, skillPage];
const settingsRetryDelays = [400, 1200, 3000];

function WorkflowPage({ filesRemote, ...props }) {
  const filesApi = useMemo(() => workspaceApi(filesRemote, props.sessionId), [filesRemote, props.sessionId]);
  const { WorkflowWorkspace } = require('./Workspace.jsx');
  return featureView(WorkflowWorkspace, { ...props, openView: props.navigateView || props.openView, filesApi, MarkdownText: require('super-code-workbench').SafeMarkdown });
}

export function applyWorkflows(ctx, hasWorkbench, Conversation) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'super-code: workflow locale');
  ctx.inject(['remote.skills', 'remote.superCodeBudgets', 'remote.superCodeWorkbench', 'remote.session', 'sessions'], ready => {
    const agentActions = {
      watch: (id, open) => watchAgentCatalog(ready.sessions, id, open),
      refresh: id => ready.sessions.refreshSubagents ? ready.sessions.refreshSubagents(id) : ready.sessions.refreshProjections(id),
    };
    const subscribe = listener => {
      const off = ready.remote.$on('settings/document-updated', listener);
      const reset = ready.on('connection/reset', listener);
      return () => { off(); reset(); };
    };
    ready.slots.inject('conversation.view', () => {
      const navigation = conversationNavigation(ready.slots);
      let enabled = [], generation = 0, retry;
      const listeners = new Set(), registered = new Map(), lifetime = new AbortController();
      const packageState = { snapshot: () => enabled, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
      const reconcile = () => {
        for (const page of pages) {
          const visible = page.id === 'skills' ? enabled.length > 0 : enabled.includes(page.id);
          if (!visible) { registered.get(page.id)?.(); registered.delete(page.id); continue; }
          if (registered.has(page.id)) continue;
          registered.set(page.id, ready.slots.register({
            name: 'conversation.view', id: page.view, order: 30 + pages.indexOf(page), locale: NS,
            store: navigation.store,
            label: () => page.label[ctx.locale.bind(NS)('language') === 'zh' ? 0 : 1],
            inject: (sessionId, actions) => ({ ...navigation.inject(sessionId, actions), api: ready.remote.skills, subscribe, hasWorkbench, packageState, page: page.id, Conversation, conversationRemote: ready.remote, agentActions, detailT: ctx.locale.bind('dshSuperCode') }),
          }, props => <WorkflowPage {...props} key={`${page.id}-${props.sessionId}`} filesRemote={ready.remote.superCodeWorkbench} t={ctx.locale.bind(NS)} />));
        }
      };
      const readSettings = async (request, attempt) => {
        let configuration;
        try {
          const response = await ready.remote.superCodeBudgets.readConfig();
          if (!response.ok) throw new Error('Workflow settings could not be read');
          configuration = response.value.configuration;
        } catch (error) {
          if (lifetime.signal.aborted || request !== generation) return;
          const delay = settingsRetryDelays[attempt];
          if (delay === undefined) { console.warn('Super Code workflow settings:', error); return; }
          retry = setTimeout(() => { void readSettings(request, attempt + 1); }, delay);
          return;
        }
        if (lifetime.signal.aborted || request !== generation) return;
        const next = Object.entries(packages).filter(([, key]) => configuration[key] === true).map(([id]) => id);
        if (configuration.grillMeSkill === true) next.push('grill-me');
        if (next.join() !== enabled.join()) enabled = next;
        reconcile();
        for (const listener of listeners) listener();
      };
      const refresh = () => { clearTimeout(retry); void readSettings(++generation, 0); };
      refresh();
      const unsubscribe = subscribe(refresh);
      return () => { lifetime.abort(); clearTimeout(retry); unsubscribe(); for (const dispose of registered.values()) dispose(); };
    });
  });
}
