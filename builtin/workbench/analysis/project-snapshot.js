// A detached workbench may be reopened before its symbol cache reaches disk.
const detached = new Set();

async function readSnapshot(api, previous, force, signal) {
  const changes = new Map(), removed = [], cached = Object.create(null);
  let completed;
  for await (const event of api.projectSnapshot({ revision: previous?.revision, force }, signal)) {
    if (event.kind === 'done') completed = event;
    if (event.kind === 'removed') removed.push(...event.paths);
    if (event.kind !== 'files') continue;
    for (const { path, version, cached: entry } of event.files) {
      changes.set(path, version);
      if (entry) cached[path] = entry;
    }
  }
  signal.throwIfAborted();
  // The Remote adapter returns an empty stream only when this method is unavailable.
  if (!completed) return;
  if (!completed.reset && !previous) throw new Error('WORKBENCH_REMOTE');
  let versions = changes;
  if (!completed.reset) {
    versions = previous.versions;
    if (changes.size || removed.length) {
      versions = new Map(versions);
      for (const [path, version] of changes) versions.set(path, version);
      for (const path of removed) versions.delete(path);
    }
  }
  const delta = !completed.reset && previous.indexed ? { changed: changes.keys(), removed } : undefined;
  return { revision: completed.revision, versions, cached, delta, deferredIndexWrite: true };
}

export function createProjectSnapshots(api, index) {
  const symbols = new Map();
  let scanned;
  function clear() {
    detached.delete(clear);
    scanned = undefined;
    symbols.clear();
    index.clear();
  }
  function detach() {
    if (!scanned) return clear();
    detached.add(clear);
    if (detached.size <= 2) return;
    const oldest = detached.values().next().value;
    oldest();
  }
  async function read(force, signal) {
    const snapshot = api.projectSnapshot && await readSnapshot(api, scanned, force, signal);
    signal.throwIfAborted();
    const listing = snapshot || await api.project(signal);
    signal.throwIfAborted();
    // The directory may already be current while its symbols are only partly built.
    // Never let an interrupted legacy refresh leave a usable incremental base behind.
    const base = snapshot && { revision: snapshot.revision, versions: snapshot.versions, indexed: false };
    scanned = base;
    const { versions, delta, cached } = listing;
    for (const path of delta?.removed ?? symbols.keys()) if (!versions?.has(path)) symbols.delete(path);
    const metadata = [];
    return {
      versions, delta, files: listing.files, truncated: listing.truncated,
      // Prefetch and the eventual read must agree, even when an intervening edit changes the choice.
      source(path, doc) {
        if (doc?.dirty) return 'buffer';
        const version = versions?.get(path), remembered = symbols.get(path);
        const matches = version !== undefined && (!doc || doc.version === version);
        if (matches && remembered?.version === version && remembered.encoding === (doc?.encoding ?? 'utf8')
          && index.files.get(path)?.key === remembered.key) return 'indexed';
        if (cached && Object.hasOwn(cached, path) && (!doc || matches && !doc.large && doc.encoding !== 'gbk')) return 'cache';
        if (doc && !doc.large && matches) return 'buffer';
        return 'disk';
      },
      restore(path, encoding = 'utf8') {
        const entry = cached[path];
        index.restore(path, entry);
        symbols.set(path, { version: entry.version, key: entry.key, encoding });
      },
      remember(path, version, key, encoding = 'utf8') {
        symbols.set(path, { version, key, encoding });
        if (api.storeIndex && encoding !== 'gbk' && /^[a-z]+:[a-f0-9]{64}$/.test(key)) metadata.push({ path, version, key });
      },
      forget(path) { symbols.delete(path); },
      complete() { if (base) base.indexed = true; },
      persist: waitForFileChanges => persistSymbols(api, index, metadata, listing.deferredIndexWrite === true, signal, waitForFileChanges),
    };
  }
  return { read, attach: () => detached.delete(clear), detach, clear };
}

async function persistSymbols(api, index, metadata, deferWrite, signal, waitForFileChanges) {
  if (!metadata.length) return;
  // 让索引状态先呈现，再为缓存上传分批编码，避免同时保留多批符号副本。
  await new Promise(resolve => setTimeout(resolve, 0));
  await waitForFileChanges();
  const encoder = new TextEncoder(), uploadLimit = 8 * 1024 * 1024;
  const batchTarget = deferWrite ? 1024 * 1024 : uploadLimit;
  let batch = [], bytes = 2;
  let yielding = performance.now();
  for (const { path, version, key } of metadata) {
    if (performance.now() - yielding >= 8) {
      await new Promise(resolve => setTimeout(resolve, 0));
      yielding = performance.now();
    }
    signal.throwIfAborted();
    const entry = index.files.get(path);
    if (entry?.key !== key) continue;
    const value = { path, version, key, filter: Array.from(entry.filter), symbols: index.declarations(path).map(({ name, offset, line, character, kind }) => ({ name, offset, line, character, kind })) };
    const serialized = JSON.stringify(value), size = encoder.encode(serialized).length;
    if (size + 2 > uploadLimit) continue;
    // RPC 会再编码整个请求。支持延迟落盘时，分小批传输，最后一批统一写入。
    if (batch.length && bytes + size + 1 > batchTarget) {
      await waitForFileChanges();
      signal.throwIfAborted();
      const encoded = `[${batch.join(',')}]`;
      await api.storeIndex(deferWrite ? `{"pending":${encoded}}` : encoded, signal);
      batch = []; bytes = 2;
      yielding = performance.now();
    }
    bytes += size + Number(batch.length > 0); batch.push(serialized);
  }
  signal.throwIfAborted();
  if (batch.length) {
    await waitForFileChanges();
    signal.throwIfAborted();
    await api.storeIndex(`[${batch.join(',')}]`, signal);
  }
}
