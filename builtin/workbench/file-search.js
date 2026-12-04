const DIRECTORY_BATCH = 4;
const UPDATE_INTERVAL = 100;

export function matchFiles(files, query) {
  const text = query.trim().replaceAll('\\', '/').toLowerCase();
  if (!text) return [];
  const words = text.split(/\s+/u), exact = [], prefix = [], names = [], paths = [];
  for (const path of files) {
    const lower = path.toLowerCase();
    if (!words.every(word => lower.includes(word))) continue;
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    if (name === text || lower === text) exact.push(path);
    else if (name.startsWith(text)) prefix.push(path);
    else if (name.includes(text)) names.push(path);
    else paths.push(path);
  }
  return [...exact, ...prefix, ...names, ...paths];
}

export function createFileSearch(list) {
  const listeners = new Set(), consumers = new Set();
  let snapshot = { files: [], searching: false, truncated: false, error: null };
  const pending = new Set(['']), seen = new Set(['']), listings = new Map(), files = new Set();
  let active = false, request;
  const publish = patch => { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener(); };
  function cancel() { const previous = request; request = null; previous?.abort(); }
  function forget(path) {
    for (const file of listings.get(path)?.files ?? []) files.delete(file);
    listings.delete(path);
  }
  function forgetSubtree(path) {
    for (const folder of seen) {
      if (folder !== path && !folder.startsWith(path + '/')) continue;
      seen.delete(folder); forget(folder); pending.delete(folder);
    }
  }
  function collect(path, result) {
    const previous = listings.get(path)?.children ?? [];
    forget(path);
    if (result.status === 'rejected') {
      for (const folder of previous) forgetSubtree(folder);
      listings.set(path, { error: result.reason });
      return;
    }
    const names = [], children = new Set();
    for (const entry of result.value.entries) {
      if (entry.type === 'file') { files.add(entry.path); names.push(entry.path); continue; }
      children.add(entry.path);
      if (seen.has(entry.path)) continue;
      seen.add(entry.path); pending.add(entry.path);
    }
    for (const folder of previous) if (!children.has(folder)) forgetSubtree(folder);
    listings.set(path, { files: names, children, truncated: result.value.truncated });
  }
  function publishFiles(searching) {
    let error = null, truncated = false;
    for (const result of listings.values()) {
      if ('error' in result) error = result.error;
      truncated ||= !!result.truncated;
    }
    publish({ files: [...files], searching, truncated, error });
  }
  async function scan() {
    if (request || !pending.size || !active) return;
    const abort = new AbortController(); request = abort;
    publish({ searching: true });
    let updated = Date.now();
    while (pending.size) {
      const batch = [];
      for (const path of pending) {
        batch.push(path);
        if (batch.length === DIRECTORY_BATCH) break;
      }
      const results = await Promise.allSettled(batch.map(path => list(path, abort.signal)));
      // 宿主可能在取消后才返回；旧扫描不能覆盖刷新后的目录。
      if (request !== abort) return;
      results.forEach((result, index) => {
        const path = batch[index];
        if (pending.delete(path)) collect(path, result);
      });
      if (Date.now() - updated >= UPDATE_INTERVAL) { publishFiles(true); updated = Date.now(); }
    }
    request = null;
    publishFiles(false);
  }
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => snapshot,
    activate(value, consumer = 'files') {
      if (value) consumers.add(consumer); else consumers.delete(consumer);
      active = consumers.size > 0;
      if (active) void scan();
      else { cancel(); publish({ searching: false }); }
    },
    invalidate(paths) {
      if (!paths.length) return;
      const parents = new Set();
      for (const path of paths) {
        const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
        if (seen.has(parent)) parents.add(parent);
        if (seen.has(path)) forgetSubtree(path);
      }
      if (!parents.size) return;
      cancel();
      for (const parent of parents) if (seen.has(parent)) pending.add(parent);
      if (active) void scan();
    },
    reset() {
      cancel(); pending.clear(); pending.add(''); seen.clear(); seen.add(''); listings.clear(); files.clear();
      publish({ files: [], searching: false, truncated: false, error: null });
      if (active) void scan();
    },
    dispose() { active = false; cancel(); listeners.clear(); },
  };
}
