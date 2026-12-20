/** Keep ordinary notes and old topics out of conversations that have no focused task topic. */
export const PROJECT_RULES_TOPIC = 'project-rules'
export const PROJECT_SUMMARY_LIMIT = 4
const manualRulePrefix = 'manual-rule-'
// The editor generates v4 UUIDs. A user-chosen name such as manual-rule-build is still an ordinary note.
const editorId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function projectRuleId(id: string): string {
  return manualRulePrefix + id
}

/** Context summaries omit the source. Only the writer can verify the manual origin. */
export function isProjectRuleSummary(entry: { id: string; kind?: string }): boolean {
  return entry.kind === 'constraint'
    && entry.id.startsWith(manualRulePrefix) && editorId.test(entry.id.slice(manualRulePrefix.length))
}

export function isProjectRule(entry: { id: string; kind: string; source: { kind: string } }): boolean {
  return isProjectRuleSummary(entry) && entry.source.kind === 'manual'
}
