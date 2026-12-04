const schema = { parse(value) { if (typeof value !== 'string') throw new Error('Expected string'); return value; } };
const codec = { mode: 'strict', typeSymbol: 'string', schema, create: () => schema };
export const descriptors = Object.entries({ browserAvailability: ['sessionId'], browserConnect: ['sessionId'], browserCommand: ['sessionId', 'id', 'content'], browserFrames: ['sessionId', 'id'], list: ['sessionId', 'path'], read: ['sessionId', 'path'], openFile: ['sessionId', 'path'], openEncodedFile: ['sessionId', 'path', 'encoding'], openChangedFile: ['sessionId', 'path', 'content'], largeBlock: ['sessionId', 'path', 'content'], largeLine: ['sessionId', 'path', 'content'], saveLarge: ['sessionId', 'path', 'content'], formatJson: ['sessionId', 'path', 'content'], save: ['sessionId', 'content'], project: ['sessionId'], projectSnapshot: ['sessionId', 'content'], projectChanges: ['sessionId'], storeIndex: ['sessionId', 'content'], environments: ['sessionId', 'content'], languageSources: ['sessionId', 'content'], searchProject: ['sessionId', 'content'], fileOperation: ['sessionId', 'content'], directory: ['sessionId'], recoverDirectory: ['sessionId', 'content'], assist: ['sessionId', 'content'], translate: ['sessionId', 'content'], models: ['sessionId'], fonts: ['sessionId'], git: ['sessionId', 'content'], reading: ['sessionId', 'content'], openWindow: ['sessionId', 'native'], windowEvents: ['sessionId', 'id'], windowMessage: ['sessionId', 'id', 'content'], closeWindow: ['sessionId', 'id'] }).map(([method, names]) => ({
  id: `dsh-super-code:superCodeWorkbench/${method}`, service: 'superCodeWorkbench', namespace: 'superCodeWorkbench', method,
  ...(['assist', 'translate', 'git', 'reading', 'projectSnapshot', 'projectChanges', 'searchProject', 'languageSources', 'windowEvents', 'browserFrames'].includes(method) ? { mode: 'stream' } : {}),
  invocation: { kind: 'direct' }, parameters: names.map(name => ({ name, wire: name, source: 'json', codec })),
  cancellation: { parameter: 'signal' }, result: { mode: 'src-json' },
}));

function missingStream(error) {
  return ['gateway/invocation-unavailable', 'gateway/definition-unavailable', 'gateway/method-unavailable'].includes(error?.code) ||
    /no active Remote method exports this endpoint|strict definition was withdrawn/.test(error?.message ?? '');
}

