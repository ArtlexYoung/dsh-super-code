/** 分屏与独立窗口共用一个 DSH 页面；每个视图只订阅最新画面。 */
export function createSharedBrowser(api) {
  let current, closing = Promise.resolve();
  function createRun() {
    const run = { abort: new AbortController(), viewers: new Set(), connection: null, frame: null, ended: false, error: null, owner: null };
    const notify = () => { for (const viewer of run.viewers) viewer.wake?.(); };
    const previous = closing;
    run.ready = (async () => {
      await previous;
      run.abort.signal.throwIfAborted();
      run.connection = await api.connect(run.abort.signal);
      return run.connection;
    })();
    run.task = (async () => {
      try {
        const connection = await run.ready;
        for await (const frame of connection.frames(run.abort.signal)) { run.frame = frame; notify(); }
      } catch (error) { if (!run.abort.signal.aborted) run.error = error; }
      finally {
        run.ended = true;
        if (current === run) { current = null; closing = run.task; }
        notify();
        await run.connection?.close().catch(() => {});
      }
    })();
    return run;
  }
  return {
    enabled: false,
    availability: signal => api.availability(signal),
    async connect(signal) {
      signal?.throwIfAborted();
      const run = current ||= createRun(), viewer = { wake: null };
      run.viewers.add(viewer); run.owner = viewer;
      let closed = false, stopped = Promise.resolve();
      const close = () => {
        if (closed) return stopped;
        closed = true; signal?.removeEventListener('abort', close); run.viewers.delete(viewer); viewer.wake?.();
        if (run.owner === viewer) run.owner = [...run.viewers].at(-1);
        if (!run.viewers.size) {
          if (current === run) { current = null; closing = run.task; }
          run.abort.abort();
          stopped = run.task;
        }
        return stopped;
      };
      signal?.addEventListener('abort', close, { once: true });
      try { await run.ready; signal?.throwIfAborted(); }
      catch (error) { void close(); throw error; }
      return {
        close,
        activate() { if (!closed) run.owner = viewer; },
        command(action, signal) {
          if (closed || run.ended) return Promise.reject(run.error || new Error('WORKBENCH_BROWSER_CLOSED'));
          if (action.action === 'resize' && run.owner !== viewer) return Promise.resolve({});
          return run.connection.command(action, signal);
        },
        async *frames(signal) {
          let previous;
          const wake = () => viewer.wake?.();
          signal?.addEventListener('abort', wake, { once: true });
          try {
            while (!closed && !signal?.aborted) {
              if (run.frame && run.frame !== previous) { previous = run.frame; yield previous; continue; }
              if (run.ended) { if (run.error) throw run.error; return; }
              await new Promise(resolve => { viewer.wake = resolve; });
              viewer.wake = null;
            }
          } finally { signal?.removeEventListener('abort', wake); await close(); }
        },
      };
    },
  };
}
