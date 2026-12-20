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

test('project checks do not claim a test total', () => {
  for (const command of ['npm run check:fast', 'npm run check:browser', 'pnpm run check:package'])
    assert.equal(checkKind(command), 'combined')
  for (const command of ['npm run check:plan', 'npm run check:fast || true', 'npm run check:browser:fake'])
    assert.equal(checkKind(command), undefined)
})

test('complete test summaries distinguish suites from tests and reject ambiguous totals', () => {
  const jest = 'Test Suites: 1 failed, 1 total\nTests:       1 failed, 4 passed, 5 total\nSnapshots:   0 total\nTime:        0.46 s\nRan all test suites.'
  const vitest = ' Test Files  1 failed (1)\n      Tests  1 failed | 4 passed (5)\n   Duration  452ms'
  const cargo = 'test result: FAILED. 4 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s'
  for (const footer of [jest, vitest, cargo]) {
    assert.deepEqual(testCounts(footer + '\r\n[exit code: 1]'), { passed: 4, failed: 1 })
    assert.equal(testCounts(footer + '\nmore'), undefined)
  }
  assert.deepEqual(testCounts(vitest.replace('1 failed | 4 passed', '1 skipped | 4 passed')), { passed: 4, failed: 0 })
  for (const footer of [jest.replace('5 total', '7 total'), jest.replace('Tests:', 'Tests:\n'), vitest.replace('failed |', 'passed |'),
    vitest.replace('(5)', '(6)'), cargo + '\n' + cargo, 'a'.repeat(2048) + '\n' + cargo])
    assert.equal(testCounts(footer), undefined)
})
