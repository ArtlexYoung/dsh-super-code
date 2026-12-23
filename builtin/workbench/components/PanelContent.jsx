import React, { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { errorText, message } from '../locales.js';
import { FileList } from '../git/FileList.jsx';
import { Settings } from './Settings.jsx';
import { GitPanel } from '../git/Panel.jsx';
import { CodeHistory } from '../git/History.jsx';
import { Replace } from './Replace.jsx';
import { DirectoryFormat } from './FileFormat.jsx';
import { SavedVersions } from './SavedVersions.jsx';
import { FileAction } from './FileActions.jsx';
import { Comparison } from '../git/Changes.jsx';
import { Icon } from './Icon.jsx';
import { SearchOptions } from './SearchOptions.jsx';
import { FileCompare } from './FileCompare.jsx';
import { LibrarySource } from './LibrarySource.jsx';
import { SaveConflict } from './SaveConflict.jsx';
import { Drafts } from './Drafts.jsx';
import { SearchExcerpts } from './SearchExcerpts.jsx';
import { MatchText, ResultFiles, SearchContext, useResultGroups } from './SearchResults.jsx';
import { GoToLine } from './GoToLine.jsx';
import { Navigator } from './Navigator.jsx';
import { useProjectMatches } from './project-matches.js';
import { Commands } from './Commands.jsx';

const emptyResults = { matches: [] };

export const Locations = memo(function Locations({ data, search, workbench, Button, t, onVisit, sidebar, lang }) {
  const searchQuery = useSyncExternalStore(workbench.subscribe, () => workbench.snapshot().searchQuery);
  const text = searchQuery.search, setText = search => workbench.setSearchQuery({ search });
  const [changed, setChanged] = useState(false);
  const project = useProjectMatches(workbench, searchQuery, search, changed);
  const result = search ? project.result : data;
  const busy = search && result.status === 'searching', stopped = search && result.status === 'stopped';
  const incomplete = search && result.status === 'done' && (result.skipped > 0 || result.truncated);
  const error = search && result.status === 'failed' ? errorText(result.failure, t) : '';
  const id = useId(), input = useRef(null), list = useRef(null);
  const [selection, setSelection] = useState(null), [visible, setVisible] = useState([]);

  useEffect(() => { if (!search) list.current.focus(); }, [search, data?.id]);
  const hits = useMemo(() => search ? result.matches || [] : (result.matches || []).map((item, index) => ({ ...item, key: `location:${index}` })), [result.matches, search]);
  const scope = search ? `${data.id}:${project.attempt}:${project.key}` : data.id;
  const pendingVisit = useRef(null), [navigation, setNavigation] = useState(null);
  const visitState = navigation?.scope === scope ? navigation : null;
  useLayoutEffect(() => () => { pendingVisit.current?.controller.abort(); pendingVisit.current = null; }, [scope, workbench]);
  const grouped = useResultGroups(search ? hits : emptyResults.matches, scope), rows = search ? grouped.rows : hits;
  const [context, setContext] = useState(false);
  const index = selection?.scope === scope ? Math.max(0, rows.findIndex(row => row.key === selection.key)) : 0, active = rows[index];
  const activeId = visible.some(item => item.key === active?.key) ? `${id}-${index}` : undefined;
  const choose = next => setSelection({ scope, key: rows[Math.max(0, Math.min(rows.length - 1, next))]?.key });
  const jump = group => {
    if (grouped.closed.has(group.key)) grouped.toggle(group.key);
    setSelection({ scope, key: group.hits[0].key }); list.current?.focus();
  };
  async function visit(item) {
    if (pendingVisit.current?.item === item) return;
    const panel = workbench.snapshot().panel;
    pendingVisit.current?.controller.abort();
    const request = { scope, item, controller: new AbortController() };
    pendingVisit.current = request;
    setNavigation(request);
    try {
      const opened = await workbench.visit(item, false, { reportError: false, signal: request.controller.signal });
      if (!opened || pendingVisit.current !== request || workbench.snapshot().panel?.id !== panel?.id) return;
      if (onVisit) onVisit();
      if (!search) workbench.panel(null);
    } catch (failure) {
      if (pendingVisit.current === request && !request.controller.signal.aborted) setNavigation({ ...request, failure });
    } finally {
      if (pendingVisit.current === request) {
        pendingVisit.current = null;
        setNavigation(previous => previous === request ? null : previous);
      }
    }
  }
  function keydown(event) {
    if (event.nativeEvent.isComposing || ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].some(key => event[key]) || !active) return;
    const actions = { ArrowUp: () => choose(index - 1), ArrowDown: () => choose(index + 1), Enter: () => void visit(active) };
    if (event.currentTarget === list.current) { actions.Home = () => choose(0); actions.End = () => choose(rows.length - 1); }
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault(); event.stopPropagation(); action();
  }
  return <div className="sc-wb-locations" lang={lang}>
    {search && <div className="sc-wb-search-header"><label className="sc-wb-search-field"><Icon name="find" /><input ref={input} autoFocus role="combobox" aria-label={t('search')} placeholder={t('searchPlaceholder')} autoComplete="off" spellCheck={false}
      aria-expanded={true} aria-autocomplete="list" aria-controls={id} aria-activedescendant={activeId} value={text} onChange={event => setText(event.target.value)} onKeyDown={keydown} />
      {text && <Button title={t('clearFileSearch')} aria-label={t('clearFileSearch')} onClick={() => { setText(''); input.current.focus(); }}><Icon name="close" /></Button>}</label>
      <SearchOptions query={searchQuery} change={workbench.setSearchQuery} workbench={workbench} Button={Button} t={t} />
      <div className="sc-wb-search-actions"><span role="status" className={busy ? 'sc-action-wait' : undefined}>{busy && `${t('projectSearching')} · `}{stopped && `${t('projectSearchStopped')} · `}{error && `${t(hits.length ? 'projectSearchPartialFailure' : 'projectSearchFailed')} · `}{hits.length} {t('searchMatches')}</span>
        {busy && <Button onClick={() => { project.stop(); input.current.focus(); }}>{t('stop')}</Button>}
        {(stopped || error || result.changedSkipped > 0) && <Button onClick={() => { project.retry(); input.current.focus(); }}>{t('retryOperation')}</Button>}
        {workbench.git && <Button aria-pressed={changed} onClick={() => setChanged(!changed)}>{t('searchChanged')}</Button>}
        {changed && !busy && <Button onClick={project.retry}>{t('refresh')}</Button>}
        {workbench.browser?.appendDraft && <SearchExcerpts key={scope} active={active} workbench={workbench} Button={Button} t={t} />}
        <Button aria-pressed={context} onClick={() => setContext(!context)}>{t('searchContext')}</Button></div></div>}
    {error && <p className="sc-wb-search-error" role="alert">{error}</p>}
    <div className="sc-wb-result-body">{search && !sidebar && grouped.groups.length > 0 && <ResultFiles {...grouped} active={active?.file} jump={jump} Button={Button} t={t} />}
    <div ref={list} id={id} role="listbox" aria-label={t('locationResults')} aria-busy={busy} aria-activedescendant={activeId} tabIndex={0} className="sc-wb-location-list" onKeyDown={keydown}>
    {!!rows.length && <FileList key={scope} className="sc-wb-results" items={rows} rowHeight={sidebar ? 46 : 36} focusKey={active?.key} visible={setVisible}>{(item, row) => <Button id={`${id}-${row}`} role="option" aria-selected={row === index} aria-posinset={row + 1} aria-setsize={rows.length} tabIndex={-1}
      aria-disabled={visitState?.item === item && !visitState.failure || undefined} onClick={() => { choose(row); void visit(item); }} title={`${item.file}:${item.line + 1}`}>
      <span className="sc-wb-result-path">{item.file}<small>{item.line + 1}</small></span><code>{search ? <MatchText item={item} /> : item.lineText || item.declaration || item.name}</code>
    </Button>}</FileList>}{!rows.length && !busy && !error && !stopped && <div className="sc-wb-location-empty" role="status"><span>{t(hits.length ? 'searchFilesFolded' : incomplete ? 'noResultsInCheckedFiles' : 'noResults')}</span>{!search && <small>{t('definitionEnvironmentHint')}</small>}</div>}</div>
    </div>{search && context && <SearchContext item={active} workbench={workbench} Button={Button} t={t} />}
    <footer>{search ? result.scanned === undefined ? null : message(t, 'searchScopeSummary', { count: result.scanned, skipped: result.skipped }) : `${hits.length} · ${t('usageNote')}`}{result.largeSkipped > 0 && <span>{t('searchLargeSkipped')}</span>}{result.changedSkipped > 0 && <span>{t('searchChangedSkipped')}</span>}{result.truncated && <span>{t('searchLimit')}</span>}
      {!!rows.length && <div className="sc-wb-location-keys">
        {visitState?.failure ? <span role="alert">{message(t, 'searchOpenFailed', { file: visitState.item.file, error: errorText(visitState.failure, t) })}</span>
          : visitState ? <span role="status" className="sc-action-wait">{message(t, 'openingFile', { file: visitState.item.file })}</span> : t('locationKeys')}
      </div>}</footer>
  </div>;
});


