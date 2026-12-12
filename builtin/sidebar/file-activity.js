// File facts are normalized by the host. Old journals may have relative paths or no root.
// Only skip a refresh when the file can be located outside the selected project.
function projectFiles(cwd) {
  const root = cwd?.replaceAll('\\', '/')
  const unfiltered = files => files?.at(-1)
  if (!root || /\/\.{1,2}(?:\/|$)/.test(root)) return unfiltered
  const windows = /^[a-z]:\/|^\/\/[^/]+\/[^/]+/i.test(root)
  if (!windows && !root.startsWith('/')) return unfiltered
  const directory = windows ? root.toLowerCase() : root
  const prefix = directory.endsWith('/') ? directory : directory + '/'
  const matches = ({ path }) => {
    if (windows) {
      const file = path.replaceAll('\\', '/').toLowerCase()
      return !/^[a-z]:\/|^\/\//.test(file) || file.startsWith(prefix)
    }
    return !path.startsWith('/') || path.startsWith(prefix)
  }
  // Each projection update replaces its file array. Unchanged sessions need no repeat scan.
  const latest = new WeakMap()
  return files => {
    if (!files?.length) return
    if (!latest.has(files)) latest.set(files, files.findLast(matches))
    return latest.get(files)
  }
}

export function createFileActivitySelector(sessionId) {
  let previous, latestProjectFile
  return state => {
    const id = sessionId || state.current, root = state.byId?.[id]?.cwd
    const { byId, subagentsByParent, projectionsBySession } = state
    // React can read the same session maps repeatedly before the host publishes a new snapshot.
    if (previous && previous.id === id && previous.root === root && previous.byId === byId
      && previous.subagentsByParent === subagentsByParent && previous.projectionsBySession === projectionsBySession) return previous.revision
    if (!previous || root !== previous.root) latestProjectFile = projectFiles(root)
    const revision = fileActivityRevision(state, id, latestProjectFile)
    previous = { id, root, byId, subagentsByParent, projectionsBySession, revision }
    return revision
  }
}

// File facts are appended in completion order, including repeat edits to the same path.
function fileActivityRevision(state, sessionId, latestProjectFile) {
  const pending = [sessionId], visited = new Set(), revision = [state.byId?.[sessionId]?.cwd]
  while (pending.length) {
    const id = pending.pop()
    if (!id || visited.has(id)) continue
    visited.add(id)
    const node = state.byId?.[id]
    const values = state.projectionsBySession?.[id]?.values ?? node?.projectionValues
    const facts = values?.superCodeFeedback, latest = facts?.files?.at(-1)
    const shell = facts?.activities?.findLast(activity => (activity.tool === 'bash' || activity.tool === 'pwsh') && activity.status !== 'running')
    revision.push([id, node?.running, facts?.phase, facts?.files?.length, latest?.seq, latest?.path, shell?.seq, shell?.status])
    for (const child of state.subagentsByParent?.[id]?.entries ?? values?.subagentCatalog ?? []) {
      revision.push([child.id, child.activity]); pending.push(child.id)
    }
  }
  // The Git panel also lists changes made by other conversations in the project.
  const sessions = state.subagentsByParent ? state.byId : state.projectionsBySession
  for (const [id, session] of Object.entries(sessions ?? {})) {
    if (visited.has(id)) continue
    const latest = latestProjectFile((session.values ?? session.projectionValues)?.superCodeFeedback?.files)
    if (latest) revision.push([id, latest.seq, latest.path])
  }
  return JSON.stringify(revision)
}
