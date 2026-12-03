import React, { useState, useRef, useEffect } from '../../builtin/ui/react.js'
import { ActionButton } from '../../builtin/ui/controls.js'
import { DirectoryBrowser } from '../../builtin/settings/connection.js'

function DirectoryRecovery({ sessionId, useSessions, api, directoryApi, subscribeReset, openSession, t }) {
  const revision = useSessions(state => state.byId[sessionId])
  const [opening, setOpening] = useState(null)
  const refresh = useRef(null)
  const info = opening?.sessionId === sessionId && opening?.api === api ? opening : null
  useEffect(() => {
    const lifetime = new AbortController(), { signal } = lifetime
    let running, queued = false
    const check = () => {
      if (running) { queued = true; return running }
      running = (async () => {
        do {
          queued = false
          try {
            const result = await api.directory(sessionId, signal)
            if (signal.aborted) return
            if (result.ok) {
              const next = result.value
              setOpening(previous => next.state === 'missing' ? {
                sessionId, api, directory: next, open: previous?.sessionId === sessionId && previous?.api === api && previous.directory.cwd === next.cwd ? previous.open : true,
              } : null)
            }
          } catch { /* A failed read cannot establish whether the directory exists. */ }
        } while (queued && !signal.aborted)
      })().finally(() => { running = null })
      return running
    }
    refresh.current = check
    void check(); window.addEventListener('focus', check)
    const unsubscribe = subscribeReset?.(check)
    return () => { lifetime.abort(); refresh.current = null; window.removeEventListener('focus', check); unsubscribe?.() }
  }, [sessionId, api, subscribeReset])
  useEffect(() => { const timer = setTimeout(() => { void refresh.current?.() }, 500); return () => clearTimeout(timer) }, [revision, sessionId, api])
  if (!info) return null
  const setOpen = open => setOpening(previous => previous?.sessionId === sessionId && previous?.api === api ? { ...previous, open } : previous)
  return React.createElement('div', { className: 'dsh-super-code-directory-recovery' },
    React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-view-button', title: t('directory.switch'), onClick: () => setOpen(true) }, t('directory.switch')),
    info.open && React.createElement(RecoveryDialog, { key: `${sessionId}:${info.directory.cwd}`, info: info.directory, sessionId, api, directoryApi, openSession, refresh, close: () => setOpen(false), t }))
}

function RecoveryDialog({ info, sessionId, api, directoryApi, openSession, refresh, close, t }) {
  const [choices, setChoices] = useState(null), [attempt, retry] = useState(0), [readFailed, setReadFailed] = useState(false)
  const [selected, setSelected] = useState(''), [busy, setBusy] = useState(false), [browser, setBrowser] = useState(false), [error, setError] = useState('')
  const dialog = useRef(null), lifetime = useRef(null)
  useEffect(() => {
    const element = dialog.current, controller = new AbortController(); lifetime.current = controller
    element.showModal()
    return () => { controller.abort(); if (element.open) element.close() }
  }, [])
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller
    setChoices(null); setSelected(''); setReadFailed(false)
    void directoryApi.directories(signal).then(result => {
      if (signal.aborted) return
      if (result.ok) setChoices(result.value)
      else setReadFailed(true)
    }).catch(() => { if (!signal.aborted) setReadFailed(true) })
    return () => controller.abort()
  }, [directoryApi, attempt])
  const choose = async () => {
    if (choices.picker === 'browse') { setBrowser(true); return }
    const { signal } = lifetime.current
    setBusy(true); setError('')
    try {
      const result = await directoryApi.pickDirectory(signal)
      if (signal.aborted) return
      if (!result.ok) throw new Error()
      if (result.value.kind === 'selected') setSelected(result.value.path)
    } catch { if (!signal.aborted) setError(t('directory.failed')) } finally { if (!signal.aborted) setBusy(false) }
  }
  const recover = async () => {
    const { signal } = lifetime.current
    setBusy(true); setError('')
    try {
      const result = await api.recoverDirectory(sessionId, JSON.stringify({ path: selected, sequence: info.sequence }), signal)
      if (signal.aborted) return
      if (!result.ok) throw new Error(result.error?.message || '')
      await openSession(result.value.sessionId)
      if (!signal.aborted) close()
    } catch (failure) {
      if (signal.aborted) return
      const code = /WORKBENCH_DIRECTORY_[A-Z_]+/.exec(failure.message)?.[0]
      setError(code ? t(`directory.${code}`) : t('directory.failed')); await refresh.current?.()
    } finally { if (!signal.aborted) setBusy(false) }
  }
  return React.createElement(React.Fragment, null,
    React.createElement('dialog', { ref: dialog, className: 'dsh-super-code-confirm', 'aria-labelledby': `super-code-directory-recovery-${sessionId}`,
      onCancel: event => { event.preventDefault(); if (!busy) close() }, onKeyDown: event => event.stopPropagation() },
      React.createElement('h3', { id: `super-code-directory-recovery-${sessionId}` }, t('directory.title')),
      React.createElement('p', null, t('directory.explain')), React.createElement('code', { className: 'dsh-super-code-directory-path' }, info.cwd),
      React.createElement('div', { className: 'dsh-super-code-directory-options' },
        (choices?.items || []).filter(item => item.available).map(item => React.createElement('label', { key: item.path },
          React.createElement('input', { type: 'radio', name: `directory-${sessionId}`, value: item.path, checked: selected === item.path, disabled: busy, onChange: () => setSelected(item.path) }),
          React.createElement('span', null, item.title || item.path))),
        selected && !choices?.items.some(item => item.path === selected) && React.createElement('code', null, selected)),
      !choices && (readFailed
        ? React.createElement('div', null, React.createElement('p', { role: 'alert' }, t('directory.choicesFailed')),
          React.createElement(ActionButton, { type: 'button', onClick: () => retry(value => value + 1) }, t('directory.retryChoices')))
        : React.createElement('p', { role: 'status' }, t('directory.loadingChoices'))),
      React.createElement(ActionButton, { type: 'button', disabled: busy || !choices || choices.picker === 'unavailable', onClick: () => { void choose() } }, t('directory.choose')),
      error && React.createElement('p', { role: 'alert' }, error),
      React.createElement('div', { className: 'dsh-super-code-confirm-actions' },
        React.createElement(ActionButton, { type: 'button', disabled: busy, onClick: close }, t('preset.cancel')),
        React.createElement(ActionButton, { type: 'button', disabled: busy || !choices || !selected, className: 'dsh-super-code-primary-button', onClick: () => { void recover() } }, t('directory.continue')))),
    browser && React.createElement(DirectoryBrowser, { api: directoryApi, t, onClose: () => setBrowser(false), onSelect: path => { setSelected(path); setBrowser(false) } }))
}

export { DirectoryRecovery }
