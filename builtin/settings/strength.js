import React, { useEffect, useMemo, useState, useSyncExternalStore } from '../ui/react.js'
import { ActionButton, SelectControl } from '../ui/controls.js'
import { localeCode } from '../ui/locale.js'
import { Callout, ChoiceCards, SettingsSection } from './controls.js'

const emptyList = { phase: 'pending', ids: [], byId: {} }
const unavailableList = { getSnapshot: () => emptyList, subscribe: () => () => {} }
const modes = ['balanced', 'enhanced']

export function createStrengthSettings(ctx) {
  const listeners = new Set()
  let state = { configuration: null, pending: null, error: false }
  let current
  const update = changes => {
    state = { ...state, ...changes }
    for (const listener of listeners) listener()
  }
  const read = async connection => {
    const request = ++connection.request
    try {
      const response = await connection.api.read()
      if (!response.ok) throw new Error('Preset strength is unavailable')
      if (current === connection && connection.request === request) update({ configuration: response.value, error: false })
    } catch {
      if (current === connection && connection.request === request) update({ error: true })
    }
  }
  ctx.inject(['remote.superCodeStrength'], owner => {
    const api = owner.remote.superCodeStrength
    if (!api) return
    const connection = { api, request: 0 }
    current = connection
    void read(connection)
    owner.effect(() => {
      const stop = owner.on('connection/reset', () => {
        if (current === connection && !state.pending) void read(connection)
      })
      return () => {
        stop()
        if (current !== connection) return
        current = undefined
        update({ configuration: null, pending: null, error: false })
      }
    })
  })
  ctx.inject(['remote.superCodePresets'], owner => {
    const api = owner.remote.superCodePresets
    if (typeof api?.status !== 'function') return
    let active = true
    owner.effect(() => () => { active = false })
    void Promise.resolve().then(() => api.status()).then(result => {
      if (active && result.ok && ['installed', 'available'].includes(result.value.state)) update({ presetId: result.value.id })
    }).catch(() => {})
  })
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    reload() { if (current && !state.pending) void read(current) },
    async save(sessionId, mode) {
      const connection = current
      if (!connection || state.pending || !state.configuration) return
      ++connection.request
      update({ pending: { sessionId, mode }, error: false })
      try {
        const response = await connection.api.save(sessionId, mode)
        if (!response.ok) throw new Error('Preset strength could not be saved')
        if (current === connection) update({ configuration: response.value, pending: null })
      } catch {
        if (current === connection) update({ pending: null, error: true })
      }
    },
  }
}

function useContentSearch(sessions, query, attempt) {
  const request = useMemo(() => ({ sessions, query, attempt }), [sessions, query, attempt])
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!request.query || typeof request.sessions?.search !== 'function') return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await request.sessions.search(request.query, controller.signal)
        if (controller.signal.aborted) return
        if (response.ok) {
          setResult({ request, items: response.value.items, more: response.value.hasMore })
          return
        }
        // DSH wraps a disabled or unmounted search index in the generic gateway/internal error.
        const error = response.error?.message
        const disabled = error?.includes('session search is disabled: this deployment configures the session-query index')
          || error?.includes('session search is unavailable: this deployment does not mount @deepseek-ai/dsh-session-query')
        setResult({ request, items: [], issue: disabled ? 'disabled' : 'failed' })
      } catch {
        if (!controller.signal.aborted) setResult({ request, items: [], issue: 'failed' })
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [request])
  return result?.request === request ? result : null
}

export function strengthSessionRows(list, query, matches, presetId) {
  const searchIds = new Set(matches.map(match => match.sessionId))
  const normalized = query.toLocaleLowerCase()
  return list.ids.map(id => list.byId[id]).filter(row => {
    if (!row || row.parentId || row.origin === 'subagent' || row.blank && row.id !== list.current) return false
    const preset = row.projectionValues?.agentPreset
    if (typeof preset === 'string' && preset !== 'super-code' && preset !== presetId) return false
    return !normalized || searchIds.has(row.id) || [row.displayTitle, row.title, row.cwd, row.id]
      .some(value => value?.toLocaleLowerCase().includes(normalized))
  })
}

function modeFor(configuration, sessionId) {
  return Object.hasOwn(configuration.overrides, sessionId) ? configuration.overrides[sessionId] : 'inherit'
}

