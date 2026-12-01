import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'

export function apply(ctx: Context, enabledForAgent: (agent: Agent | undefined) => boolean,
  enabledForSession: (sessionId: string | undefined) => boolean): void
