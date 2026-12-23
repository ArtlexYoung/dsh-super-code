import { ChangeSet } from '@codemirror/state';
import { searchMatches, replacementText, searchPathFilter } from '../../../src/workbench/search-query.ts';
import { asText } from './history.js';

export function replacementChange(text, query, skipped = []) {
  const source = text.toString();
  const excluded = new Set(skipped);
  return ChangeSet.of([...searchMatches(source, query)].filter((_, index) => !excluded.has(index)).map(match => ({ from: match.index, to: match.index + match[0].length,
    insert: query.regexp ? replacementText(source, match, query.replace) : query.replace })), text.length);
}

/** 预览与写入使用同一份版本检查和替换计算，预览本身不修改缓冲。 */
export async function readReplacement(api, project, match, query, signal) {
  if (!searchPathFilter(query).file(match.path)) throw new Error('WORKBENCH_SEARCH_SCOPE');
  const loaded = await api.read(match.path, signal);
  signal.throwIfAborted();
  if (loaded.version !== match.version || project.documents.get(match.path)?.dirty) throw new Error('WORKBENCH_CONFLICT');
  const before = asText(loaded.text), changes = replacementChange(before, query, match.skippedMatches);
  return { loaded, before, changes, after: changes.apply(before) };
}

export function remainingReplacements(preview, paths) {
  const completed = new Set(paths), rows = preview.rows.filter(row => !completed.has(row.path));
  if (!rows.length) return null;
  return { ...preview, rows, selected: preview.selected.filter(path => !completed.has(path)), active: completed.has(preview.active) ? null : preview.active };
}

/** 已成功的文件逐项记账；取消或冲突不会抹掉已应用部分的撤销入口。 */
export async function replaceProject({ api, project, owner, matches, query, applyText, persist, progress, signal }) {
  const result = { changed: [], failed: [] };
  let publishedAt = -Infinity, publishedCount = 0;
  const notify = () => {
    const completed = result.changed.length + result.failed.length;
    if (completed === publishedCount) return;
    publishedCount = completed;
    progress({ ...result, changed: result.changed.slice(), failed: result.failed.slice() });
  };
  try {
    let cursor = 0;
    while (cursor < matches.length) {
      signal.throwIfAborted();
      await project.exclusive(async () => {
        signal.throwIfAborted();
        const stopReads = new AbortController(), readSignal = AbortSignal.any([signal, stopReads.signal]);
        const prepared = new Map();
        try {
          while (prepared.size < 6 && cursor < matches.length) {
            const match = matches[cursor];
            if (prepared.has(match.path)) break;
            prepared.set(match.path, readReplacement(api, project, match, query, readSignal)
              .then(value => ({ value }), error => ({ error })));
            cursor++;
          }
          // 提前读取下一文件。写入按预览顺序进行，停止后只记录已发出的保存。
          for (const [path, ready] of prepared) {
            signal.throwIfAborted();
            try {
              const replacement = await ready;
              signal.throwIfAborted();
              if ('error' in replacement) throw replacement.error;
              if (project.documents.get(path)?.dirty) throw new Error('WORKBENCH_CONFLICT');
              const { loaded, before, changes, after } = replacement.value;
              if (!before.eq(after)) {
                await persist(path, loaded, after, signal);
                project.history.record(owner, { kind: 'text', path, before, after, changes, saved: true });
                applyText(path, loaded, changes);
                result.changed.push(path);
              }
            } catch (error) {
              if (signal.aborted) throw error;
              result.failed.push({ path, error });
            }
            const now = performance.now();
            if (now - publishedAt >= 80) { notify(); publishedAt = now; }
          }
        } finally { stopReads.abort(); }
      });
    }
  } finally { notify(); }
  return result;
}
