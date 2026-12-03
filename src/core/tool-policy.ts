/** Facts captured at the host boundary for the current turn. Priority preserves existing behavior. */
export interface ToolTurnFacts {
  readonly requested: 'native' | 'ptc'
  readonly remote: boolean
  readonly windowsLongDirectory: boolean
  readonly enhanced: boolean
}
export interface ToolModeDecision {
  readonly execution: 'native' | 'ptc'
  readonly reason?: 'remote' | 'windows-path' | 'enhanced'
}
export function toolModePolicy(facts: ToolTurnFacts): ToolModeDecision {
  if (facts.remote) return { execution: 'native', reason: 'remote' }
  if (facts.windowsLongDirectory) return { execution: 'native', reason: 'windows-path' }
  if (facts.enhanced) return { execution: 'native', reason: 'enhanced' }
  return { execution: facts.requested }
}

export type ExecutorDecision = { readonly status: 'selected'; readonly mode: 'native' | 'ptc' }
  | { readonly status: 'unsupported'; readonly reason: 'ptc-unavailable' }

/** A default preference can fall back; an explicit selection must remain observable. */
export function executorPolicy(mode: ToolModeDecision, ptcAvailable: boolean, explicit: boolean): ExecutorDecision {
  if (mode.execution === 'native' || ptcAvailable) return { status: 'selected', mode: mode.execution }
  if (explicit) return { status: 'unsupported', reason: 'ptc-unavailable' }
  return { status: 'selected', mode: 'native' }
}
