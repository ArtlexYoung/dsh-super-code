import React, { useEffect } from 'react';

/** 文件导航沿用宿主资源地址，路径在点击时按原会话的当前目录解析。 */
export const WORKBENCH_VIEW = 'super-code-workbench';
export const FILE_FOCUS = 'super-code-file';

/** 定位是外部输入；旧会话保存的 JSON 字符串也在此转换一次。 */
export function fileFocusTarget(focus) {
  let target = focus;
  if (typeof focus === 'string') {
    try { target = JSON.parse(focus); } catch { return undefined; }
  } else if (focus?.kind !== FILE_FOCUS) return undefined;
  if (typeof target?.file !== 'string' || !target.file) return undefined;
  if (target.line !== undefined && (!Number.isInteger(target.line) || target.line < 0)) return undefined;
  if (target.line === undefined && Number.isSafeInteger(target.changeSeq) && target.changeSeq >= 0) {
    return { file: target.file, changeSeq: target.changeSeq };
  }
  return { file: target.file, ...(target.line === undefined ? {} : { line: target.line }) };
}

// Resolve one applied hunk from the original session. Host navigation only carries a file and event number.
export async function changeTarget(target, session, sessionId, context, signal) {
  if (target.changeSeq === undefined || !session?.page || !sessionId || !context?.cwd) return target;
  const { file, changeSeq } = target;
  try {
    const result = await session.page({ address: { kind: 'session', sessionId }, throughSeq: changeSeq, maxMessages: 1 }, signal);
    if (!result.ok || signal.aborted) return target;
    const event = result.value.records.find(row => row.event.seq === changeSeq)?.event;
    if (!['tool/result', 'tool/ptc-dispatch'].includes(event?.type)) return target;
    const diffs = event.data?.meta?.diffs;
    if (!Array.isArray(diffs)) return target;
    const hunk = diffs.find(diff => typeof diff?.path === 'string' && fileTarget(diff.path, undefined, context).file === file);
    if (!hunk || typeof hunk.newText !== 'string' || hunk.newText.length > 65536 || !hunk.newText.trim()
      || typeof hunk.oldText !== 'string' || hunk.oldText.length > 65536 || hunk.oldText === hunk.newText) return target;
    const before = hunk.oldText.replaceAll('\r\n', '\n').split('\n'), after = hunk.newText.replaceAll('\r\n', '\n').split('\n');
    const offset = after.findIndex((line, index) => line !== before[index]);
    if (offset >= 0) return { file, change: { text: after.join('\n'), offset } };
  } catch { /* Older hosts or trimmed histories can still open the file. */ }
  return target;
}

