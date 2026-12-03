import { executorPolicy } from '../../core/tool-policy.js'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { hostModule } from './host-modules.js'
import { toolRuntime, installToolPresentation } from '../tool-access.js'
import { projectToolSchemas } from '../tool-providers.js'
import { usesEnhancedTurn } from '../preset-strength.js'
import { toolUsageExamples } from '../tool-usage.js'
import { toolExecution, visible, remoteTools, remoteUnsupported } from './tool-facts.js'

// rc.3 将执行器从工具注册表中拆出；旧版仍使用 presentAs。
interface Batch { readonly agent?: Agent }
interface HostExecutor {
  readonly sections?: readonly {
    readonly name: string
    readonly order: number
    readonly interpolate?: boolean
    readonly text: string | ((tools: readonly ToolDefinition[]) => string)
  }[]
  describe(tools: readonly ToolDefinition[]): { schemas: readonly ToolSchema[]; knownNames?: readonly string[] }
  execute(input: Batch): Promise<unknown>
}
export interface ExecutorTools { setExecutor(executor: HostExecutor): () => void }

export async function applyExecutors(ctx: Context, tools: ExecutorTools): Promise<void> {
  const nativeModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-executor-native')
  const { NativeToolExecutor } = nativeModule as unknown as { NativeToolExecutor: new(ctx: Context) => HostExecutor }
  const native = new NativeToolExecutor(ctx)
  let ptc = native
  let ptcAvailable = false
  try {
    const ptcModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-executor-ptc')
    const { PtcExecutor } = ptcModule as unknown as { PtcExecutor: new(ctx: Context) => HostExecutor }
    ptc = new PtcExecutor(ctx)
    ptcAvailable = true
  } catch (error) { ctx.logger.warn('PTC is unavailable; using the native tool executor.', error) }
  const requested = new WeakMap<Agent, 'native' | 'ptc'>()
  const scope = scopeOf(ctx)
  const currentAgent = (): Agent | undefined => {
    const agent = ctx.agents.currentInitiator?.()
    return agent && scopeChainOf(agent).includes(scope!) ? agent : undefined
  }
  const useNative = (agent?: Agent): boolean => {
    const mode = agent ? toolExecution(ctx, agent, requested.get(agent) ?? 'ptc') : { execution: 'ptc' as const }
    const decision = executorPolicy(mode, ptcAvailable, false)
    return decision.status === 'selected' && decision.mode === 'native'
  }
  // 空白会话可以切到其他预设。执行器留在预设作用域，由宿主按会话当前归属选择。
  tools.setExecutor({
    sections: ptc.sections?.map(section => ({ ...section, text: definitions => {
      const agent = currentAgent()
      if (useNative(agent) || remoteTools(definitions)) return ''
      const selected = projectToolSchemas(ctx, visible(ctx, definitions, agent), agent)
      const text = typeof section.text === 'function' ? section.text(selected) : section.text
      const language = (ctx.get('codeRuntime') as { language?: string } | undefined)?.language ?? 'typescript'
      return text + (section.name === 'tools:sdk' ? toolUsageExamples(selected.map(tool => ({ ...tool, output: tool.output.schema })), language) : '')
    } })),
    describe: definitions => {
      const agent = currentAgent()
      const filtered = projectToolSchemas(ctx, visible(ctx, definitions, agent), agent)
      const remote = remoteTools(definitions)
      const provider = remote || useNative(agent) ? native : ptc
      return { ...provider.describe(remote ? filtered.filter(tool => !remoteUnsupported(tool.name)) : filtered),
        knownNames: definitions.map(tool => tool.name) }
    },
    execute: input => (useNative(input.agent) ? native : ptc).execute(input),
  })
  installToolPresentation(ctx, (agent, mode) => {
    if (executorPolicy(toolExecution(ctx, agent, mode), ptcAvailable, true).status === 'unsupported')
      throw new Error('The selected PTC executor is unavailable')
    requested.set(agent, mode)
  })
}

