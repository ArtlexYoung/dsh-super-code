import { featureView } from '../ui/boundary.js'
import React, { useState, useRef, useEffect, useLayoutEffect, useSyncExternalStore } from '../ui/react.js'
import { settingsRevision } from './editors.js'
import { useSettingsNavigation } from './navigation.js'
import { BudgetSettings, budgetDraft } from './budgets.js'
import { ActionButton, Glyph, IconRefreshOutline16 } from '../ui/controls.js'
import { Callout, ConnectionSwitch, SegmentedControl, SettingRow, SettingsSection } from './controls.js'
import { ConnectionSettings, connectionSessions } from './connection.js'
import { ToolSettings } from './tools.js'
import { StrengthSettingsPanel } from './strength.js'
import { localeCode } from '../ui/locale.js'

const settingsIcons = { home: 'context', preset: 'agent', tools: 'tool', skills: 'memory', workbench: 'code', context: 'organize', protection: 'shield', connection: 'plug' }

// Old hosts render file metadata. Synchronize through our own Remote, then
// reload their cached roster only when a managed field actually changed.
function synchronizePresetDisplay(api, locale, reload, onError, preferenceScope) {
  let disposed = false, running = false, pending = '', last = '', needsReload = false
  let observed = locale.getSnapshot().active, awaitingPreference = false, settled = false
  const changed = () => {
    const language = locale.getSnapshot().active
    if (language !== observed) { observed = language; awaitingPreference = !!preferenceScope }
    const preference = preferenceScope?.getSnapshot()
    // Locale publishes optimistically, before its host write starts. A reload
    // must wait for that preference to appear in the accepted public snapshot.
    settled = preference?.status !== 'loading'
    if (preference?.status === 'ready' && preference.mode !== 'memory') {
      if (preference.value?.preference === language) awaitingPreference = false
      else if (awaitingPreference || preference.value?.preference !== undefined) settled = false
    }
    if (!settled) return
    pending = language
    if (running || (pending === last && !needsReload)) return
    running = true
    void (async () => {
      try {
        while (!disposed && settled && pending !== last) {
          const language = pending
          const result = await api.synchronize(language)
          if (!result.ok) throw new Error('Preset display synchronization failed')
          last = language
          needsReload ||= result.value.changed
        }
        if (!disposed && settled && needsReload && pending === last) { reload(); needsReload = false }
      } catch (error) { if (!disposed) onError(error) }
      finally { running = false }
    })()
  }
  const unsubscribe = locale.subscribe(changed)
  const unsubscribePreference = preferenceScope ? preferenceScope.subscribe(changed) : () => {}
  changed()
  return () => { disposed = true; unsubscribe(); unsubscribePreference() }
}
function SettingsHome({ budgetApi, connectionApi, connectionSettings, watchSettings, t, active, revision, navigate, children }) {
  const [budget, setBudget] = useState(null), [connection, setConnection] = useState(null), [overview, setOverview] = useState({ connections: [], sessions: [] })
  // Keep the choice visible until the save is acknowledged.
  const [saving, setSaving] = useState(null), [failure, setFailure] = useState('')
  const [refreshing, setRefreshing] = useState({})
  const alive = useRef(false), request = useRef(0), loading = useRef({}), writing = useRef(false)
  const sequences = useRef({ budget: 0, connection: 0 }), readErrors = useRef(new Set())
  const enabledRef = useRef(false), overviewRequest = useRef(0)
  const refreshOverview = async (generation, force) => {
    if (!force && loading.current.overview) return
    loading.current.overview = true
    const id = ++overviewRequest.current
    const current = () => alive.current && request.current === generation && id === overviewRequest.current
    try {
      const response = await connectionApi.overview()
      if (!response.ok) throw new Error('Overview unavailable')
      if (!current()) return
      setOverview(response.value)
      readErrors.current.delete('overview')
    } catch {
      if (current()) readErrors.current.add('overview')
    }
    if (!current()) return
    delete loading.current.overview
    setFailure(value => readErrors.current.size ? 'load' : value === 'load' ? '' : value)
  }
  const load = async (force = false, blockControls = false, live = false) => {
    if (!force && writing.current) return
    const generation = request.current
    await Promise.allSettled([
      ['budget', () => budgetApi.readConfig(), setBudget],
      ['connection', () => connectionSettings.readConfig(), setConnection],
    ].map(async ([key, read, accept]) => {
      if ((live && key === 'budget') || (!force && loading.current[key])) return
      const sequence = ++sequences.current[key]
      loading.current[key] = true
      if (blockControls) setRefreshing(value => ({ ...value, [key]: true }))
      const current = () => alive.current && sequence === sequences.current[key] && generation === request.current
      try {
        const response = await read()
        if (!response.ok) throw new Error('Remote unavailable')
        if (!current()) return
        accept(response.value)
        readErrors.current.delete(key)
        if (key === 'connection') {
          enabledRef.current = response.value.configuration.enabled
          if (!enabledRef.current) {
            overviewRequest.current++
            delete loading.current.overview
            readErrors.current.delete('overview')
            setOverview({ connections: [], sessions: [] })
            return
          }
          void refreshOverview(generation, force)
        }
      } catch {
        if (current()) readErrors.current.add(key)
      } finally {
        if (current()) {
          delete loading.current[key]
          setRefreshing(value => ({ ...value, [key]: false }))
          setFailure(value => readErrors.current.size ? 'load' : value === 'load' ? '' : value)
        }
      }
    }))
  }
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [budgetApi, connectionApi])
  useLayoutEffect(() => {
    if (!active) return
    const refresh = () => { if (!window.document?.hidden && !writing.current) void load(true) }
    if (!writing.current) void load(true, true)
    const release = watchSettings?.(refresh)
    window.addEventListener('focus', refresh)
    window.document?.addEventListener('visibilitychange', refresh)
    // Older hosts may not notify this window about changes made elsewhere.
    const fallback = setInterval(() => { if (!window.document?.hidden) void load() }, 30000)
    const live = setInterval(() => { if (enabledRef.current && !window.document?.hidden) void load(false, false, true) }, 2000)
    return () => {
      release?.()
      window.removeEventListener('focus', refresh)
      window.document?.removeEventListener('visibilitychange', refresh)
      clearInterval(fallback); clearInterval(live)
    }
  }, [active, revision, budgetApi, connectionApi, connectionSettings, watchSettings])
  const change = async (kind, value) => {
    const current = kind === 'protection' ? budget : connection
    if (refreshing[kind === 'protection' ? 'budget' : 'connection'] || writing.current || !current?.writable) return
    // A save supersedes any poll in flight, so a stale read cannot undo the choice.
    writing.current = true; request.current++; loading.current = {}
    setSaving({ kind, value }); setFailure('')
    let saved = false
    try {
      const configuration = kind === 'protection' ? { ...current.configuration, deletionProtection: value } : { ...current.configuration, enabled: value }
      const response = await (kind === 'protection' ? budgetApi : connectionSettings).saveConfig(JSON.stringify(configuration), settingsRevision(current))
      saved = Boolean(response.ok && response.value.ok)
      if (saved && alive.current) {
        if (kind === 'protection') setBudget(response.value.snapshot)
        else setConnection(response.value.snapshot)
      }
    } catch { /* Reported on the row below. */ }
    if (saved && alive.current) void load(true)
    writing.current = false
    if (alive.current) { setSaving(null); if (!saved) setFailure(kind) }
  }
  const mode = saving?.kind === 'protection' ? saving.value : budget ? budgetDraft(budget.configuration).deletionProtection : ''
  const enabled = saving?.kind === 'connection' ? saving.value : Boolean(connection?.configuration.enabled)
  const state = !connection || saving?.kind === 'connection' ? 'loading' : connection.state
  const listening = enabled && state === 'listening'
  const needsSetup = Boolean(connection) && !enabled && !connection.configuration.allowedDirectories.length
  const placeholder = kind => React.createElement('span', { className: 'dsh-super-code-skeleton', 'data-skeleton': kind, 'aria-hidden': true })
  const row = ({ key, icon, title, target, on, body, control }) => React.createElement('section', { className: 'dsh-super-code-home-row',
    'data-home-row': key, 'data-active': on || undefined, 'aria-label': title, 'aria-busy': saving?.kind === key || undefined },
    React.createElement('span', { className: 'dsh-super-code-home-row-icon', 'aria-hidden': true }, React.createElement(Glyph, { type: icon })),
    React.createElement('div', { className: 'dsh-super-code-home-row-text' },
      React.createElement('h3', { className: 'dsh-super-code-home-row-title' },
        React.createElement('button', { type: 'button', 'aria-label': t('home.details', { title }), onClick: () => navigate(target) }, title, React.createElement(Glyph, { type: 'chevron' }))),
      body),
    React.createElement('div', { className: 'dsh-super-code-home-row-control' }, control),
    failure === key && React.createElement('p', { role: 'alert' }, t('home.error')))
  return React.createElement('section', { className: 'dsh-super-code-home' }, children,
    failure === 'load' && React.createElement('p', { role: 'alert' }, t('home.error')),
    React.createElement('div', { className: 'dsh-super-code-home-list' },
      row({ key: 'protection', icon: 'shield', title: t('delete.title'), target: 'protection', on: Boolean(mode) && mode !== 'off',
        body: budget ? React.createElement('p', { id: 'super-code-home-protection-hint', className: 'dsh-super-code-home-row-hint' }, t(`delete.hint.${mode}`)) : placeholder('text'),
        control: budget ? React.createElement(SegmentedControl, { label: t('delete.mode'), value: mode, describedBy: 'super-code-home-protection-hint',
          choices: ['off', 'relaxed', 'strict'].map(value => [value, t(`delete.${value}`)]), disabled: refreshing.budget || Boolean(saving) || !budget.writable, busy: saving?.kind === 'protection',
          onChange: value => change('protection', value) }) : placeholder('control') }),
      row({ key: 'connection', icon: 'plug', title: t('home.mcp'), target: 'connection', on: enabled,
        body: connection ? React.createElement('p', { className: 'dsh-super-code-home-row-status', 'data-tone': state === 'listening' ? 'success' : state === 'error' ? 'error' : 'idle' },
          React.createElement('i', { 'aria-hidden': true }),
          React.createElement('span', null, t(`connection.state.${state}`)),
          listening && React.createElement('span', null, t('home.connectionCount', { count: overview.connections.length, max: connection.configuration.maxConnections })),
          listening && React.createElement('span', null, t('home.activeSessions', { count: connectionSessions(overview).connected.length }))) : placeholder('text'),
        control: needsSetup ? React.createElement(ActionButton, { type: 'button', onClick: () => navigate('connection') }, t('home.setupConnection'))
          : connection ? React.createElement(ConnectionSwitch, { checked: enabled, disabled: refreshing.connection || Boolean(saving) || !connection.writable, 'aria-label': t('home.mcp'),
            onChange: value => value && !connection.configuration.allowedDirectories.length ? navigate('connection') : change('connection', value) })
          : placeholder('control') })))
}

