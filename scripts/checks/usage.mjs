import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const fields = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
const scopes = ['acceptance-agent', 'diagnostic-agent', 'tested-model'];

/** Read only per-response usage. Cumulative thread totals include inherited work. */
export async function collectUsage(sources) {
  const responses = new Map(), unknown = [], conflicts = [], sourceCoverage = [];
  let duplicates = 0;
  for (const source of sources) {
    if (!scopes.includes(source.scope)) throw new Error('Specify an accounting scope for each source');
    const from = source.from === undefined ? -Infinity : Date.parse(source.from);
    const to = source.to === undefined ? Infinity : Date.parse(source.to);
    if (Number.isNaN(from) || Number.isNaN(to) || from > to) throw new Error('Invalid usage time window: ' + source.path);
    const lines = createInterface({ input: createReadStream(source.path), crlfDelay: Infinity });
    let lineNumber = 0, matchedRecords = 0;
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (!['token_usage_record', 'model_usage_record'].includes(row.type)) continue;
      if (source.from !== undefined || source.to !== undefined) {
        const timestamp = Date.parse(row.timestamp);
        if (!Number.isFinite(timestamp)) { unknown.push({ source: source.path, line: lineNumber, reason: 'invalid-record-timestamp' }); continue; }
        if (timestamp < from || timestamp > to) continue;
      }
      matchedRecords++;
      const payload = row.payload ?? {}, id = payload.response_id ?? payload.request_id;
      if (!id) { unknown.push({ source: source.path, line: lineNumber, reason: 'missing-response-id' }); continue; }
      const key = (source.provider ?? 'codex') + '/' + id;
      const usage = Object.fromEntries(fields.map(field => {
        const value = payload.usage?.[field];
        return [field, Number.isSafeInteger(value) && value >= 0 ? value : null];
      }));
      const record = { id: key, scope: source.scope, usage, timestamp: row.timestamp };
      for (const [subset, total, reason] of [
        ['cached_input_tokens', 'input_tokens', 'cached-input-exceeds-input'],
        ['reasoning_output_tokens', 'output_tokens', 'reasoning-output-exceeds-output'],
      ]) if (usage[subset] !== null && usage[total] !== null && usage[subset] > usage[total])
        unknown.push({ source: source.path, line: lineNumber, reason });
      const previous = responses.get(key);
      if (previous) {
        duplicates++;
        if (JSON.stringify(previous.usage) !== JSON.stringify(usage) || previous.scope !== record.scope) conflicts.push(key);
        continue;
      }
      responses.set(key, record);
    }
    sourceCoverage.push({ path: source.path, scope: source.scope, provider: source.provider ?? 'codex', matchedRecords });
    if (!matchedRecords) unknown.push({ source: source.path, reason: 'no-usage-records-in-window' });
  }
  const totals = {};
  for (const scope of scopes) {
    const rows = [...responses.values()].filter(row => row.scope === scope);
    totals[scope] = { responses: rows.length, usage: Object.fromEntries(fields.map(field => [field, {
      known: rows.reduce((sum, row) => sum + (row.usage[field] ?? 0), 0),
      unknownResponses: rows.filter(row => row.usage[field] === null).length,
    }])), costUSD: null };
  }
  return { schema: 1, complete: sources.length > 0 && responses.size > 0 && !unknown.length && !conflicts.length && [...responses.values()].every(row => fields.every(field => row.usage[field] !== null)),
    sources: sources.map(({ path, scope, provider = 'codex', from, to }) => ({ path, scope, provider, from, to })), sourceCoverage,
    uniqueResponses: responses.size, duplicates, conflicts, unknown, totals, costUSD: null,
    costReason: 'No verified billing prices supplied; token counts are not a dollar estimate',
    coverage: 'Only listed sources and time intervals; unrecorded requests remain unknown', responses: [...responses.values()] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, output: { type: 'string' } } });
  if (!values.manifest || !values.output) throw new Error('Specify --manifest and --output');
  const report = await collectUsage(JSON.parse(await readFile(values.manifest, 'utf8')).sources);
  await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ complete: report.complete, responses: report.uniqueResponses, duplicates: report.duplicates,
    unknown: report.unknown.length, conflicts: report.conflicts.length, totals: report.totals, report: values.output }));
  if (report.conflicts.length) process.exitCode = 1;
}
