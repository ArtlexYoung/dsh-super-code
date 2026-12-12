import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialPreferences, readPreferences, savePreferences, subscribePreferences,
  recordProgress, emptyStage, preferenceIssue, WorkflowStorageError,
} from '../../../builtin/workflows/model.js';

const storageKey = 'dsh-super-code.workflows.v4';
const recipe = 'matt-fix';
const run = (result: string) => ({ recipe, routes: { [recipe]: { goal: 'Goal', stages: {
  retro: { ...emptyStage(), status: 'completed', result, files: ['evidence.md'] },
} } } });
const history = (runs: Record<string, unknown>) => ({ favorites: ['mattpocock/tdd'], recent: [], runs });
function memory(value: unknown, version = 4) {
  const data = new Map([['dsh-super-code.workflows.v' + version, JSON.stringify(value)]]);
  return {
    data, writes: 0,
    getItem(key: string) { return data.get(key) ?? null; },
    setItem(key: string, raw: string) { this.writes++; data.set(key, raw); },
  };
}

test('one damaged session stays intact through other edits, visits, favorites and reload', () => {
  const runs = Object.fromEntries(Array.from({ length: 100 }, (_, index) => ['session-' + index, run('Outcome ' + index)]));
  const damaged = runs['session-31'];
  Object.assign(damaged.routes[recipe].stages.retro, { files: null, extra: { note: 'Keep original fields' } });
  const storage = memory(history(runs));
  const initial = initialPreferences(storage);
  assert.equal(initial.error, false);
  assert.equal(Object.keys(initial.value.runs).length, 99);
  assert.equal(initial.value.runs['session-31'], undefined);
  assert.equal(preferenceIssue(initial.value, 'session-31'), 'damagedSession');
  assert.equal(preferenceIssue(initial.value, 'session-1'), 'damagedHistory');
  const edit = recordProgress(initial.value, 'session-1', recipe, run('New evidence').routes[recipe]);
  assert.equal(preferenceIssue(edit, 'session-31'), 'damagedSession');
  savePreferences(storage, edit, initial.value);
  const latest = readPreferences(storage);
  savePreferences(storage, { ...latest, favorites: [] }, latest);
  const restored = readPreferences({ getItem: storage.getItem.bind(storage) });
  assert.deepEqual(restored.runs['session-1'], run('New evidence'));
  assert.deepEqual(restored.runs['session-99'], runs['session-99']);
  assert.equal(preferenceIssue(restored, 'session-31'), 'damagedSession');
  const persisted = JSON.parse(storage.data.get(storageKey)!);
  assert.deepEqual(persisted.runs['session-31'], damaged);
  assert.equal(Object.keys(persisted.runs).length, 100);
  assert.deepEqual(persisted.favorites, []);
  const damagedError = (error: unknown) => error instanceof WorkflowStorageError && error.issue === 'damagedSession';
  assert.throws(() => recordProgress(restored, 'session-31', recipe), damagedError);
  assert.throws(() => savePreferences(storage, { ...restored, runs: { ...restored.runs, 'session-31': run('Replacement') } }), damagedError);
  assert.equal(storage.writes, 2);
});

test('a damaged record never ages out and does not count against the 32 visit limit', () => {
  const storage = memory(history({ broken: null, good: run('Kept') }));
  let current = readPreferences(storage);
  for (let i = 0; i < 40; i++) current = recordProgress(current, 'visited-' + i, recipe);
  savePreferences(storage, current);
  const saved = JSON.parse(storage.data.get(storageKey)!);
  assert.equal(saved.runs.broken, null);
  assert.deepEqual(saved.runs.good, run('Kept'));
  assert.equal(Object.keys(saved.runs).length, 34);
  assert.ok(saved.runs['visited-39']);
  assert.equal(saved.runs['visited-7'], undefined);
});

