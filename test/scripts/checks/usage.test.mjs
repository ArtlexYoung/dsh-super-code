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
