// A host snapshot is immutable. A status update can arrive without any directory change.
const valuesBySnapshot = new WeakMap()
const parentIndexes = new WeakMap()
const summaryIndexes = new WeakMap()

function valuesOf(snapshot) {
  if (!snapshot) return
  if (!valuesBySnapshot.has(snapshot)) valuesBySnapshot.set(snapshot, snapshot.values)
  return valuesBySnapshot.get(snapshot)
}

// Older hosts sometimes expose a child's parent only in the parent's projection.
function parentsOf(snapshots) {
  let parents = parentIndexes.get(snapshots)
  if (parents) return parents
  parents = new Map()
  for (const [id, snapshot] of Object.entries(snapshots)) {
    for (const entry of valuesOf(snapshot)?.subagentCatalog || []) parents.set(entry.id, { id, entry })
  }
  parentIndexes.set(snapshots, parents)
  return parents
}

function childrenOf(summaries) {
  let children = summaryIndexes.get(summaries)
  if (children) return children
  children = new Map()
  for (const { id, parentId } of Object.values(summaries)) {
    if (!parentId) continue
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(id)
  }
  summaryIndexes.set(summaries, children)
  return children
}

export function projectedAgent(snapshots, id) {
  return snapshots && parentsOf(snapshots).get(id)?.entry
}

/** Normalize just the selected conversation, including siblings and missing summaries. */
export function agentSessionState(state, sessionId, statuses) {
  const current = sessionId || state.current
  const currentAddress = state.currentAddress?.childSessionId === current ? state.currentAddress : undefined
  if (state.subagentsByParent) return { ...state, current, currentAddress }
  const snapshots = state.projectionsBySession || {}, summaries = state.byId || {}
  const byId = Object.create(null), catalogs = Object.create(null)
  const parents = parentsOf(snapshots), children = childrenOf(summaries)
  const pending = [current], seen = new Set()
  while (pending.length) {
    const id = pending.pop()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const summary = summaries[id], snapshot = snapshots[id]
    const parent = parents.get(id)?.id || summary?.parentId || (id === current && currentAddress?.parentSessionId)
    if (parent) pending.push(parent)
    for (const child of children.get(id) || []) if (!parents.has(child)) pending.push(child)
    if (!snapshot) {
      if (summary) byId[id] = summary
      continue
    }
    const values = valuesOf(snapshot), entries = values.subagentCatalog
    byId[id] = { ...summary, id, projectionValues: values, running: statuses?.get(id)?.running ?? summary?.running }
    catalogs[id] = {
      state: snapshot.state === 'idle' ? entries === undefined ? 'loading' : 'ready' : snapshot.state,
      entries: (entries || []).map(entry => {
        pending.push(entry.id)
        const nested = valuesOf(snapshots[entry.id])?.subagentCatalog
        const running = statuses?.get(entry.id)?.running ?? summaries[entry.id]?.running
        return { ...entry, hasChildren: nested === undefined || nested.length > 0,
          kind: entry.mode === 'unknown' ? 'diagnostic' : 'child',
          ...(typeof running === 'boolean' ? { activity: running ? 'running' : 'inactive' } : {}) }
      }),
    }
  }
  return { ...state, current, currentAddress, byId, subagentsByParent: catalogs }
}