export function StrengthSettingsPanel({ id, store, sessions, presetId, t }) {
  const { configuration, pending, error } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const list = sessions?.list ?? unavailableList
  const snapshot = useSyncExternalStore(list.subscribe, list.getSnapshot)
  const [input, setInput] = useState(''), [limit, setLimit] = useState(30)
  const [searchAttempt, setSearchAttempt] = useState(0)
  const language = localeCode(t)
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(language, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }), [language])
  const query = input.trim()
  const result = useContentSearch(sessions, query, searchAttempt)
  const choices = modes.map(mode => [mode, t(`strength.${mode}`), t(`strength.${mode}Hint`)])
  const rows = strengthSessionRows(snapshot, query, result?.items ?? [], presetId)
  const perSession = [['inherit', t('strength.inherit')], ...choices]
  if (!configuration && !error) return null
  const searchPending = query && typeof sessions?.search === 'function' && !result
  return React.createElement(SettingsSection, { id, title: t('strength.title'), description: t(sessions ? 'strength.settingsHint' : 'strength.defaultHint') },
    error && React.createElement(Callout, { tone: 'error', action: React.createElement(ActionButton, { onClick: store.reload }, t('preset.refresh')) }, t('strength.failed')),
    configuration && React.createElement(ChoiceCards, { name: `${id}-default`, label: t('strength.default'),
      value: pending?.sessionId === '' ? pending.mode : configuration.defaultStrength,
      choices, disabled: Boolean(pending), onChange: value => void store.save('', value) }),
    configuration && sessions && React.createElement('div', { className: 'dsh-super-code-strength-sessions' },
      React.createElement('div', { className: 'dsh-super-code-settings-field' },
        React.createElement('label', { htmlFor: `${id}-search`, id: `${id}-sessions` }, t('strength.sessions')),
        React.createElement('input', { id: `${id}-search`, type: 'search', value: input, placeholder: t(result?.issue === 'disabled' ? 'strength.searchTitles' : 'strength.search'), maxLength: 200,
          onChange: event => { setInput(event.target.value); setLimit(30) } })),
      rows.length > 0 && React.createElement('ul', { className: 'dsh-super-code-strength-rows', role: 'list', tabIndex: 0, 'aria-labelledby': `${id}-sessions` }, ...rows.slice(0, limit).map(row => {
        const title = row.displayTitle || row.title || row.id
        const updatedAt = new Date(row.updatedAt)
        const updatedLabel = Number.isFinite(updatedAt.getTime()) ? dateFormat.format(updatedAt) : ''
        return React.createElement('li', { key: row.id, className: 'dsh-super-code-setting-row' },
          React.createElement('div', { className: 'dsh-super-code-setting-row-text' },
            React.createElement('span', { title }, title),
            updatedLabel && React.createElement('p', null, `${t('strength.updatedAt')} `,
              React.createElement('time', { dateTime: updatedAt.toISOString() }, updatedLabel)),
            row.cwd && React.createElement('p', { title: row.cwd }, row.cwd)),
          React.createElement(SelectControl, { label: [t('strength.title'), title, updatedLabel].filter(Boolean).join(' · '),
            value: pending?.sessionId === row.id ? pending.mode : modeFor(configuration, row.id), choices: perSession,
            disabled: Boolean(pending), onChange: value => void store.save(row.id, value) }))
      })),
      rows.length > limit && React.createElement(ActionButton, { onClick: () => setLimit(limit + 30) }, t('strength.more')),
      (snapshot.phase === 'pending' || searchPending) && React.createElement('p', { role: 'status' }, t('strength.loading')),
      !rows.length && snapshot.phase !== 'pending' && !searchPending && !result?.issue && React.createElement('p', { role: 'status' }, t(query ? 'strength.noMatches' : 'strength.noSessions')),
      result?.issue === 'disabled' && React.createElement('p', { role: 'status' }, t('strength.searchDisabled')),
      result?.issue === 'failed' && React.createElement(Callout, { tone: 'error', action: React.createElement(ActionButton, {
        onClick: () => setSearchAttempt(value => value + 1),
      }, t('strength.retrySearch')) }, t('strength.searchFailed')),
      result?.more && React.createElement('p', { role: 'status' }, t('strength.searchMore'))))
}

export function HomeStrength({ store, useSessions, sessionId, t }) {
  const summary = useSessions(state => state.byId[sessionId])
  const { configuration, pending, error, presetId } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  if (summary?.blank !== true || !configuration) return null
  const preset = summary.projectionValues?.agentPreset
  if (typeof preset === 'string' && preset !== 'super-code' && preset !== presetId) return null
  const override = modeFor(configuration, sessionId)
  const value = pending?.sessionId === sessionId ? pending.mode : override === 'inherit' ? configuration.defaultStrength : override
  return React.createElement('div', { className: 'dsh-super-code-strength-home' },
    React.createElement('span', null, t('strength.title')),
    React.createElement('span', { title: t(`strength.${value}Hint`) }, React.createElement(SelectControl, {
      label: t('strength.title'), value, choices: modes.map(mode => [mode, t(`strength.${mode}`)]), disabled: Boolean(pending),
      onChange: mode => void store.save(sessionId, mode),
    })),
    error && React.createElement('span', { role: 'alert' }, t('strength.failed')))
}