const panelComponents = new Map([['drafts', Drafts], ['git', GitPanel], ['projectReplace', Replace], ['lineHistory', CodeHistory], ['fileCompare', FileCompare], ['saveConflict', SaveConflict], ['navigate', Navigator], ['goToLine', GoToLine]]);

export function PanelContent({ panel, workbench, Button, Select, t, toggleFocus, onVisit, sidebar, launchWindow }) {
  const preferences = useSyncExternalStore(workbench.subscribe, () => workbench.snapshot().preferences);
  const props = { workbench, Button, Select, t, palette: preferences.palette };
  const Component = panelComponents.get(panel.kind);
  if (Component) return <Component {...props} panel={panel} toggleFocus={toggleFocus} />;
  switch (panel.kind) {
    case 'commands': return <Commands {...props} launchWindow={launchWindow} />;
    case 'settings': return <Settings {...props} preferences={preferences} />;
    case 'library': return <LibrarySource target={panel.target} preferences={preferences} t={t} />;
    case 'callRelations': return <Calls {...props} key={panel.id} focus={panel.focus} />;
    case 'savedVersions': return <SavedVersions {...props} key={panel.id} path={panel.path} />;
    case 'directoryFormat': return <DirectoryFormat {...props} dialog={panel} />;
    case 'fileAction': return <FileAction {...props} dialog={panel} />;
    case 'diff': return <Comparison {...props} comparison={panel} />;
    default: return <Locations {...props} lang={t('languageTag')} data={panel} search={panel.kind === 'search'} onVisit={onVisit} sidebar={sidebar} />;
  }
}

