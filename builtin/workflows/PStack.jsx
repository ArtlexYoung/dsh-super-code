import { useContentMotion, useSlidingSelection } from '../ui/motion.js';
import React, { useRef, useState } from 'react';
import { localized } from './recipes.js';
import { cardsFor } from './deck.js';
import { EditConflict } from './Page.jsx';
import { isRestoredDraft } from './drafts.js';
import { emptyStage, skillAvailability, editWorkflowFields } from './model.js';
import { Compose } from './Compose.jsx';
import { Execution } from './Execution.jsx';
import { usePageState } from './page-state.js';
import { useReplyDestination } from './ReplyDestination.jsx';

function playbookContext({ recipe, topic, topics, run, goal, tool, t, text }) {
  const language = t('language');
  const scope = tool === 'poteto-mode' ? `${t('playbookContext')}${recipe.playbook}` : text('本次仅执行所选工具，以下工作流手记作为背景。', 'Run only the selected tool; the workflow notes below provide context.');
  return `${scope}\n${t('draftContext')}${localized(recipe.title, language)}\n${t('goal')}：${goal}\n${text('当前关注', 'Current focus')}：${localized(topic.title, language)}\n${localized(topic.goal, language)}\n${topics.flatMap(item => { const saved = run.stages[item.id]; return saved?.result || saved?.files.length ? [localized(item.title, language) + ': ' + [saved.result, ...saved.files].filter(Boolean).join('\n')] : []; }).join('\n')}\n${t('liveInstruction')}`;
}

function JournalTopics({ topics, run, pending, topic, text, language, choose }) {
  const navigation = useRef(null);
  useSlidingSelection(navigation, topic.id, undefined, topics.map(item => item.id).join(','));
  return <nav ref={navigation} className="sc-sliding-selection" aria-label={text('笔记主题', 'Note topics')}><span>{text('选择要记录的内容', 'Choose a topic')}</span>{topics.map(item => {
    const saved = run.stages[item.id];
    const status = saved?.result || saved?.files.length ? text('有笔记', 'Has notes') : text('还没有笔记', 'No notes yet');
    return <button key={item.id} type="button" aria-pressed={topic.id === item.id} onClick={() => choose(item.id)}><strong>{localized(item.title, language)}</strong><small>{pending[item.id] ? text('尚未保存', 'Unsaved changes') : status}</small></button>;
  })}</nav>;
}

