import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import catalog from './catalog.json';
import { skillDisplay } from '../../src/core/skill-display.js';
import { recipes, localized } from './recipes.js';
import { commandDraft, initialPreferences, readPreferences, subscribePreferences, recordProgress, savePreferences, skillAvailability, emptyRoute, emptyStage, changeStage, nextStageIndex, mergeWorkflowEdit, WorkflowEditConflict } from './model.js';
import { cardsFor, replaceCards, acceptedStage } from './deck.js';
import { SkillDetail } from './Route.jsx';
import { Compose } from './Compose.jsx';
import { Catalog } from './Catalog.jsx';
import { executionFacts } from './execution.js';
import { WorkflowProgress } from './Progress.jsx';
import { pageMemory, usePageState, usePageScroll } from './page-state.js';
import { fileTarget, WORKBENCH_VIEW, FILE_FOCUS } from '../workbench/file-links.js';
import stylesheet from './style.css';
import pageStyle from './Page.css';
import { workflows } from './definitions.js';
import { workflowModules } from './modules/index.jsx';
import { useSlidingSelection } from '../ui/motion.js';
import { WorkflowHeader, WorkflowRoutes, WorkflowGoal } from './Page.jsx';

const allSkills = catalog.flatMap(pack => pack.skills.map(skill => ({ ...skill, pack: pack.id })));
const packTitles = Object.fromEntries(catalog.map(pack => [pack.id, pack.title]));
const savedRoute = (preferences, sessionId, recipeId) => preferences.runs[sessionId]?.routes[recipeId] || emptyRoute();
const selectionFor = (recipe, card) => ({ id: `${recipe.pack}/${card.skill}`, cardId: card.id });

function editRecord(draft, saved, record) {
  const base = { ...draft?.base }, values = { ...draft?.values };
  for (const key of ['result', 'blocker', 'files']) {
    if (JSON.stringify(record[key]) === JSON.stringify(saved[key])) {
      delete values[key]; delete base[key];
      continue;
    }
    if (!Object.hasOwn(base, key)) base[key] = saved[key];
    values[key] = record[key];
  }
  return Object.keys(values).length ? { base, values } : undefined;
}

function taskContext({ route, card, cards, run, goal, language, t }) {
  const inputs = card.dependsOn.map(id => {
    const record = run.stages[id];
    if (!acceptedStage(record) || (!record.result && !record.files.length)) return '';
    return `\n${t('inputFrom')}：${localized(cards.find(item => item.id === id).title, language)}\n${[record.result, ...record.files].filter(Boolean).join('\n')}`;
  }).join('');
  return `${route.playbook ? `${t('playbookContext')}${route.playbook}\n` : ''}${t('draftContext')}${localized(route.title, language)} / ${localized(card.title, language)}\n${t('questGoal')}：${localized(card.goal, language)}\n${t('questOutput')}：${localized(card.output, language)}${goal ? `\n${t('goal')}：${goal}` : ''}${inputs}\n${t('liveInstruction')}`;
}

function CopyCommand({ command, t }) {
  const button = useRef(null), pending = useRef(false);
  const [status, setStatus] = useState(''), [manual, setManual] = useState('');
  const busy = status === 'copying';
  async function copy() {
    if (pending.current) return;
    pending.current = true;
    setStatus('copying');
    setManual('');
    try {
      await navigator.clipboard.writeText(command);
      setStatus('copied');
    } catch {
      setStatus('');
      setManual(command);
    } finally { pending.current = false; }
  }
  return <>
    <button ref={button} type="button" className="sc-flow-copy" aria-busy={busy} aria-disabled={busy || undefined} onClick={copy}>
      <span className={busy ? 'sc-action-wait' : status === 'copied' ? 'sc-action-result' : undefined}>{t(status || 'copy')}</span>
    </button>
    <span className="sc-action-announcement" role="status">{status && t(status)}</span>
    {manual && <div className="sc-flow-copy-fallback">
      <p role="alert">{t('copyFailed')}</p>
      <textarea aria-label={t('copyManually')} rows={3} readOnly value={manual} ref={node => {
        if (node && node.ownerDocument.activeElement === button.current) { node.focus({ preventScroll: true }); node.select(); }
      }} onFocus={event => event.currentTarget.select()} />
    </div>}
  </>;
}

