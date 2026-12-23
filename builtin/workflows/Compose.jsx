import React, { useEffect, useRef, useState } from 'react';
import { commandDraft, instructionHeader, skillAvailability } from './model.js';
import { draftLocked } from '../ui/quote.js';

// Only trust a header written by this client in the same session. Never persist draft text.
const instructions = new WeakMap();
function sessionInstructions(api) {
  if (!instructions.has(api)) instructions.set(api, new Map());
  return instructions.get(api);
}

function PreparedCommand({ skill, availability, api, sessionId, useInput, inputActions, openView, context, beforeInsert, afterInsert, onUsed, t, label = t('use'), hint = true, className = 'sc-flow-primary' }) {
  const input = useInput(state => state), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const latest = useRef(input), lifetime = useRef(null);
  latest.current = { input, context, beforeInsert, afterInsert, onUsed };
  useEffect(() => { const abort = new AbortController(); lifetime.current = abort; return () => abort.abort(); }, []);
  const locked = draftLocked(input);
  const [pending, setPending] = useState(null);
  const confirm = pending !== null && pending.session === sessionId && pending.draft === input.draft && !locked;
  useEffect(() => { if (!confirm) setPending(null); }, [confirm]);
  const trigger = useRef(null);
  const insert = async () => {
    setBusy(true); setError('');
    try {
      const response = await api.list({ sessionId }, lifetime.current.signal);
      if (lifetime.current.signal.aborted) return;
      if (!response.ok || skillAvailability(skill, response.value.skills) !== 'ready') throw new Error('Unavailable');
      const { input: current, context: currentContext, beforeInsert: prepare, afterInsert: commit, onUsed: used } = latest.current;
      if (draftLocked(current)) throw new Error('Draft is busy');
      if (confirm && pending.draft !== current.draft) return;
      const headers = sessionInstructions(api);
      const previous = instructionHeader(current.draft);
      if (previous && previous !== headers.get(sessionId) && !confirm) {
        setPending({ session: sessionId, draft: current.draft });
        return;
      }
      setPending(null);
      const prepared = prepare?.();
      if (prepared === false) return;
      const draft = commandDraft(skill, current.draft, typeof prepared === 'string' ? prepared : currentContext);
      inputActions.setDraft(draft);
      if (commit?.() === false) {
        inputActions.setDraft(current.draft);
        return;
      }
      const header = instructionHeader(draft);
      headers.delete(sessionId);
      if (header) headers.set(sessionId, header);
      if (headers.size > 32) headers.delete(headers.keys().next().value);
      used(); openView('chat', '', trigger.current);
    } catch { if (!lifetime.current.signal.aborted) setError(t('draftFailed')); }
    finally { if (!lifetime.current.signal.aborted) setBusy(false); }
  };
  return <><button ref={trigger} type="button" className={className} title={t(locked ? 'richDraft' : 'draftHint')}
      disabled={availability !== 'ready' || locked || busy} aria-busy={busy} onClick={confirm ? () => setPending(null) : insert}>
      {busy ? <span className="sc-action-wait">{t('preparingDraft')}</span> : confirm ? t('keepDraft') : label}</button>
    {confirm && <div className="sc-flow-replace">
      <p role="alert">{t('editedInstruction')}</p>
      <button type="button" disabled={availability !== 'ready' || busy} onClick={insert}>{t('replaceInstruction')}</button>
    </div>}
    {busy && <span className="sc-action-announcement" role="status">{t('preparingDraft')}</span>}
    {hint && !confirm && <p className="sc-flow-note">{t(locked ? 'richDraft' : 'draftHint')}</p>}{error && <p role="alert">{error}</p>}</>;
}


export function Compose(props) {
  if (!props.useInput || !props.inputActions) return <button type="button" className={props.className || 'sc-flow-primary'} disabled>{props.label || props.t('use')}</button>;
  return <PreparedCommand {...props} />;
}
