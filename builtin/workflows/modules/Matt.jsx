import React from 'react';
import { Board } from '../Board.jsx';
import { Compose } from '../Compose.jsx';
import { Execution } from '../Execution.jsx';
import { TaskEditor } from '../TaskEditor.jsx';
import { skillAvailability } from '../model.js';
import { cardsFor, moveCard } from '../deck.js';

export function Matt({ memory, route, cards, persisted, index, choose, availableSkills, native, api, sessionId, useInput, inputActions, openView, contextFor, saveRecord, recordUse, editing, setEditing, add, t, notice, saveCard, reloadCard, commitRun, detail, facts, openFile, inspectCall, mission, updateRecord, setNotice, setError }) {
  const select = (card, scroll = true) => choose({ id: `${route.pack}/${card.skill}`, cardId: card.id }, scroll);
  return <div className="sc-flow-workspace"><Board memory={memory} key={route.id} recipe={route} cards={cards} run={persisted} selected={index} unsaved={mission?.unsaved} choose={index => select(cards[index])} invoke={cardIndex => {
    const card = cards[cardIndex], skill = availableSkills.find(item => item.id === `${route.pack}/${card.skill}`);
    return skill && <Compose skill={skill} availability={skillAvailability(skill, native.skills)} api={api} sessionId={sessionId} useInput={useInput} inputActions={inputActions} openView={openView} context={contextFor(card)} hint={false} label={t('handleTask')} className="sc-flow-card-action"
      afterInsert={() => { if (!saveRecord('active', cardIndex)) return false; select(card, false); return true; }} onUsed={() => recordUse(skill.id)} t={t} />;
  }} edit={setEditing} add={add} t={t} notice={notice} chooseTool={name => choose({ id: `${route.pack}/${name}` })} />
    <div className="sc-flow-inspector">{editing ? <TaskEditor key={editing.id} card={editing} cards={cards} skills={availableSkills.filter(skill => skill.pack === route.pack && skill.userInvocable)} save={saveCard} reload={reloadCard} close={() => setEditing(null)} move={cards.some(card => card.id === editing.id) ? direction => commitRun(current => moveCard({ ...current, cards: cardsFor(route, current) }, editing.id, direction)) : null} t={t} /> : detail}
      <Execution facts={facts} openFile={openFile} inspectCall={inspectCall} openChat={() => openView('chat', '')} t={t} attachedFiles={mission?.record.files} changeFiles={mission ? files => {
        if (files.length > 16) { setError(t('fileLimit')); return; }
        updateRecord({ ...mission.record, files }); setNotice(files.length > mission.record.files.length ? 'fileAttached' : 'fileDetached');
      } : null} />
    </div>
  </div>;
}
