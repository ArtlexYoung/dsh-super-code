import { ActionButton, Glyph } from '../ui/controls.js'
import { featureView } from '../ui/boundary.js'
import { text } from '../ui/locale.js'
import React, { useMemo, useState, useRef, useLayoutEffect, useSyncExternalStore } from '../ui/react.js'
import { MemoryLibrary, memoryLibraryTarget } from './memory.js'
import { TaskFeedback } from './feedback.js'
import { AgentTree } from './agents.js'

/** Horizontal navigation switches one inline pane; tab state retains drafts. */
function SuperCodeWorkspace(props) {
  const workbench = useSyncExternalStore(props.workbenchState.subscribe, props.workbenchState.snapshot, props.workbenchState.snapshot)
  const { tab } = props.useTabInfo()
  const address = typeof tab.navigation?.params?.memory === 'string' ? tab.navigation.params.memory : tab.contentId
  const navigationKey = `${address}/${tab.navigation?.revision || 0}`
  const memoryTarget = memoryLibraryTarget(address, '')
  const saved = useMemo(() => {
    const value = props.workspaceStates.get(tab.signal) || { active: 'tasks' }
    if (!['tasks', 'tree', 'memory'].includes(value.active)) value.active = 'tasks'
    if (value.navigationKey !== navigationKey) {
      value.navigationKey = navigationKey
      if (memoryTarget.id) value.active = 'memory'
    }
    props.workspaceStates.set(tab.signal, value)
    return value
  }, [props.workspaceStates, tab.signal])
  const [active, setActive] = useState(saved.active)
  const layout = useRef(null), focusSection = useRef('')
  const toggle = section => {
    if (active === section) return
    saved.active = section; focusSection.current = section; setActive(section)
  }
  useLayoutEffect(() => {
    if (saved.navigationKey === navigationKey) return
    saved.navigationKey = navigationKey
    if (memoryTarget.id) { saved.active = 'memory'; setActive('memory') }
  }, [saved, navigationKey])
  useLayoutEffect(() => {
    if (!focusSection.current) return
    layout.current.querySelector(`[data-workspace-section="${focusSection.current}"]`)?.focus({ preventScroll: true })
    focusSection.current = ''
  }, [active])
  return React.createElement('section', { className: 'dsh-super-code-workspace', 'aria-label': text(props.t, 'workspace.title') },
    React.createElement('div', { ref: layout, className: 'dsh-super-code-workspace-layout', 'data-active-section': active },
      React.createElement('nav', { className: 'dsh-super-code-workspace-navigation', 'aria-label': text(props.t, 'workspace.title') },
        ...['tasks', 'tree', 'memory'].map(section => React.createElement(ActionButton, { key: section, type: 'button',
          'data-workspace-section': section, 'aria-pressed': active === section, onClick: () => toggle(section) },
          React.createElement(Glyph, { type: section === 'tasks' ? 'context' : section === 'tree' ? 'branch' : 'memory' }),
          React.createElement('span', null, text(props.t, section === 'tasks' ? 'feedback.title' : section === 'tree' ? 'workspace.execution' : 'memory.title'))))),
      React.createElement('div', { className: 'dsh-super-code-workspace-content' }, featureView(active === 'tasks' ? TaskFeedback : active === 'tree' ? AgentTree : MemoryLibrary, { ...props, key: active })),
      active === 'tasks' && workbench && props.workbenchRemote && featureView(WorkspaceFileChanges, { ...props, workbenchUi: workbench.ui })))
}

function WorkspaceFileChanges({ useSessions, sessionId, workbenchUi, workbenchRemote }) {
  const revision = useSessions(state => state)
  return React.createElement(workbenchUi.Changes, { remote: workbenchRemote, sessionId, revision })
}

export { SuperCodeWorkspace }