test('invalid JSON and unusable envelopes cannot be replaced by a stale or empty page', () => {
  const storage = memory(history({ good: run('Saved elsewhere') }));
  const previous = readPreferences(storage);
  storage.data.set('dsh-super-code.workflows.v3', JSON.stringify(history({ older: run('Do not fall back') })));
  for (const raw of ['{"runs":', '{}', 'null', '{"favorites":[],"recent":[],"runs":[]}']) {
    storage.data.set(storageKey, raw);
    const loaded = initialPreferences(storage);
    assert.equal(loaded.error, true);
    assert.equal(loaded.issue, 'unreadableHistory');
    for (const value of [previous, loaded.value]) {
      assert.throws(() => savePreferences(storage, value), (error: unknown) =>
        error instanceof WorkflowStorageError && error.issue === 'unreadableHistory');
    }
    assert.equal(storage.data.get(storageKey), raw);
  }
  assert.equal(storage.writes, 0);
});

test('a broken v1, v2 or v3 session survives migration next to recoverable progress', () => {
  for (const [version, good, broken] of [
    [1, { recipe, completed: [3] }, { recipe, completed: [-1] }],
    [2, { recipe, routes: { [recipe]: ['retro'] } }, { recipe, routes: { [recipe]: [1] } }],
    [3, run('Approved'), { recipe, routes: null }],
  ] as const) {
    const original = history({ good, broken }), storage = memory(original, version);
    const value = readPreferences(storage);
    assert.equal(value.runs.good.routes[recipe].stages.retro.status, 'completed');
    assert.equal(preferenceIssue(value, 'broken'), 'damagedSession');
    savePreferences(storage, recordProgress(value, 'another', recipe));
    assert.deepEqual(JSON.parse(storage.data.get(storageKey)!).runs.broken, broken);
    assert.equal(storage.data.get('dsh-super-code.workflows.v' + version), JSON.stringify(original));
    const fresh = readPreferences({ getItem: storage.getItem.bind(storage) });
    assert.equal(preferenceIssue(fresh, 'broken'), 'damagedSession');
    assert.deepEqual(fresh.runs.good, value.runs.good);
  }
});

test('unchanged content is shared read-only, changed input and observer data cannot pollute the cache', () => {
  const storage = memory(history({ shared: run('Original'), other: run('Untouched') }));
  const previous = readPreferences(storage);
  assert.equal(previous === readPreferences(storage), true);
  const input = run('Updated');
  const update = recordProgress(previous, 'shared', recipe, input.routes[recipe]);
  const seen: Array<ReturnType<typeof initialPreferences>> = [];
  const stops = [1, 2, 3].map(() => subscribePreferences(storage, (next: ReturnType<typeof initialPreferences>) => seen.push(next)));
  const saved = savePreferences(storage, update, previous);
  stops.forEach(stop => stop());
  assert.equal(seen.length, 3);
  for (const snapshot of seen) {
    assert.equal(snapshot.error, false);
    assert.equal(snapshot.value === saved, true);
  }
  assert.equal(saved.runs.other === previous.runs.other, true);
  input.routes[recipe].stages.retro.files.push('not saved');
  const files = seen[0].value.runs.shared.routes[recipe].stages.retro.files;
  assert.throws(() => files.push('pollution'), TypeError);
  assert.deepEqual(readPreferences(storage).runs.shared, run('Updated'));
  savePreferences(storage, saved, saved);
  assert.equal(storage.writes, 1);
});

test('external edits invalidate the cache before a write, and repaired sessions become writable', () => {
  const storage = memory(history({ shared: run('Old'), broken: null }));
  const previous = readPreferences(storage);
  const local = recordProgress(previous, 'mine', recipe);
  storage.data.set(storageKey, JSON.stringify(history({ shared: run('Remote'), broken: run('Recovered') })));
  assert.throws(() => savePreferences(storage, local, previous), WorkflowStorageError);
  assert.equal(storage.writes, 0);
  const current = readPreferences(storage);
  assert.equal(preferenceIssue(current, 'broken'), '');
  const value = savePreferences(storage, recordProgress(current, 'broken', recipe, run('Recovered and updated').routes[recipe]), current);
  assert.deepEqual(value.runs.shared, run('Remote'));
  assert.deepEqual(value.runs.broken, run('Recovered and updated'));
});

test('unavailable storage reports an access failure without treating the data as damaged', () => {
  const inaccessible = { getItem() { throw new Error('Access denied'); } };
  for (const storage of [undefined, inaccessible]) {
    const initial = initialPreferences(storage);
    assert.equal(initial.error, true);
    assert.equal(initial.issue, 'storageFailed');
    assert.doesNotThrow(() => subscribePreferences(storage, () => {})());
  }
});
