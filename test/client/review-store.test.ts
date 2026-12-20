import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkspaceSession } from '../../builtin/workbench/session.js'
import { createReviewStore } from '../../builtin/workbench/git/review-store.js'

function fixture() {
  const rows = new Map<string, string>()
  const storage = {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, text: string) => rows.set(key, text),
    removeItem: (key: string) => rows.delete(key),
  }
  return {
    open: (id = 's', root = '/project') => createReviewStore(createWorkspaceSession(storage, id).reviewKey(root), storage),
    rows,
  }
}
const note = { id: 'item', version: 'version', value: 'fix this', location: 'a.ts:12' }

test('review drafts survive reopening, remain per session and project, and clear when consumed', () => {
  const { open, rows } = fixture()
  open().update([note])
  assert.deepEqual(open().snapshot(), [note])
  assert.deepEqual(open('s2').snapshot(), [])
  assert.deepEqual(open('s', '/other').snapshot(), [])
  open().update([])
  assert.equal(rows.size, 0)
})

test('a stale tab or unreadable stored draft cannot overwrite existing review comments', () => {
  const { open, rows } = fixture()
  const old = open()
  open().update([note])
  old.update([{ ...note, value: 'other' }])
  assert.equal(old.failed(), true)
  assert.deepEqual(open().snapshot(), [note])
  rows.set(old.key, 'invalid')
  const corrupt = open()
  assert.equal(corrupt.failed(), true)
  corrupt.update([note])
  assert.deepEqual(corrupt.snapshot(), [note])
  assert.equal(rows.get(old.key), 'invalid')
})
