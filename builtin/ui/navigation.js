/** 复用官方会话 Store 和注入函数，普通切页不发送一次性的定位请求。 */
export function conversationNavigation(slots) {
  const session = slots.entries?.('conversation.session').find(entry => entry.store && entry.inject);
  return {
    store: session?.store,
    inject(sessionId, actions) {
      if (!session) return {};
      const header = slots.entries?.('conversation.session.header').find(entry => entry.store === session.store && entry.inject);
      const { openView } = session.inject(sessionId, actions);
      const selectView = header?.inject(sessionId, actions).selectView;
      return { navigateView: (view, focus) => {
        if (!focus && selectView) { selectView(view); return; }
        openView(view, focus);
      } };
    },
  };
}
