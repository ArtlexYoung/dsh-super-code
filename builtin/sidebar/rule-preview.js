import { PROJECT_RULES_TOPIC, PROJECT_SUMMARY_LIMIT, projectRuleId } from '../../src/core/project-rules.ts'

// Only offer short, explicit user preferences. Never turn a suggestion into a write.
export function suggestedRule(request) {
  if (typeof request !== 'string') return ''
  const sentence = request.trim()
  if (sentence.length > 240 || /[\r\n`?？]|本次|这次|本轮|仅限|暂时|授权|允许|同意|密钥|令牌|密码|不要记|不用记|无需记|\b(?:once|only this|permission|authorize|password|token|secret|do not remember)\b/i.test(sentence)) return ''
  return /^(?:请)?(?:以后|今后|往后|每次|始终|记住[，,:： ]|这个项目(?:以后|每次|默认)|(?:please )?(?:always |from now on[, ]|remember that ))/i.test(sentence) ? sentence : ''
}

// The editor keeps the insertion order when replacing a rule, just like the store.
export function previewProjectRules(items, draft) {
  const rules = items.filter(item => item.topic === PROJECT_RULES_TOPIC && item.projectRule)
  const id = draft.expected ? draft.id : projectRuleId(draft.id)
  const summaries = new Map(rules.map(item => [item.id, item.summary]))
  summaries.set(id, draft.summary.trim())
  const included = [...summaries].slice(-PROJECT_SUMMARY_LIMIT)
  return {
    titles: included.map(([, title]) => title),
    excluded: !included.some(([key]) => key === id),
    displaced: !draft.expected && rules.length >= PROJECT_SUMMARY_LIMIT ? rules.at(-PROJECT_SUMMARY_LIMIT).summary : undefined,
  }
}
