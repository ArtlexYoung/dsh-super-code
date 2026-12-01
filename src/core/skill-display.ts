/** Presentation copy stays separate from upstream Skill instructions and command names. */
export interface SkillDisplay { title: string; description: string }

const mattSetupDescription = 'Configure this repo for the engineering skills: set up its issue tracker, triage label vocabulary, and domain doc layout. Run once before first use of the other engineering skills.'

export function skillDisplay(pack: string, name: string, description: string, language: string): SkillDisplay {
  if (pack === 'mattpocock' && name === 'setup-matt-pocock-skills' && description === mattSetupDescription && language.toLowerCase().startsWith('zh')) {
    return { title: '配置 Matt 项目', description: '为当前项目配置任务管理方式、任务标签和文档位置。首次使用 Matt 工程技能前运行一次。' }
  }
  return { title: name, description }
}
