import React, { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { WORKBENCH_VIEW } from '../file-links.js';

function ChatView({ renderSlot }) {
  return renderSlot('conversation.session', { view: 'chat' });
}

export function registerWorkbenchFrame(ready, contribution, Workbench, preference) {
  const frames = new WeakMap(), listeners = new Set();
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

  // 页眉和正文属于同一个主对话。侧栏与主标签轮流挂载宿主输入框，Lexical 才能保留草稿和焦点。
  function ConversationFrame({ children }) {
    const [targetRef, setTargetRef] = useState(null);
    const owner = useRef(null);
    const attach = useCallback(node => {
      if (owner.current) frames.delete(owner.current);
      owner.current = null;
      if (node) {
        const root = node.closest('[data-phase]');
        if (!root || root.querySelector('[data-conversation-content]') !== node.closest('[data-conversation-content]')) return;
        owner.current = root;
        frames.set(root, setTargetRef);
      }
      for (const listener of listeners) listener();
    }, []);
    return <><span hidden ref={attach} />{targetRef ? <div className="sc-wb-host-frame" ref={targetRef} /> : children}</>;
  }

  function WorkbenchTab(props) {
    const { useStore, useSession, actions, renderFactorySlot } = props;
    const [header, setHeader] = useState(null), [target, setTarget] = useState(null);
    const setFrameTarget = useSyncExternalStore(subscribe, () => frames.get(header?.closest('[data-phase]')));
    const enabled = useSyncExternalStore(preference.subscribe, preference.snapshot).enabled;
    const selected = useStore(state => state.view === WORKBENCH_VIEW);
    const viewRequest = useStore(state => state.viewRequest);
    const phase = useSession(session => session.openState === 'loading' ? 'settling' : 'active');
    const active = selected && enabled && !!setFrameTarget;
    useLayoutEffect(() => {
      if (!active) return;
      setFrameTarget(() => setTarget);
      return () => setFrameTarget(null);
    }, [active, setFrameTarget]);
    const injected = useMemo(() => active && target ? contribution.inject(props.sessionId, actions) : null,
      [active, target, props.sessionId, actions]);
    const hostChat = injected && renderFactorySlot('conversation.content', {
      variant: 'embedded', phase, hero: false, onWorkspaceSelected: async () => {},
    }, { slots: { views: ChatView } });
    return <><span hidden ref={setHeader} />{injected && createPortal(<Workbench key={props.sessionId} {...props} {...injected}
      viewRequest={viewRequest} completeViewRequest={actions.completeViewRequest} hostChat={hostChat} />, target)}</>;
  }
  ready.slots.inject('conversation.hero.frame', () => ready.slots.register({
    name: 'conversation.hero.frame', id: 'super-code-workbench-frame',
  }, ConversationFrame));
  ready.slots.inject('conversation.session.header.actions', () => ready.slots.register({
    name: 'conversation.session.header.actions', id: 'super-code-workbench-tab',
    locale: contribution.locale, store: contribution.store,
  }, WorkbenchTab));
}
