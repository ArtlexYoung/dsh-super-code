export interface WorkspaceLocation {
  readonly path?: string
  readonly defaultEnvironmentId?: string
}

export interface WorkspaceDirectoryRegistry {
  readonly environments?: { mainDirectory(id: string): string }
}

/** DSH 0.4 stores the workspace directory on its default environment. */
export function workspaceDirectory(registry: WorkspaceDirectoryRegistry, workspace: WorkspaceLocation): string | undefined {
  if (workspace.path !== undefined) return workspace.path
  if (workspace.defaultEnvironmentId !== undefined) return registry.environments?.mainDirectory(workspace.defaultEnvironmentId)
  return undefined
}
