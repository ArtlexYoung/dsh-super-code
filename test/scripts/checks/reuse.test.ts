import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
// @ts-ignore repository script used directly
import { behaviorKey, inheritedCheck } from '../../../scripts/checks/reuse.mjs'
// @ts-ignore repository script used directly
import { fileDigest } from '../../../scripts/checks/identity.mjs'

test('type-check reuse tracks source, dependencies and execution code but excludes README assets', () => {
  const key = (path: string, hash: string) => behaviorKey({ id: 'types' }, { files: [{ path, sha256: hash }], toolchain: 'node-fixed' })
  assert.equal(key('docs/image.png', 'a'), key('docs/image.png', 'b'))
  for (const path of ['src/new.ts', 'package-lock.json', 'scripts/checks/run.mjs']) assert.notEqual(key(path, 'a'), key(path, 'b'))
})

test('unknown inputs and runtime environment changes invalidate conservative groups', () => {
  const inputs = (path: string, sha256: string) => ({ files: [{ path, sha256 }], toolchain: 'fixed' })
  for (const path of ['test/new.test.ts', 'runtime/new-resource.json', 'scripts/new-driver.mjs']) {
    assert.notEqual(behaviorKey({ id: 'source-tests' }, inputs(path, 'old')), behaviorKey({ id: 'source-tests' }, inputs(path, 'new')))
  }
  const initial = behaviorKey({ id: 'types' }, inputs('src/example.ts', 'same'))
  const previous = process.env.SUPER_CODE_REUSE_TEST_INPUT
  try {
    process.env.SUPER_CODE_REUSE_TEST_INPUT = 'changed'
    assert.notEqual(initial, behaviorKey({ id: 'types' }, inputs('src/example.ts', 'same')))
  } finally {
    if (previous === undefined) delete process.env.SUPER_CODE_REUSE_TEST_INPUT
    else process.env.SUPER_CODE_REUSE_TEST_INPUT = previous
  }
})

test('only intact successful evidence can be inherited; package checks always execute', async t => {
  const root = await mkdtemp(join(tmpdir(), 'check-reuse-')); t.after(() => rm(root, { recursive: true, force: true }))
  const log = join(root, 'log'), report = join(root, 'Report.json'); await writeFile(log, 'actual output')
  const data = { state: 'finished', reportPath: report, candidate: { sha256: 'old' }, checks: [{ id: 'types', status: 'passed', behaviorKey: 'key', logs: [{ log, logSha256: await fileDigest(log) }] }] }
  await writeFile(report, JSON.stringify(data))
  const reused = await inheritedCheck(report, { id: 'types' }, 'key', { sha256: 'new' })
  assert.equal(reused.execution, 'reused'); assert.equal(reused.testedCandidate, 'old'); assert.equal(reused.currentCandidate, 'new')
  assert.equal(await inheritedCheck(report, { id: 'types' }, 'changed'), undefined)
  assert.equal(await inheritedCheck(report, { id: 'types', candidate: true }, 'key'), undefined)
  await writeFile(log, 'tampered')
  assert.equal(await inheritedCheck(report, { id: 'types' }, 'key'), undefined)
})


test('a new orchestration call does not invalidate unchanged behavior', () => {
  const key = () => behaviorKey({ id: 'types' }, { files: [], toolchain: 'fixed' })
  const previous = process.env.CODEX_TOOL_CALL_ID
  try {
    process.env.CODEX_TOOL_CALL_ID = 'first-call'
    const initial = key()
    process.env.CODEX_TOOL_CALL_ID = 'next-call'
    assert.equal(key(), initial)
  } finally {
    if (previous === undefined) delete process.env.CODEX_TOOL_CALL_ID
    else process.env.CODEX_TOOL_CALL_ID = previous
  }
})
