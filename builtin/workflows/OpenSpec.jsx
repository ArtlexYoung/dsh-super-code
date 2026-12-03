import { useContentMotion, useSlidingSelection } from '../ui/motion.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Compose } from './Compose.jsx';
import { readChange, readChanges } from './spec-files.js';
import { skillAvailability } from './model.js';
import { usePageState } from './page-state.js';

const actions = [
  ['openspec-explore', '梳理想法', 'Explore an idea', '还不确定怎么做时，先让 AI 帮你检查现有代码，讨论范围和方案。', 'Ask AI to inspect the code and discuss the scope and approach before deciding what to build.'],
  ['openspec-propose', '创建方案', 'Create a proposal', '说明要做什么，让 AI 写出方案、需求说明和任务清单，供你检查。', 'Describe what you want. AI prepares a proposal, requirements and task list for you to review.'],
  ['openspec-apply-change', '按方案开发', 'Implement the change', '让 AI 按所选变更的任务清单修改代码，并更新完成情况。', 'Ask AI to implement the selected change’s tasks and update their status.'],
  ['openspec-verify-change', '检查完成情况', 'Verify the result', '让 AI 对照需求、设计和任务清单检查代码，列出遗漏或不一致的地方。', 'Ask AI to check the code against requirements, design and tasks, and report gaps or inconsistencies.'],
  ['openspec-archive-change', '归档变更', 'Archive the change', '先检查未完成事项，再按项目约定把本次变更移到归档目录。', 'Check unfinished work, then archive this change according to the project’s conventions.'],
];

function Document({ api, path, revision, openFile, follow, back, text, MarkdownText }) {
  const [state, setState] = useState({ path: '', status: 'loading' });
  const [attempt, retry] = useState(0);
  const reader = useRef(null), pendingAnchor = useRef('');
  const scrollTo = fragment => {
    if (!reader.current || !fragment) return;
    const target = [...reader.current.querySelectorAll('[id],h1,h2,h3,h4,h5,h6')].find(node => node.id === fragment || node.textContent.trim().toLowerCase().replace(/\s+/g, '-') === fragment.toLowerCase());
    target?.scrollIntoView({block:'start'});
  };
  useEffect(() => {
    if (state.status === 'ready' && state.path === path) { scrollTo(pendingAnchor.current); pendingAnchor.current = ''; }
  }, [path, state]);
  useEffect(() => {
    const abort = new AbortController();
    const update = status => { if (!abort.signal.aborted) setState(previous => ({ path, api, status, file: previous.path === path && previous.api === api ? previous.file : undefined })); };
    update('loading');
    void api.read(path, abort.signal).then(file => { if (!abort.signal.aborted) setState({ path, api, status: 'ready', file }); }).catch(() => update('error'));
    return () => abort.abort();
  }, [api, path, revision, attempt]);
  const file = state.path === path && state.api === api ? state.file : undefined;
  const motion = useContentMotion(file ? path : '');
  return <article ref={motion} className="sc-spec-document" tabIndex={-1} aria-label={path}><header>{back && <button type="button" onClick={back}>← {text('返回上一份文档', 'Previous document')}</button>}<code>{path}</code><button type="button" onClick={() => openFile(path)}>{text('在工作台打开', 'Open in workbench')} ↗</button></header>
    {state.path !== path || state.api !== api || state.status === 'loading' ? <p className="sc-action-wait" role="status">{text('正在读取文档…', 'Reading document…')}</p>
      : state.status === 'error' && <p><span role="alert">{text('未能读取文档。', 'Could not read the document.')}</span>{' '}
        <button type="button" onClick={() => { motion.current.focus({ preventScroll: true }); retry(value => value + 1); }}>{text('重试读取', 'Retry reading')}</button></p>}
    {file && <div ref={reader} className="sc-spec-reading" onClickCapture={event => {
        const link = event.target.closest('a[href]');
        if (!link) return;
        if (/^https?:\/\//i.test(link.getAttribute('href'))) { link.target = '_blank'; link.rel = 'noopener noreferrer'; return; }
        event.preventDefault();
        const href = link.getAttribute('href').trim();
        if (!href || /^[a-z][\w+.-]*:|^\/|\\/i.test(href)) return;
        let relative, fragment;
        try {
          relative = decodeURIComponent(href.split(/[?#]/, 1)[0]);
          fragment = decodeURIComponent(href.split('#').slice(1).join('#'));
        } catch { return; }
        if (!relative) { scrollTo(fragment); return; }
        if (/^[a-z][\w+.-]*:|^\/|[\\\x00-\x1f]/i.test(relative)) return;
        const parts = path.split('/').slice(0, -1);
        for (const part of relative.split('/')) {
          if (!part || part === '.') continue;
          if (part === '..') { if (!parts.length) return; parts.pop(); }
          else parts.push(part);
        }
        const destination = parts.join('/');
        if (destination === path) { scrollTo(fragment); return; }
        if (destination && follow(destination)) pendingAnchor.current = fragment;
      }}><MarkdownText text={file.text} /></div>}
  </article>;
}

function TaskSummary({ tasks, openTasks, text }) {
  const done = tasks?.filter(task => task.completed).length;
  return (<section className="sc-spec-task-summary" aria-label={text('任务进度', 'Task progress')}><div><strong>{text('任务进度', 'Task progress')}</strong><span>{tasks === null ? text('还没有任务清单', 'No task list yet') : `${done} / ${tasks.length} ${text('已勾选', 'checked')}`}</span>{tasks !== null && <button type="button" onClick={openTasks}>{text('打开 tasks.md', 'Open tasks.md')} ↗</button>}</div>
      {tasks?.length > 0 && <><progress aria-label={text('文件中的任务进度', 'Task progress from file')} value={done} max={tasks.length} /><details><summary>{text('查看任务清单', 'View the task list')}</summary><ul>{tasks.map((task, index) => <li key={index} data-complete={task.completed}><span aria-label={text(task.completed ? '已勾选' : '未勾选', task.completed ? 'Checked' : 'Unchecked')}>{task.completed ? '☑' : '☐'}</span>{task.text}</li>)}</ul><p>{text('进度来自 tasks.md 的勾选记录。任务全部勾选后，仍需检查代码是否符合要求。', 'Progress comes from tasks.md checkboxes. Even when all are checked, verify that the code meets the requirements.')}</p></details></>}
    </section>);
}

function useChangeDocuments(api, path, revision) {
  const [state, setState] = useState(null), [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ path, api, revision }), [api, path, revision, attempt]);
  const belongsToChange = previous => previous && previous.request.path === path && previous.request.api === api;
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const showDocuments = documents => {
      if (!abort.signal.aborted) setState({ request, status: 'loading-tasks', documents });
    };
    void readChange(api, path, abort.signal, showDocuments)
      .then(value => { if (!abort.signal.aborted) setState({ request, status: 'ready', ...value }); })
      .catch(() => {
        if (abort.signal.aborted) return;
        setState(previous => ({ ...(belongsToChange(previous) ? previous : null), request,
          status: previous?.request === request && previous.status === 'loading-tasks' ? 'tasks-error' : 'error' }));
      });
    return () => abort.abort();
  }, [request]);
  const current = belongsToChange(state) ? state : null;
  const visible = current?.request === request ? current : { ...current, status: 'loading' };
  return { ...visible, revision, retry: () => setAttempt(value => value + 1) };
}

