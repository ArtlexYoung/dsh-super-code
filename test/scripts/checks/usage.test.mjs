import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectUsage } from '../../../scripts/checks/usage.mjs';

test('usage deduplicates inherited responses and never adds cumulative thread totals', async t => {
  const root = await mkdtemp(join(tmpdir(), 'usage-')); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'session.ndjson');
  const first = { type: 'token_usage_record', payload: { response_id: 'one', usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5, total_tokens: 105 }, thread_token_usage: { total_tokens: 999999 } } };
  const missing = { type: 'model_usage_record', payload: { request_id: 'unknown' } };
  await writeFile(path, [first, first, missing].map(row => JSON.stringify(row)).join('\n'));
  const report = await collectUsage([{ path, scope: 'acceptance-agent' }]);
  assert.equal(report.uniqueResponses, 2); assert.equal(report.duplicates, 1);
  assert.deepEqual(report.totals['acceptance-agent'].usage.total_tokens, { known: 105, unknownResponses: 1 });
  assert.equal(report.complete, false); assert.equal(report.costUSD, null);
  await writeFile(path, [first, { ...first, payload: { ...first.payload, usage: { total_tokens: 3 } } }].map(row => JSON.stringify(row)).join('\n'));
  assert.equal((await collectUsage([{ path, scope: 'acceptance-agent' }])).conflicts.length, 1);
});

test('usage cannot report complete totals when fields or a listed source have no records', async t => {
  const root = await mkdtemp(join(tmpdir(), 'usage-')); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'session.ndjson'), empty = join(root, 'empty.ndjson');
  const usage = { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5, reasoning_output_tokens: 2, total_tokens: 105 };
  const record = values => JSON.stringify({ type: 'token_usage_record', payload: { response_id: 'one', usage: values } });
  for (const field of Object.keys(usage)) {
    const partial = { ...usage }; delete partial[field]; await writeFile(path, record(partial));
    const report = await collectUsage([{ path, scope: 'acceptance-agent' }]);
    assert.equal(report.complete, false, field);
    assert.equal(report.totals['acceptance-agent'].usage[field].unknownResponses, 1);
  }
  await writeFile(path, record(usage)); await writeFile(empty, JSON.stringify({ type: 'event_msg', payload: { total_tokens: 999999 } }));
  const complete = await collectUsage([{ path, scope: 'acceptance-agent' }]); assert.equal(complete.complete, true);
  const report = await collectUsage([{ path, scope: 'acceptance-agent' }, { path: empty, scope: 'acceptance-agent' }]);
  assert.equal(report.complete, false); assert.equal(report.uniqueResponses, 1);
  assert.deepEqual(report.totals['acceptance-agent'].usage.input_tokens, { known: 100, unknownResponses: 0 });
  assert(report.unknown.some(row => row.source === empty && row.reason === 'no-usage-records-in-window'));
});

test('usage compares instants in time windows and preserves provider identity', async t => {
  const root = await mkdtemp(join(tmpdir(), 'usage-')); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'session.ndjson');
  const usage = { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5, reasoning_output_tokens: 2, total_tokens: 105 };
  const record = (id, timestamp) => JSON.stringify({ type: 'token_usage_record', timestamp, payload: { response_id: id, usage } });
  await writeFile(path, [record('one', '2026-12-04T19:30:00+08:00'), record('outside', '2026-12-04T11:29:59Z')].join('\n'));
  const source = { path, scope: 'acceptance-agent', provider: 'fixture', from: '2026-12-04T11:30:00Z', to: '2026-12-04T11:30:00Z' };
  const report = await collectUsage([source]);
  assert.equal(report.complete, true); assert.equal(report.uniqueResponses, 1); assert.equal(report.responses[0].id, 'fixture/one');
  assert.equal(report.sources[0].provider, 'fixture');
  for (const bounds of [{ from: 'yesterday' }, { from: '2026-12-05T00:00:00Z' }])
    await assert.rejects(collectUsage([{ ...source, ...bounds }]), /Invalid usage time window/);
  await writeFile(path, [record('one', '2026-12-04T11:30:00Z'), record('missing-time')].join('\n'));
  const missing = await collectUsage([source]); assert.equal(missing.complete, false);
  assert(missing.unknown.some(row => row.reason === 'invalid-record-timestamp'));
});

test('usage rejects impossible subset counts without hiding known totals', async t => {
  const root = await mkdtemp(join(tmpdir(), 'usage-')); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'session.ndjson');
  const usage = { input_tokens: 100, cached_input_tokens: 101, output_tokens: 5, reasoning_output_tokens: 6, total_tokens: 105 };
  await writeFile(path, JSON.stringify({ type: 'model_usage_record', payload: { request_id: 'one', usage } }));
  const report = await collectUsage([{ path, scope: 'tested-model' }]);
  assert.equal(report.complete, false); assert.equal(report.totals['tested-model'].usage.input_tokens.known, 100);
  assert.deepEqual(report.unknown.map(row => row.reason), ['cached-input-exceeds-input', 'reasoning-output-exceeds-output']);
});
