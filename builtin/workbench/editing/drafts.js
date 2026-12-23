import { createBuffer } from '../buffer.js';
import { createLargeBuffer } from './large-buffer.js';
import { asText, textChanges } from './history.js';
import { readTextFile } from './file-format.js';

export function captureDraft(doc) {
  const encoding = doc.large?.encoding ?? doc.encoding;
  const common = { path: doc.path, diskVersion: doc.version, ...(encoding === 'gbk' ? { encoding } : {}) };
  return doc.large ? { kind: 'large', ...common, block: doc.block, changes: doc.changes() }
    : { ...common, text: doc.text, original: doc.original };
}

/** 恢复只进入编辑缓冲，保留原磁盘基线供现有保存冲突流程核对。 */
export function restoreDraft(editing, entry) {
  const { project, binding, owner } = editing;
  return project.exclusive(async () => {
    const { api } = editing, path = entry.path;
    const encoding = entry.encoding ?? (project.documents.get(path)?.large?.encoding ?? project.documents.get(path)?.encoding);
    const disk = entry.kind !== 'large' ? await readTextFile(api, path, encoding)
      : encoding === 'gbk' && api.openEncodedFile ? await api.openEncodedFile(path, 'gbk') : await api.openFile(path);
    if (editing.project !== project || editing.binding !== binding) throw new Error('WORKBENCH_PROJECT_CHANGED');
    if (entry.verifyDisk && disk.version !== entry.diskVersion) throw new Error('WORKBENCH_CONFLICT');
    let doc = project.documents.get(entry.path);
    if (doc?.dirty) throw new Error('WORKBENCH_RECOVERY_DIRTY');
    if (entry.kind === 'large') {
      if (!disk.large || !disk.large.writable || disk.version !== entry.diskVersion) throw new Error('WORKBENCH_LARGE_DRAFT_CHANGED');
      const buffer = doc?.large && doc.version === disk.version && doc.large.encoding === disk.large.encoding ? doc : createLargeBuffer(disk, api);
      editing.cancel(path);
      buffer.restore(entry); buffer.writers.add(owner);
      project.documents.set(entry.path, buffer);
      project.publish({ kind: 'largeEdit', path: entry.path });
      return;
    }
    if (!doc) { doc = createBuffer(disk); project.documents.set(entry.path, doc); }
    if (doc.large) throw new Error('WORKBENCH_DRAFT_CHANGED');
    const before = asText(doc.text), after = asText(entry.text), changes = textChanges(before, after);
    editing.cancel(entry.path);
    if (disk.text === entry.text) { editing.acceptDisk(doc, disk); project.publish({ kind: 'saved', path: entry.path }); return; }
    doc.original = entry.original; doc.version = entry.diskVersion; doc.encoding = disk.encoding || 'utf8';
    project.history.record(owner, { kind: 'text', path: entry.path, before, after, changes });
    editing.applyText(entry.path, changes);
    doc.saveReview = true;
    project.publish({ kind: 'saved', path: entry.path });
  });
}
