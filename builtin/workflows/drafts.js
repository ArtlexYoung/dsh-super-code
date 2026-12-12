import { recipes } from './recipes.js';

// Identity follows the original edit until it is changed or discarded. It
// never becomes part of the data sent to the workflow's save operation.
const restored = new WeakSet();
export const isRestoredDraft = edit => restored.has(edit);

const maxDraftLength = 1024 * 1024;
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const validValue = (field, value, original = false) => field === 'files'
  ? Array.isArray(value) && value.length <= 16 && value.every(path => typeof path === 'string' && path.length && path.length <= 4096)
  // The initial goal may be a longer request supplied by the conversation.
  : typeof value === 'string' && (value.length <= 4000 || original && field === 'goal');

function readEdit(edit, allowed) {
  if (!isRecord(edit?.base) || !isRecord(edit.values)) return;
  const { base, values } = edit, fields = Object.keys(values);
  if (fields.length !== Object.keys(base).length || !fields.every(field => allowed.includes(field)
    && validValue(field, values[field]) && validValue(field, base[field], true))) return;
  if (fields.every(field => JSON.stringify(values[field]) === JSON.stringify(base[field]))) return;
  const result = { base, values };
  restored.add(result);
  return result;
}

function recover(host, key, routes, data) {
  const raw = host.sessionStorage.getItem(key);
  if (!raw || raw.length > maxDraftLength) return;
  const saved = JSON.parse(raw);
  if (!isRecord(saved)) return;
  if (!sameTab(host, saved)) {
    host.sessionStorage.removeItem(key);
    return;
  }
  for (const route of routes) {
    const edits = saved.drafts?.[route.id];
    if (isRecord(edits)) {
      const fields = {};
      for (const [id, edit] of Object.entries(edits)) {
        if (!/^[\w-]{1,80}$/.test(id) || Object.hasOwn(Object.prototype, id)) continue;
        const value = readEdit(edit, id === 'goal' ? ['goal'] : ['result', 'blocker', 'files']);
        if (value) fields[id] = value;
      }
      if (Object.keys(fields).length) data.drafts[route.id] = fields;
    }
    for (const topic of route.steps) {
      const id = `${route.id}/${topic.id}`, note = readEdit(saved.notes?.[id], ['result', 'files']);
      if (note) data.notes[id] = note;
    }
  }
}

// A new window can inherit a copy of its opener's sessionStorage. The
// original history entry survives a reload, but does not belong to that copy.
function sameTab(host, saved) {
  if (saved.entry && host.navigation?.entries) return host.navigation.entries().some(entry => entry.key === saved.entry);
  const type = host.performance?.getEntriesByType?.('navigation')[0]?.type;
  return type ? type !== 'navigate' : !host.opener;
}

function writeDrafts(host, key, data) {
  const drafts = Object.fromEntries(Object.entries(data.drafts).filter(([, fields]) => Object.values(fields).some(Boolean)));
  if (!Object.keys(drafts).length && !Object.values(data.notes).some(Boolean)) {
    host.sessionStorage.removeItem(key);
    return;
  }
  const raw = JSON.stringify({ entry: host.navigation?.currentEntry?.key, drafts, notes: data.notes });
  if (raw.length > maxDraftLength) throw new Error('Workflow drafts too large');
  host.sessionStorage.setItem(key, raw);
}

const removed = (previous, next) => Object.keys(previous).some(id => previous[id] && !next?.[id]);

export function createWorkflowDrafts(sessionId, page, host = globalThis) {
  const routes = recipes.filter(route => route.pack === page);
  const enabled = Boolean(host.document && routes.length && typeof sessionId === 'string' && sessionId);
  const key = `dsh-super-code.workflow-drafts.v1:${JSON.stringify([sessionId, page])}`;
  const data = { drafts: {}, notes: {} }, listeners = new Set();
  let timer, failed = false;
  if (enabled) {
    try { recover(host, key, routes, data); }
    catch { failed = true; }
  }

  const hidden = () => { if (host.document.visibilityState === 'hidden') flush(); };
  function flush() {
    host.clearTimeout(timer);
    timer = undefined;
    host.removeEventListener('pagehide', flush);
    host.document.removeEventListener('visibilitychange', hidden);
    const previous = failed;
    try { writeDrafts(host, key, data); failed = false; }
    catch { failed = true; }
    if (previous !== failed) for (const listener of listeners) listener();
  }

  return {
    read: field => data[field],
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    failed: () => failed,
    change(field, next) {
      if (!enabled) return;
      const previous = data[field];
      data[field] = next;
      // Drop saved or discarded edits immediately, even if other topics
      // are still pending. Typing only replaces the deferred snapshot.
      const cleared = field === 'notes' ? removed(previous, next)
        : Object.keys(previous).some(id => previous[id] !== next[id] && removed(previous[id], next[id]));
      if (cleared) { flush(); return; }
      if (timer === undefined) {
        host.addEventListener('pagehide', flush);
        host.document.addEventListener('visibilitychange', hidden);
      }
      host.clearTimeout(timer);
      timer = host.setTimeout(flush, 300);
    },
  };
}
