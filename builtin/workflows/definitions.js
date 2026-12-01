/** @typedef {{ id: string, setting: string, view: string, title: string, zh: string, en: string, icon: string, mark: string, label: [string, string], description: [string, string] }} WorkflowDefinition */

/** The single source for built-in workflow definitions and host conversation tabs. @type {readonly WorkflowDefinition[]} */
export const workflows = [
  { id: 'mattpocock', setting: 'mattpocockSkills', view: 'super-code-mattpocock', title: 'Matt Pocock', zh: 'Matt', en: 'Matt', icon: 'files', mark: 'M', label: ['Matt 工作流', 'Matt Workflows'], description: ['把需求拆成任务，逐项开发和验收', 'Break work into tasks, then build and verify each one'] },
  { id: 'pstack', setting: 'pstackSkills', view: 'super-code-pstack', title: 'PStack', zh: 'PStack', en: 'PStack', icon: 'outline', mark: 'P', label: ['PStack 工作流', 'PStack Workflows'], description: ['记录现状与决定，带着笔记继续开发', 'Keep your findings and decisions alongside the work'] },
  { id: 'openspec', setting: 'openspecSkills', view: 'super-code-openspec', title: 'OpenSpec', zh: 'OpenSpec', en: 'OpenSpec', icon: 'changes', mark: 'O', label: ['OpenSpec', 'OpenSpec'], description: ['从方案到代码，随时核对规格与进度', 'Follow changes from proposal to code and verification'] },
];

// oil-ui is a skill package, not a workflow page.
export const skillPackages = { ...Object.fromEntries(workflows.map(workflow => [workflow.id, workflow.setting])), 'oil-ui': 'oilUiSkill', 'ui-ux-pro-max': 'uiUxProMaxSkill', 'taste-skill': 'tasteSkill', impeccable: 'impeccableSkill' };
export const skillPage = { id: 'skills', view: 'super-code-skills', zh: 'Skill 目录', en: 'Skills', label: ['Skill 目录', 'Skill Library'], icon: 'reading' };
