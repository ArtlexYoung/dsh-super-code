import React, { useEffect, useLayoutEffect, useRef } from '../ui/react.js'
import { text } from '../ui/locale.js'
import { ActionButton, Glyph } from '../ui/controls.js'
function WorkspaceSectionToggle({ section, expanded, onToggle, children, t }) {
  const label = text(t, section === 'tasks' ? 'feedback.title' : section === 'tree' ? 'tree.title' : 'memory.title')
  return React.createElement(ActionButton, { type: 'button', className: 'dsh-super-code-section-toggle',
    'data-workspace-section': section, 'aria-label': label, 'aria-expanded': expanded, onClick: onToggle },
    React.createElement(Glyph, { type: 'chevron' }),
    React.createElement(Glyph, { type: section === 'tasks' ? 'context' : section === 'tree' ? 'branch' : 'memory' }),
    React.createElement('strong', null, label), children)
}

function AgentCatalogWatch({ id, watchCatalog }) {
  useEffect(() => {
    watchCatalog(id, true)
    return () => watchCatalog(id, false)
  }, [id, watchCatalog])
  return null
}

export { WorkspaceSectionToggle, AgentCatalogWatch }

// Retain only the last rendered snapshot while a mounted sidebar tab is hidden.
export function useVisibleSessions(useSessions, useSessionStatus, sessionId, visible) {
  const previous = useRef(null)
  const paused = !visible && previous.current?.sessionId === sessionId ? previous.current : null
  const catalog = useSessions(state => paused ? paused.catalog : state)
  const statuses = useSessionStatus ? useSessionStatus(state => paused ? paused.statuses : state) : undefined
  useLayoutEffect(() => { previous.current = { sessionId, catalog, statuses } }, [sessionId, catalog, statuses])
  return { catalog, statuses }
}
