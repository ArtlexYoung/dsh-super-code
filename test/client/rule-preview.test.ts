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

test('similar project rule titles are advisory and exclude the current entry', () => {
  const title = '提交前运行客户端类型检查'
  const entry = { topic: 'project-rules', id: projectRuleId('one'), projectRule: true, summary: title }
  const preview = (summary: string) => previewProjectRules([entry], { id: 'two', summary })
  assert.equal(preview(title + '。').similar, title)
  assert.equal(preview('提交前运行客户端类型检查和测试').similar, title)
  assert.equal(preview('部署前先更新项目文档').similar, undefined)
  assert.equal(previewProjectRules([entry], { id: entry.id, expected: 'token', summary: title }).similar, undefined)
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
