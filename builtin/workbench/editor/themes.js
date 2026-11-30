const ideaLayout = { panels: {}, explorer: 'tools', changes: 'right', scope: 'bottom', reader: 'declarations', basePalette: 'idea' };
const vscodeLayout = {
  panels: { search: 'sidebar', projectReplace: 'sidebar', goToLine: 'top', navigate: 'top', commands: 'top', settings: 'editor' },
  explorer: 'sections', changes: 'left', scope: 'top', reader: 'brackets', basePalette: 'vscode',
};

const themes = {
  idea: { label: 'IntelliJ IDEA', ...ideaLayout },
  'idea-new': { label: 'Intellij IDEA New', ...ideaLayout, collapsibleToolbar: true },
  vscode: { label: 'VS Code', ...vscodeLayout },
};

export const defaultPalette = 'idea';
export const hasTheme = id => typeof id === 'string' && Object.hasOwn(themes, id);
export const workbenchTheme = id => themes[hasTheme(id) ? id : defaultPalette];
export const themeChoices = Object.entries(themes).map(([id, theme]) => [id, theme.label]);
