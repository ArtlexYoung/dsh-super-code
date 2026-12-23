// The review agent reads saved files. Git index contents are never passed as working text.
export function reviewCandidates(state, panel) {
  const diff = panel?.kind === 'git' && (panel.state?.gitTab ?? 'changes') === 'changes'
    ? panel.state?.gitDiff : undefined;
  const paths = [];
  for (const file of state.changes) {
    if (!file.worktree || file.conflict || /[\x00-\x1f]/.test(file.path) || file.path !== file.path.trim()) continue;
    const selected = diff?.path === file.path && diff.version === state.version;
    if (selected && diff.binary) continue;
    const entry = { path: file.path, mixed: file.head !== file.stage && file.stage !== file.worktree, selected };
    if (selected) { paths.unshift(entry); continue; }
    paths.push(entry);
  }
  return paths;
}

export function isGitRead(action) {
  return ['status', 'diff', 'conflict', 'stats', 'commitFiles', 'historyPage', 'branchDiff', 'historyDiff', 'lineHistory', 'lineHistoryDiff'].includes(action);
}

/** 两个侧栏共享仓库快照；只为可见行计算增删数量。 */
export function createChanges(git, describe) {
  let snapshot = { state: null, sources: [], stats: new Map(), busy: false, error: '', statsError: '' };
  let loading, statistics, timer, disposed = false, foreground = 0, stateRequest = 0;
  const subscribers = new Set(), wanted = new Set(), windows = new Map();
  const publish = patch => { if (disposed) return; snapshot = { ...snapshot, ...patch }; for (const listener of subscribers) listener(); };
  function updateWanted() {
    wanted.clear();
    for (const paths of windows.values()) for (const path of paths) if (!snapshot.stats.has(path)) wanted.add(path);
  }
  function accept(result) {
    if (result.kind !== 'state') return;
    const changed = snapshot.state?.version !== result.state.version;
    if (changed) { statistics?.abort(); statistics = null; wanted.clear(); }
    publish({ state: result.state, sources: result.sources || [], stats: changed ? new Map() : snapshot.stats, error: '', statsError: changed ? '' : snapshot.statsError });
  }
  async function refresh() {
    if (loading) return loading.work;
    clearTimeout(timer); timer = null;
    const abort = new AbortController(); publish({ busy: true });
    const work = (async () => {
      try { await run({ action: 'status' }, abort.signal); }
      catch { /* The current status request reports its own failure. */ }
      finally { if (loading?.abort === abort) { loading = null; publish({ busy: false }); } }
    })();
    loading = { abort, work }; return work;
  }
  async function run(input, signal) {
    foreground++; statistics?.abort(); statistics = null;
    // A foreground status read covers earlier file events. Later saves still need their own refresh.
    const pendingRefresh = input.action === 'status' && timer;
    if (pendingRefresh) { clearTimeout(timer); timer = null; }
    const sequence = input.action === 'status' || !isGitRead(input.action) ? ++stateRequest : null;
    try {
      const result = await git(input, signal);
      if (!signal?.aborted && sequence === stateRequest) accept(result);
      return result;
    } catch (error) {
      if (input.action === 'status' && !signal?.aborted && sequence === stateRequest) publish({ error: describe(error) });
      throw error;
    } finally {
      if (pendingRefresh && signal?.aborted && sequence === stateRequest) invalidate();
      foreground--; updateWanted(); void collect();
    }
  }
  async function refreshAfterPending() {
    if (loading) await loading.work;
    if (subscribers.size) void refresh();
  }
  function invalidate({ immediate = false } = {}) {
    if (!subscribers.size) return;
    if (immediate) {
      clearTimeout(timer); timer = null;
      void refreshAfterPending();
      return;
    }
    if (timer) return;
    timer = setTimeout(() => { timer = null; void refreshAfterPending(); }, 500);
  }
  async function collect() {
    if (disposed || foreground || !subscribers.size || statistics || !wanted.size || !snapshot.state?.exists) return;
    const abort = new AbortController(), version = snapshot.state.version;
    statistics = abort;
    try {
      while (wanted.size && !abort.signal.aborted) {
        const paths = [...wanted].filter(path => !snapshot.stats.has(path)).slice(0, 16);
        if (!paths.length) { wanted.clear(); break; }
        paths.forEach(path => wanted.delete(path));
        const result = await git({ action: 'stats', paths, version, ...(snapshot.state.visibleStats ? { visible: true } : {}) }, abort.signal);
        if (abort.signal.aborted || snapshot.state.version !== result.version) return;
        const stats = new Map(snapshot.stats);
        for (const value of result.stats) stats.set(value.path, value);
        publish({ stats });
      }
      if (!abort.signal.aborted && snapshot.statsError) publish({ statsError: '' });
    } catch (error) {
      if (!abort.signal.aborted) {
        wanted.clear(); publish({ statsError: describe(error) });
        if (error.message.includes('WORKBENCH_GIT_STALE')) invalidate();
      }
    } finally { if (statistics === abort) statistics = null; }
  }
  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
        if (!subscribers.size) {
          loading?.abort.abort(); loading = null; statistics?.abort(); statistics = null;
          wanted.clear(); windows.clear(); clearTimeout(timer); timer = null; publish({ busy: false });
        }
      };
    },
    accept, refresh, invalidate, run,
    reset() {
      stateRequest++; loading?.abort.abort(); loading = null; statistics?.abort(); statistics = null;
      clearTimeout(timer); timer = null; wanted.clear(); windows.clear();
      publish({ state: null, sources: [], stats: new Map(), busy: false, error: '', statsError: '' });
      invalidate();
    },
    visible(paths, owner = 'default') {
      windows.set(owner, paths); updateWanted();
      void collect();
    },
    forget(owner) {
      windows.delete(owner); updateWanted();
      if (!windows.size) { statistics?.abort(); statistics = null; }
    },
    async diff(path, signal) {
      if (!snapshot.state) throw new Error('WORKBENCH_GIT_STALE');
      return (await run({ action: 'diff', path, side: 'total', version: snapshot.state.version }, signal)).diff;
    },
    dispose() { disposed = true; loading?.abort.abort(); statistics?.abort(); clearTimeout(timer); subscribers.clear(); },
  };
}

// Only changed lines and their immediate context leave this read-only preview.
export async function stagedSnapshot(git, signal) {
  const { state } = await git({ action: 'status' }, signal);
  const parts = [], omitted = [];
  let length = 0;
  for (const file of state.changes) {
    if (file.head === file.stage && !file.conflict) continue;
    if (file.conflict || parts.length >= 30 || length >= 40000) { omitted.push(file.path); continue; }
    const { diff } = await git({ action: 'diff', path: file.path, version: state.version, side: 'staged' }, signal);
    if (diff.binary) { omitted.push(file.path); continue; }
    const lines = diff.lines.flatMap((line, index, all) => {
      if (line.kind === 'context' && all[index - 1]?.kind !== 'removed' && all[index - 1]?.kind !== 'added'
        && all[index + 1]?.kind !== 'removed' && all[index + 1]?.kind !== 'added') return [];
      return [(line.before ?? '-') + '/' + (line.after ?? '-') + ' ' + (line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ') + line.text];
    });
    const part = JSON.stringify(file.path) + (file.stage === 0 ? ' (deleted)' : '') + '\n' + lines.join('\n');
    if (!lines.length || length + part.length > 40000) { omitted.push(file.path); continue; }
    parts.push(part); length += part.length;
  }
  return { version: state.version, content: parts.join('\n\n'), omitted };
}
