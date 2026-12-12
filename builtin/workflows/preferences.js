import { recipes } from './recipes.js';
import { replaceCards } from './deck.js';

const storageKey = 'dsh-super-code.workflows.v4';
const snapshots = new WeakMap();
const observers = new WeakMap();
// Invalid sessions stay out of the UI and out of the 32-visit limit. Only
// the storage layer can restore their original records when writing v4.
const damagedRuns = new WeakMap();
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

export class WorkflowStorageError extends Error {
  constructor(issue, cause) {
    super(issue, { cause });
    this.issue = issue;
  }
}

export function preferenceIssue(preferences, sessionId) {
  const damaged = damagedRuns.get(preferences.runs);
  if (!damaged) return '';
  return damaged.has(sessionId) ? 'damagedSession' : 'damagedHistory';
}

function freezeTree(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freezeTree(child);
  return Object.freeze(value);
}

function validStage(value) {
  return value && ['pending', 'active', 'blocked', 'completed'].includes(value.status)
    && ['result', 'blocker'].every(key => typeof value[key] === 'string' && value[key].length <= 4000)
    && Array.isArray(value.files) && value.files.length <= 16
    && value.files.every(path => typeof path === 'string' && path.length > 0 && path.length <= 4096);
}

function normalizeStage([id, value]) {
  if (!validStage(value)) throw new Error('Invalid workflow stage');
  const missingEvidence = value.legacy !== true && !value.result.trim() && !value.files.length;
  const unverified = value.status === 'completed' && (value.needsReview === true || missingEvidence);
  const status = unverified ? 'pending' : value.status;
  const record = { status, result: value.result, blocker: value.blocker, files: [...new Set(value.files)] };
  if (value.legacy === true) record.legacy = true;
  if (value.needsReview === true || unverified) record.needsReview = true;
  return [id, record];
}

function legacyRoute(id, saved, version, recipe) {
  if (!Array.isArray(saved) || !saved.every(step => version === 1 ? Number.isSafeInteger(step) && step >= 0 : typeof step === 'string')) throw new Error('Invalid workflow steps');
  if (!recipe && id !== 'oil-design') return [];
  const completed = version === 1 ? saved.map(index => legacySteps[id]?.[index]) : saved;
  const steps = recipe?.steps || legacySteps[id].map(id => ({ id }));
  const stages = Object.fromEntries(steps.filter(step => completed.includes(step.id)).map(step =>
    [step.id, { ...emptyStage(), status: 'completed', legacy: true }]));
  return [[id, { goal: '', stages }]];
}

const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

function normalizeRoute([id, saved], version) {
  const recipe = recipes.find(recipe => recipe.id === id);
  if (version < 3) return legacyRoute(id, saved, version, recipe);
  if (typeof saved?.goal !== 'string' || saved.goal.length > 4000 || !isRecord(saved.stages)) throw new Error('Invalid workflow record');
  // Removed workflow pages remain readable in storage; hiding a page must not erase its history.
  if (!recipe) return [[id, saved]];
  const route = { goal: saved.goal, stages: Object.fromEntries(Object.entries(saved.stages).map(normalizeStage)) };
  return [[id, saved.cards === undefined ? route : replaceCards(route, saved.cards, recipe.pack)]];
}

function normalizeRun(run, version) {
  if (typeof run?.recipe !== 'string') throw new Error('Invalid workflow selection');
  const saved = version === 1 ? { [run.recipe]: run.completed } : run.routes;
  if (!isRecord(saved)) throw new Error('Invalid workflow routes');
  const routes = Object.fromEntries(Object.entries(saved).flatMap(entry => normalizeRoute(entry, version)));
  const recipe = recipes.some(recipe => recipe.id === run.recipe) ? run.recipe : Object.keys(routes)[0];
  if (!recipe) throw new Error('Unknown workflow');
  return freezeTree({ recipe, routes });
}

// A route selection is disposable. Goals, edited cards and stage records are not.
function retainRuns(entries, damaged) {
  let emptyCount = 0;
  const runs = Object.fromEntries(entries.reverse().filter(([, run]) =>
    Object.values(run.routes).some(route => route.goal || route.cards || Object.keys(route.stages).length)
    || ++emptyCount <= 32).reverse());
  if (damaged?.size) damagedRuns.set(runs, damaged);
  return runs;
}

