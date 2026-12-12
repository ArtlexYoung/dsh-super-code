const CACHE_BLOCKS = 24;
const MAX_WRITE_BYTES = 2 * 1024 ** 2;
const encoder = new TextEncoder();

export function restoreBlockLineEndings(original, edited) {
  const previous = original.replace(/\r\n?/g, '\n');
  if (previous === edited || !original.includes('\r')) return previous === edited ? original : edited;
  let start = 0, tail = 0;
  while (start < Math.min(previous.length, edited.length) && previous[start] === edited[start]) start++;
  while (tail < Math.min(previous.length, edited.length) - start && previous[previous.length - 1 - tail] === edited[edited.length - 1 - tail]) tail++;
  const endings = original.match(/\r\n|\r|\n/g) ?? [];
  const prefixCount = previous.slice(0, start).split('\n').length - 1;
  const tailCount = previous.slice(previous.length - tail).split('\n').length - 1;
  const previousEnd = endings.length - tailCount;
  const defaultEnding = endings[Math.min(prefixCount, endings.length - 1)];
  let line = 0;
  const prefix = edited.slice(0, start).replace(/\n/g, () => endings[line++]);
  const changed = edited.slice(start, edited.length - tail).replace(/\n/g, () => line < previousEnd ? endings[line++] : defaultEnding);
  line = previousEnd;
  const suffix = edited.slice(edited.length - tail).replace(/\n/g, () => endings[line++]);
  return prefix + changed + suffix;
}

export function createLargeBuffer(file, api) {
  const cache = new Map(), requests = new Map(), edits = new Map();
  let source = new AbortController(), saving = false, revision = 0;
  const encoding = file.large.encoding === 'gbk' ? { encoding: 'gbk' } : {};
  const buffer = {
    path: file.path, version: file.version, large: file.large, block: 0, writers: new Set(), saveReview: false,
    get dirty() { return edits.size > 0; },
    get saving() { return saving; },
    get editRevision() { return revision; },
    get text() { return ''; }, get original() { return ''; },
    changes() { return [...edits].map(([block, edit]) => ({ offset: block * buffer.large.blockBytes, text: edit.text })); },
    restore(entry) {
      if (entry.diskVersion !== buffer.version || entry.changes.some(change => change.offset >= buffer.large.size)) throw new Error('WORKBENCH_LARGE_DRAFT_CHANGED');
      for (const { offset, text } of entry.changes) edits.set(offset / buffer.large.blockBytes, { text });
      buffer.block = Math.min(entry.block, Math.ceil(buffer.large.size / buffer.large.blockBytes) - 1);
      buffer.saveReview = true;
      revision++;
    },
    async locate(line, signal) {
      const expected = revision;
      const edits = buffer.changes().map(({ offset, text }) => ({
        offset, breaks: (text.match(/\r\n?|\n/g) || []).length,
        startsWithLF: text.startsWith('\n'), endsWithCR: text.endsWith('\r'), empty: !text,
      }));
      const result = await api.largeLine(buffer.path, { version: buffer.version, line, edits, ...encoding }, signal);
      if (expected !== revision) throw new Error('WORKBENCH_TAB_CHANGED');
      return result;
    },
    cached(block) {
      const edit = edits.get(block);
      if (edit?.original) return { ...edit.original, text: edit.text };
      const value = cache.get(block);
      if (!value) return;
      cache.delete(block); cache.set(block, value);
      if (edit) edit.original = value;
      return edit ? { ...value, text: edit.text } : value;
    },
    read(block) {
      const offset = block * buffer.large.blockBytes;
      if (offset < 0 || (offset !== 0 && offset >= buffer.large.size)) return Promise.resolve(null);
      const cached = buffer.cached(block);
      if (cached) return Promise.resolve(cached);
      if (requests.has(block)) return requests.get(block);
      const signal = source.signal;
      const request = api.largeBlock(buffer.path, { version: buffer.version, offset, ...encoding }, signal).then(value => {
        signal.throwIfAborted();
        cache.set(block, value);
        if (cache.size > CACHE_BLOCKS) cache.delete(cache.keys().next().value);
        const edit = edits.get(block);
        if (edit) edit.original = value;
        return edit ? { ...value, text: edit.text } : value;
      }).finally(() => { if (requests.get(block) === request) requests.delete(block); });
      requests.set(block, request);
      return request;
    },
    edit(block, expected, text) {
      if (saving) throw new Error('WORKBENCH_FILE_BUSY');
      if (text.includes('\0') || /[\uD800-\uDFFF]/u.test(text)) throw new Error('WORKBENCH_NOT_TEXT');
      if (text.length > buffer.large.blockBytes * 4) throw new Error('WORKBENCH_LARGE_EDIT_LIMIT');
      const previous = edits.get(block);
      const original = previous?.original ?? cache.get(block);
      if ((previous?.text ?? original?.text) !== expected) throw new Error('WORKBENCH_CONFLICT');
      if (text === original?.text) edits.delete(block);
      else edits.set(block, { text, original });
      let bytes = 0;
      for (const edit of edits.values()) bytes += encoder.encode(edit.text).length;
      if (edits.size <= 128 && bytes <= MAX_WRITE_BYTES) { revision++; return; }
      if (previous === undefined) edits.delete(block); else edits.set(block, previous);
      throw new Error('WORKBENCH_LARGE_EDIT_LIMIT');
    },
    async save() {
      if (!edits.size) return;
      saving = true;
      try {
        buffer.replace(await api.saveLarge(buffer.path, { version: buffer.version, changes: buffer.changes(), ...encoding }));
      } finally { saving = false; }
    },
    replace(result) {
      revision++;
      source.abort(); source = new AbortController();
      buffer.version = result.version;
      buffer.saveReview = false;
      buffer.large = { ...buffer.large, size: result.size };
      buffer.block = Math.max(0, Math.min(buffer.block, Math.ceil(result.size / buffer.large.blockBytes) - 1));
      edits.clear(); cache.clear(); requests.clear(); buffer.writers.clear();
    },
  };
  return buffer;
}