function ChangeDocuments({ state, memory, api, change, openFile, text, MarkdownText }) {
  const [selected, select] = usePageState(memory, `document/${change.path}`, '');
  const [history, setHistory] = usePageState(memory, `documentHistory/${change.path}`, []);
  const tabs = useRef(null);
  const document = state.documents?.find(file => file.path === selected)
    || state.documents?.find(file => file.name === 'proposal.md') || state.documents?.[0];
  useSlidingSelection(tabs, document?.path, undefined, state.documents);
  const feedback = state.status === 'loading' ? <p className="sc-action-wait" role="status">{text('正在读取变更文档…', 'Reading change documents…')}</p>
    : state.status === 'error' ? <p><span role="alert">{text('未能读取变更文档。', 'Could not read change documents.')}</span>{' '}<button type="button" onClick={state.retry}>{text('重试变更文档', 'Retry change documents')}</button></p> : null;
  if (!state.documents) return feedback;
  return <>
    {feedback}
    <nav ref={tabs} className="sc-spec-document-tabs sc-sliding-selection" aria-label={text('变更文档', 'Change documents')}>{state.documents.map(file => <button key={file.path} type="button" aria-pressed={document?.path === file.path} onClick={() => { select(file.path); setHistory([]); }}>{file.path.slice(change.path.length + 1)}</button>)}</nav>
    {state.tasks !== undefined && <TaskSummary tasks={state.tasks} openTasks={() => openFile(`${change.path}/tasks.md`)} text={text} />}
    {state.status === 'loading-tasks' && <p className="sc-action-wait" role="status">{text('正在读取任务进度…', 'Reading task progress…')}</p>}
    {state.status === 'tasks-error' && <p><span role="alert">{text('未能读取任务进度。', 'Could not read task progress.')}</span>{' '}<button type="button" onClick={state.retry}>{text('重试任务进度', 'Retry task progress')}</button></p>}
    {document ? <Document api={api} path={document.path} revision={state.revision} openFile={openFile} text={text} MarkdownText={MarkdownText} follow={path => {
      if (!state.documents.some(file => file.path === path)) { openFile(path); return false; }
      setHistory(previous => [...previous.slice(-31), document.path]); select(path); return true;
    }} back={history.length ? () => {
      select(history.at(-1)); setHistory(history.slice(0, -1));
    } : undefined} /> : state.status === 'ready' && <p>{text('这个变更还没有 Markdown 文档。', 'This change has no Markdown documents yet.')}</p>}
  </>;
}