function WorkbenchSettings({ preference, workbenchUi, workbenchRemote, t }) {
  const state = useSyncExternalStore(preference.subscribe, preference.snapshot)
  const [error, setError] = useState(false)
  const save = patch => { try { preference.save(patch); setError(false) } catch { setError(true) } }
  return React.createElement(React.Fragment, null,
    React.createElement('section', { id: 'super-code-workbench-settings', className: 'dsh-super-code-section', 'aria-label': t('settings.workbenchTab') },
      React.createElement('div', { className: 'dsh-super-code-section-body' },
        React.createElement(SettingRow, { id: 'super-code-workbench-enabled', label: t('workbench.enable'), hint: t('workbench.hint'), error: error ? t('workbench.error') : '' },
          described => React.createElement(ConnectionSwitch, { id: 'super-code-workbench-enabled', checked: state.enabled, 'aria-label': t('workbench.enable'), 'aria-describedby': described,
            onChange: value => save({ enabled: value }) })),
        React.createElement(SettingRow, { id: 'super-code-workbench-open-files', label: t('workbench.openFiles'), hint: t('workbench.openFilesHint') },
          described => React.createElement(ConnectionSwitch, { id: 'super-code-workbench-open-files', checked: state.openFiles, disabled: !state.enabled, 'aria-label': t('workbench.openFiles'), 'aria-describedby': described,
            onChange: value => save({ openFiles: value }) })))),
    workbenchUi && workbenchRemote && featureView(workbenchUi.Settings, { remote: workbenchRemote, t }))
}

