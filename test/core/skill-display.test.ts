import test from 'node:test'
import assert from 'node:assert/strict'
import { skillDisplay } from '../../src/core/skill-display.js'

const original = 'Configure this repo for the engineering skills: set up its issue tracker, triage label vocabulary, and domain doc layout. Run once before first use of the other engineering skills.'
test('中文展示支持地区语言，英文和用户自定义的技能说明保持原文', () => {
  const zh = skillDisplay('mattpocock', 'setup-matt-pocock-skills', original, 'zh-CN')
  assert.equal(zh.title, '配置 Matt 项目')
  assert.match(zh.description, /首次使用 Matt 工程技能前运行一次/)
  assert.equal(skillDisplay('mattpocock', 'setup-matt-pocock-skills', original, 'en').description, original)
  assert.equal(skillDisplay('mattpocock', 'setup-matt-pocock-skills', '自定义说明', 'zh').description, '自定义说明')
  assert.equal(skillDisplay('custom', 'setup-matt-pocock-skills', original, 'zh').description, original)
})
