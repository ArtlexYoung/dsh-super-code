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
export function checkKind(command: unknown): 'tests' | 'types' | 'lint' | 'build' | 'combined' | undefined {
  if (typeof command !== 'string' || command.length > 4096 || /[;&|<>\r\n`$]/.test(command)) return
  const value = command.trim()
  if (/^(?:npm|pnpm|yarn|bun) run check(?::(?:fast|package|browser))?(?:\s|$)/.test(value)) return 'combined'
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test(?::[\w-]+)?|(?:python3? -m )?pytest|python3? -m unittest|(?:npx |pnpm exec )?(?:jest|vitest)|node --test|(?:cargo|go|dotnet) test)(?:\s|$)/.test(value)) return 'tests'
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?typecheck|(?:npx |pnpm exec )?tsc --noEmit)(?:\s|$)/.test(value)) return 'types'
  if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?lint|(?:npx |pnpm exec )?eslint|ruff check)(?:\s|$)/.test(value)) return 'lint'
  if (/^(?:(?:npm|pnpm|yarn|bun) run build|(?:cargo|go|dotnet) build)(?:\s|$)/.test(value)) return 'build'
}

interface Counts { passed: number; failed: number }

function runnerTotals(summary: string, separator: string): Counts | undefined {
  const parts = summary.split(separator)
  const total = /^(\d{1,8}) total$/.exec(parts.pop() ?? '')
  if (!total || !parts.length) return
  let sum = 0
  const values = new Map<string, number>()
  for (const part of parts) {
    const match = /^(\d{1,8}) (passed|failed|skipped|todo)$/.exec(part)
    if (!match || values.has(match[2]!)) return
    values.set(match[2]!, Number(match[1]))
    sum += Number(match[1])
  }
  if (sum !== Number(total[1])) return
  return { passed: values.get('passed') ?? 0, failed: values.get('failed') ?? 0 }
}

function suiteCounts(tail: string): Counts | undefined {
  // File and suite totals are different from test totals. Require the complete footer.
  const jest = /(?:^|\n)Test Suites:[^\n]+\nTests:[ \t]*([^\n]+)\nSnapshots:[^\n]*\nTime:[^\n]+(?:\nRan all test suites[^\n]*\.)?$/.exec(tail)
  if (jest) return runnerTotals(jest[1]!, ', ')
  const vitest = /(?:^|\n)[ \t]*Test Files[ \t]+[^\n]+\n[ \t]*Tests[ \t]+([^\n]+?) \((\d{1,8})\)\n(?:[ \t]*Start at[^\n]*\n)?[ \t]*Duration[ \t]+[^\n]+$/.exec(tail)
  if (vitest) return runnerTotals(vitest[1] + ' | ' + vitest[2] + ' total', ' | ')
}

/** Report only counts in a recognized runner footer. The command outcome remains independent. */
export function testCounts(output: unknown): { passed: number; failed: number } | undefined {
  if (typeof output !== 'string') return
  const tail = output.slice(-2048).replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').trimEnd()
    .replace(/\n\[exit code: \d+\]$/, '').trimEnd()
  const node = /(?:^|\n)[ℹ#] pass (\d{1,8})\n[ℹ#] fail (\d{1,8})(?:\n[ℹ#] (?:cancelled|skipped|todo|duration_ms|duration) [^\n]+)*$/u.exec(tail)
  if (node) return { passed: Number(node[1]), failed: Number(node[2]) }
  if (tail.includes('Test Suites:') || tail.includes('Test Files')) {
    const suites = suiteCounts(tail)
    if (suites) return suites
  }
  // Cargo reports each binary separately. A final doc-test result is not a project total.
  if (output.length <= 2048 && tail.indexOf('test result:') === tail.lastIndexOf('test result:')) {
    const cargo = /(?:^|\n)test result: (?:ok|FAILED)\. (\d{1,8}) passed; (\d{1,8}) failed; \d+ ignored; \d+ measured; \d+ filtered out; finished in \d+(?:\.\d+)?s$/.exec(tail)
    if (cargo) return { passed: Number(cargo[1]), failed: Number(cargo[2]) }
  }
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