export function WorkflowLibrary({ api, subscribe, sessionId, useSessions, useInput, inputActions, openView, inspectCall, hasWorkbench, packageState, page, filesApi, MarkdownText, conversationAction, conversationNavigation, t, storage = localStorage }) {
  const enabled = useSyncExternalStore(packageState.subscribe, packageState.snapshot);
  const definition = workflows.find(workflow => workflow.id === page), module = workflowModules[page], Module = module?.Component;
  const memory = pageMemory(api, sessionId, page);
  const availableSkills = allSkills.filter(skill => enabled.includes(skill.pack) || enabled.includes('grill-me') && ['grill-me', 'grilling'].includes(skill.name) && skill.pack === 'mattpocock').map(skill => ({ ...skill, ...skillDisplay(skill.pack, skill.name, skill.description, t('language')) }));
  const view = page === 'skills' ? 'catalog' : 'map', pageRecipes = recipes.filter(item => item.pack === page);
  const [initial] = useState(() => initialPreferences(storage)), [preferences, setPreferences] = useState(initial.value);
  const [error, setError] = useState(initial.error ? t('storageFailed') : ''), [native, setNative] = useState({ status: 'loading', skills: null });
  const [revision, refresh] = useState(0);
  const [conflict, setConflict] = useState(null);
  const [route, setRoute] = usePageState(memory, 'route', () => {
    const visited = Object.keys(initial.value.runs[sessionId]?.routes || {}).reverse();
    return visited.map(id => recipes.find(item => item.id === id && item.pack === page)).find(Boolean) || recipes.find(item => item.pack === page) || recipes[0];
  });
  const [pack, setPack] = useState(view === 'catalog' ? '' : route.pack), [notice, setNotice] = useState(''), [drafts, setDrafts] = usePageState(memory, 'drafts', {}), [editing, setEditing] = useState(null);
  const packageNavigation = useRef(null);
  useSlidingSelection(packageNavigation, view === 'catalog' ? pack : null);
  const [selection, setSelection] = usePageState(memory, 'selection', () => {
    if (view === 'catalog') return null;
    const run = savedRoute(initial.value, sessionId, route.id), cards = cardsFor(route, run), next = nextStageIndex(route, run);
    return selectionFor(route, cards[next === -1 ? 0 : next]);
  });
  const sessions = useSessions(state => state), facts = executionFacts(sessions, sessionId);
  const container = useRef(null), latestPreferences = useRef(preferences);
  usePageScroll(container, memory);
  const language = t('language'), persisted = savedRoute(preferences, sessionId, route.id), draft = drafts[route.id];
  const run = { ...persisted, goal: draft?.goal ?? (persisted.goal || facts.goal) }, cards = cardsFor(route, persisted);
  useEffect(() => subscribePreferences(storage, () => {
    const next = initialPreferences(storage);
    if (next.error) { setError(t('storageFailed')); return; }
    latestPreferences.current = next.value; setPreferences(next.value);
  }), [storage, t]);
  useEffect(() => subscribe(() => refresh(value => value + 1)), [subscribe]);
  useEffect(() => {
    const abort = new AbortController(); setNative({ status: 'loading', skills: null });
    void api.list({ sessionId }, abort.signal).then(response => {
      if (abort.signal.aborted) return;
      if (!response.ok) throw new Error('Unavailable');
      setNative({ status: 'ready', skills: response.value.skills });
    }).catch(() => { if (!abort.signal.aborted) setNative({ status: 'failed', skills: null }); });
    return () => abort.abort();
  }, [api, sessionId, revision, enabled]);
  const save = (update, invalid, onConflict) => {
    try {
      const previous = readPreferences(storage);
      let value;
      try { value = update(previous); }
      catch (error) {
        if (error instanceof WorkflowEditConflict) {
          latestPreferences.current = previous; setPreferences(previous);
          setError(''); onConflict(); return false;
        }
        if (!invalid) throw error;
        setError(t(invalid)); return false;
      }
      const next = savePreferences(storage, value);
      latestPreferences.current = next; setPreferences(next); setError(''); return true;
    } catch { setError(t('storageFailed')); return false; }
  };
  const clearDraft = field => setDrafts(previous => {
    const remaining = { ...previous[route.id] }; delete remaining[field];
    return { ...previous, [route.id]: remaining };
  });
  const commitRun = (update, field, invalid) => {
    const onConflict = () => {
      setConflict({ routeId: route.id, field, cardId: field || editing.id });
      const target = field && cards.find(item => item.id === field);
      if (target && target.id !== selection?.cardId && !editing) choose(selectionFor(route, target));
    };
    if (!save(previous => recordProgress(previous, sessionId, route.id, update), invalid, onConflict)) return false;
    if (field) clearDraft(field);
    setConflict(null);
    return true;
  };
  const choose = (next, focus = true) => {
    if (next?.cardId !== selection?.cardId) setNotice('');
    setSelection(next); setEditing(null);
    if (focus) requestAnimationFrame(() => {
      const detail = container.current?.querySelector('.sc-flow-detail');
      if (container.current?.clientWidth <= 860) detail?.scrollIntoView({ block: 'start' });
    });
  };
  const selectRoute = recipe => {
    save(previous => recordProgress(previous, sessionId, recipe.id));
    const current = savedRoute(latestPreferences.current, sessionId, recipe.id), next = nextStageIndex(recipe, current), definitions = cardsFor(recipe, current);
    setRoute(recipe); setNotice(''); choose(selectionFor(recipe, definitions[next === -1 ? 0 : next]), false);
  };
  const index = cards.findIndex(card => card.id === selection?.cardId), step = cards[index];
  const skillId = step ? `${route.pack}/${step.skill}` : selection?.id;
  const skill = availableSkills.find(item => item.id === skillId), skillPack = catalog.find(item => item.id === skill?.pack);
  const conflictHere = conflict?.routeId === route.id;
  const reloadCard = conflictHere && !conflict.field && editing?.id === conflict.cardId ? () => setConflict(null) : null;
  const mission = view === 'map' && step ? { index, step, unsaved: Boolean(draft?.[step.id]),
    record: { ...(persisted.stages[step.id] || emptyStage()), ...draft?.[step.id]?.values },
    reload: conflictHere && conflict.field === step.id ? () => { clearDraft(step.id); setConflict(null); } : null,
    dependencies: step.dependsOn.map(id => ({ ...cards.find(card => card.id === id), completed: acceptedStage(persisted.stages[id]) })) } : null;
  const updateRecord = record => {
    setNotice('');
    setDrafts(previous => {
      const routeDraft = previous[route.id];
      const edited = editRecord(routeDraft?.[step.id], persisted.stages[step.id] || emptyStage(), record);
      return { ...previous, [route.id]: { ...routeDraft, [step.id]: edited } };
    });
  };
  const saveRecord = (status, cardIndex = index) => {
    const card = cards[cardIndex], edited = draft?.[card.id];
    if (!commitRun(current => {
      const latest = current.stages[card.id] || emptyStage();
      if (latest.status !== (persisted.stages[card.id]?.status || 'pending')) throw new WorkflowEditConflict('status');
      const record = edited ? mergeWorkflowEdit(edited.base, edited.values, latest) : latest;
      return changeStage(current, card.id, { ...record, status });
    }, card.id, 'waitingDependencies')) return false;
    setNotice(status === 'completed' ? 'stageAccepted' : 'recordSaved'); return true;
  };
  const saveCard = (card, base) => {
    if (!commitRun(current => {
      const previous = cardsFor(route, current);
      const definitions = previous.some(item => item.id === card.id)
        ? previous.map(item => item.id === card.id ? mergeWorkflowEdit(base, card, item) : item) : [...previous, card];
      return replaceCards(current, definitions, route.pack, previous);
    }, null, 'invalidDependencies')) return false;
    choose(selectionFor(route, card), false); setNotice('recordSaved'); return true;
  };
  const add = tool => {
    const base = step || cards[0];
    setEditing({ ...base, id: `task-${crypto.randomUUID()}`, skill: tool?.skill || base.skill,
      title: tool?.label || ['', ''], goal: tool?.when || base.goal, output: tool ? ['结论、产物与验证记录', 'Findings, artifacts and verification'] : base.output, dependsOn: [] });
    requestAnimationFrame(() => container.current?.querySelector('.sc-flow-editor')?.scrollIntoView({ block: 'nearest' }));
  };
  const openFile = path => {
    if (!hasWorkbench()) { setError(t('enableWorkbench')); return; }
    openView(WORKBENCH_VIEW, { kind: FILE_FOCUS, ...fileTarget(path, {}, { cwd: facts.cwd }) });
  };
  const contextFor = card => taskContext({ route, card, cards, run: persisted, goal: run.goal, language, t });
  const context = mission ? contextFor(step) : '';
  const recordUse = id => save(previous => ({ ...previous, recent: [id, ...previous.recent.filter(previousId => previousId !== id)].slice(0, 12) }));
  const waiting = mission?.dependencies.some(item => !item.completed);
  const accepted = acceptedStage(mission?.record);
  const readyToAccept = mission && !accepted && !waiting
    && Boolean(mission.record.result.trim() || mission.record.files.length);
  const afterAcceptance = readyToAccept ? changeStage(persisted, step.id, { ...mission.record, status: 'completed' }) : persisted;
  const nextCard = (accepted || readyToAccept) && cards[nextStageIndex(route, afterAcceptance)];
  const detail = skill && <SkillDetail key={`${skill.id}-${selection.cardId}`} skill={skill} pack={skillPack} availability={skillAvailability(skill, native.skills)} favorite={preferences.favorites.includes(skill.id)} t={t} mission={mission} backLabel={t(view === 'map' ? 'back' : 'backToCatalog')}
    close={() => { if (view === 'catalog') choose(null, false); container.current.querySelector(view === 'map' ? '.sc-flow-route' : '.sc-flow-catalog')?.scrollIntoView({ block: 'start' }); }}
    toggleFavorite={() => save(previous => ({ ...previous, favorites: previous.favorites.includes(skill.id) ? previous.favorites.filter(id => id !== skill.id) : [...previous.favorites, skill.id] }))}
    updateRecord={updateRecord} saveRecord={saveRecord} openFile={openFile} chooseDependency={id => choose(selectionFor(route, cards.find(card => card.id === id)))} editTask={() => setEditing(step)}
    nextQuest={nextCard && { label: `${t(accepted ? 'goNext' : 'acceptAndOpen')} · ${localized(nextCard.title, language)}`, open: () => {
      if (!accepted && !saveRecord('completed')) return;
      choose(selectionFor(route, nextCard), false);
      requestAnimationFrame(() => container.current?.querySelector('.sc-flow-detail > h2')?.focus());
    } }}
    compose={<>
      {useInput && inputActions && <Compose key={`${skill.id}-${selection.cardId}`} skill={skill} availability={skillAvailability(skill, native.skills)} api={api} sessionId={sessionId} useInput={waiting ? undefined : useInput} inputActions={inputActions} openView={openView} context={context}
        afterInsert={mission && mission.record.status !== 'completed' ? () => saveRecord('active') : undefined} onUsed={() => recordUse(skill.id)} t={t} />}
      {waiting ? <button type="button" className="sc-flow-copy" disabled>{t('copy')}</button> : <CopyCommand command={commandDraft(skill, '', context)} t={t} />}
      {mission && !['active', 'completed'].includes(mission.record.status) && <button type="button" className="sc-flow-focus" disabled={waiting} onClick={() => saveRecord('active')}>{t('focusStage')}</button>}
      {waiting && <p className="sc-flow-note">{t('waitingDependencies')}</p>}
    </>} />;
  return <section ref={container} className="sc-flows" data-conversation-composer-overlay="" data-world={page} data-page={page} lang={language} aria-label={view === 'catalog' ? t('skills') : packTitles[page]}>
    <style>{stylesheet}{pageStyle}</style>{module && <style data-workflow-theme={page}>{module.stylesheet}</style>}
    <WorkflowHeader definition={definition} title={definition?.title || t('skills')} conversationAction={conversationAction} openLibrary={view === 'map' ? () => openView('super-code-skills', '') : undefined} refresh={() => refresh(value => value + 1)} loading={native.status === 'loading'} t={t} />
    {view === 'map' ? <WorkflowRoutes routes={pageRecipes} selected={route.id} select={selectRoute} t={t} /> : <nav ref={packageNavigation} className="sc-flow-packages sc-sliding-selection" aria-label={t('worlds')}><button type="button" aria-pressed={!pack} onClick={() => setPack('')}>{t('all')} {availableSkills.length}</button>{catalog.filter(item => availableSkills.some(skill => skill.pack === item.id)).map(item => <button type="button" key={item.id} aria-pressed={pack === item.id} onClick={() => { setPack(item.id); choose(null, false); }}><strong>{item.title}</strong><span>{availableSkills.filter(skill => skill.pack === item.id).length}</span></button>)}</nav>}
    {error && <p className="sc-flow-alert" role="alert">{error}</p>}{native.status !== 'ready' && <p className="sc-flow-alert" role={native.status === 'failed' ? 'alert' : 'status'}>{t(native.status)}</p>}
    {view === 'map' ? <div className="sc-flow-live-context">{conversationNavigation}<WorkflowProgress facts={facts} openChat={() => openView('chat', '')} t={t} /></div> : conversationNavigation}
    <main className="sc-flow-main">{view === 'map' ? <>
      <WorkflowGoal key={route.id} value={run.goal} update={goal => setDrafts(previous => ({ ...previous, [route.id]: { ...previous[route.id], goal } }))} save={() => {
        if (run.goal.length > 4000) { setError(t('goalTooLong')); return false; }
        if (!commitRun(current => ({ ...current, goal: run.goal }), 'goal')) return false;
        setNotice('recordSaved'); return true;
      }} t={t} />
      <Module {...{ memory, cards, persisted, index, choose, availableSkills, native, api, sessionId, useInput, inputActions, openView, contextFor, saveRecord, recordUse, editing, setEditing, add, t, notice, saveCard, reloadCard, commitRun, detail, facts, openFile, inspectCall, mission, updateRecord, setNotice, setError, MarkdownText, filesApi, revision }}
        recipe={route} route={route} run={persisted} goal={run.goal} skills={availableSkills} onUsed={recordUse} openChat={() => openView('chat', '')}
        saveNotes={notes => save(previous => {
          const current = savedRoute(previous, sessionId, route.id), stages = { ...current.stages };
          for (const [id, note] of Object.entries(notes)) stages[id] = { ...(stages[id] || emptyStage()), result: note.result, files: note.files };
          return recordProgress(previous, sessionId, route.id, { ...current, stages });
        })} />
    </> : <div className="sc-flow-workspace" data-catalog=""><Catalog skills={availableSkills} native={native.skills} preferences={preferences} selected={selection?.id} choose={skill => choose({ id: skill.id })} pack={pack} titles={packTitles} t={t} />{detail}</div>}</main>
  </section>;
}