export function workspaceApi(remote, sessionId) {
  async function call(method, args, signal) {
    const result = await remote[method](sessionId, ...args, signal);
    if (!result.ok) throw new Error(result.error?.message || 'WORKBENCH_REMOTE');
    return result.value;
  }
  async function response(method, content, signal, progress) {
    let result;
    for await (const value of remote[method](sessionId, JSON.stringify(content), signal)) {
      signal?.throwIfAborted();
      if (value.kind === 'delta' || value.kind === 'thinking') progress?.(value);
      else result = value;
    }
    signal?.throwIfAborted();
    if (!result) throw new Error('WORKBENCH_MODEL_INCOMPLETE');
    return result;
  }
  return {
    browser: {
      availability: signal => call('browserAvailability', [], signal),
      async connect(signal) {
        const id = await call('browserConnect', [], signal);
        return {
          command: (content, signal) => call('browserCommand', [id, JSON.stringify(content)], signal),
          frames: signal => remote.browserFrames(sessionId, id, signal),
          close: () => call('browserCommand', [id, JSON.stringify({ action: 'stop' })]),
        };
      },
    },
    windows: {
      open: (native, signal) => call('openWindow', [String(native)], signal),
      events: (id, signal) => remote.windowEvents(sessionId, id, signal),
      send: (id, content, signal) => call('windowMessage', [id, content], signal),
      close: (id, signal) => call('closeWindow', [id], signal),
    },
    list: (path, signal) => call('list', [path], signal),
    async openFile(path, signal) {
      try {
        return await call('openFile', [path], signal);
      } catch (error) {
        signal?.throwIfAborted();
        // An updated renderer can load while the running host still has the previous route table.
        if (!(error instanceof Error) || !error.message.endsWith('transport failure for /api/superCodeWorkbench/openFile: HTTP 404')) throw error;
        return call('read', [path], signal);
      }
    },
    openEncodedFile: (path, encoding, signal) => call('openEncodedFile', [path, encoding], signal),
    async openChangedFile(path, version, encoding, signal) {
      if (typeof remote.openChangedFile !== 'function') return;
      try { return await call('openChangedFile', [path, JSON.stringify({ version, encoding })], signal); }
      catch (error) {
        signal?.throwIfAborted();
        if (!missingStream(error) && !error?.message?.endsWith('transport failure for /api/superCodeWorkbench/openChangedFile: HTTP 404')) throw error;
      }
    },
    largeBlock: (path, content, signal) => call('largeBlock', [path, JSON.stringify(content)], signal),
    largeLine: (path, content, signal) => call('largeLine', [path, JSON.stringify(content)], signal),
    saveLarge: (path, content, signal) => call('saveLarge', [path, JSON.stringify(content)], signal),
    formatJson: (path, content, signal) => call('formatJson', [path, JSON.stringify(content)], signal),
    read: (path, signal) => call('read', [path], signal),
    save: (content, signal) => call('save', [JSON.stringify(content)], signal),
    project: signal => call('project', [], signal),
    async *projectSnapshot(content, signal) {
      if (typeof remote.projectSnapshot !== 'function') return;
      let started = false, finished = false;
      try {
        for await (const event of remote.projectSnapshot(sessionId, JSON.stringify(content), signal)) {
          signal?.throwIfAborted();
          if (finished) throw new Error('WORKBENCH_REMOTE');
          started = true;
          finished = event.kind === 'done';
          yield event;
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (!started && missingStream(error)) return;
        throw error;
      }
      if (!finished) throw new Error('WORKBENCH_REMOTE');
    },
    async *projectChanges(signal) {
      if (typeof remote.projectChanges !== 'function') return;
      try { yield* remote.projectChanges(sessionId, signal); }
      catch (error) {
        signal?.throwIfAborted();
        if (!missingStream(error)) throw error;
      }
    },
    storeIndex: (entries, signal) => call('storeIndex', [typeof entries === 'string' ? entries : JSON.stringify(entries)], signal),
    environments: (paths, signal) => call('environments', [JSON.stringify(paths)], signal),
    async *languageSources(content, signal) {
      let complete = false;
      for await (const event of remote.languageSources(sessionId, JSON.stringify(content), signal)) {
        signal?.throwIfAborted();
        if (complete) throw new Error('WORKBENCH_REMOTE');
        if (event.kind === 'done') complete = true;
        yield event;
      }
      if (!complete) throw new Error('WORKBENCH_REMOTE');
    },
    async *searchProject(content, signal) {
      let complete = false;
      for await (const event of remote.searchProject(sessionId, JSON.stringify(content), signal)) {
        signal?.throwIfAborted();
        if (complete) throw new Error('WORKBENCH_REMOTE');
        if (event.kind === 'done') complete = true;
        yield event;
      }
      signal?.throwIfAborted();
      if (!complete) throw new Error('WORKBENCH_REMOTE');
    },
    fileOperation: (content, signal) => call('fileOperation', [JSON.stringify(content)], signal),
    models: signal => call('models', [], signal),
    fonts: signal => call('fonts', [], signal),
    assist: (content, signal, progress) => response('assist', content, signal, progress),
    translate: (content, signal, progress) => response('translate', content, signal, progress),
    async *reading(content, signal) {
      let complete = false;
      for await (const value of remote.reading(sessionId, JSON.stringify(content), signal)) {
        signal?.throwIfAborted();
        if (complete) throw new Error('READING_FORMAT');
        if (value.kind === 'done') complete = true;
        yield value;
      }
      signal?.throwIfAborted();
      if (!complete) throw new Error('WORKBENCH_MODEL_INCOMPLETE');
    },
    async git(content, signal) {
      let result;
      for await (const value of remote.git(sessionId, JSON.stringify(content), signal)) result = value;
      if (!result) throw new Error('WORKBENCH_GIT_INCOMPLETE');
      return result;
    },
  };
}
