import test from 'node:test';
import assert from 'node:assert/strict';
import { recipes } from '../../../builtin/workflows/recipes.js';
import { cardsFor, replaceCards, cardState, moveCard } from '../../../builtin/workflows/deck.js';
import { emptyRoute, emptyStage, changeStage, readPreferences, savePreferences, recordProgress } from '../../../builtin/workflows/model.js';

test('author suggestions can be entered freely; explicit prerequisites follow saved outcomes', () => {
  const recipe = recipes[0], run = emptyRoute(), cards = cardsFor(recipe, run);
  assert.equal(cardState(cards[3], run), 'pending');
  const linked = replaceCards(run, cards.map((card, index) => ({ ...card, dependsOn: index === 3 ? [cards[0].id, cards[1].id] : [] })), recipe.pack);
  assert.equal(cardState(linked.cards[3], linked), 'waiting');
  const first = changeStage(linked, cards[0].id, { ...emptyStage(), status: 'completed', result: 'Goal recorded' });
  assert.equal(cardState(linked.cards[3], first), 'waiting');
  const second = changeStage(first, cards[1].id, { ...emptyStage(), status: 'completed', result: 'Spec accepted' });
  assert.equal(cardState(linked.cards[3], second), 'pending');
  const reopened = changeStage(second, cards[0].id, emptyStage());
  assert.equal(cardState(linked.cards[3], reopened), 'waiting');
});

test('custom tasks, ordering, prerequisites and old outcomes survive storage without changing the author template', () => {
  const recipe = recipes[0], cards = cardsFor(recipe, emptyRoute());
  const added = { ...cards[3], id: 'task-a', title: ['修复金额排序', 'Fix amount sorting'], dependsOn: [cards[1].id] };
  const edited = replaceCards(emptyRoute(), [...cards, added], recipe.pack);
  const moved = moveCard(edited, added.id, -1);
  assert.equal(moved.cards[4].id, added.id);
  assert.equal(recipe.steps.length, 5);
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  const value = recordProgress({ favorites: [], recent: [], runs: {} }, 'a', recipe.id, moved);
  savePreferences(storage, value);
  assert.deepEqual(readPreferences(storage), value);
  data.clear();
  data.set('dsh-super-code.workflows.v3', JSON.stringify(recordProgress(value, 'b', recipe.id, { goal: 'Old goal', stages: { 'to-spec': { ...emptyStage(), status: 'completed', result: 'Keep me' } } })));
  assert.equal(readPreferences(storage).runs.b.routes[recipe.id].stages['to-spec'].result, 'Keep me');
});

test('task dependencies reject cycles, missing tasks, invalid Skill names and duplicates', () => {
  const cards = cardsFor(recipes[0], emptyRoute());
  assert.throws(() => replaceCards(emptyRoute(), cards.map((card, i) => ({ ...card, dependsOn: [cards[(i + 1) % cards.length].id] })), recipes[0].pack), /cycle/i);
  assert.throws(() => replaceCards(emptyRoute(), [{ ...cards[0], dependsOn: ['missing'] }], recipes[0].pack), /depend/i);
  assert.throws(() => replaceCards(emptyRoute(), [cards[0], cards[0]], recipes[0].pack), /duplicate/i);
  assert.throws(() => replaceCards(emptyRoute(), [{ ...cards[0], skill: 'unknown-command' }], recipes[0].pack), /Skill/);
  assert.throws(() => replaceCards(emptyRoute(), [{ ...cards[0], skill: 'poteto-mode' }], recipes[0].pack), /Skill/);
});


test('changing an accepted task contract reopens it while preserving prior evidence', () => {
  const recipe=recipes[0], cards=cardsFor(recipe,emptyRoute());
  const run=changeStage({ ...emptyRoute(),cards },cards[0].id,{ ...emptyStage(),status:'completed',result:'Existing evidence',files:['docs/decision.md'] });
  const renamed=replaceCards(run,cards.map((card,index)=>index===0?{...card,title:['新标题','New title']}:card),recipe.pack);
  assert.equal(renamed.stages[cards[0].id].status,'completed');
  const changed=replaceCards(renamed,renamed.cards.map((card,index)=>index===0?{...card,goal:['新增要求','New requirement']}:card),recipe.pack);
  assert.equal(changed.stages[cards[0].id].status,'pending');
  assert.equal(changed.stages[cards[0].id].result,'Existing evidence');
  assert.deepEqual(changed.stages[cards[0].id].files,['docs/decision.md']);
});

function acceptedChain() {
  const recipe = recipes[0], [a, b, c, independent] = cardsFor(recipe, emptyRoute());
  const cards = [{ ...c, dependsOn: [b.id] }, { ...b, dependsOn: [a.id] }, a, independent];
  let run = replaceCards(emptyRoute(), cards, recipe.pack);
  for (const card of [a, b, independent]) run = changeStage(run, card.id, {
    ...emptyStage(), status: 'completed', result: 'Evidence ' + card.id, files: [card.id + '.md'],
  });
  return { recipe, run, a, b, c, independent };
}

