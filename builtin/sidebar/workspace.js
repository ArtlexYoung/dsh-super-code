import { ActionButton, Glyph } from '../ui/controls.js'
import { featureView } from '../ui/boundary.js'
import { useAmbientMotion } from '../ui/motion.js'
import { text } from '../ui/locale.js'
import React, { useMemo, useState, useRef, useLayoutEffect, useSyncExternalStore } from '../ui/react.js'
import { MemoryLibrary, memoryLibraryTarget } from './memory.js'
import { createFileActivitySelector } from './file-activity.js'
import { TaskFeedback } from './feedback.js'
import { AgentTree } from './agents.js'

const sections = ['tasks', 'tree', 'memory']
const noSubscription = () => () => {}
const noPreference = () => undefined

/** Horizontal navigation switches one inline pane; tab state retains drafts. */
function SuperCodeWorkspace(props) {
  const workbench = useSyncExternalStore(props.workbenchState.subscribe, props.workbenchState.snapshot, props.workbenchState.snapshot)
  const preference = useSyncExternalStore(workbench?.preference?.subscribe ?? noSubscription, workbench?.preference?.snapshot ?? noPreference)
  const { tab } = props.useTabInfo()
  const address = typeof tab.navigation?.params?.memory === 'string' ? tab.navigation.params.memory : tab.contentId
  const navigationKey = `${address}/${tab.navigation?.revision || 0}`
  const memoryTarget = memoryLibraryTarget(address, '')
  const memoryCount = props.useSessions(state => {
    const values = state.projectionsBySession?.[props.sessionId]?.values ?? state.byId?.[props.sessionId]?.projectionValues
    if (!Number.isSafeInteger(values?.superCodeFeedback?.progress?.seq)) return 0
    return values.superCodeMemoryUsage?.context?.rows?.length ?? 0
  })
  const saved = useMemo(() => {
    const value = props.workspaceStates.get(tab.signal) || { active: 'tasks' }
    if (!sections.includes(value.active)) value.active = 'tasks'
    if (value.navigationKey !== navigationKey) {
      value.navigationKey = navigationKey
      if (memoryTarget.id) value.active = 'memory'
    }
    props.workspaceStates.set(tab.signal, value)
    return value
  }, [props.workspaceStates, tab.signal])
  const [active, setActive] = useState(saved.active)
  const [taskShare, setTaskShare] = useState(saved.taskShare ?? .65)
  const [fileChanges, setFileChanges] = useState(saved.fileChanges)
  const canCompare = Boolean(workbench && props.workbenchRemote && props.sessionId)
  const showChanges = active === 'tasks' && canCompare
  const expanded = showChanges && fileChanges?.sessionId === props.sessionId && fileChanges.expanded
  const [comparison, setComparison] = useState(null)
  const openComparison = path => {
    toggle('tasks')
    saved.fileChanges = { sessionId: props.sessionId, expanded: true }
    setFileChanges(saved.fileChanges)
    setComparison({ path, sessionId: props.sessionId })
  }
  const toggleChanges = () => {
    saved.fileChanges = { sessionId: props.sessionId, expanded: !expanded }
    setFileChanges(saved.fileChanges)
  }
  const resize = value => {
    saved.taskShare = Math.max(.2, Math.min(.8, value))
    setTaskShare(saved.taskShare)
  }
  const dividerDrag = useRef(null)
  const surface = useRef(null), layout = useRef(null), focusSection = useRef('')
  useAmbientMotion(surface, tab.visible)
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
  return React.createElement('section', { ref: surface, className: 'dsh-super-code-workspace', 'aria-label': text(props.t, 'workspace.title') },
    React.createElement('div', { className: 'dsh-super-code-workspace-aurora', 'aria-hidden': true }),
    React.createElement('div', { ref: layout, className: 'dsh-super-code-workspace-layout', 'data-active-section': active, 'data-changes-expanded': expanded || undefined, style: { '--sc-task-share': taskShare } },
      React.createElement('nav', { className: 'dsh-super-code-workspace-navigation', 'aria-label': text(props.t, 'workspace.title') },
        ...sections.map(section => React.createElement(ActionButton, { key: section, type: 'button',
          'data-workspace-section': section, 'aria-pressed': active === section, tabIndex: active === section ? 0 : -1, onClick: () => toggle(section),
          onKeyDown: event => {
            if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing) return
            const index = sections.indexOf(section)
            const next = { ArrowLeft: (index + sections.length - 1) % sections.length, ArrowRight: (index + 1) % sections.length, Home: 0, End: sections.length - 1 }[event.key]
            if (next === undefined) return
            event.preventDefault(); event.stopPropagation(); toggle(sections[next])
          } },
          React.createElement(Glyph, { type: section === 'tasks' ? 'context' : section === 'tree' ? 'branch' : 'memory' }),
          React.createElement('span', null, text(props.t, section === 'tasks' ? 'feedback.title' : section === 'tree' ? 'workspace.execution' : 'memory.title')),
          section === 'memory' && memoryCount > 0 && React.createElement('small', {
            title: text(props.t, 'memory.loadedCount', { count: memoryCount }),
            'aria-label': text(props.t, 'memory.loadedCount', { count: memoryCount }),
          }, memoryCount)))),
      React.createElement('div', { className: 'dsh-super-code-workspace-content' }, featureView(active === 'tasks' ? TaskFeedback : active === 'tree' ? AgentTree : MemoryLibrary, {
        ...props, key: active, openComparison: canCompare ? openComparison : undefined,
        openSource: preference?.enabled === false ? undefined : workbench?.ui?.openSource, reviewFiles: workbench?.ui?.reviewFiles, reviewBuffers: workbench?.ui?.reviewBuffers,
      })),
      expanded && React.createElement('div', { className: 'dsh-super-code-feedback-divider', role: 'separator', tabIndex: 0, 'aria-orientation': 'horizontal',
        'aria-label': text(props.t, 'feedback.resize'), 'aria-valuemin': 20, 'aria-valuemax': 80, 'aria-valuenow': Math.round(taskShare * 100),
        onPointerDown: event => {
          if (event.button !== 0) return
          const height = layout.current.querySelector('.dsh-super-code-workspace-content').clientHeight + layout.current.querySelector('.sc-wb-changes').clientHeight
          dividerDrag.current = { y: event.clientY, share: taskShare, height }
          event.currentTarget.setPointerCapture(event.pointerId)
        }, onPointerMove: event => {
          const start = dividerDrag.current
          if (start?.height > 0) resize(start.share + (event.clientY - start.y) / start.height)
        }, onLostPointerCapture: () => { dividerDrag.current = null }, onKeyDown: event => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          resize(event.key === 'Home' ? .2 : event.key === 'End' ? .8 : taskShare + (event.key === 'ArrowUp' ? -.05 : .05))
        } }),
      showChanges && featureView(WorkspaceFileChanges, { ...props, key: props.sessionId, visible: tab.visible !== false, expanded: Boolean(expanded), toggle: toggleChanges, workbenchUi: workbench.ui,
        compare: comparison?.sessionId === props.sessionId ? comparison : undefined, onCompared: () => setComparison(null) })))
}

function WorkspaceFileChanges({ useSessions, sessionId, workbenchUi, workbenchRemote, visible, expanded, toggle, compare, onCompared }) {
  const selectRevision = useMemo(() => visible ? createFileActivitySelector(sessionId) : () => null, [sessionId, visible])
  const revision = useSessions(selectRevision)
  return React.createElement(workbenchUi.Changes, { remote: workbenchRemote, sessionId, revision, visible, expanded, toggle, compare, onCompared })
}

export { SuperCodeWorkspace }