export function changeLine(text, change) {
  const content = '\n' + text + '\n', needle = '\n' + change.text + '\n';
  const start = content.indexOf(needle);
  if (start < 0 || content.indexOf(needle, start + 1) >= 0) return;
  let line = change.offset;
  for (let i = 0; i < start; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function fileResource(address) {
  const prefix = 'dsh-resource://file/session/';
  if (!address.startsWith(prefix)) return undefined;
  try {
    const [id, ...parts] = address.slice(prefix.length).split(/[?#]/, 1)[0].split('/');
    if (!id || !parts.length) return undefined;
    return { sessionId: decodeURIComponent(id), file: parts.map(decodeURIComponent).join('/') };
  } catch { return undefined; }
}

function normalizeFilePath(file) {
  const segments = [];
  for (const part of file.split('/')) {
    if (part === '.') continue;
    if (part === '..' && segments.length && segments.at(-1) !== '..' && segments.at(-1) !== '') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

export function fileTarget(path, options, { cwd, current = cwd } = {}) {
  const normalized = path.replaceAll('\\', '/');
  const absolute = value => value.startsWith('/') || /^[a-z]:\//i.test(value);
  const root = cwd?.replaceAll('\\', '/').replace(/(.)\/+$/, '$1');
  const base = current?.replaceAll('\\', '/').replace(/(.)\/+$/, '$1');
  let file = !absolute(normalized) && base ? `${base.replace(/\/?$/, '/')}${normalized}` : normalized;
  file = normalizeFilePath(file);
  const compare = value => /^[a-z]:(\/|$)/i.test(root || '') || root?.startsWith('//') ? value.toLowerCase() : value;
  const prefix = root?.endsWith('/') ? root : root + '/';
  if (root && compare(file).startsWith(compare(prefix))) file = file.slice(prefix.length);
  return { file, ...(options?.line === undefined ? {} : { line: Math.max(0, options.line - 1) }) };
}

/** 导航句柄来自官方会话的公开 Slot store，不写 localStorage 或模拟点击。 */
export function createFileNavigation() {
  const views = new Map();
  return {
    has: sessionId => views.has(sessionId),
    bind(sessionId, openView) {
      views.set(sessionId, openView);
      return () => { if (views.get(sessionId) === openView) views.delete(sessionId); };
    },
    open(sessionId, target) {
      const openView = views.get(sessionId);
      if (!openView) return false;
      openView(WORKBENCH_VIEW, { kind: FILE_FOCUS, ...target });
      return true;
    },
  };
}

/** 只为官方已确认的本轮结束回复提供文件提及，保持歧义与失败写入的规则一致。 */
export function closingFileMentions(chat, provider, sessionId, openFile) {
  const mentions = new Map();
  if (!chat || !provider) return mentions;
  for (const turn of chat.timeline.turns.values()) {
    const closing = turn.data.get('turn-tail')?.closing?.finalNode;
    if (turn.status !== 'closed' || !closing) continue;
    const resolver = provider.forClosing({ turn, seq: closing.seq, openFile }, sessionId);
    if (resolver) mentions.set(closing.seq, resolver);
  }
  return mentions;
}

/** 只登记文件查看器和导航桥，保持官方对话组件及其子插槽原样。 */
export function registerFileNavigation(ctx, { preference, fileContext, t }) {
  const navigation = createFileNavigation();
  const workbenchSessions = new Set();
  function Navigation({ sessionId, openView, useStore }) {
    const inWorkbench = useStore(state => state.view === WORKBENCH_VIEW);
    useEffect(() => {
      if (!inWorkbench) return;
      workbenchSessions.add(sessionId);
      return () => workbenchSessions.delete(sessionId);
    }, [sessionId, inWorkbench]);
    useEffect(() => navigation.bind(sessionId, openView), [sessionId, openView]);
    return null;
  }
  function FileResource({ useTabInfo }) {
    const { tab } = useTabInfo();
    useEffect(() => {
      if (!tab.visible || !tab.navigation.revision) return;
      const resource = fileResource(tab.contentId);
      if (resource && navigation.open(resource.sessionId, fileTarget(resource.file, tab.navigation.params, { cwd: fileContext(resource.sessionId).cwd }))) tab.actions.close();
    }, [tab.contentId, tab.visible, tab.navigation.revision]);
    return React.createElement('p', null, t('loading'));
  }
  ctx.slots.inject('conversation.session.header.actions', () => {
    const session = ctx.slots.entries('conversation.session').find(entry => entry.store && entry.inject);
    if (!session) return () => {};
    return ctx.slots.register({ name: 'conversation.session.header.actions', id: 'super-code-file-navigation', store: session.store, inject: session.inject }, Navigation);
  });
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: 'super-code-workbench-file', kind: 'super-code-workbench-file', patterns: ['dsh-resource://file/session/**'],
    canOpen: address => {
      const state = preference.snapshot(), target = fileResource(address);
      return state.enabled && !!target?.file && navigation.has(target.sessionId) && (state.openFiles || workbenchSessions.has(target.sessionId));
    },
    title: address => fileResource(address)?.file.split('/').at(-1) || t('title'),
  }));
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'super-code-workbench-file' }, FileResource));
  return navigation;
}
