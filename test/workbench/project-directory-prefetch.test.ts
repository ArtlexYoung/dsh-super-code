import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { WorkbenchFiles } from '../../src/workbench/files.js'
import { readingFixture } from './reading/fixture.js'

function projectFiles(fs: FileSystem, root: string, beforeList: (path: string, signal?: AbortSignal) => Promise<void>) {
  const wrapped = new Proxy(fs, { get(target, name) {
    if (name === 'listDir') return async (...args: Parameters<FileSystem['listDir']>) => {
      await beforeList(basename(target.processPath(args[0])), args[1])
      const entries = await target.listDir(...args)
      return entries.sort((left, right) => left.name.localeCompare(right.name))
    }
    const value = Reflect.get(target, name, target)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  return new WorkbenchFiles(wrapped, async () => ({ cwd: root }))
}

test('项目目录并行预读保留深度优先文件顺序，单次最多发出四个请求', async t => {
  const { root, ctx } = await readingFixture(t)
  for (const folder of ['a', 'b', 'c', 'd', 'e', 'f', 'f/nested']) {
    await mkdir(join(root, folder))
    await writeFile(join(root, folder, 'code.ts'), 'export const value = 1;')
  }
  await writeFile(join(root, 'e/pyvenv.cfg'), 'home = /usr/bin')
  let running = 0, peak = 0
  const files = projectFiles(ctx.fs, root, async (folder, signal) => {
    if (folder === basename(root)) return
    peak = Math.max(peak, ++running)
    try { await delay(folder === 'f' ? 20 : 2, undefined, { signal }) }
    finally { running-- }
  })
  const result = await files.project('s')
  assert.equal(peak, 4)
  assert.deepEqual(result.files, ['f/code.ts', 'f/nested/code.ts', 'd/code.ts', 'c/code.ts', 'b/code.ts', 'a/code.ts'])
})

test('取消或读取失败只停止本次目录预读，另一次请求和后续重试能完成', async t => {
  const { root, ctx } = await readingFixture(t)
  for (const folder of ['earlier', 'later']) {
    await mkdir(join(root, folder))
    await writeFile(join(root, folder, 'code.ts'), 'export const value = 1;')
  }
  const count = new Map<string, number>()
  for (const failure of ['cancel', 'list error']) {
    const abort = new AbortController(), siblingStarted = Promise.withResolvers<void>(), siblingStopped = Promise.withResolvers<void>()
    count.clear()
    const files = projectFiles(ctx.fs, root, async (folder, signal) => {
      const invocation = count.get(folder) ?? 0
      count.set(folder, invocation + 1)
      if (invocation) return
      if (folder === 'earlier') {
        siblingStarted.resolve()
        try { await delay(10_000, undefined, { signal }) }
        finally { siblingStopped.resolve() }
      }
      if (folder === 'later') {
        await siblingStarted.promise
        if (failure === 'list error') throw new Error(failure)
        await delay(10_000, undefined, { signal })
      }
    })
    const stopped = assert.rejects(files.project('s', abort.signal), failure === 'cancel' ? { name: 'AbortError' } : /list error/)
    await siblingStarted.promise
    const independent = files.project('s')
    if (failure === 'cancel') abort.abort()
    await stopped
    await siblingStopped.promise
    const expected = ['later/code.ts', 'earlier/code.ts']
    assert.deepEqual((await independent).files, expected)
    assert.deepEqual((await files.project('s')).files, expected)
  }
})
