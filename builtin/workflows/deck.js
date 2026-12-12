import catalog from './catalog.json';

export const cardsFor = (recipe, run) => run.cards || recipe.steps.map(step => ({ ...step, dependsOn: [] }));

export const acceptedStage = stage => stage?.status === 'completed' && !stage.needsReview;

export function cardState(card, run) {
  if (card.dependsOn.some(id => !acceptedStage(run.stages[id]))) return 'waiting';
  return run.stages[card.id]?.status || 'pending';
}

// A changed outcome can still be accepted itself. Only its consumers must
// reopen. Traverse in dependency order, independent of display order.
export function reviewDependents(run, changedOutcome) {
  if (!run.cards) return run;
  const stages = { ...run.stages }, byId = new Map(run.cards.map(card => [card.id, card]));
  const visiting = new Set(), visited = new Set();
  const review = id => {
    if (visiting.has(id)) throw new Error('Dependency cycle');
    if (visited.has(id)) return;
    const card = byId.get(id), stage = stages[id];
    if (!card) throw new Error('Missing dependency');
    visiting.add(id);
    card.dependsOn.forEach(review);
    visiting.delete(id); visited.add(id);
    if (!stage || !['active', 'completed'].includes(stage.status)) return;
    if (!card.dependsOn.some(parent => parent === changedOutcome || !acceptedStage(stages[parent]))) return;
    stages[id] = { ...stage, status: 'pending', ...(stage.status === 'completed' ? { needsReview: true } : {}) };
  };
  run.cards.forEach(card => review(card.id));
  return { ...run, stages };
}

function validateCards(cards, pack) {
  if (!Array.isArray(cards) || !cards.length || cards.length > 64) throw new Error('Invalid card count');
  const ids = new Set(), skills = new Set(catalog.find(item => item.id === pack)?.skills.map(skill => skill.name) || []);
  for (const card of cards) {
    if (!card || typeof card.id !== 'string' || !/^[\w-]{1,80}$/.test(card.id)) throw new Error('Invalid card identity');
    if (ids.has(card.id)) throw new Error('Duplicate card');
    ids.add(card.id);
    if (!skills.has(card.skill)) throw new Error('Unknown Skill');
    if (!['title', 'goal', 'output'].every(key => Array.isArray(card[key]) && card[key].length === 2 && card[key].every(text => typeof text === 'string' && text.trim().length > 0 && text.length <= 4000))) throw new Error('Invalid card content');
    if (!Array.isArray(card.dependsOn) || card.dependsOn.length > 64 || !card.dependsOn.every(id => typeof id === 'string')) throw new Error('Invalid dependency');
  }
}

/** Validate saved or edited definitions once, before publishing them to the board. */
export function replaceCards(run, cards, pack, previousCards = run.cards) {
  validateCards(cards, pack);
  const stages = { ...run.stages };
  for (const card of cards) {
    const previous = previousCards?.find(item => item.id === card.id);
    if (previous && stages[card.id]?.status === 'completed' && ['skill', 'goal', 'output', 'dependsOn'].some(key => JSON.stringify(previous[key]) !== JSON.stringify(card[key]))) {
      stages[card.id] = { ...stages[card.id], status: 'pending', needsReview: true };
    }
  }
  return reviewDependents({ ...run, stages, cards: cards.map(({ id, skill, title, goal, output, dependsOn }) => ({ id, skill, title, goal, output, dependsOn: [...new Set(dependsOn)] })) });
}

export function moveCard(run, id, direction) {
  const cards = [...run.cards], index = cards.findIndex(card => card.id === id), next = index + direction;
  if (index === -1 || next < 0 || next >= cards.length) return run;
  [cards[index], cards[next]] = [cards[next], cards[index]];
  return { ...run, cards };
}
