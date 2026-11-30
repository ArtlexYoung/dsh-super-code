export const workbenchThemes = {
  idea: { label: 'IntelliJ IDEA', projectSearch: 'dialog', quickInput: 'dialog', settings: 'dialog', sourceControl: 'right' },
  'idea-new': { label: 'Intellij IDEA New', projectSearch: 'dialog', quickInput: 'dialog', settings: 'dialog', sourceControl: 'right' },
  vscode: { label: 'VS Code', projectSearch: 'sidebar', quickInput: 'top', settings: 'editor', sourceControl: 'left' },
};

export const themeChoices = Object.entries(workbenchThemes).map(([id, theme]) => [id, theme.label]);
