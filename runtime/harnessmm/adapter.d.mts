import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

export function apply(ctx: Context, enabledForAgent: (agent: Agent | undefined) => boolean,
  enabledForSession: (sessionId: string | undefined) => boolean, options?: {
    schemas?: () => readonly ToolSchema[]
    register?: (tool: ToolDefinition) => () => void
  }): void