test('editing or reopening A withdraws B acceptance and keeps C locked through reload and reacceptance of A', () => {
  const { recipe, run, a, b, c, independent } = acceptedChain();
  const edited = replaceCards(run, run.cards.map(card => card.id === a.id ? { ...a, output: ['新产物', 'Updated output'] } : card), recipe.pack);
  const reopened = changeStage(run, a.id, { ...run.stages[a.id], status: 'pending' });
  for (const changed of [edited, reopened]) {
    assert.equal(changed.stages[a.id].needsReview, true);
    assert.deepEqual(changed.stages[b.id], { ...run.stages[b.id], status: 'pending', needsReview: true });
    assert.equal(cardState(changed.cards[1], changed), 'waiting');
    assert.equal(cardState(changed.cards[0], changed), 'waiting');
    assert.deepEqual(changed.stages[independent.id], run.stages[independent.id]);
    const value = recordProgress({ favorites: [], recent: [], runs: {} }, 'shared', recipe.id, changed);
    const saved = readPreferences({ getItem: () => JSON.stringify(value) }).runs.shared.routes[recipe.id];
    assert.deepEqual(saved, changed);
    const checked = changeStage(saved, a.id, { ...saved.stages[a.id], status: 'completed' });
    assert.equal(checked.stages[a.id].needsReview, undefined);
    assert.equal(checked.stages[b.id].needsReview, true);
    assert.equal(cardState(checked.cards[0], checked), 'waiting');
    assert.throws(() => changeStage(checked, c.id, { ...emptyStage(), status: 'active' }), /prerequisite/i);
    assert.throws(() => changeStage(checked, c.id, { ...emptyStage(), status: 'completed', result: 'Premature' }), /prerequisite/i);
    const finished = changeStage(checked, b.id, { ...checked.stages[b.id], status: 'completed' });
    assert.equal(cardState(finished.cards[0], finished), 'pending');
  }
  assert.equal(run.stages[b.id].status, 'completed');
});

test('changing accepted evidence invalidates all downstream acceptances, even in reverse display order', () => {
  const { run, a, b, c, independent } = acceptedChain();
  const finished = changeStage(run, c.id, { ...emptyStage(), status: 'completed', result: 'Final evidence' });
  const unchanged = changeStage(finished, a.id, finished.stages[a.id]);
  assert.deepEqual(unchanged, finished);
  const changed = changeStage(finished, a.id, { ...finished.stages[a.id], files: ['changed.md'] });
  assert.equal(changed.stages[a.id].status, 'completed');
  assert.equal(changed.stages[b.id].needsReview, true);
  assert.deepEqual(changed.stages[c.id], { ...finished.stages[c.id], status: 'pending', needsReview: true });
  assert.deepEqual(changed.stages[independent.id], finished.stages[independent.id]);
});

test('old inconsistent acceptances are repaired before they can supply a downstream instruction', () => {
  const { recipe, run, a, b, c } = acceptedChain();
  const inconsistent = { ...run, stages: { ...run.stages, [a.id]: { ...run.stages[a.id], status: 'pending' },
    [c.id]: { ...emptyStage(), status: 'completed', result: 'Old C' } } };
  const value = recordProgress({ favorites: [], recent: [], runs: {} }, 'shared', recipe.id, inconsistent);
  const loaded = readPreferences({ getItem: () => JSON.stringify(value) }).runs.shared.routes[recipe.id];
  assert.deepEqual(loaded.stages[b.id], { ...run.stages[b.id], status: 'pending', needsReview: true });
  assert.equal(loaded.stages[c.id].status, 'pending');
  assert.equal(loaded.stages[c.id].result, 'Old C');
  assert.equal(loaded.stages[c.id].needsReview, true);
});

test('editing a default card for the first time compares its contract with the author template', () => {
  const recipe = recipes[0], cards = cardsFor(recipe, emptyRoute()), first = cards[0];
  const run = changeStage(emptyRoute(), first.id, { ...emptyStage(), status: 'completed', result: 'Initial work' });
  const renamed = replaceCards(run, [{ ...first, title: ['新名称', 'New title'] }, ...cards.slice(1)], recipe.pack, cards);
  assert.equal(renamed.stages[first.id].status, 'completed');
  const changed = replaceCards(run, [{ ...first, goal: ['核对要求', 'Check requirements'] }, ...cards.slice(1)], recipe.pack, cards);
  assert.deepEqual(changed.stages[first.id], { ...run.stages[first.id], status: 'pending', needsReview: true });
});

test('reopening with a blank pending record keeps the approved evidence and pauses dependent work', () => {
  const { run, a, b, c } = acceptedChain();
  const focused = changeStage(run, c.id, { ...emptyStage(), status: 'active', result: 'In progress' });
  const reopened = changeStage(focused, a.id, emptyStage());
  assert.deepEqual(reopened.stages[a.id], { ...run.stages[a.id], status: 'pending', needsReview: true });
  assert.equal(reopened.stages[b.id].status, 'pending');
  assert.deepEqual(reopened.stages[c.id], { ...emptyStage(), result: 'In progress' });
  assert.equal(cardState(reopened.cards[0], reopened), 'waiting');
});

test('unsubstantiated v4 acceptance reopens its dependents while genuine legacy confirmation remains readable', () => {
  const { recipe, run, a, b, independent } = acceptedChain();
  const inconsistent = { ...run, stages: { ...run.stages,
    [a.id]: { ...emptyStage(), status: 'completed', result: '   ' },
    [independent.id]: { ...emptyStage(), status: 'completed', legacy: true },
  } };
  const value = recordProgress({ favorites: [], recent: [], runs: {} }, 'shared', recipe.id, inconsistent);
  const loaded = readPreferences({ getItem: () => JSON.stringify(value) }).runs.shared.routes[recipe.id];
  assert.equal(loaded.stages[a.id].status, 'pending');
  assert.equal(loaded.stages[a.id].needsReview, true);
  assert.equal(loaded.stages[b.id].status, 'pending');
  assert.equal(loaded.stages[b.id].needsReview, true);
  assert.equal(cardState(loaded.cards[0], loaded), 'waiting');
  assert.deepEqual(loaded.stages[independent.id], inconsistent.stages[independent.id]);
});