function preferences(value, runs) {
  return Object.freeze({
    favorites: Object.freeze([...new Set(value.favorites)]),
    recent: Object.freeze([...new Set(value.recent)].slice(0, 12)),
    runs: Object.freeze(runs),
  });
}

function decode(raw, version) {
  let value;
  try { value = JSON.parse(raw); }
  catch (cause) { throw new WorkflowStorageError('unreadableHistory', cause); }
  if (!isRecord(value?.runs) || !['favorites', 'recent'].every(key =>
    Array.isArray(value[key]) && value[key].every(id => typeof id === 'string'))) throw new WorkflowStorageError('unreadableHistory');
  const entries = [], damaged = new Map();
  for (const [session, run] of Object.entries(value.runs)) {
    try { entries.push([session, normalizeRun(run, version)]); }
    catch { damaged.set(session, run); }
  }
  return preferences(value, retainRuns(entries, damaged));
}

function snapshot(storage) {
  const cached = snapshots.get(storage);
  for (let version = 4; version >= 1; version--) {
    const raw = storage.getItem(`dsh-super-code.workflows.v${version}`);
    if (raw === null && version > 1) continue;
    if (cached?.version === version && cached.raw === raw) return cached;
    const current = { version, raw, value: raw === null ? freezeTree(empty()) : decode(raw, version) };
    snapshots.set(storage, current);
    return current;
  }
}

export function readPreferences(storage) {
  return snapshot(storage).value;
}

export function recordProgress(preferences, sessionId, recipeId, update) {
  const damaged = damagedRuns.get(preferences.runs);
  if (damaged?.has(sessionId)) throw new WorkflowStorageError('damagedSession');
  const routes = { ...preferences.runs[sessionId]?.routes };
  const current = routes[recipeId] || emptyRoute();
  const route = typeof update === 'function' ? update(current) : update ?? current;
  // Reinsertion keeps the last visited route for each workflow page.
  delete routes[recipeId];
  const entries = Object.entries(preferences.runs).filter(([id]) => id !== sessionId);
  entries.push([sessionId, { recipe: recipeId, routes: { ...routes, [recipeId]: route } }]);
  return { ...preferences, runs: retainRuns(entries, damaged) };
}

function prepareUpdate(value, current, damaged) {
  if (value.runs === current.runs) return preferences(value, current.runs);
  const entries = Object.entries(value.runs).map(([id, run]) => {
    if (damaged?.has(id)) throw new WorkflowStorageError('damagedSession');
    // Keep untouched records by identity. Fresh input may still belong to an editor.
    return [id, run === current.runs[id] ? run : normalizeRun(structuredClone(run), 4)];
  });
  return preferences(value, retainRuns(entries, damaged));
}

function success(value) {
  return Object.freeze({ value, error: false, issue: preferenceIssue(value) });
}

function notify(storage, result) {
  for (const listener of observers.get(storage)?.listeners || []) listener(result);
}

export function savePreferences(storage, value, previous) {
  const current = storage.getItem ? snapshot(storage) : { value: empty() };
  if (previous && previous !== current.value) throw new WorkflowStorageError('storageFailed');
  if (value === current.value) return value;
  const damaged = damagedRuns.get(current.value.runs);
  const next = prepareUpdate(value, current.value, damaged);
  const raw = JSON.stringify(damaged ? { ...next, runs: { ...next.runs, ...Object.fromEntries(damaged) } } : next);
  if (current.version === 4 && current.raw === raw) return current.value;
  storage.setItem(storageKey, raw);
  snapshots.set(storage, { version: 4, raw, value: next });
  notify(storage, success(next));
  return next;
}

export function subscribePreferences(storage, listener) {
  if (!storage) return () => {};
  if (!observers.has(storage)) {
    const external = event => {
      if (event.storageArea !== storage || event.key !== null && !/^dsh-super-code\.workflows\.v[1-4]$/.test(event.key)) return;
      notify(storage, initialPreferences(storage));
    };
    globalThis.addEventListener?.('storage', external);
    observers.set(storage, { listeners: new Set(), external });
  }
  const { listeners, external } = observers.get(storage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    globalThis.removeEventListener?.('storage', external);
    observers.delete(storage);
  };
}

export function initialPreferences(storage) {
  try { return success(readPreferences(storage)); }
  catch (error) { return { value: empty(), error: true, issue: error.issue || 'storageFailed' }; }
}