function ChangeIndex({ state, changes, change, archived, showArchived, select, text }) {
  const scope = useRef(null);
  useSlidingSelection(scope, archived);
  const messages = {
    error: text('未能读取当前项目，请刷新重试。', 'Could not read the workspace. Refresh to retry.'),
    archiveError: text('未能读取已归档的变更，请刷新重试。', 'Could not read archived changes. Refresh to retry.'),
    ready: state.kind === 'missing' ? text('当前项目还没有 OpenSpec 目录。', 'This workspace has no OpenSpec directory yet.') : text('这里还没有变更记录。', 'No changes recorded here yet.'),
  };
  return (<aside className="sc-spec-index"><h3>{text('项目中的变更', 'Project changes')}</h3><div ref={scope} className="sc-spec-scope sc-sliding-selection">{[false, true].map(value => <button key={String(value)} type="button" aria-pressed={archived === value} onClick={() => showArchived(value)}>{text(value ? '已归档' : '进行中', value ? 'Archived' : 'Active')}</button>)}</div>
      {(state.status === 'error' || state.status === 'archiveError' || !changes.length && state.status === 'ready') && <p role={state.status === 'ready' ? 'status' : 'alert'}>{messages[state.status]}</p>}
      <nav aria-label={text('选择变更', 'Select a change')}>{changes.map(item => <button key={item.path} type="button" aria-pressed={change?.path === item.path} onClick={() => select(item.path)}><span>{item.name}</span></button>)}</nav>
      <details className="sc-spec-local-note"><summary>{text('找不到变更？', 'Missing a change?')}</summary><p>{text('这里只显示当前项目 openspec/changes 中的变更。若项目把变更存放在外部 store，请回到对话中使用 OpenSpec。', 'Only changes under this workspace’s openspec/changes appear here. If the project uses an external store, use OpenSpec in the conversation.')}</p></details>
    </aside>);
}

function LegacyNotes({ run, openFile, text }) {
  if (!Object.values(run.stages).some(record => record.result || record.files.length || record.blocker)) return null;
  return <details className="sc-spec-history"><summary>{text('以前保存的手动记录', 'Earlier manual notes')}</summary>{Object.entries(run.stages).map(([id, record]) => <section key={id}><strong>{id}</strong><p>{record.result}</p>{record.blocker && <p>{record.blocker}</p>}{record.files.map(path => <button key={path} type="button" onClick={() => openFile(path)}>{path.split('/').at(-1)}</button>)}</section>)}</details>;
}

function changeInstruction({ t, text, current, goal, change, needsChange }) {
  return `${t('draftContext')}OpenSpec / ${text(current[1], current[2])}\n${t('goal')}：${goal}${change && needsChange ? `\n${text('选定变更', 'Selected change')}：${change.name}\n${text('变更目录', 'Change directory')}：${change.path}` : ''}\n${text('先检查项目配置和实际产物，遵守此 Skill 的工作范围；本操作只准备草稿。', 'Check project configuration and artifacts, and follow this Skill’s scope. This action only prepares a draft.')}\n${t('liveInstruction')}`;
}

