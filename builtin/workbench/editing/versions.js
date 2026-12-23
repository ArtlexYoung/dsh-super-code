const lifetime = 7 * 86400000;
export function retainVersions(rows, now) {
  const encoder = new TextEncoder(), keep = [];
  let size = 128;
  for (const row of rows) {
    if (row.time < now - lifetime || row.time > now || keep.length === 40) continue;
    const bytes = encoder.encode(JSON.stringify(row)).length + 1;
    if (size + bytes > 2 * 1024 * 1024) continue;
    keep.push(row); size += bytes;
  }
  return keep;
}

export function versionHistory(storage) {
  let tail = Promise.resolve(), enabled;
  function update(change) {
    const next = tail.then(async () => {
      const saved = await storage.read();
      const old = saved?.data || { enabled: false, rows: [] };
      const now = Date.now(), value = change ? change(old, now) : old;
      const rows = retainVersions(value.rows, now);
      if (value !== old || rows.length !== old.rows.length) await storage.save(JSON.stringify({ enabled: value.enabled, rows }), saved?.revision || 0);
      enabled = value.enabled;
      return { enabled, rows };
    });
    tail = next.catch(() => {});
    return next;
  }
  return {
    list: () => update(),
    configure: (enable, clear) => update(old => ({ enabled: enable, rows: clear ? [] : old.rows })),
    record(path, text) {
      if (enabled === false) return Promise.resolve();
      return update((old, now) => {
        if (!old.enabled || old.rows.find(row => row.path === path)?.text === text) return old;
        const row = { path, time: now, text };
        if (!retainVersions([row], now).length) throw new Error('WORKBENCH_STUDY_SIZE');
        return { enabled: true, rows: [row, ...old.rows] };
      });
    },
  };
}