function PresetSettings({ strengthStore, strengthSessions, workbenchState, workbenchRemote, api, budgetApi: budgets, connectionApi, connectionSettings, watchSettings, toolApi, toolEditor, openSession = () => {}, t }) {
  const workbench = useSyncExternalStore(workbenchState.subscribe, workbenchState.snapshot, workbenchState.snapshot)
  const workbenchPreference = workbench?.preference, workbenchUi = workbench?.ui
  const tabs = ['home', 'preset', 'tools', 'skills', ...(workbenchPreference ? ['workbench'] : []), 'context', 'protection', 'connection']
  const { current: tab, visible, body, navigation, select: setTab } = useSettingsNavigation(tabs)
  const [status, setStatus] = useState(null), [customId, setCustomId] = useState(null)
  const reinstall = status?.reinstallable ?? status?.state === 'installed'
  const name = customId ?? (reinstall ? status.id : 'super-code')
  const [customDisplayName, setCustomDisplayName] = useState(null)
  const displayName = customDisplayName ?? (reinstall ? status.name || t('preset.title') : t('preset.title'))
  const [readFeedback, setReadFeedback] = useState({ phase: 'busy', message: 'preset.reading' })
  const [writeFeedback, setWriteFeedback] = useState(null)
  const readBusy = readFeedback?.phase === 'busy', writeBusy = writeFeedback?.phase === 'busy'
  const busy = readBusy || writeBusy
  const [confirmation, setConfirmation] = useState(null)
  const dialog = useRef(null), submitButton = useRef(null), restoreSubmitFocus = useRef(false)
  const alive = useRef(false), pending = useRef(false)
  const updateButton = useRef(null), confirmationTrigger = useRef(null)
  const closeConfirmation = () => {
    restoreSubmitFocus.current = true
    setConfirmation(null)
  }
  useLayoutEffect(() => {
    if (confirmation || !restoreSubmitFocus.current) return
    restoreSubmitFocus.current = false
    confirmationTrigger.current?.focus({ preventScroll: true })
  }, [confirmation])
  useEffect(() => {
    if (!confirmation || !dialog.current) return
    const element = dialog.current
    element.showModal()
    element.querySelector('[data-super-code-cancel]')?.focus()
    // Removing the focused list row can leave focus outside the native dialog.
    // Capture Escape before the host's document listener closes Settings too.
    const target = element.ownerDocument.defaultView
    const cancel = event => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      closeConfirmation()
    }
    target.addEventListener('keydown', cancel, true)
    return () => {
      target.removeEventListener('keydown', cancel, true)
      if (element.open) element.close()
    }
  }, [confirmation !== null])
  const run = async (action, draft) => {
    if (pending.current) return
    pending.current = true
    const refresh = action === 'load' || action === 'refresh'
    const check = action === 'check'
    const writing = action === 'install' || action === 'reinstall'
    const update = refresh ? setReadFeedback : setWriteFeedback
    const report = (phase, message) => { if (alive.current) update({ phase, message: `preset.${message}` }) }
    let applying = action === 'apply'
    report('busy', { load: 'reading', refresh: 'refreshing', check: 'checking', install: 'installing', reinstall: 'reinstalling', apply: 'applying' }[action])
    try {
      if (!applying) {
        const response = !writing ? await api.status() : action === 'reinstall'
          ? await api.reinstallPreset(draft.previousId, draft.id, draft.name)
          : await api.installPreset(draft.id, draft.name)
        if (!response.ok) throw new Error('Remote unavailable')
        if (!alive.current) return
        const value = response.value
        setStatus(writing ? value.status : value)
        if (writing && !value.ok) { report('error', `error.${value.error}`); return }
      }
      applying = true
      if (writing) report('busy', 'applying')
      const synced = await api.synchronize(localeCode(t))
      if (!synced.ok) throw new Error('Preset display synchronization failed')
      if (!alive.current) return
      if (writing || action === 'apply' || synced.value.changed) {
        report('busy', 'reloading')
        window.location.reload()
        return
      }
      if (action === 'load') setReadFeedback(null)
      else report('success', check ? 'checked' : 'refreshed')
    } catch {
      if (refresh) report('error', applying ? 'error.display' : 'error.connection')
      else if (check) report('check', applying ? 'error.checkDisplay' : 'error.check')
      else if (applying) report('apply', 'error.apply')
      else report('check', 'error.unconfirmed')
    } finally { pending.current = false }
  }
  useEffect(() => { alive.current = true; run('load'); return () => { alive.current = false } }, [api])
  const validDraft = displayName.trim() && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name.trim())
  const recovery = writeFeedback?.phase === 'apply' || writeFeedback?.phase === 'check'
  const submit = () => {
    if (busy || pending.current) return
    if (recovery) { run(writeFeedback.phase); return }
    if (!validDraft) return
    const useDefaultName = customDisplayName === null && (!reinstall || displayName === t('preset.title'))
    const draft = { id: name.trim(), name: useDefaultName ? '' : displayName.trim() }
    setUpdateFromHome(false)
    if (reinstall) {
      confirmationTrigger.current = submitButton.current
      setConfirmation([{ ...draft, previousId: status.id, label: displayName.trim() }])
      return
    }
    run('install', draft)
  }
  const writeLabel = writeBusy ? writeFeedback.message
    : writeFeedback?.phase === 'apply' ? 'preset.applyAgain' : writeFeedback?.phase === 'check' ? 'preset.check'
    : reinstall ? 'preset.reinstall' : status?.delivery === 'declaration' ? 'preset.installDeclared' : 'preset.install'
  const writeProblem = writeFeedback && !writeBusy && writeFeedback.phase !== 'success'
  const available = status && ['available', 'installed'].includes(status.state)
  const statusLabel = status && t(status.delivery === 'declaration' && status.state === 'installed' ? 'preset.state.declaredInstalled' : `preset.state.${status.state}`)
  const versionState = status?.presetVersion ? status.presetVersion === status.pluginVersion ? 'match' : 'mismatch' : 'unknown'
  const stateProblem = Boolean(status) && ['missing', 'broken', 'conflict'].includes(status.state)
  const versionProblem = Boolean(status) && status.state !== 'missing' && versionState !== 'match'
  const canUpdate = status?.authorable && reinstall && versionProblem
  const updatePreset = () => {
    if (busy || pending.current) return
    if (recovery) { run(writeFeedback.phase); return }
    const label = status.name || t('preset.title')
    confirmationTrigger.current = updateButton.current
    setUpdateFromHome(true)
    setConfirmation([{ id: status.id, previousId: status.id, name: label === t('preset.title') ? '' : label, label }])
  }
  const [overviewRevision, setOverviewRevision] = useState(0)
  const [updateFromHome, setUpdateFromHome] = useState(false)
  const onSaved = () => setOverviewRevision(value => value + 1)
  const panel = (key, ...children) => React.createElement('section', { role: 'region', id: `super-code-panel-${key}`, 'aria-labelledby': `super-code-tab-${key}`, 'data-section': key },
    key !== 'home' && React.createElement('header', { className: 'dsh-super-code-settings-page-heading' },
      React.createElement(Glyph, { type: settingsIcons[key] }),
      React.createElement('div', null, React.createElement('h2', null, React.createElement('button', { type: 'button', 'aria-label': t('settings.groupStart').replace('{group}', t(`settings.${key}Tab`)), onClick: () => setTab(key) }, t(`settings.${key}Tab`))),
        React.createElement('p', null, t(`settings.${key}Hint`)))), ...children)
  return React.createElement('section', { className: 'dsh-super-code-settings' },
    React.createElement('nav', { className: 'dsh-super-code-settings-navigation', 'aria-label': t('settings.tabs') },
    React.createElement('div', { className: 'dsh-super-code-settings-tabs sc-sliding-selection', ref: navigation, onKeyDown: event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const index = tabs.indexOf(tab)
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown'
      const buttons = event.currentTarget.children
      const columns = vertical && [...buttons].findIndex(button => button.offsetTop !== buttons[0].offsetTop)
      const next = columns > 0 ? (index < columns ? index + columns : index - columns)
        : (index + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : tabs.length - 1)) % tabs.length
      const selected = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[next] || tabs.at(-1)
      setTab(selected)
      event.currentTarget.querySelector(`#super-code-tab-${selected}`)?.focus()
    } }, ...tabs.map(value => React.createElement('button', { key: value, type: 'button',
      id: `super-code-tab-${value}`, 'aria-current': tab === value ? 'location' : undefined, 'aria-controls': `super-code-panel-${value}`,
      tabIndex: tab === value ? 0 : -1, 'aria-label': t(`settings.${value}Tab`), title: `${t(`settings.${value}Tab`)} · ${t(`settings.${value}Hint`)}`, onClick: () => setTab(value) },
      React.createElement(Glyph, { type: settingsIcons[value] }),
      React.createElement('span', { className: 'dsh-super-code-settings-tab-copy' }, t(`settings.nav.${value}`)))))),
    React.createElement('div', { className: 'dsh-super-code-settings-body', ref: body },
      panel('home',
        featureView(SettingsHome, { budgetApi: budgets, connectionApi, connectionSettings, watchSettings, t, active: visible.includes('home'), revision: overviewRevision, navigate: setTab },
      // Healthy state collapses to one status line; problems expand into a notice with its fix.
      React.createElement('header', { className: 'dsh-super-code-settings-header' },
        React.createElement('span', { className: 'dsh-super-code-settings-mark', 'aria-hidden': true }, React.createElement(Glyph, { type: 'code' })),
        React.createElement('div', { className: 'dsh-super-code-settings-head-text' },
          React.createElement('h2', { className: 'dsh-super-code-settings-name' }, t('preset.title')),
          React.createElement('div', { className: 'dsh-super-code-settings-status-row' },
            status ? React.createElement('p', { className: 'dsh-super-code-preset-status', role: 'status', 'data-available': available },
              React.createElement('i', { 'aria-hidden': true }),
              React.createElement('span', null, statusLabel),
              React.createElement('code', null, status.id))
              : !readBusy && React.createElement('p', { className: 'dsh-super-code-preset-status', role: 'status' }, t('preset.unavailableHint')),
            status && React.createElement('dl', { className: 'dsh-super-code-preset-meta' },
              React.createElement('div', null, React.createElement('dt', null, t('preset.pluginVersion')), React.createElement('dd', null, status.pluginVersion)),
              React.createElement('div', null, React.createElement('dt', null, t('preset.presetVersion')), React.createElement('dd', { 'data-stale': status.state !== 'missing' && versionState !== 'match' || undefined }, status.state === 'missing' ? t('preset.versionMissing') : status.presetVersion || t('preset.versionUnknown')))),
            status && status.state !== 'missing' && versionState === 'match' && React.createElement('span', { className: 'dsh-super-code-version-badge', 'data-version-state': 'match', title: t('preset.versionMatches') }, t('preset.versionBadge')))),
        React.createElement('div', { className: 'dsh-super-code-settings-actions' },
          React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-icon-button', 'aria-disabled': busy || undefined,
            'aria-busy': readBusy || undefined, 'data-action-refresh': true, onClick: () => { if (!busy) run('refresh') }, 'aria-label': t('preset.refresh') },
            React.createElement(IconRefreshOutline16, { 'aria-hidden': true })))),
      readFeedback && React.createElement('p', { className: 'dsh-super-code-preset-operation sc-action-result', role: readFeedback.phase === 'error' ? 'alert' : 'status' }, t(readFeedback.message)),
      (stateProblem || versionProblem) && React.createElement('div', { className: 'dsh-super-code-preset-notice', 'data-tone': status.state === 'broken' ? 'error' : 'warning' },
        React.createElement(Glyph, { type: 'error' }),
        React.createElement('div', { className: 'dsh-super-code-preset-notice-text' },
          stateProblem && React.createElement('p', null, t(status.authorable ? 'preset.installHint' : 'preset.unavailableHint')),
          versionProblem && React.createElement('p', { 'data-version-state': versionState },
            t(versionState === 'mismatch' ? 'preset.versionMismatch' : 'preset.versionUnknownHint')),
          // The fix goes on its own line, so no locale-specific sentence joiner is needed.
          (canUpdate || versionState === 'mismatch') && versionProblem && React.createElement('p', { className: 'dsh-super-code-preset-notice-fix' },
            t(canUpdate ? 'preset.versionReinstallHint' : 'preset.versionReloadHint'))),
        canUpdate && React.createElement(ActionButton, { ref: updateButton, type: 'button', className: 'dsh-super-code-primary-button',
          'aria-disabled': busy || undefined, 'aria-busy': updateFromHome && writeBusy || undefined, onClick: updatePreset },
          t(updateFromHome && (writeBusy || recovery) ? writeLabel : 'preset.update')),
        status.authorable && !canUpdate && React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-primary-button', onClick: () => setTab('preset') },
          t(status.state === 'missing' ? status.delivery === 'declaration' ? 'preset.installDeclared' : 'preset.install' : 'home.managePreset')))),
      updateFromHome && writeProblem && React.createElement(Callout, { tone: 'error',
        action: recovery && !canUpdate && React.createElement(ActionButton, { onClick: updatePreset }, t(writeLabel)) },
        React.createElement('p', { className: 'sc-action-result' }, t(writeFeedback.message))),
      updateFromHome && writeBusy && React.createElement('span', { className: 'sc-action-announcement', role: 'status' }, t(writeLabel)),
      strengthStore && featureView(StrengthSettingsPanel, { id: 'super-code-strength-overview', store: strengthStore, t })),
      panel('preset',
      strengthStore && featureView(StrengthSettingsPanel, { id: 'super-code-strength', store: strengthStore, sessions: strengthSessions, presetId: status?.id, t }),
      (status?.authorable || writeFeedback) && React.createElement('form', { onSubmit: event => { event.preventDefault(); submit() } },
        React.createElement('div', { className: 'dsh-super-code-settings-field' },
          React.createElement('label', { htmlFor: 'super-code-display-name' }, t('preset.displayName')),
          React.createElement('input', { id: 'super-code-display-name', value: displayName, maxLength: 120, required: true, readOnly: busy || recovery, 'aria-describedby': 'super-code-display-name-hint', onChange: event => setCustomDisplayName(event.target.value) }),
          React.createElement('small', { id: 'super-code-display-name-hint' }, t('preset.displayNameHint'))),
        React.createElement('div', { className: 'dsh-super-code-settings-field' },
          React.createElement('label', { htmlFor: 'super-code-preset-name' }, t('preset.name')),
          React.createElement('input', { id: 'super-code-preset-name', className: 'dsh-super-code-technical', value: name, maxLength: 64, readOnly: busy || recovery,
            pattern: '[a-z0-9][a-z0-9\\-]{0,63}', required: true, autoComplete: 'off', spellCheck: false,
            'aria-describedby': 'super-code-preset-name-hint', onChange: event => setCustomId(event.target.value) }),
          React.createElement('small', { id: 'super-code-preset-name-hint' }, t(status?.delivery === 'declaration' ? 'preset.declaredNameHint' : 'preset.nameHint'))),
        React.createElement('div', { className: 'dsh-super-code-settings-form-actions' },
          React.createElement(ActionButton, { ref: submitButton, type: 'submit', className: 'dsh-super-code-primary-button', formNoValidate: recovery,
            disabled: !recovery && !writeBusy && (!validDraft || !status?.authorable), 'aria-disabled': busy || undefined, 'aria-busy': writeBusy || undefined },
            writeBusy ? React.createElement('span', { className: 'sc-action-wait' }, t(writeLabel)) : t(writeLabel)),
          writeBusy && React.createElement('span', { className: 'sc-action-announcement', role: 'status' }, t(writeLabel))),
        writeProblem && React.createElement(Callout, { tone: 'error' }, React.createElement('p', { className: 'sc-action-result' }, t(writeFeedback.message))),
        writeFeedback?.phase === 'success' && React.createElement(Callout, { tone: 'success' },
          React.createElement('p', { className: 'sc-action-result' }, t(writeFeedback.message), statusLabel && ` · ${statusLabel}`))),
      React.createElement('div', { className: 'dsh-super-code-settings-guidance' },
        status && !status.authorable && ['missing', 'broken'].includes(status.state) && React.createElement('p', { role: 'note' }, t('preset.unavailableHint')),
        status?.userConflict && status.state !== 'conflict' && React.createElement('p', null, t('preset.userConflict')),
        status?.delivery === 'declaration' && !status.authorable && React.createElement('p', { role: 'note' }, t('preset.declaredReadonly')),
        status?.delivery === 'directory' && !status.authorable && React.createElement('p', { role: 'note' }, t('preset.readonly'))),
      featureView(BudgetSettings, { api: budgets, t, section: 'shell', active: visible.includes('preset'), onSaved })),
      panel('tools',
        toolEditor && featureView(ToolSettings, { api: toolApi, editor: toolEditor, t, active: visible.includes('tools') })),
      panel('skills',
        featureView(BudgetSettings, { api: budgets, t, section: 'skills', presetStatus: status, active: visible.includes('skills'), onSaved })),
      workbenchPreference && panel('workbench',
        workbenchPreference ? featureView(WorkbenchSettings, { preference: workbenchPreference, workbenchUi, workbenchRemote, t }) : React.createElement('p', { role: 'alert' }, t('module.unavailable'))),
      panel('context',
        featureView(BudgetSettings, { api: budgets, t, active: visible.includes('context'), onSaved })),
      panel('protection',
        featureView(BudgetSettings, { api: budgets, t, section: 'protection', active: visible.includes('protection'), onSaved })),
      panel('connection',
        featureView(ConnectionSettings, { api: connectionApi, settings: connectionSettings, t, active: visible.includes('connection'), openSession, onSaved }))),
    confirmation && React.createElement('dialog', { ref: dialog, className: 'dsh-super-code-confirm',
      'aria-labelledby': 'super-code-confirm-title', 'aria-describedby': 'super-code-confirm-hint',
      onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() },
      onCancel: event => { event.preventDefault(); event.stopPropagation(); closeConfirmation() } },
      React.createElement('h3', { id: 'super-code-confirm-title' }, t('preset.confirmTitle')),
      React.createElement('p', { id: 'super-code-confirm-hint' }, t('preset.confirmHint')),
      confirmation.length ? React.createElement('ul', null, ...confirmation.map(item =>
        React.createElement('li', { key: item.previousId },
          React.createElement('div', { className: 'dsh-super-code-confirm-item-info' },
            React.createElement('span', { className: 'dsh-super-code-confirm-previous' }, React.createElement('code', null, item.previousId), ' →'),
            React.createElement('strong', null, item.label), React.createElement('code', { className: 'dsh-super-code-confirm-new-id' }, item.id)),
          React.createElement(ActionButton, { type: 'button', 'aria-label': `${t('preset.remove')}: ${item.previousId}`,
            onClick: () => setConfirmation(items => items.filter(row => row.previousId !== item.previousId)) }, t('preset.remove')))))
        : React.createElement('p', { className: 'dsh-super-code-confirm-empty', role: 'status' }, t('preset.confirmEmpty')),
      React.createElement('div', { className: 'dsh-super-code-confirm-actions' },
        React.createElement(ActionButton, { type: 'button', autoFocus: true, 'data-super-code-cancel': true, onClick: closeConfirmation }, t('preset.cancel')),
        React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-primary-button', disabled: busy || !confirmation.length,
          onClick: () => {
            if (busy || pending.current || !confirmation.length) return
            const selected = confirmation[0]
            closeConfirmation()
            run('reinstall', selected)
          } }, t('preset.confirm')))))
}

export { PresetSettings, synchronizePresetDisplay }
