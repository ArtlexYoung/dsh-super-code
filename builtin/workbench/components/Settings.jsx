import React, { useId, useRef, useState, useSyncExternalStore } from 'react';
import { useSlidingSelection } from '../../ui/motion.js';
import { errorText } from '../locales.js';
import { actions, keyOf, keyLabel, shortcutOf, conflict, layoutDensities, toolbarHoverDelays, markdownOpenModes, tabRowChoices, tabLimitChoices, rightMarginChoices, jsonStyles } from '../editor/preferences.js';
import { themeChoices } from '../editor/themes.js';
import { settingEntries, settingGroups, settingMatches, resetPreference } from '../settings.js';
import { ModelSettings } from './TranslationModel.jsx';
import { saveDelays } from '../editing/autosave.js';
import { ToolbarSettings } from './ToolbarSettings.jsx';
import { ReadingSettings } from './ReadingSettings.jsx';
import { LanguageSettings } from './LanguageSettings.jsx';
import { Setting, SettingGroup, SettingText, SettingsContext } from './Setting.jsx';
import { TypographyInput } from './ConversationTypography.jsx';
import { conversationTextLimits } from '../layout.js';

const emptyPaths = {}, emptySubscribe = () => () => {};

export function Settings({ workbench, preferences, Button, Select, t, general = false }) {
  const [error, setError] = useState(''), [query, setQuery] = useState(''), [modifiedOnly, setModifiedOnly] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [undoDraft, setUndoDraft] = useState(null), [active, setActive] = useState('appearanceSettings');
  const toolbarHintId = useId();
  const change = useRef(0), sections = useRef({}), navigation = useRef(null), destination = useRef(null);
  const paths = useSyncExternalStore(workbench.subscribe || emptySubscribe, () => workbench.snapshot().environmentPaths || emptyPaths);
  const layout = workbench.layout;
  const conversationText = useSyncExternalStore(layout?.subscribe || emptySubscribe, () => layout?.snapshot().conversationText);
  const entries = new Map(settingEntries(preferences, paths, conversationText).filter(entry => !general || !['languageSettings', 'toolbar', 'shortcut'].includes(entry.group))
    .map(entry => [entry.id, { ...entry, visible: settingMatches(entry, query, modifiedOnly, t) }]));
  const visible = [...entries.values()].filter(entry => entry.visible), groups = settingGroups.filter(group => visible.some(entry => entry.group === group));
  const selectedGroup = groups.includes(active) ? active : groups[0];
  useSlidingSelection(navigation, general ? null : selectedGroup, '[aria-current=location]');
  const jumpToGroup = key => {
    const section = sections.current[key];
    if (!section) return;
    const scroll = section.closest('.sc-wb-settings-content');
    section.scrollIntoView({ block: 'start' });
    destination.current = scroll.scrollTop;
    setActive(key);
  };
  const save = async operation => {
    const revision = ++change.current; setError(''); setSaveStatus('saving');
    try { await operation(); if (revision === change.current) setSaveStatus('settingsSaved'); return true; }
    catch (error) { if (revision === change.current) { setSaveStatus(''); setError(errorText(error, t)); } return false; }
  };
  const apply = value => save(() => workbench.settings(value));
  const applyConversationText = (key, value) => save(async () => {
    await layout.change({ conversationText: { [key]: value } });
    await layout.save();
  });
  const reset = async id => {
    if (id.startsWith('conversationText.')) return applyConversationText(id.slice('conversationText.'.length), null);
    const saved = await save(() => {
    const current = workbench.snapshot();
    if (id.startsWith('environment.')) { const paths = { ...current.environmentPaths }; delete paths[id.slice(12)]; return workbench.environmentPaths(paths); }
    return workbench.settings(resetPreference(current.preferences, id));
    });
    if (saved && id === 'undoLimit') setUndoDraft(value => value === undoDraft ? null : value);
  };
  return <SettingsContext.Provider value={{ query, entries, reset, sections, Button, t }}><div className="sc-wb-settings-frame" data-general={general}><div className="sc-wb-settings" data-general={general}>
    <div className="sc-wb-settings-filter">
      <input type="search" aria-label={t('searchSettings')} placeholder={t('searchSettings')} value={query} onChange={event => setQuery(event.target.value)} />
      <label><input type="checkbox" checked={modifiedOnly} onChange={event => setModifiedOnly(event.target.checked)} />{t('settingsModifiedOnly')}</label>
      {(query || modifiedOnly) && <Button onClick={() => { setQuery(''); setModifiedOnly(false); }}>{t('settingsClear')}</Button>}
      <small role="status">{!error && saveStatus && <span className={saveStatus === 'saving' ? 'sc-action-wait' : 'sc-action-result'}>{t(saveStatus)} · </span>}{visible.length} {t('settingsCount')}</small>
      {error && <p role="alert">{error}</p>}
    </div>
    {!general && <nav ref={navigation} className="sc-wb-settings-nav sc-sliding-selection" aria-label={t('settings')}>{groups.map(key => <Button key={key} aria-current={selectedGroup === key ? 'location' : undefined} onClick={() => jumpToGroup(key)}><SettingText>{t(key)}</SettingText></Button>)}</nav>}
    <div className="sc-wb-settings-content" onScroll={event => {
      if (event.currentTarget.scrollTop === destination.current) return;
      destination.current = null;
      const top = event.currentTarget.getBoundingClientRect().top + 24;
      let current = groups[0];
      for (const key of groups) if (sections.current[key]?.getBoundingClientRect().top <= top) current = key;
      setActive(current);
    }}>
    {!general && <h1 className="sc-wb-settings-page-title">{t('settings')}</h1>}
    {!visible.length && <p className="sc-wb-setting-note">{t('settingsEmpty')}</p>}
    <SettingGroup id="appearanceSettings">
    <Setting id="palette"><Select label={t('palette')} value={preferences.palette} choices={themeChoices} onChange={palette => apply({ ...preferences, palette, unavailablePalette: undefined })} /></Setting>
    <Setting id="keymap"><Select label={t('keymap')} value={preferences.keymap} choices={[["idea", 'IntelliJ IDEA'], ['vscode', 'VS Code']]} onChange={keymap => apply({ ...preferences, keymap })} /></Setting>
    <Setting id="density"><Select label={t('density')} value={preferences.density} choices={layoutDensities.map(value => [value, t(`density_${value}`)])} onChange={density => apply({ ...preferences, density })} /></Setting>
    {entries.has('autoHideToolbar') && <Setting id="autoHideToolbar"><span className="sc-wb-setting-toggle"><input aria-label={t('autoHideToolbar')} aria-describedby={toolbarHintId} type="checkbox" checked={preferences.autoHideToolbar} onChange={event => apply({ ...preferences, autoHideToolbar: event.target.checked })} /></span><p id={toolbarHintId} className="sc-wb-setting-note">{t('autoHideToolbarHint')}</p></Setting>}
    {entries.has('toolbarHoverDelay') && <Setting id="toolbarHoverDelay"><Select label={t('toolbarHoverDelay')} value={String(preferences.toolbarHoverDelay)}
      choices={toolbarHoverDelays.map(ms => [String(ms), ms === 0 ? t('toolbarDelayImmediate') : `${ms / 1000} ${t('toolbarDelaySeconds')}`])}
      onChange={value => apply({ ...preferences, toolbarHoverDelay: Number(value) })} /><p className="sc-wb-setting-note">{t('toolbarHoverDelayHint')}</p></Setting>}
    {['showToolbarShortcuts', 'showToolNames'].map(key => <Setting id={key} key={key}><span className="sc-wb-setting-toggle"><input aria-label={t(key)} type="checkbox" checked={preferences[key]} onChange={event => apply({ ...preferences, [key]: event.target.checked })} /></span></Setting>)}
    <Setting id="windowMode"><Select label={t('windowMode')} value={preferences.windowMode} choices={['internal', 'external'].map(value => [value, t(`windowMode_${value}`)])} onChange={windowMode => apply({ ...preferences, windowMode })} /></Setting>
    </SettingGroup>
    <SettingGroup id="readingSettings"><ReadingSettings workbench={workbench} preferences={preferences} apply={apply} Select={Select} Button={Button} t={t} /></SettingGroup>
    {conversationText && <SettingGroup id="conversationTextSettings">
      {Object.entries(conversationTextLimits).map(([key, limit]) => <Setting key={key} id={`conversationText.${key}`}>
        <TypographyInput value={conversationText[key] ?? null} limit={limit} change={value => applyConversationText(key, value)} t={t} showLabel={false} />
      </Setting>)}
    </SettingGroup>}
    <SettingGroup id="editingSettings">
    {['followFile', 'previewTabs'].map(key => <Setting id={key} key={key}><span className="sc-wb-setting-toggle"><input aria-label={t(key)} type="checkbox" checked={preferences[key]} onChange={event => apply({ ...preferences, [key]: event.target.checked })} /></span></Setting>)}
    {[['markdownOpen', markdownOpenModes], ['tabRows', tabRowChoices], ['tabLimit', tabLimitChoices], ['jsonStyle', jsonStyles], ['rightMargin', rightMarginChoices]].map(([key, options]) => <Setting id={key} key={key}>
      <Select label={t(key)} value={String(preferences[key])} choices={options.map(value => [String(value), t(`${key}_${value}`) === `${key}_${value}` ? String(value) : t(`${key}_${value}`)])}
        onChange={value => apply({ ...workbench.snapshot().preferences, [key]: typeof options[0] === 'number' ? Number(value) : value })} />
    </Setting>)}
    {['closeUnusedTabs', 'methodSeparators'].map(key => <Setting id={key} key={key}><span className="sc-wb-setting-toggle"><input aria-label={t(key)} type="checkbox" checked={preferences[key]} onChange={event => apply({ ...workbench.snapshot().preferences, [key]: event.target.checked })} /></span></Setting>)}
    <Setting id="autoSave"><Select label={t('autoSave')} value={preferences.autoSave} choices={saveDelays.map(value => [value, t(`autoSave_${value}`)])} onChange={autoSave => apply({ ...preferences, autoSave })} /></Setting>
    <Setting id="undoLimit"><input aria-label={t('undoLimit')} type="number" min="1" step="1" value={undoDraft ?? String(preferences.undoLimit)} onChange={event => setUndoDraft(event.target.value)}
      onBlur={async () => { if (undoDraft !== null && await apply({ ...workbench.snapshot().preferences, undoLimit: Number(undoDraft) })) setUndoDraft(value => value === undoDraft ? null : value); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setUndoDraft(null); } }} /><p className="sc-wb-setting-note">{t('undoHint')}</p></Setting>
    </SettingGroup>
    {!general && <SettingGroup id="languageSettings"><LanguageSettings workbench={workbench} Select={Select} Button={Button} t={t} /></SettingGroup>}
    <SettingGroup id="assistantSettings"><ModelSettings workbench={workbench} preferences={preferences} apply={apply} Select={Select} Button={Button} t={t} /></SettingGroup>
    {!general && <SettingGroup id="toolbar" heading={false}><ToolbarSettings items={preferences.toolbar} change={toolbar => apply({ ...preferences, toolbar })} Button={Button} t={t} /></SettingGroup>}
    {!general && <SettingGroup id="shortcut" heading={false}><ShortcutSettings preferences={preferences} apply={apply} Button={Button} t={t} setError={setError} /></SettingGroup>}
    </div>
  </div></div></SettingsContext.Provider>;
}

function ShortcutSettings({ preferences, apply, Button, t, setError }) {
  const [recording, record] = useState(null);
  return <div className="sc-wb-shortcut-settings" onKeyDownCapture={event => {
    if (!recording) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape' && recording !== 'close') { record(null); return; }
    const key = shortcutOf(event); if (!key) return;
    if (conflict(preferences, recording, key)) { setError(t('shortcutConflict')); return; }
    apply({ ...preferences, shortcuts: { ...preferences.shortcuts, [recording]: key } }); record(null);
  }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) record(null); }}>
    <div className="sc-wb-section"><strong><SettingText>{t('shortcut')}</SettingText></strong><Button onClick={() => apply({ ...preferences, shortcuts: {} })}>{t('reset')}</Button></div>
    {actions.map(action => <Setting key={action.id} id={`shortcuts.${action.id}`} className="sc-wb-shortcut"><Button title={t(`action_${action.id}`)} aria-label={t(`action_${action.id}`)} onClick={event => { record(action.id); event.currentTarget.focus({ preventScroll: true }); }} aria-pressed={recording === action.id}>{recording === action.id ? t('record') : keyLabel(keyOf(preferences, action.id), t('space'))}</Button></Setting>)}
  </div>;
}