function JournalNote({ id, topic, note, edit, record, change, update, save, openFile, t, children }) {
  const language = t('language'), text = (zh, en) => language === 'zh' ? zh : en;
  const unsaved = Boolean(edit);
  const { field, notice } = useReplyDestination({ id, title: localized(topic.title, language), value: note.result, update: result => update({ result }), t });
  const motion = useContentMotion(id);
  return <article ref={motion} className="sc-pstack-note" onKeyDown={event => {
    if (event.target !== field.current || event.nativeEvent.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (unsaved && !event.repeat) save();
  }}>
    <div className="sc-pstack-note-heading"><span>{text('随手记录，带到对话中继续', 'Keep notes and continue in the conversation')}</span><small>{unsaved ? t(isRestoredDraft(edit) ? 'restored' : 'unsaved') : text('保存在当前浏览器中', 'Stored in this browser')}</small></div><h3>{localized(topic.title, language)}</h3><p>{localized(topic.goal, language)}</p><blockquote>{text('需要留下：', 'Keep a record of: ')}{localized(topic.output, language)}</blockquote>
    <label>{text('想法、决定和检查结果', 'Decisions and check results')}<textarea ref={field} aria-label={text('想法、决定和检查结果', 'Decisions and check results')} rows={5} maxLength={4000} value={note.result} placeholder={text('例如：采用了哪个方案，为什么这样选；哪些检查已通过，还有什么问题。', 'For example: which approach you chose and why, which checks passed, and what remains unresolved.')} onChange={event => update({ result: event.target.value })} /></label>
    <EditConflict edit={edit} latest={record} change={change} t={t} />
    {unsaved && notice && <p className="sc-flow-note" role="status">{notice}</p>}
    <ul className="sc-flow-attachments">{note.files.map(path => <li key={path}><button type="button" title={path} onClick={() => openFile(path)}>{path.replaceAll('\\', '/').split('/').at(-1)}</button><button type="button" aria-label={`${t('detach')} ${path}`} onClick={() => update({ files: note.files.filter(file => file !== path) })}>×</button></li>)}</ul>
    {note.blocker && <p className="sc-flow-blocked">{note.blocker}</p>}
    {children}
  </article>;
}

export function PStack({ memory, recipe, run, goal, goalConflict, facts, saveNotes, openFile, inspectCall, openChat, skills, native, api, sessionId, useInput, inputActions, openView, t, onUsed }) {
  const language = t('language'), text = (zh, en) => language === 'zh' ? zh : en;
  const [selected, setSelected] = usePageState(memory, 'topics', {}), [drafts, setDrafts] = usePageState(memory, 'notes', {}), [tool, setTool] = usePageState(memory, `tool/${recipe.id}`, 'poteto-mode'), [notice, setNotice] = useState('');
  const topics = cardsFor(recipe, run), topic = topics.find(item => item.id === selected[recipe.id]) || topics[0];
  const key = `${recipe.id}/${topic.id}`, record = run.stages[topic.id] || emptyStage(), edit = drafts[key];
  const note = { ...record, ...edit?.values };
  const change = next => {
    setNotice('');
    setDrafts(previous => ({ ...previous, [key]: next }));
  };
  const update = patch => change(editWorkflowFields(edit, record, patch));
  const choose = id => { setSelected(previous => ({ ...previous, [recipe.id]: id })); setNotice(''); };
  const skill = skills.find(item => item.pack === 'pstack' && item.name === tool);
  const pending = Object.fromEntries(topics.filter(item => drafts[`${recipe.id}/${item.id}`]).map(item => [item.id, drafts[`${recipe.id}/${item.id}`]]));
  const pendingCount = Object.keys(pending).length;
  const save = (notes = { [topic.id]: edit }) => {
    const saved = saveNotes(notes, choose);
    if (!saved) { setNotice(''); return false; }
    if (Object.keys(notes).length) {
      setDrafts(previous => {
        const next = { ...previous };
        for (const id of Object.keys(notes)) delete next[`${recipe.id}/${id}`];
        return next;
      });
      setNotice(t('recordSaved'));
    }
    return saved;
  };
  const prepare = () => {
    if (goalConflict) { setNotice(t('resolveGoal')); return false; }
    const saved = save(pending);
    return saved && playbookContext({ recipe, topic, topics, run: saved, goal: saved.goal || goal, tool, t, text });
  };
  const toolsNavigation = useRef(null);
  useSlidingSelection(toolsNavigation, tool, undefined, recipe.tools);
  return <div className="sc-pstack-workspace">
    <section className="sc-pstack-journal" aria-label={text('工作笔记', 'Working notes')}>
      <div className="sc-pstack-notebook"><JournalTopics topics={topics} run={run} pending={pending} topic={topic} text={text} language={language} choose={choose} />
        <JournalNote id={key} topic={topic} note={note} edit={edit} record={record} change={change} update={update} save={save} openFile={openFile} t={t}>
          <footer className="sc-pstack-launch"><div><span>{text(tool === 'poteto-mode' ? '完整工作流 · 带上各主题的最新笔记' : '本次使用的工具', tool === 'poteto-mode' ? 'Full workflow · includes the latest notes' : 'Selected tool')}</span><strong>{tool === 'poteto-mode' ? localized(recipe.title, language) : tool}</strong></div>
            <div className="sc-pstack-note-actions"><button type="button" disabled={!drafts[key]} title="Ctrl / ⌘ + Enter" aria-keyshortcuts="Control+Enter Meta+Enter" onClick={() => save()}>{text('保存笔记', 'Save notes')}</button>
              {pendingCount > Number(Boolean(drafts[key])) && <button type="button" onClick={() => save(pending)}>{text(`保存全部笔记（${pendingCount}）`, `Save all notes (${pendingCount})`)}</button>}
              {skill && <Compose key={`${recipe.id}/${skill.id}`} skill={skill} availability={skillAvailability(skill, native.skills)} api={api} sessionId={sessionId} useInput={useInput} inputActions={inputActions} openView={openView} beforeInsert={prepare} label={t('notesToChat')} hint={false} onUsed={() => onUsed(skill.id)} t={t} />}
            </div><p className="sc-flow-note">{t('draftHint')}</p><span role="status">{notice}</span>
          </footer>
        </JournalNote>
      </div>
      <div ref={toolsNavigation} className="sc-pstack-tools sc-sliding-selection"><span>{t('tools')}</span><button type="button" aria-pressed={tool === 'poteto-mode'} onClick={() => setTool('poteto-mode')}>{text('使用完整工作流', 'Use the full workflow')}</button>{recipe.tools.map(item => <button key={item.skill} type="button" title={localized(item.when, language)} aria-pressed={tool === item.skill} onClick={() => setTool(item.skill)}>{localized(item.label, language)}</button>)}</div>
      <details className="sc-flow-method"><summary>{recipe.source.label}<span>{t('authorMethod')}</span></summary><p>{localized(recipe.guidance, language)}</p><a href={recipe.source.url} target="_blank" rel="noreferrer">{t('readMethod')} ↗</a></details>
    </section>
    <Execution facts={facts} openFile={openFile} inspectCall={inspectCall} openChat={openChat} t={name => ({ attachFile: text('关联到当前笔记', 'Attach to current notes'), filesHint: text('可以打开文件查看，也可以关联到笔记中。', 'Open a file to inspect it, or attach it to your notes.'), executionSource: text('这里显示 AI 在当前对话中记录的进度。', 'Progress recorded by AI in this conversation.') })[name] || t(name)} attachedFiles={note.files} changeFiles={files => {
      if (files.length > 16) { setNotice(text('一篇笔记最多关联 16 个文件。', 'A note can have at most 16 files.')); return; }
      update({ files });
    }} />
  </div>;
}
