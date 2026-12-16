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

/** Recognize a single check without retaining its command, arguments or output. */
export function checkKind(command: unknown): 'tests' | 'types' | 'lint' | 'build' | undefined {
  if (typeof command !== 'string' || command.length > 4096 || /[;&|<>\r\n`$]/.test(command)) return
  const value = command.trim()
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test(?::[\w-]+)?|(?:python3? -m )?pytest|python3? -m unittest|(?:npx |pnpm exec )?(?:jest|vitest)|node --test|(?:cargo|go|dotnet) test)(?:\s|$)/.test(value)) return 'tests'
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?typecheck|(?:npx |pnpm exec )?tsc --noEmit)(?:\s|$)/.test(value)) return 'types'
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?lint|(?:npx |pnpm exec )?eslint|ruff check)(?:\s|$)/.test(value)) return 'lint'
  if (/^(?:(?:npm|pnpm|yarn|bun) run build|(?:cargo|go|dotnet) build)(?:\s|$)/.test(value)) return 'build'
}

/** Report only counts in a recognized runner footer. The command outcome remains independent. */
export function testCounts(output: unknown): { passed: number; failed: number } | undefined {
  if (typeof output !== 'string') return
  const tail = output.slice(-2048).replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').trimEnd()
    .replace(/\n\[exit code: \d+\]$/, '').trimEnd()
  const node = /(?:^|\n)[ℹ#] pass (\d{1,8})\n[ℹ#] fail (\d{1,8})(?:\n[ℹ#] (?:cancelled|skipped|todo|duration_ms|duration) [^\n]+)*$/u.exec(tail)
  if (node) return { passed: Number(node[1]), failed: Number(node[2]) }
  const footer = tail.slice(tail.lastIndexOf('\n') + 1)
  const totals = /^=* *(.+?) in \d+(?:\.\d+)?s(?: \([\d:]+\))? *=*$/.exec(footer)?.[1]
  if (!totals) return
  const counts = { passed: 0, failed: 0 }
  for (const field of totals.split(', ')) {
    const match = /^(\d{1,8}) (failed|passed|skipped|deselected|warnings?|xfailed|xpassed|errors?)$/.exec(field)
    if (!match) return
    if (match[2] === 'passed') counts.passed += Number(match[1])
    if (['failed', 'error', 'errors'].includes(match[2] ?? '')) counts.failed += Number(match[1])
  }
  return counts
}