function ChangeActions({ change, tasks, goal, run, openFile, t, text, skills, native, api, sessionId, useInput, inputActions, openView, onUsed, refreshing }) {
  const tasksComplete = tasks?.length > 0 && tasks.every(task => task.completed);
  const primary = change && !change.archived ? actions[tasksComplete ? 3 : 2] : actions[0];
  const command = current => {
    const skill = skills.find(item => item.id === `openspec/${current[0]}`), needsChange = actions.indexOf(current) >= 2;
    const blocked = needsChange && (!change || change.archived || refreshing), available = skill && !blocked ? skillAvailability(skill, native.skills) : 'unavailable';
    return <div key={current[0]} className="sc-spec-command">
      {skill && <Compose key={`${skill.id}/${change?.path}`} skill={skill} availability={available} api={api} sessionId={sessionId} useInput={useInput} inputActions={inputActions} openView={openView} context={changeInstruction({ t, text, current, goal, change, needsChange })} onUsed={() => onUsed(skill.id)} label={text(current[1], current[2])} hint={false} className={current === primary ? 'sc-flow-primary' : 'sc-spec-action'} t={t} />}
      {current !== primary && <span>{text(current[3], current[4])}</span>}
      {available !== 'ready' && <small>{blocked ? refreshing ? text('刷新后可继续操作', 'Available after refreshing') : text('请选择进行中的变更', 'Select an active change') : t(available)}</small>}
    </div>;
  };
  return <div className="sc-spec-actions" aria-label={text('OpenSpec 操作', 'OpenSpec actions')}>
    <div className="sc-spec-action-context"><h2>{change ? change.name : text('从想法开始', 'Start with an idea')}</h2>{change?.archived && <small>{text('已归档变更', 'Archived change')}</small>}<span>{text(primary[3], primary[4])}</span></div>
    <div className="sc-spec-action-buttons">{command(primary)}<details onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector('summary').focus(); } }}><summary>{text('更多操作', 'More actions')}</summary><div className="sc-spec-action-menu">{actions.filter(item => item !== primary).map(command)}<LegacyNotes run={run} openFile={openFile} text={text} /></div></details></div>
    <p className="sc-flow-note">{t('draftHint')}</p>
  </div>;
}

export function OpenSpec({ memory, filesApi, sessionId, revision, goal, facts, run, openFile, t, skills, native, api, useInput, inputActions, openView, MarkdownText, onUsed }) {
  const language = t('language'), text = (zh, en) => language === 'zh' ? zh : en;
  const [state, setState] = useState(null), [selected, select] = usePageState(memory, 'change', ''), [archived, showArchived] = usePageState(memory, 'archived', false), [refresh, setRefresh] = useState(0);
  const version = `${revision}/${refresh}`;
  const catalog = state?.sessionId === sessionId && state?.api === filesApi ? state : null;
  const status = catalog?.version === version ? catalog.status : 'loading';
  const changes = (catalog?.changes || []).filter(change => change.archived === archived), change = changes.find(item => item.path === selected) || changes[0];
  const documentVersion = catalog?.documentVersion;
  useEffect(() => {
    const abort = new AbortController(), request = { api: filesApi, sessionId, version };
    const failed = () => { if (!abort.signal.aborted) setState(previous => ({ ...request, status: 'error',
      ...(previous?.sessionId === sessionId && previous?.api === filesApi ? { kind: previous.kind, changes: previous.changes, documentVersion: previous.documentVersion } : {}) })); };
    if (!filesApi) { failed(); return () => abort.abort(); }
    void readChanges(filesApi, abort.signal).then(value => { if (!abort.signal.aborted) setState({ ...request, status: 'ready', documentVersion: version, ...value }); }).catch(failed);
    return () => abort.abort();
  }, [filesApi, sessionId, version]);
  const catalogStatus = status === 'ready' && archived && catalog.archiveFailed ? 'archiveError' : status;
  const documents = useChangeDocuments(filesApi, change?.path, documentVersion);
  return <section className="sc-spec-desk" aria-label={text('变更与文档', 'Changes and documents')}>
    <header className="sc-spec-heading"><p><span>{text('当前项目', 'Workspace')}</span>{facts.cwd || text('当前会话的项目目录', 'Current conversation workspace')}</p><button type="button" disabled={status === 'loading'} aria-busy={status === 'loading'} onClick={() => setRefresh(value => value + 1)}>{status === 'loading' ? <span className="sc-action-wait">{text('正在刷新变更文件…', 'Refreshing change files…')}</span> : text('刷新变更文件', 'Refresh change files') + ' ↻'}</button></header>
    <div className="sc-spec-workspace"><ChangeIndex state={{ status: catalogStatus, kind: catalog?.kind }} changes={changes} change={change} archived={archived} showArchived={showArchived} select={select} text={text} /><main className="sc-spec-content">
      <ChangeActions onUsed={onUsed} change={change} tasks={documents.tasks} goal={goal} run={run} openFile={openFile} t={t} text={text} skills={skills} native={native} api={api} sessionId={sessionId} useInput={useInput} inputActions={inputActions} openView={openView} refreshing={status !== 'ready' || Boolean(change && documents.status !== 'ready')} />
      {change ? <ChangeDocuments state={documents} memory={memory} api={filesApi} change={change} openFile={openFile} text={text} MarkdownText={MarkdownText} /> : status === 'ready' && <div className="sc-spec-empty"><p>{text('选择一个变更，查看它的需求、方案和任务清单。还没有变更时，可以先梳理想法，或从更多操作中创建方案。', 'Select a change to read its requirements, proposal and tasks. Explore an idea first, or create a proposal from More actions.')}</p></div>}</main></div>
  </section>;
}
