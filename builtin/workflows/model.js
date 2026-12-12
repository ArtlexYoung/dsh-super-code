import { recipes } from './recipes.js';
import { cardsFor, replaceCards, cardState, acceptedStage, reviewDependents } from './deck.js';

export function skillAvailability(skill, nativeSkills) {
  if (nativeSkills === null) return 'availabilityUnknown';
  const native = nativeSkills.find(item => item.name === skill.name);
  if (!native) return 'unavailable';
  const relative = native.path?.replaceAll('\\', '/').match(/(?:^|\/)(?:skills\/dsh-super-code|builtin\/skills)\/(.+)$/i)?.[1];
  if (relative !== skill.path) return 'overridden';
  return skill.userInvocable && native.userInvocable !== false ? 'ready' : 'reference';
}

export function filterSkills(skills, { query, pack, favorites, onlyFavorites }) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return skills.filter(skill => (!pack || skill.pack === pack) && (!onlyFavorites || favorites.includes(skill.id))
    && terms.every(term => `${skill.name} ${skill.title || ''} ${skill.description} ${skill.pack}`.toLocaleLowerCase().includes(term)));
}

export function commandDraft(skill, draft, context = '') {
  // A blank line separates the generated instruction from the user's text.
  // Keep paragraphs inside notes from being mistaken for that boundary.
  context = context.replace(/\n\s*\n/g, '\n');
  const command = `/${skill.name}`;
  const boundary = draft.indexOf('\n\n');
  if (boundary !== -1 && generatedInstruction(draft.slice(0, boundary))) {
    return `${command} ${context ? context + '\n\n' : ''}${draft.slice(boundary + 2)}`;
  }
  if (draft === command || draft.startsWith(command + ' ')) return draft;
  return `${command} ${context ? context + '\n\n' : ''}${draft}`;
}

function generatedInstruction(header) {
  const command = /^\/[\w-]+ /.exec(header);
  if (!command) return false;
  const [first, second] = header.slice(command[0].length).split('\n', 2);
  const step = /^(?:本次流程步骤：|Workflow step: )/;
  if (step.test(first)) return true;
  // PStack prefixes the workflow step with a playbook or tool instruction.
  return /^(?:使用 poteto-mode 完整工作流|Use the complete poteto-mode playbook|本次仅执行所选工具，|Run only the selected tool;)/.test(first) && step.test(second);
}

export class WorkflowEditConflict extends Error {}

// The editor owns only the fields changed since it opened. Values here are
// strings or ordered arrays of strings, including aliases and file paths.
export function mergeWorkflowEdit(base, edited, latest) {
  const merged = { ...latest };
  for (const [key, value] of Object.entries(edited)) {
    const original = JSON.stringify(base[key]), update = JSON.stringify(value);
    if (original === update) continue;
    const current = JSON.stringify(latest[key]);
    if (current !== original && current !== update) throw new WorkflowEditConflict(key);
    merged[key] = value;
  }
  return merged;
}

const storageKey = 'dsh-super-code.workflows.v4';
const observers = new WeakMap();
const empty = () => ({ favorites: [], recent: [], runs: {} });
const legacySteps = {
  'matt-feature': ['grilling', 'to-spec', 'prototype', 'implement-spec', 'code-review'],
  'matt-fix': ['diagnosing-bugs', 'tdd', 'code-review', 'retro'],
  'matt-research': ['research', 'domain-modeling', 'codebase-design', 'handoff'],
  'pstack-delivery': ['setup-pstack', 'architect', 'poteto-mode', 'show-me-your-work', 'reflect'],
  'pstack-quality': ['blast-radius', 'sharpen', 'technical-writing', 'show-me-your-work'],
  'openspec-change': ['openspec-explore', 'openspec-propose', 'openspec-apply-change', 'openspec-verify-change', 'openspec-archive-change'],
  'oil-design': ['task', 'structure', 'implement', 'verify'],
};
export const emptyRoute = () => ({ goal: '', stages: {} });
export const emptyStage = () => ({ status: 'pending', result: '', blocker: '', files: [] });

function stageRecord(previous, stage) {
  const result = stage.result.trim(), files = [...new Set(stage.files)];
  if (stage.status === 'completed' && !result && !files.length) throw new Error('A result is required');
  if (stage.status === 'blocked' && !stage.blocker.trim()) throw new Error('A blocker is required');
  if (stage.status === 'pending' && acceptedStage(previous) && !result && !files.length) {
    return { ...previous, status: 'pending', needsReview: true };
  }
  const record = { status: stage.status, result, blocker: stage.status === 'blocked' ? stage.blocker.trim() : '', files };
  if (stage.status !== 'completed' && (previous?.needsReview || acceptedStage(previous))) record.needsReview = true;
  return record;
}

