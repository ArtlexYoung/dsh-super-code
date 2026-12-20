import { diffBlocks } from '../../../src/workbench/git/text-diff.ts';

// Include the whole comparison and hunk layout. No source text goes into storage.
export async function comparisonDigest(diff, side) {
  if (diff.binary || !globalThis.crypto?.subtle) return;
  const input = JSON.stringify([diff.path, side, diff.before, diff.after, diffBlocks(diff.lines)]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

// A marker applies to one side of a file. Never infer that a staged edit was reviewed on disk.
export async function checkViewedFiles(markers, workbench, state, signal) {
  const files = new Map(state.changes.map(file => [file.path, file]));
  const kept = [];
  for (const entry of markers) {
    if (signal.aborted) break;
    if (entry.version === state.version) { kept.push(entry); continue; }
    if (!entry.digest) continue;
    const separator = entry.key.indexOf(':');
    const side = entry.key.slice(0, separator), path = entry.key.slice(separator + 1);
    const file = files.get(path);
    if (!file || file.conflict || !['worktree', 'staged'].includes(side)) continue;
    if (side === 'staged' ? file.head === file.stage : file.worktree === file.stage) continue;
    try {
      const { diff } = await workbench.git({ action: 'diff', path, side, version: state.version }, signal);
      if (diff?.path === path && await comparisonDigest(diff, side) === entry.digest) {
        kept.push({ ...entry, version: state.version });
      }
    } catch { /* Changed and unreadable comparisons require another look. */ }
  }
  return kept;
}

function coordinates(note) {
  if (!note.digest) return;
  let data;
  try { data = JSON.parse(note.id); } catch { return; }
  if (!Array.isArray(data) || data.length !== 5) return;
  const [version, path, side, before, after] = data;
  if (version !== note.version || typeof path !== 'string' || !['worktree', 'staged', 'total'].includes(side)
    || !Number.isSafeInteger(before) || !Number.isSafeInteger(after)) return;
  return { path, side, before, after };
}

/** Only check files with comments when the user opens the editor. Never guess a new location. */
export async function checkReviewFiles(store, workbench, state, signal) {
  const groups = new Map();
  const files = new Set(state.changes.filter(file => !file.conflict).map(file => file.path));
  for (const note of store.snapshot()) {
    if (note.version === state.version) continue;
    const at = coordinates(note);
    if (!at || !files.has(at.path)) continue;
    const key = JSON.stringify([at.path, at.side]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ note, ...at });
  }
  const matches = new Map();
  for (const rows of groups.values()) {
    if (signal.aborted) return;
    const { path, side } = rows[0];
    try {
      const { diff } = await workbench.git({ action: 'diff', path, side, version: state.version }, signal);
      if (!diff || diff.binary || diff.path !== path) continue;
      const digest = await comparisonDigest(diff, side), blocks = diffBlocks(diff.lines);
      for (const { note, before, after } of rows) {
        if (digest !== note.digest || !blocks.some(block => block.before === before && block.after === after)) continue;
        matches.set(note, JSON.stringify([state.version, path, side, before, after]));
      }
    } catch { /* Leave unavailable or changed files for manual review. */ }
  }
  if (signal.aborted || store.key !== workbench.reviewKey?.() || workbench.changes.snapshot().state?.version !== state.version) return;
  const notes = store.snapshot(), occupied = new Set(notes.map(note => note.id));
  let changed = false;
  const next = notes.map(note => {
    const id = matches.get(note);
    if (!id || occupied.has(id)) return note;
    occupied.add(id);
    changed = true;
    return { ...note, id, version: state.version };
  });
  if (changed) store.update(next);
}