function Calls({ focus, workbench, Button, t }) {
  const [path, setPath] = useState([focus]), [incoming, setIncoming] = useState(true), [result, setResult] = useState(null);
  const target = path.at(-1);
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    setResult(null);
    workbench.callRelations(target, incoming, controller.signal).then(rows => {
      if (!controller.signal.aborted) setResult(rows);
    }).catch(() => { if (!controller.signal.aborted) setResult(false); });
    return () => controller.abort();
  }, [target, incoming, workbench]);
  if (!target) return <p>{t('callSelect')}</p>;
  return <section className="sc-versions"><small>{t('callHint')}</small>
    <div>{[true, false].map(value => <Button key={String(value)} aria-pressed={incoming === value}
      onClick={() => setIncoming(value)}>{t(value ? 'callers' : 'callees')}</Button>)}</div>
    <nav>{path.map((item, i) => <Button key={i} onClick={() => setPath(path.slice(0, i + 1))}>{item.name}</Button>)}</nav>
    {!result?.length && <small>{t(result === null ? 'loading' : result === false ? 'projectSearchFailed' : 'noResults')}</small>}
    {result && result.map(item => <div key={item.file + item.offset}>
      <Button onClick={() => workbench.visit(item)}>{item.file}:{item.line + 1} · {item.name}</Button>
      <Button disabled={path.some(entry => entry.file === item.file && entry.offset === item.offset)} onClick={() => setPath([...path, item])}>→</Button></div>)}
  </section>;
}
