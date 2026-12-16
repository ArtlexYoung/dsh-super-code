import test from 'node:test'
import assert from 'node:assert/strict'
import { checkKind, testCounts } from '../src/task-feedback-outcome.js'

test('check labels require one recognized command', () => {
  for (const command of ['pnpm run test:unit', 'node --test', 'python3 -m pytest -q', 'cargo test', 'go test ./...'])
    assert.equal(checkKind(command), 'tests')
  assert.equal(checkKind('npm run build'), 'build')
  assert.equal(checkKind('npx tsc --noEmit'), 'types')
  assert.equal(checkKind('ruff check .'), 'lint')
  for (const command of ['echo npm test', 'pytestx', 'npm test || true', 'npm test\necho ok', 'pytest $(pwd)', 'tsc', null])
    assert.equal(checkKind(command), undefined)
})

test('counts come from complete Node or pytest footers only', () => {
  assert.deepEqual(testCounts('ℹ pass 0\r\nℹ fail 0\r\nℹ duration_ms 10'), { passed: 0, failed: 0 })
  assert.deepEqual(testCounts('# pass 22\n# fail 3\n# skipped 1\n[exit code: 1]'), { passed: 22, failed: 3 })
  assert.deepEqual(testCounts('=== 1 failed, 7 passed, 2 errors in 1.23s ==='), { passed: 7, failed: 3 })
  for (const output of [null, 'passed', '# pass 1', 'pass 7\nfail 5', '1 passed in 0.24s\nmore', '4 passed3 failed in 1s'])
    assert.equal(testCounts(output), undefined)
})
