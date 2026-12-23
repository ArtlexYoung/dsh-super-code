import { cardsFor, cardState, acceptedStage, reviewDependents } from './deck.js';
export {
  emptyRoute, emptyStage, readPreferences, initialPreferences, savePreferences, subscribePreferences,
  recordProgress, preferenceIssue, WorkflowStorageError,
} from './preferences.js';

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
  const header = instructionHeader(draft);
  if (header) {
    return `${command} ${context ? context + '\n\n' : ''}${draft.slice(header.length + 2)}`;
  }
  if (draft === command || draft.startsWith(command + ' ')) return draft;
  return `${command} ${context ? context + '\n\n' : ''}${draft}`;
}

export function instructionHeader(draft) {
  const boundary = draft.indexOf('\n\n');
  if (boundary < 0) return;
  const header = draft.slice(0, boundary);
  if (generatedInstruction(header)) return header;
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
function sameField(left, right) {
  return left === right || Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((item, index) => item === right[index]);
}

export function editWorkflowFields(draft, saved, changes) {
  const base = { ...draft?.base }, values = { ...draft?.values };
  for (const [key, value] of Object.entries(changes)) {
    // Reverting a local edit reveals the latest value, even after another page changed it.
    if (sameField(saved[key], value) || Object.hasOwn(base, key) && sameField(base[key], value)) {
      delete values[key]; delete base[key];
      continue;
    }
    if (!Object.hasOwn(base, key)) base[key] = saved[key];
    values[key] = value;
  }
  return Object.keys(values).length ? { base, values } : undefined;
}

export function workflowConflictField(draft, latest) {
  if (!draft) return;
  return Object.keys(draft.values).find(key => !sameField(draft.base[key], draft.values[key])
    && !sameField(draft.base[key], latest[key]) && !sameField(draft.values[key], latest[key]));
}

export function mergeWorkflowEdit(base, edited, latest) {
  const conflict = workflowConflictField({ base, values: edited }, latest);
  if (conflict !== undefined) throw new WorkflowEditConflict(conflict);
  const merged = { ...latest };
  for (const [key, value] of Object.entries(edited)) {
    if (!sameField(base[key], value)) merged[key] = value;
  }
  return merged;
}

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
  const changed = acceptedStage(previous) && (previous.result !== next.result || !sameField(previous.files, next.files));
  return reviewDependents({ ...route, stages }, changed ? stepId : undefined);
}
export function nextStageIndex(recipe, route) {
  const cards = cardsFor(recipe, route);
  const active = cards.findIndex(step => cardState(step, route) === 'active');
  if (active !== -1) return active;
  return cards.findIndex(step => cardState(step, route) === 'pending');
}
