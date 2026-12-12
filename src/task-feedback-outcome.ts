/** Only these tools have a shell outcome distinct from the success of the tool call. */
export function isShellTool(name: string): boolean {
  return name === 'bash' || name === 'pwsh' || name === 'remote_bash'
}

export interface ToolCompletion {
  callId: string
  turn?: number
  step?: number
  isError: boolean
  errorCode?: unknown
  meta: Record<string, unknown>
  output?: unknown
}

export type ToolOutcome =
  | { status: 'failed' | 'interrupted' | 'returned' }
  | { status: 'succeeded'; exitCode?: 0 }
  | { status: 'nonzero'; exitCode: number }

function exitStatus(exitCode: number): ToolOutcome {
  return exitCode === 0 ? { status: 'succeeded', exitCode } : { status: 'nonzero', exitCode }
}

/** Standard bash/pwsh append a marker after a body, even for an empty command result. */
function standardShellStatus(output: unknown): ToolOutcome {
  if (typeof output !== 'string') return { status: 'returned' }
  const tail = output.slice(-128)
  // A timed-out command can trap termination and exit normally, or append a second marker.
  if (/\n\[timed out after \d+ms\](?:\r?\n\[exit code: \d+\])?$/.test(tail)
    || /\n\[killed by signal: [A-Z0-9]+\]$/.test(tail)) return { status: 'interrupted' }
  const code = Number(/\n\[exit code: (\d+)\]$/.exec(tail)?.[1])
  return Number.isSafeInteger(code) ? exitStatus(code) : { status: 'returned' }
}

export function isToolCancellation(code: unknown): boolean {
  return code === 'ABORTED' || code === 'ABORTED_BEFORE_DISPATCH'
}

export function toolOutcome(tool: string, { isError, errorCode, meta, output }: ToolCompletion): ToolOutcome {
  if (isError && isToolCancellation(errorCode)) return { status: 'interrupted' }
  if (isError) return { status: 'failed' }
  if (!isShellTool(tool)) return { status: 'succeeded' }
  if (meta.aborted === true || meta.cancelled === true || meta.stopped === true || meta.timedOut === true
    || typeof meta.signal === 'string' && meta.signal.trim()) return { status: 'interrupted' }
  if (typeof meta.exitCode === 'number' && Number.isSafeInteger(meta.exitCode)) return exitStatus(meta.exitCode)
  if (tool === 'remote_bash' || meta.kind === 'background') return { status: 'returned' }
  return standardShellStatus(output)
}