/** Stage acceptance is explicit; host execution never awards it. */
export function changeStage(route, stepId, stage) {
  const card = route.cards?.find(item => item.id === stepId);
  if (card && ['active', 'completed'].includes(stage.status) && cardState(card, route) === 'waiting') throw new Error('Unaccepted prerequisite');
  const stages = Object.fromEntries(Object.entries(route.stages).map(([id, value]) => [id,
    stage.status === 'active' && value.status === 'active' ? { ...value, status: 'pending' } : value]));
  const previous = route.stages[stepId], next = stageRecord(previous, stage);
  stages[stepId] = next;
  const changed = acceptedStage(previous) && (previous.result !== next.result || JSON.stringify(previous.files) !== JSON.stringify(next.files));
  return reviewDependents({ ...route, stages }, changed ? stepId : undefined);
}
export function nextStageIndex(recipe, route) {
  const cards = cardsFor(recipe, route);
  const active = cards.findIndex(step => cardState(step, route) === 'active');
  if (active !== -1) return active;
  return cards.findIndex(step => cardState(step, route) === 'pending');
}
function normalizeStage([id, value]) {
  if (!value || !['pending', 'active', 'blocked', 'completed'].includes(value.status)
    || !['result', 'blocker'].every(key => typeof value[key] === 'string' && value[key].length <= 4000)
    || !Array.isArray(value.files) || value.files.length > 16 || !value.files.every(path => typeof path === 'string' && path.length > 0 && path.length <= 4096)) throw new Error('Invalid workflow stage');
  const missingEvidence = value.legacy !== true && !value.result.trim() && !value.files.length;
  const unverified = value.status === 'completed' && (value.needsReview === true || missingEvidence);
  const status = unverified ? 'pending' : value.status;
  const record = { status, result: value.result, blocker: value.blocker, files: [...new Set(value.files)] };
  if (value.legacy === true) record.legacy = true;
  if (value.needsReview === true || unverified) record.needsReview = true;
  return [id, record];
}

function normalizeRoutes(routes, version) {
  if (!routes || typeof routes !== 'object' || Array.isArray(routes)) throw new Error('Invalid workflow routes');
  return Object.fromEntries(Object.entries(routes).flatMap(([id, saved]) => {
    const recipe = recipes.find(recipe => recipe.id === id);
    if (version < 3) {
      if (!Array.isArray(saved) || !saved.every(step => version === 1 ? Number.isSafeInteger(step) && step >= 0 : typeof step === 'string')) throw new Error('Invalid workflow steps');
      if (!recipe && id !== 'oil-design') return [];
      const completed = version === 1 ? saved.map(index => legacySteps[id]?.[index]) : saved;
      return [[id, { goal: '', stages: Object.fromEntries((recipe?.steps || legacySteps[id].map(id => ({ id }))).filter(step => completed.includes(step.id)).map(step => [step.id, { ...emptyStage(), status: 'completed', legacy: true }])) }]];
    }
    if (!saved || typeof saved.goal !== 'string' || saved.goal.length > 4000 || !saved.stages || typeof saved.stages !== 'object' || Array.isArray(saved.stages)) throw new Error('Invalid workflow record');
    // Removed workflow pages remain readable in storage; hiding a page must not erase its history.
    if (!recipe) return [[id, saved]];
    const stages = Object.fromEntries(Object.entries(saved.stages).map(normalizeStage));
    const route = { goal: saved.goal, stages };
    return [[id, saved.cards ? replaceCards(route, saved.cards, recipe.pack) : route]];
  }));
}

// A route selection is disposable. Goals, edited cards and stage records are not.
function retainRuns(entries) {
  let emptyCount = 0;
  return Object.fromEntries(entries.reverse().filter(([, run]) =>
    Object.values(run.routes).some(route => route.goal || route.cards || Object.keys(route.stages).length)
    || ++emptyCount <= 32).reverse());
}

export function readPreferences(storage) {
  const versions = [4, 3, 2, 1].map(version => ({ version, raw: storage.getItem(`dsh-super-code.workflows.v${version}`) }));
  const saved = versions.find(item => item.raw !== null);
  if (!saved) return empty();
  const value = JSON.parse(saved.raw);
  if (!value || !['favorites', 'recent'].every(key => Array.isArray(value[key]) && value[key].every(id => typeof id === 'string'))
    || !value.runs || typeof value.runs !== 'object' || Array.isArray(value.runs)
    || Object.values(value.runs).some(run => !run || typeof run.recipe !== 'string')) throw new Error('Invalid workflow preferences');
  return { favorites: [...new Set(value.favorites)], recent: [...new Set(value.recent)].slice(0, 12),
    runs: retainRuns(Object.entries(value.runs).flatMap(([session, run]) => {
      const routes = normalizeRoutes(saved.version === 1 ? { [run.recipe]: run.completed } : run.routes, saved.version);
      const recipe = recipes.some(recipe => recipe.id === run.recipe) ? run.recipe : Object.keys(routes)[0];
      return recipe ? [[session, { recipe, routes }]] : [];
    })) };
}
export function recordProgress(preferences, sessionId, recipeId, update) {
  const routes = { ...preferences.runs[sessionId]?.routes };
  const current = routes[recipeId] || emptyRoute();
  const route = typeof update === 'function' ? update(current) : update ?? current;
  // Reinsertion keeps the last visited route for each workflow page.
  delete routes[recipeId];
  const entries = Object.entries(preferences.runs).filter(([id]) => id !== sessionId);
  entries.push([sessionId, { recipe: recipeId, routes: { ...routes, [recipeId]: route } }]);
  return { ...preferences, runs: retainRuns(entries) };
}
export function savePreferences(storage, value) {
  storage.setItem(storageKey, JSON.stringify(value));
  for (const listener of observers.get(storage) || []) listener();
  return value;
}
export function subscribePreferences(storage, listener) {
  if (!observers.has(storage)) observers.set(storage, new Set());
  const listeners = observers.get(storage);
  listeners.add(listener);
  const external = event => { if (event.storageArea === storage && event.key === storageKey) listener(); };
  globalThis.addEventListener?.('storage', external);
  return () => { listeners.delete(listener); globalThis.removeEventListener?.('storage', external); };
}
export function initialPreferences(storage) {
  try { return { value: readPreferences(storage), error: false }; }
  catch { return { value: empty(), error: true }; }
}
