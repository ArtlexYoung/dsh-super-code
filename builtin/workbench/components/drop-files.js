import { errorText, message } from '../locales.js';
import { MAX_IMPORT_BYTES } from '../../../src/workbench/import-limit.ts';

export function acceptFileDrag(event) {
  if (!event.dataTransfer.types.includes('Files') || event.target.closest('.sc-wb-conversation,[data-workbench-dialog]')) return false;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = 'copy';
  return true;
}

function readFile(file, folders) {
  if (folders.has(file.name)) throw new Error('WORKBENCH_IMPORT_DIRECTORY');
  if (file.size > MAX_IMPORT_BYTES) throw new Error('WORKBENCH_IMPORT_SIZE');
  if (/[/\\]/.test(file.name) || ['.', '..'].includes(file.name)) throw new Error('WORKBENCH_PATH');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function dropFiles(event, groups, t, fileContext) {
  if (!acceptFileDrag(event)) return;
  const container = event.currentTarget, project = fileContext?.()?.current;
  const current = () => container.isConnected && fileContext?.()?.current === project;
  const row = event.target.closest('[data-tree-path]')?.dataset;
  const directory = row?.treeType === 'directory' ? row.treePath : row?.treePath.split('/').slice(0, -1).join('/');
  const id = event.target.closest('[data-editor-group]')?.dataset.editorGroup;
  const layout = groups.snapshot(), pane = layout.panes.find(({ pane }) => String(pane.id) === id)?.pane || layout.active;
  groups.activate(pane);
  const view = pane.workbench, errors = [];
  const folders = new Set(Array.from(event.dataTransfer.items || [], item => item.webkitGetAsEntry?.()).filter(entry => entry?.isDirectory).map(entry => entry.name));
  for (const file of Array.from(event.dataTransfer.files)) {
    try {
      const path = directory ? directory + '/' + file.name : file.name;
      const data = await readFile(file, folders);
      if (!current()) return;
      await view.fileOperation({ action: 'importFile', path, data });
      if (!current()) return;
      try { await view.visit({ file: path, keep: true }, false, { reportError: false }); }
      catch (error) { errors.push(message(t, 'importPreviewFailed', { path, reason: errorText(error, t) })); }
    } catch (error) { errors.push(file.name + ' · ' + errorText(error, t)); }
  }
  if (errors.length) view.fail(new Error(errors.join(' · ')));
}
