import { openSearchPanel } from '@codemirror/search';
import { startCompletion } from '@codemirror/autocomplete';
import { editingCommands } from './editor/input.js';
import { openCodeHistory } from './git/history.js';

export function isSavingCurrentFile({ file, savingPath, largeFile }) {
  return Boolean(file && (file === savingPath || largeFile?.buffer.saving));
}

/** 只取会影响命令显示或执行的状态，让工具栏跳过光标和文档内容更新。 */
export function workbenchCommandState(snapshot, current = snapshot.tabs?.find(item => item.path === snapshot.file && item.kind === 'file')) {
  return {
    file: snapshot.file, editorKind: snapshot.editorKind, saveConflict: snapshot.saveConflict,
    canReopenTab: snapshot.canReopenTab, back: snapshot.back, forward: snapshot.forward, indexing: snapshot.indexing,
    hasFile: Boolean(current), largeFile: Boolean(snapshot.largeFile), dirty: Boolean(current?.dirty), saving: isSavingCurrentFile(snapshot),
    canSaveAll: Boolean(snapshot.unsaved?.length && !snapshot.saveBatch?.busy),
  };
}

export function workbenchCommands(workbench, snapshot, t, toggleFocus, current) {
  return commandsForState(workbench, workbenchCommandState(snapshot, current), t, toggleFocus);
}

/** 工具栏和命令搜索共用可用条件与执行逻辑。 */
export function commandsForState(workbench, state, t, toggleFocus) {
  const withEditor = run => () => { const view = workbench.view(); if (view) { view.focus(); run(view); } };
  return {
    browser: { run: () => workbench.openBrowser?.(), disabled: !workbench.browser },
    goToLine: { run: () => workbench.panel({ kind: 'goToLine', path: state.file }), disabled: !state.hasFile || state.editorKind !== 'file' },
    navigateFiles: { run: () => workbench.panel({ kind: 'navigate', query: '' }) },
    navigateSymbols: { run: () => workbench.panel({ kind: 'navigate', query: '@' }), disabled: !state.hasFile },
    navigateProjectSymbols: { run: () => workbench.panel({ kind: 'navigate', query: '#' }) },
    commandPalette: { run: () => workbench.panel({ kind: 'navigate', query: '>' }) },
    readingFocus: { run: toggleFocus, disabled: !state.hasFile || !toggleFocus },
    saveConflict: { run: () => workbench.panel({ kind: 'saveConflict', path: state.saveConflict || state.file }), disabled: !state.hasFile },
    reopenTab: { run: () => workbench.reopenTab(), disabled: !state.canReopenTab },
    back: { run: () => workbench.move(-1), disabled: !state.back },
    forward: { run: () => workbench.move(1), disabled: !state.forward },
    find: { run: withEditor(openSearchPanel), disabled: !state.hasFile },
    replace: { run: withEditor(editingCommands.replace), disabled: !state.hasFile },
    project: { run: () => workbench.panel({ kind: 'search' }) },
    projectReplace: { run: () => workbench.panel({ kind: 'projectReplace' }) },
    definition: { run: workbench.definition, disabled: !state.hasFile || state.largeFile },
    complete: { run: withEditor(startCompletion), disabled: !state.hasFile },
    parameters: { run: withEditor(editingCommands.parameters), disabled: !state.hasFile },
    codeHistory: { run: () => openCodeHistory(workbench, t), disabled: !state.hasFile },
    refresh: { run: workbench.refresh, disabled: state.indexing },
    window: { run: workbench.external ? workbench.returnToHost : workbench.openWindow },
    drafts: { run: () => workbench.panel({ kind: 'drafts' }) },
    saveAll: { run: () => { workbench.panel({ kind: 'drafts' }); return workbench.saveAll(); }, disabled: !state.canSaveAll },
    save: { run: () => { workbench.view()?.focus(); return workbench.save(); }, disabled: !state.dirty || state.saving },
    git: { run: () => workbench.panel({ kind: 'git' }) },
    settings: { run: () => workbench.panel({ kind: 'settings' }) },
    undo: { run: () => workbench.undo() }, redo: { run: () => workbench.undo('redo') },
  };
}
