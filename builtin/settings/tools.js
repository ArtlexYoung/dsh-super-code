import React, { useEffect, useRef, useState, useSyncExternalStore } from '../ui/react.js'
import { ActionButton, SelectControl } from '../ui/controls.js'
import { Callout, ConnectionSwitch, SaveIndicator, SettingRow, SettingsSection } from './controls.js'
import { autosaveState, createAutosave, settingsRevision } from './editors.js'
import { localeCode, text } from '../ui/locale.js'
import { toolDescriptions } from '../ui/tool-locale.js'

function toolSummary(tool, t) {
  if (Object.hasOwn(toolDescriptions, tool.name)) return t(`tools.summary.${tool.name}`)
  const description = tool.description?.replace(/\s+/g, ' ').trim()
  if (!description) return t('tools.summary.unknown')
  const sentence = description.match(/^.*?(?:[。！？]|[.!?](?=\s|$)|$)/u)[0]
  return sentence.length > 120 ? `${sentence.slice(0, 119)}…` : sentence
}

function createToolAutosave(api) {
  return createAutosave(api, { draftKey: 'tools', draft: { version: 1, activeId: 'builtin:super-code', custom: [] },
    toDraft: value => structuredClone(value),
    toConfiguration: draft => ({ ok: draft.custom.every(profile => profile.name.trim().length > 0 && profile.name.trim().length <= 60), configuration: draft }),
  })
}
function toolConfiguration(configuration, operation) {
  const next = structuredClone(configuration)
  if (operation.type === 'use') next.activeId = operation.id
  if (operation.type === 'edit') next.custom = next.custom.map(profile => profile.id === operation.id ? { ...profile, ...operation.patch } : profile)
  if (operation.type === 'delete') {
    next.custom = next.custom.filter(profile => profile.id !== operation.id)
    if (next.activeId === operation.id) next.activeId = 'builtin:super-code'
  }
  return next
}

function toolEnabled(profile, tool) {
  return tool.group === 'external'
    ? !profile.disabledExternalTools?.includes(tool.name)
    : profile.tools.includes(tool.name)
}

function profileDifference(active, selected, catalog, t) {
  if (!active || !selected || active.id === selected.id) return []
  const added = [], removed = [], details = []
  for (const field of ['execution', 'shell']) {
    if (active[field] === selected[field]) continue
    details.push(t('tools.' + field + '.' + active[field]) + ' → ' + t('tools.' + field + '.' + selected[field]))
  }
  for (const tool of catalog) {
    const enabled = toolEnabled(selected, tool)
    if (enabled !== toolEnabled(active, tool)) (enabled ? added : removed).push(tool.name)
  }
  const priority = new Set(['subagent', 'super_code_memory', 'workflow', 'subagent_fork'])
  for (const [key, names] of [['tools.diffAdded', added], ['tools.diffRemoved', removed]]) {
    if (!names.length) continue
    names.sort((a, b) => Number(priority.has(b)) - Number(priority.has(a)))
    const tools = names.slice(0, 5).join(localeCode(t) === 'en-US' ? ', ' : '、')
    details.push(text(t, key, { tools: tools + (names.length > 5 ? ' …' : ''), count: names.length }))
  }
  return details.length ? details : [t('tools.diffNoChange')]
}

