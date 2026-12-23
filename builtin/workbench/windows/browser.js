import { uniqueId } from '../id.js';

export const DRAFT_APPEND_LIMIT = 24000;

/** 浏览器仍由原工作台持有；窗口只转发受限操作与最新画面。 */
export function exposeBrowser(workbench, calls, cleanups) {
  const connections = new Map();
  const get = id => {
    const connection = connections.get(id);
    if (!connection) throw new Error('WORKBENCH_BROWSER_CLOSED');
    return connection;
  };
  Object.assign(calls, {
    async 'browser.availability'(_args, signal) {
      if (!workbench.browser) throw new Error('WORKBENCH_BROWSER_UNAVAILABLE');
      return { ...await workbench.browser.availability(signal), enabled: workbench.browser.enabled };
    },
    'browser.appendDraft'([text]) {
      if (typeof text !== 'string' || !text || text.length > DRAFT_APPEND_LIMIT || !workbench.browser?.appendDraft) throw new Error('WORKBENCH_BROWSER_DRAFT');
      return workbench.browser.appendDraft(text);
    },
    async 'browser.connect'(_args, signal) {
      if (!workbench.browser || connections.size >= 16) throw new Error('WORKBENCH_BROWSER_BUSY');
      const connection = await workbench.browser.connect(signal), id = uniqueId();
      connections.set(id, connection); return id;
    },
    'browser.activate': ([id]) => get(id).activate(),
    'browser.command': ([id, action], signal) => get(id).command(action, signal),
    async 'browser.frames'([id], signal, progress) {
      const connection = get(id);
      try { for await (const frame of connection.frames(signal)) await progress(frame); }
      finally { connections.delete(id); await connection.close(); }
    },
    async 'browser.close'([id]) {
      const connection = connections.get(id); connections.delete(id); await connection?.close();
    },
  });
  cleanups.push(() => { for (const connection of connections.values()) void connection.close(); connections.clear(); });
}

export function createWindowBrowser(requests) {
  const api = {
    enabled: false,
    appendDraft: text => requests.request('browser.appendDraft', [text]),
    async availability(signal) {
      const result = await requests.request('browser.availability', [], { signal });
      api.enabled = result.enabled; return result;
    },
    async connect(signal) {
      const id = await requests.request('browser.connect', [], { signal });
      return {
        activate: () => requests.request('browser.activate', [id]),
        command: (action, signal) => requests.request('browser.command', [id, action], { signal }),
        close: () => requests.request('browser.close', [id]),
        async *frames(signal) {
          let latest, wake, done = false, failure;
          const work = requests.request('browser.frames', [id], { signal, progress(value) { latest = value; wake?.(); } })
            .catch(error => { failure = error; }).finally(() => { done = true; wake?.(); });
          while (!done || latest) {
            if (latest) { const value = latest; latest = null; yield value; continue; }
            await new Promise(resolve => { wake = resolve; });
          }
          await work; if (failure) throw failure;
        },
      };
    },
  };
  return api;
}
