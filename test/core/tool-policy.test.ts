import test from 'node:test'
import assert from 'node:assert/strict'
import { toolModePolicy, executorPolicy } from '../../src/core/tool-policy.js'

test('tool policy retains remote, Windows path and enhanced priority for both requested modes', () => {
  for (const requested of ['native', 'ptc'] as const) {
    for (const remote of [false, true]) for (const windowsLongDirectory of [false, true]) for (const enhanced of [false, true]) {
      const reason = remote ? 'remote' : windowsLongDirectory ? 'windows-path' : enhanced ? 'enhanced' : undefined
      assert.deepEqual(toolModePolicy({ requested, remote, windowsLongDirectory, enhanced }),
        reason ? { execution: 'native', reason } : { execution: requested })
    }
  }
})

test('only an unforced explicit PTC selection reports unavailable instead of falling back', () => {
  assert.deepEqual(executorPolicy({ execution: 'ptc' }, false, true), { status: 'unsupported', reason: 'ptc-unavailable' })
  assert.deepEqual(executorPolicy({ execution: 'ptc' }, false, false), { status: 'selected', mode: 'native' })
  assert.deepEqual(executorPolicy({ execution: 'native', reason: 'remote' }, false, true), { status: 'selected', mode: 'native' })
  assert.deepEqual(executorPolicy({ execution: 'ptc' }, true, true), { status: 'selected', mode: 'ptc' })
})