function ToolSettings({ api, editor, t, active }) {
  const editing = useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot)
  const [selected, setSelected] = useState(''), [sessions, setSessions] = useState([]), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), [confirmation, setConfirmation] = useState('')
  const [showTools, setShowTools] = useState(false)
  const [configurationError, setConfigurationError] = useState(false), [statusError, setStatusError] = useState(false)
  const dialog = useRef(null), reloadConfiguration = useRef(null)
  useEffect(() => {
    if (!active) { setConfirmation(''); return undefined }
    if (!confirmation) return undefined
    const element = dialog.current
    element.showModal()
    element.querySelector('[data-tools-cancel]').focus()
    const target = element.ownerDocument.defaultView
    // 宿主也监听Escape；先取消本层，避免一并关闭整个设置页。
    const cancel = event => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault(); event.stopPropagation(); setConfirmation('')
    }
    target.addEventListener('keydown', cancel, true)
    return () => {
      target.removeEventListener('keydown', cancel, true)
      if (element.open) element.close()
    }
  }, [active, confirmation])
  useEffect(() => {
    if (!active) return undefined
    let disposed = false, timer, generation = 0, reloading = false, needsConfiguration = true
    const read = async (current, replaceDraft = false) => {
      const previous = editor.getSnapshot().snapshot
      try {
        const response = await api.readConfig()
        if (!current()) return
        if (!response.ok) throw new Error('Remote unavailable')
        needsConfiguration = false
        setConfigurationError(false); setStatusError(false)
        if (replaceDraft) setError('')
        // A draft or acknowledged edit may have arrived while the read was pending.
        if (replaceDraft || !editor.hasChanges() && editor.getSnapshot().snapshot === previous) editor.receive(response.value)
        setSessions(response.value.sessions)
      } catch {
        if (current()) { needsConfiguration = true; setConfigurationError(true) }
      }
    }
    let polling = false
    const page = globalThis.document
    const poll = async () => {
      if (disposed || polling || page?.hidden) return
      polling = true
      const request = generation
      const current = () => !disposed && request === generation
      if (!reloading) {
        if (needsConfiguration && !editor.hasChanges()) await read(current)
        else {
          try {
            const result = await api.status()
            if (!result.ok) throw new Error('Remote unavailable')
            if (current()) {
              setSessions(previous => previous.length === result.value.length && previous.every((row, i) => {
                const next = result.value[i]
                return row.sessionId === next.sessionId && row.state === next.state && row.reason === next.reason && row.error === next.error
              }) ? previous : result.value)
              setStatusError(false)
            }
          } catch { if (current()) setStatusError(true) }
        }
      }
      polling = false
      if (!disposed && !page?.hidden) timer = setTimeout(poll, 2000)
    }
    const visibilityChanged = () => {
      clearTimeout(timer)
      if (!page.hidden) void poll()
    }
    reloadConfiguration.current = async () => {
      if (reloading) return
      reloading = true; generation++; setBusy(true)
      const current = () => !disposed
      try { await read(current, true) }
      finally { reloading = false; if (current()) setBusy(false) }
    }
    page?.addEventListener('visibilitychange', visibilityChanged)
    void poll()
    return () => {
      page?.removeEventListener('visibilitychange', visibilityChanged)
      disposed = true; clearTimeout(timer); reloadConfiguration.current = null
      if (reloading) setBusy(false)
    }
  }, [active, api, editor])
  const reload = () => reloadConfiguration.current?.()
  const snapshot = editing.snapshot
  const readError = configurationError ? 'tools.error.readConfiguration' : statusError ? 'tools.error.readStatus' : ''
  if (!snapshot) return React.createElement(Callout, { tone: readError ? 'error' : 'info',
    action: readError && React.createElement(ActionButton, { disabled: busy, onClick: reload }, t('budget.reload')) }, t(readError || 'tools.loading'))
  const configuration = editing.draft
  const profiles = [...snapshot.builtins, ...configuration.custom]
  const profile = profiles.find(value => value.id === (selected || configuration.activeId)) ?? profiles[0]
  const activeProfile = profiles.find(value => value.id === configuration.activeId)
  const differences = profileDifference(activeProfile, profile, snapshot.catalog, t)
  const builtin = profile.id.startsWith('builtin:')
  const editable = !builtin && snapshot.writable && !busy
  const title = value => value.id.startsWith('builtin:') ? t(`tools.mode.${value.name}`) : value.name
  const change = operation => editor.change(toolConfiguration(configuration, operation), operation.type === 'edit' ? 350 : 0)
  const edit = patch => change({ type: 'edit', id: profile.id, patch })
  const use = async () => {
    await editor.flush()
    if (!editor.hasChanges()) change({ type: 'use', id: profile.id })
  }
  const copy = async sourceId => {
    setBusy(true); setError('')
    try {
      await editor.flush()
      if (editor.hasChanges()) return
      const response = await api.copyProfile(sourceId, settingsRevision(editor.getSnapshot().snapshot))
      if (!response.ok) throw new Error('Remote unavailable')
      if (!response.value.ok) { setError(response.value.error); return }
      editor.receive(response.value.snapshot)
      setSelected(response.value.snapshot.configuration.custom.at(-1).id)
    } catch { setError('connection') }
    finally { setBusy(false) }
  }
  const pending = sessions.filter(session => session.state === 'pending' || session.state === 'applying').length
  const failed = sessions.filter(session => session.state === 'error')
  const saveState = autosaveState(editing)
  const expanded = !builtin || showTools
  const groups = new Map()
  if (expanded) for (const tool of snapshot.catalog) {
    if (!groups.has(tool.group)) groups.set(tool.group, [])
    groups.get(tool.group).push(tool)
  }
  return React.createElement('div', { className: 'dsh-super-code-stack dsh-super-code-tools' },
    React.createElement(SettingsSection, { id: 'super-code-tools', title: t('tools.title'), description: t('tools.description'),
      actions: React.createElement('span', null, text(t, 'tools.count', { count: profiles.length })) },
      React.createElement(SettingRow, { id: 'super-code-tool-profile', label: t('tools.profile'), hint: text(t, 'tools.current', { name: title(profiles.find(value => value.id === configuration.activeId)) }) },
        React.createElement(SelectControl, { id: 'super-code-tool-profile', label: t('tools.profile'), value: profile.id,
          choices: profiles.map(value => [value.id, title(value)]), onChange: setSelected })),
      React.createElement('div', { className: 'dsh-super-code-settings-actions dsh-super-code-tools-actions' },
        React.createElement(ActionButton, { className: 'dsh-super-code-primary-button', disabled: !snapshot.writable || busy || configuration.activeId === profile.id, onClick: use }, t(configuration.activeId === profile.id ? 'tools.active' : 'tools.use')),
        React.createElement(ActionButton, { disabled: !snapshot.writable || busy || profiles.length >= 30, onClick: () => copy(profile.id) }, t('tools.copy')),
        React.createElement(ActionButton, { disabled: !snapshot.writable || busy || profiles.length >= 30, onClick: () => copy('') }, t('tools.new')),
        !builtin && React.createElement(ActionButton, { disabled: !editable, onClick: () => setConfirmation(profile.id) }, t('tools.delete'))),
      differences.length > 0 && React.createElement('p', { className: 'dsh-super-code-tools-difference', role: 'status' },
        differences.join(' · ')),
      builtin ? React.createElement('div', { className: 'dsh-super-code-tools-notice' }, React.createElement(Callout, {}, text(t, 'tools.builtin', { count: 30 - snapshot.builtins.length })))
        : React.createElement(SettingRow, { id: 'super-code-tools-name', label: t('tools.name') },
          React.createElement('input', { id: 'super-code-tools-name', maxLength: 60, value: profile.name, disabled: !editable, onChange: event => edit({ name: event.target.value }) })),
      builtin && React.createElement(ActionButton, { type: 'button', 'aria-expanded': expanded, onClick: () => setShowTools(!showTools),
        onKeyDown: event => {
          if (event.key !== 'Escape' || !expanded || event.nativeEvent.isComposing) return
          event.stopPropagation()
          setShowTools(false)
        } },
        t(expanded ? 'tools.less' : 'tools.details')),
      ...(expanded ? ['execution', 'shell'] : []).map(field => React.createElement(SettingRow, { key: field, id: `super-code-tools-${field}`, label: t(`tools.${field}`) },
        React.createElement(SelectControl, { id: `super-code-tools-${field}`, label: t(`tools.${field}`), value: profile[field], disabled: !editable,
          choices: (field === 'execution' ? ['native', 'ptc'] : ['standard', 'persistent']).map(value => [value, t(`tools.${field}.${value}`)]),
          onChange: value => edit({ [field]: value }) }))),
      React.createElement('div', { className: 'dsh-super-code-tools-feedback' },
        pending > 0 && React.createElement(Callout, {}, text(t, 'tools.pending', { count: pending })),
        ...sessions.filter(session => session.reason).map(session => React.createElement(Callout, { key: session.sessionId },
          React.createElement('code', null, session.sessionId), ' ', t(`tools.reason.${session.reason}`))),
        failed.length > 0 && React.createElement(Callout, { tone: 'error' }, text(t, 'tools.failed', { count: failed.length }),
          ...failed.map(session => React.createElement('p', { key: session.sessionId }, React.createElement('code', null, session.sessionId), ' ', session.error))),
        (saveState !== 'idle' || !builtin) && React.createElement(SaveIndicator, { state: saveState, t }),
        !snapshot.writable && React.createElement(Callout, {}, t('tools.readonly')),
        readError && !error && !editing.error && React.createElement(Callout, { tone: 'error' }, t(readError)),
        (error || editing.error) && React.createElement(Callout, { tone: 'error',
          action: React.createElement(ActionButton, { disabled: busy, onClick: error === 'connection' || editing.error === 'conflict'
            ? () => setConfirmation('reload') : () => editor.retry() }, t(error === 'connection' || editing.error === 'conflict' ? 'budget.reload' : 'save.retry')) },
        t(`tools.error.${error || editing.error}`)))),
    ...[...groups].map(([group, tools]) => React.createElement(SettingsSection, { key: group, id: `super-code-tools-${group}`, title: t(`tools.group.${group}`) },
      ...tools.map(tool => React.createElement(SettingRow, {
        key: tool.name, id: `super-code-tool-${tool.name}`, label: tool.name,
        hint: React.createElement(React.Fragment, null,
          React.createElement('span', { className: 'dsh-super-code-tool-summary' }, toolSummary(tool, t)),
          (tool.reason === 'not-loaded' || !tool.available) && React.createElement('span', { className: 'dsh-super-code-tool-availability' },
            tool.reason === 'not-loaded' ? t('tools.notLoaded')
              : [t('tools.unavailable'), tool.reason].filter(Boolean).join(' '))),
      }, React.createElement(ConnectionSwitch, { id: `super-code-tool-${tool.name}`, checked: toolEnabled(profile, tool), disabled: !editable,
        onChange: checked => edit(group === 'external'
          ? { disabledExternalTools: checked ? (profile.disabledExternalTools ?? []).filter(name => name !== tool.name) : [...profile.disabledExternalTools ?? [], tool.name] }
          : { tools: checked ? [...profile.tools, tool.name] : profile.tools.filter(name => name !== tool.name) }) }))))),
    active && confirmation && React.createElement('dialog', { ref: dialog, role: 'alertdialog', className: 'dsh-super-code-confirm',
      'aria-labelledby': 'super-code-tools-confirm-title', 'aria-describedby': 'super-code-tools-confirm-hint',
      onCancel: event => { event.preventDefault(); event.stopPropagation(); setConfirmation('') } },
      React.createElement('h3', { id: 'super-code-tools-confirm-title' }, t(confirmation === 'reload' ? 'budget.reload' : 'tools.delete')),
      React.createElement('p', { id: 'super-code-tools-confirm-hint' }, t(confirmation === 'reload' ? 'tools.reloadConfirm' : confirmation === configuration.activeId ? 'tools.deleteActive' : 'tools.deleteConfirm')),
      confirmation !== 'reload' && React.createElement('p', null, profiles.find(value => value.id === confirmation)?.name),
      React.createElement('div', { className: 'dsh-super-code-confirm-actions' },
        React.createElement(ActionButton, { type: 'button', 'data-tools-cancel': true, onClick: () => setConfirmation('') }, t('tools.cancel')),
        React.createElement(ActionButton, { type: 'button', disabled: busy || (confirmation !== 'reload' && !snapshot.writable), onClick: () => {
          if (confirmation === 'reload') void reload()
          else { change({ type: 'delete', id: confirmation }); setSelected('') }
          setConfirmation('')
        } }, t(confirmation === 'reload' ? 'budget.reload' : 'tools.delete')))))
}

export { ToolSettings, createToolAutosave, toolConfiguration }
