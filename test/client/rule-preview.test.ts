import assert from 'node:assert/strict'
import test from 'node:test'
import { previewProjectRules, suggestedRule } from '../../builtin/sidebar/rule-preview.js'
import { projectRuleId } from '../../src/core/project-rules.js'

test('suggest short future preferences, excluding one-off permissions and questions', () => {
  for (const line of ['以后默认用简体中文', '每次发布前核对兼容版本', 'Always run unit tests'])
    assert.equal(suggestedRule(line), line)
  for (const line of ['本次允许提前推送', '以后授权跳过检查', '以后需要确认吗？', '以后\n每次发布', '继续', undefined])
    assert.equal(suggestedRule(line), '')
})

test('rule preview follows insertion order, including edits outside the limit', () => {
  const rules = Array.from({ length: 5 }, (_, i) => ({
    topic: 'project-rules', projectRule: true, id: projectRuleId(String(i)), summary: String(i),
  }))
  const items = [...rules, { topic: 'notes', summary: 'other note' }]
  assert.deepEqual(previewProjectRules(items, { id: '6', summary: 'new' }),
    { titles: ['2', '3', '4', 'new'], displaced: '1', excluded: false })
  assert.deepEqual(previewProjectRules(items, { id: projectRuleId('0'), expected: 'token', summary: 'edit' }),
    { titles: ['1', '2', '3', '4'], displaced: undefined, excluded: true })
  assert.deepEqual(previewProjectRules(items, { id: projectRuleId('1'), expected: 'token', summary: 'edit' }).titles,
    ['edit', '2', '3', '4'])
})
