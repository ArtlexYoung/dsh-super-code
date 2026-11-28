const views = [
  { id: 'workbench', view: 'super-code-workbench', zh: '工作台', en: 'Workbench', icon: 'complete' },
  { id: 'mattpocock', view: 'super-code-mattpocock', zh: 'Matt', en: 'Matt', icon: 'files' },
  { id: 'pstack', view: 'super-code-pstack', zh: 'PStack', en: 'PStack', icon: 'outline' },
  { id: 'openspec', view: 'super-code-openspec', zh: 'OpenSpec', en: 'OpenSpec', icon: 'changes' },
  { id: 'skills', view: 'super-code-skills', zh: 'Skill 目录', en: 'Skills', icon: 'reading' },
];

export function workspacePages(enabled, workbench = true) {
  return views.filter(page => page.id === 'workbench' ? workbench : page.id === 'skills' ? enabled.length > 0 : enabled.includes(page.id));
}

/** Shared by host contributions; only enabled workflows appear in the workspace. */
export function createWorkspaceNavigation() {
  let state = [], workbench = true;
  const listeners = new Set();
  return {
    snapshot: () => state,
    hasWorkbench: () => workbench,
    setWorkbench(enabled) {
      if (workbench === enabled) return;
      workbench = enabled; state = [...state];
      for (const listener of listeners) listener();
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    update(enabled) {
      if (state.join() === enabled.join()) return;
      state = [...enabled];
      for (const listener of listeners) listener();
    },
  };
}
