import { PROJECT_RULES_TOPIC, PROJECT_SUMMARY_LIMIT, projectRuleId } from '../../src/core/project-rules.ts'

// Only offer short, explicit user preferences. Never turn a suggestion into a write.
export function suggestedRule(request) {
  if (typeof request !== 'string') return ''
  const sentence = request.trim()
  if (sentence.length > 240 || /[\r\n`?？]|本次|这次|本轮|仅限|暂时|授权|允许|同意|密钥|令牌|密码|不要记|不用记|无需记|\b(?:once|only this|permission|authorize|password|token|secret|do not remember)\b/i.test(sentence)) return ''
  return /^(?:请)?(?:以后|今后|往后|每次|始终|记住[，,:： ]|这个项目(?:以后|每次|默认)|(?:please )?(?:always |from now on[, ]|remember that ))/i.test(sentence) ? sentence : ''
}

// Match titles only. Similar wording can have opposite meanings, so never merge automatically.
function similarTitle(left, right) {
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s，。,.!?！？]+/gu, '')
  const a = normalize(left), b = normalize(right)
  if (a === b) return !!a
  if (Math.min(a.length, b.length) < 8) return false
  const pairs = value => new Set(Array.from(value.slice(1), (_, index) => value.slice(index, index + 2)))
  const first = pairs(a), second = pairs(b)
  return 2 * [...first].filter(pair => second.has(pair)).length >= .8 * (first.size + second.size)
}

// The editor keeps the insertion order when replacing a rule, just like the store.
export function previewProjectRules(items, draft, currentBranch) {
  const rules = items.filter(item => item.topic === PROJECT_RULES_TOPIC && item.projectRule)
  const id = draft.expected ? draft.id : projectRuleId(draft.id)
  const active = item => !item.paused && (!item.branch || item.branch === currentBranch)
  const previous = rules.filter(active).slice(-PROJECT_SUMMARY_LIMIT)
  const summaries = new Map(rules.map(item => [item.id, item]))
  summaries.set(id, { ...draft, id, summary: draft.summary.trim() })
  const included = [...summaries.values()].filter(active).slice(-PROJECT_SUMMARY_LIMIT)
  const similar = rules.find(rule => rule.id !== id && similarTitle(rule.summary, draft.summary))
  return {
    ...(similar ? { similar: similar.summary, similarId: similar.id } : {}),
    titles: included.map(item => item.summary),
    excluded: !included.some(item => item.id === id),
    displaced: previous.find(old => old.id !== id && !included.some(item => item.id === old.id))?.summary,
  }
}
