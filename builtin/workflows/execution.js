import { sessionProgress } from '../ui/session-progress.js';

/** Reuse the host's public summaries; execution success never means acceptance. */
export function executionFacts(state, sessionId) {
  const node = state.byId?.[sessionId];
  const values = state.projectionsBySession?.[sessionId]?.values || node?.projectionValues || {};
  const { facts, task, taskStatus, goal, requirement, phase, progress, todos, done, complete, activities } = sessionProgress(values);
  const files = [...new Map((facts?.files || []).map(file => [file.path, file])).values()];
  return {
    goal: goal || task?.title || requirement, title: task?.title || '', taskStatus, next: task?.next || '',
    cwd: node?.cwd || values.workingDirectory || '', phase, progress, available: Boolean(facts), todos, done, complete, activities, files,
    partial: Boolean(!complete || facts?.omittedFiles || facts?.omittedActivities),
  };
}
