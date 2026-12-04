import { selectionThread, selectionSnapshot, mapThread, applyReplacement, verifyReplacement, hasMark } from './selection-state.js';
import { refreshMarks } from './selection-extension.js';
import { errorText, message } from '../locales.js';
import { createConversationStore } from './conversations.js';
import { uniqueId } from '../id.js';
import { untilAborted } from '../until-aborted.js';
import { selectionContext } from '../../../src/workbench/assistant-context.ts';

export function createSelectionAssistant({ editor, api, changed, t, stores, modelOptions = () => ({}), translationLanguage = () => t('translationLanguage') }) {
  let store, unsubscribe = () => {}, marking = false, disposed = false;
  const owned = new Set();
  let active = null, visible = false, mode = 'ask', applying = null, conversations;
  const threads = (file = editor.file()) => store.files.get(file) || [];
  function publish(progress = false) {
    if (!progress) conversations = store.rows();
    changed({ thread: active ? { ...active, messages: [...active.messages] } : null, visible, mode, conversations }, progress);
  }
  function refresh() { store.publish(); }
  function switchFile() {
    for (const id of owned) store.pending.get(id)?.abort();
    if (!active) return;
    close(); active = null; publish();
  }
  function bind(value) {
    if (store === value) return;
    if (store) switchFile();
    unsubscribe(); store = value;
    unsubscribe = store.subscribe(progress => {
      if (progress) {
        if (progress === active) publish(true);
        return;
      }
      if (active && !threads(active.file).includes(active)) { active = null; visible = false; }
      publish();
      if (marking) return;
      marking = true;
      queueMicrotask(() => { marking = false; if (!disposed) editor.view()?.dispatch({ effects: refreshMarks.of(threads()) }); });
    });
    publish();
  }
  bind(createConversationStore());
  function forget(thread) {
    const remaining = threads(thread.file).filter(item => item !== thread);
    if (remaining.length) store.files.set(thread.file, remaining);
    else store.files.delete(thread.file);
  }
  function close() {
    visible = false;
    if (active && !hasMark(active) && !active.draft.trim()) forget(active);
    refresh();
  }
  function open(id) {
    const thread = [...store.files.values()].flat().find(item => item.id === id);
    if (!thread) return;
    if (active !== thread) close();
    active = thread; visible = true; mode = thread.kind === 'translation' ? 'translate' : thread.draftMode || 'ask';
    if (thread.stale) thread.note = t('stale');
    publish();
  }
  function select(action = 'ask') {
    const view = editor.view(), range = view.state.selection.main;
    if (range.empty) return;
    const kind = action === 'translate' ? 'translation' : 'code';
    const language = kind === 'translation' ? translationLanguage() : undefined;
    let thread = threads().find(item => item.kind === kind && item.language === language && !item.stale && item.from === range.from && item.to === range.to);
    if (!thread) {
      thread = selectionThread(editor.file(), view.state, uniqueId(), kind);
      thread.language = language;
      store.files.set(thread.file, [...threads(), thread]);
    }
    open(thread.id);
    if (action === 'translate' && !thread.messages.length && !thread.draft.trim()) {
      thread.draft = message(t, 'translationRequest', { text: thread.original, language });
      return send();
    }
  }
  function stop() { if (active) store.pending.get(active.id)?.abort(); }
  function remove() {
    if (!active) return;
    stop(); forget(active); active = null; visible = false; refresh();
  }
  async function send() {
    if (!active || active.status === 'running' || !active.draft.trim()) return;
    if (active.proposal?.state === 'pending') { active.note = t('editReviewFirst'); refresh(); return; }
    const thread = active, origin = store, view = editor.view(), draft = thread.draft, selectedMode = mode;
    const instruction = draft.trim();
    let snapshot, source;
    try { if (selectedMode !== 'translate') { if (thread.file !== editor.file() || !view) throw new Error(); snapshot = selectionSnapshot(thread, view.state); source = selectionContext(view.state.doc, thread.from, thread.to); } }
    catch (error) { thread.note = error.message === 'WORKBENCH_SELECTION_SIZE' ? errorText(error, t) : t('stale'); publish(); return; }
    const abort = new AbortController(), history = thread.messages.map(({ role, text }) => ({ role, text }));
    origin.pending.set(thread.id, abort); owned.add(thread.id); thread.status = 'running'; thread.note = ''; thread.draftMode = selectedMode;
    thread.startedAt = Date.now(); thread.partial = ''; thread.thinking = false;
    const inBrowser = typeof requestAnimationFrame === 'function';
    let frame;
    const progress = event => {
      if (abort.signal.aborted) return;
      if (event.kind === 'thinking' && !thread.thinking) thread.thinking = true;
      else if (event.kind === 'delta' && event.text) thread.partial += event.text;
      else return;
      if (frame !== undefined) return;
      const emit = () => { frame = undefined; if (!abort.signal.aborted) origin.publish(thread); };
      frame = inBrowser ? requestAnimationFrame(emit) : setTimeout(emit, 16);
    };
    thread.messages.push({ role: 'user', mode: selectedMode, text: instruction }); thread.draft = ''; refresh();
    try {
      const options = modelOptions(selectedMode === 'translate' ? 'translation' : 'quick');
      const result = await untilAborted(() => selectedMode === 'translate'
        ? api.translate({ instruction, history, ...options }, abort.signal, progress)
        : api.assist({ file: thread.file, ...source, mode: selectedMode, instruction, history, ...options }, abort.signal, progress), abort.signal);
      abort.signal.throwIfAborted();
      if (selectedMode !== 'translate' && thread.file !== editor.file()) throw new Error(t('stopped'));
      if (result.kind === 'edit') {
        thread.proposal = { id: uniqueId(), state: 'pending', before: snapshot.original, after: result.replacement, snapshot };
        thread.messages.push({ role: 'assistant', text: result.replacement || t('editDeleteProposal'), proposalId: thread.proposal.id });
      } else thread.messages.push({ role: 'assistant', text: result.text });
      thread.status = 'idle'; thread.draftMode = undefined;
    } catch (error) {
      thread.draft = draft; thread.messages.pop();
      thread.status = abort.signal.aborted ? 'stopped' : 'error';
      thread.note = abort.signal.aborted ? t('stopped') : errorText(error, t);
    }
    finally {
      if (frame !== undefined) (inBrowser ? cancelAnimationFrame : clearTimeout)(frame);
      delete thread.partial; delete thread.startedAt; delete thread.thinking; origin.pending.delete(thread.id); owned.delete(thread.id); origin.publish();
    }
  }
  function changeProposal(thread, proposal, view, undo) {
    applying = thread.id;
    try { Object.assign(thread, applyReplacement(view, thread, proposal.snapshot, undo ? proposal.before : proposal.after)); }
    finally { applying = null; }
    proposal.state = undo ? 'undone' : 'applied';
    proposal.snapshot = { revision: thread.revision, original: thread.original, version: thread.version };
    thread.note = t(undo ? 'editUndone' : 'editApplied');
  }
  function proposalView(thread) {
    const view = editor.view();
    if (thread.file !== editor.file() || !view) throw new Error('WORKBENCH_EDIT_FILE');
    if (view.state.readOnly) throw new Error('WORKBENCH_EDIT_READONLY');
    verifyReplacement(view.state, thread, thread.proposal.snapshot);
    return view;
  }
  function review(id, action) {
    const thread = active, proposal = thread?.proposal;
    if (!proposal || proposal.id !== id || thread.status === 'running' || !['pending', 'applied'].includes(proposal.state)) return;
    const expected = { apply: 'pending', undo: 'applied', discard: 'pending', recheck: proposal.state }[action];
    if (proposal.state !== expected) return;
    if (action === 'discard') { proposal.state = 'discarded'; thread.note = t('editDiscarded'); refresh(); return; }
    try {
      const view = proposalView(thread);
      if (action === 'recheck') { proposal.snapshot = { ...proposal.snapshot, version: thread.version }; thread.note = t('editRechecked'); return; }
      if (proposal.snapshot.version !== thread.version) throw new Error('WORKBENCH_EDIT_RECHECK');
      changeProposal(thread, proposal, view, action === 'undo');
    } catch (error) { thread.note = errorText(error, t); }
    finally { refresh(); }
  }
  return {
    threads, open, select, close, send, stop, remove, bind, review,
    draft(value) { if (active && active.status !== 'running') { active.draft = value; active.draftMode = mode; refresh(); } },
    mode(value) { if (active?.status !== 'running') { mode = value; if (active?.draft.trim()) active.draftMode = mode; publish(); } },
    pin() { if (active) { active.pinned = !active.pinned; refresh(); } },
    validateRestored(file, state) {
      let checked = false;
      for (const thread of threads(file)) {
        if (!thread.unchecked) continue;
        thread.unchecked = false; checked = true;
        thread.stale = !state || thread.to > state.doc.length || state.sliceDoc(thread.from, thread.to) !== thread.original;
        if (thread.stale) { thread.note = t('stale'); continue; }
        const line = state.doc.lineAt(thread.from);
        thread.line = line.number - 1; thread.character = thread.from - line.from;
      }
      if (checked) refresh();
    },
    update(update, file = editor.file(), affected = stores?.() || [store]) {
      if (!update.docChanged) return;
      for (const origin of affected) {
        const threads = origin.files.get(file);
        if (!threads?.length) continue;
        for (const transaction of update.transactions) if (transaction.docChanged) for (const thread of threads) {
          if (thread.unchecked || thread.to > transaction.startState.doc.length) continue;
          if (thread.id !== applying) Object.assign(thread, mapThread(thread, transaction.changes));
          const line = transaction.newDoc.lineAt(Math.min(thread.from, transaction.newDoc.length));
          thread.line = line.number - 1; thread.character = thread.from - line.from;
        }
        if (origin === store && active?.stale && active.kind !== 'translation') active.note = t('stale');
        origin.publish();
      }
    },
    switchFile,
    dispose() { disposed = true; unsubscribe(); switchFile(); },
  };
}
