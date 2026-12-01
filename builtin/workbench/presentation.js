/** Same presentation rules for the workbench and the toolbar that opens its panels. */
export function panelPlacement(theme, panel, { focused = false, secondLevel = false, changesVisible = false, external = false } = {}) {
  if (!panel) return null;
  if (!focused && panel.kind === 'diff' && panel.origin === 'workbench' && changesVisible) return 'editor';
  const placement = !focused && Object.hasOwn(theme.panels, panel.kind) ? theme.panels[panel.kind] : 'dialog';
  if (placement !== 'dialog') return placement;
  if (secondLevel) return 'inline';
  if (panel.kind === 'diff' && panel.origin === 'sidebar' && !external) return null;
  return 'dialog';
}
