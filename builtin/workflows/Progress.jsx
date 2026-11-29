import React, { useEffect, useState } from 'react';

function runningMessage(facts, t) {
  const operation = facts.activities.findLast(item => item.status === 'running' && (!facts.progress || item.seq >= facts.progress.seq));
  if (operation) return operation.description || t('liveTool').replace('{tool}', () => operation.tool);
  const todo = facts.todos.find(item => item.status === 'in_progress');
  return facts.progress?.message?.text || todo?.content || t('liveStarting');
}

function elapsedTime(progress, active, now) {
  if (!progress) return '';
  const seconds = Math.max(0, Math.floor(((active ? now : progress.updatedAt) - progress.startedAt) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** One observer for all workflows; only host events can start or end a run. */
export function WorkflowProgress({ facts, openChat, t }) {
  const [now, setNow] = useState(Date.now);
  const active = ['running', 'waiting'].includes(facts.phase);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, facts.progress?.seq]);
  if (!facts.progress && facts.phase === 'idle') return null;
  const progress = facts.progress;
  const elapsed = elapsedTime(progress, active, now);
  const message = facts.phase === 'running' ? runningMessage(facts, t) : t('live.' + facts.phase);
  const stale = facts.phase === 'running' && progress && now - progress.updatedAt >= 45000;
  const completed = facts.todos.filter(item => item.status === 'completed').length;
  return <section className="sc-flow-live" data-state={facts.phase} aria-label={t('liveProgress')}>
    <div className="sc-flow-live-content">
      <div className="sc-flow-live-heading"><span className="sc-flow-live-dot" aria-hidden="true" /><strong>{t('liveStatus.' + facts.phase)}</strong>
        {elapsed && <span className="sc-flow-live-time">{t('liveElapsed').replace('{time}', elapsed)}</span>}
        {facts.todos.length > 0 && <span>{t('liveTodos').replace('{done}', completed).replace('{total}', facts.todos.length)}</span>}
      </div>
      <p role="status" title={message}>{message}</p>
      {stale && <small>{t('liveQuiet')}</small>}
    </div>
    <button type="button" onClick={openChat}>{t(facts.phase === 'waiting' ? 'liveConfirm' : 'liveConversation')} →</button>
  </section>;
}
