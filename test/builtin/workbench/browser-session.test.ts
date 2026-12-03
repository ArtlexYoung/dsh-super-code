import test from 'node:test'
import assert from 'node:assert/strict'
import { createSharedBrowser } from '../../../builtin/workbench/browser/session.js'

function fixture() {
  let opened = 0, closed = 0, active = 0, maximum = 0
  let emit: ((value: { sequence: number }) => void) | undefined, end: (() => void) | undefined
  const api = {
    availability: async () => ({ available: true }),
    async connect(signal: AbortSignal) {
      opened++; active++; maximum = Math.max(maximum, active)
      return {
        command: async (action: { action: string }) => action,
        async *frames(signal: AbortSignal) {
          let latest: { sequence: number } | undefined, wake: (() => void) | undefined
          let ended = false
          const stop = () => wake?.()
          emit = value => { latest = value; wake?.() }
          end = () => { ended = true; wake?.() }
          signal.addEventListener('abort', stop, { once: true })
          try {
            while (!ended && !signal.aborted) {
              if (latest) { const value = latest; latest = undefined; yield value; continue }
              await new Promise<void>(resolve => { wake = resolve })
            }
          } finally { signal.removeEventListener('abort', stop) }
        },
        async close() { closed++; active-- },
      }
    },
  }
  return { browser: createSharedBrowser(api), publish: (sequence: number) => emit?.({ sequence }), end: () => end?.(), stats: () => ({ opened, closed, active, maximum }) }
}

test('两个浏览器标签共享连接，慢视图只接收最新帧，关闭一个不影响另一个', async () => {
  const f = fixture(), abort = new AbortController(), other = new AbortController()
  const first = await f.browser.connect(abort.signal), second = await f.browser.connect(other.signal)
  const frames = first.frames(abort.signal), sibling = second.frames(other.signal)
  f.publish(1)
  assert.equal((await frames.next()).value.sequence, 1)
  assert.equal((await sibling.next()).value.sequence, 1)
  f.publish(2); await new Promise(resolve => setImmediate(resolve)); f.publish(3); await new Promise(resolve => setImmediate(resolve))
  assert.equal((await frames.next()).value.sequence, 3)
  abort.abort(); await frames.return()
  assert.deepEqual(f.stats(), { opened: 1, closed: 0, active: 1, maximum: 1 })
  assert.deepEqual(await second.command({ action: 'reload' }), { action: 'reload' })
  other.abort(); await sibling.return()
  assert.deepEqual(f.stats(), { opened: 1, closed: 1, active: 0, maximum: 1 })
})

test('快速切换文件后重开浏览器，会等待旧连接停止，旧视图不能关闭新连接', async () => {
  const f = fixture(), abort = new AbortController()
  const first = await f.browser.connect(abort.signal)
  abort.abort()
  const nextAbort = new AbortController(), next = await f.browser.connect(nextAbort.signal)
  await first.close()
  assert.deepEqual(f.stats(), { opened: 2, closed: 1, active: 1, maximum: 1 })
  await next.close()
  assert.deepEqual(f.stats(), { opened: 2, closed: 2, active: 0, maximum: 1 })
})


test('两个视图尺寸不同时，只有当前操作视图能调整同一网页的视口', async () => {
  const f = fixture(), first = await f.browser.connect(), second = await f.browser.connect()
  assert.deepEqual(await first.command({ action: 'resize', width: 500, height: 400 }), {})
  assert.deepEqual(await second.command({ action: 'resize', width: 700, height: 500 }), { action: 'resize', width: 700, height: 500 })
  first.activate()
  assert.deepEqual(await second.command({ action: 'resize', width: 700, height: 500 }), {})
  assert.deepEqual(await first.command({ action: 'resize', width: 500, height: 400 }), { action: 'resize', width: 500, height: 400 })
  await first.close(); await second.close()
})

test('一个旧视图仍挂着时，重连也会打开新画面流', async () => {
  const f = fixture(), first = await f.browser.connect(), idle = await f.browser.connect()
  const frames = first.frames()
  f.publish(1)
  assert.equal((await frames.next()).value.sequence, 1)
  f.end()
  assert.equal((await frames.next()).done, true)
  const retry = await f.browser.connect()
  try {
    assert.deepEqual(f.stats(), { opened: 2, closed: 1, active: 1, maximum: 1 })
    await idle.close()
    assert.deepEqual(await retry.command({ action: 'reload' }), { action: 'reload' })
  } finally { await idle.close(); await retry.close() }
})
