import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export async function packageCandidate(): Promise<{ root: string; tarball: string; files: Set<string> }> {
  const manifest = process.env.SUPER_CODE_CANDIDATE
  const root = process.env.SUPER_CODE_PACKAGE_ROOT
  assert.ok(manifest && root, 'Run npm run check:package to build and test one frozen candidate')
  const candidate = JSON.parse(await readFile(manifest, 'utf8')) as {
    path: string; sha256: string; files: { path: string }[]
  }
  assert.equal(createHash('sha256').update(await readFile(candidate.path)).digest('hex'), candidate.sha256)
  return { root, tarball: candidate.path, files: new Set(candidate.files.map(file => file.path)) }
}
