import { providerContext } from './adapters/tool-provider-context.js'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import { apply as applyShell } from './windows-shell.js'
import { hostModule } from './adapters/host-modules.js'
import { registerManagedTool, registeredTool, registeredToolSchemas } from './tool-access.js'
import type { ToolRuntime } from './tool-access.js'
import { isManagedTool, toolGroups } from './tool-profiles.js'
import type { ToolProfile } from './tool-profiles.js'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'

export interface ToolAvailability { readonly name: string; readonly group: string; readonly available: boolean; readonly reason?: string; readonly description?: string }

const shellDefinitions = new WeakMap<ToolDefinition, (agent?: Agent) => ToolDefinition | undefined>()

/** 声明和 SDK 使用当前会话的原装参数，与执行时的严格校验保持一致。 */
export function projectToolSchemas<T extends ToolSchema>(ctx: Context, tools: readonly T[], agent?: Agent): T[] {
  return tools.flatMap(tool => {
    const registered = registeredTool(ctx, tool.name, agent ?? scopeOf(ctx))
    const select = registered && shellDefinitions.get(registered)
    // DSH 按对象身份核对每步声明。保留宿主的可执行定义和动态参数，旧版纯 schema 仍需补齐 output。
    if (!select && 'execute' in tool) return [tool]
    const selected = select ? select(agent) : registered
    if (!selected) return select ? [] : [tool]
    return [{ ...tool, description: selected.description, parameters: selected.parameters,
      output: 'execute' in tool ? selected.output : selected.output.schema }]
  })
}

function shellDefinition(variants: Map<string, ToolDefinition>, runtime: ToolRuntime): ToolDefinition {
  const first = variants.values().next().value!
  const selected = (agent?: Agent): ToolDefinition => {
    const definition = variants.get(runtime.profile(agent).shell)
    if (!definition) throw new Error('The selected host shell is unavailable')
    return definition
  }
  const schemas = () => [...new Map([...variants.values()].map(def => [JSON.stringify(def.output.schema), def.output.schema])).values()]
  const definition: ToolDefinition = { ...first,
    description: 'Run a command using this conversation’s selected shell. In persistent mode use only command; state persists across calls. Standard mode requires command and description and accepts the ordinary host command options.',
    parameters: first.parameters,
    output: {
      get schema() { const values = schemas(); return values.length === 1 ? values[0]! : { oneOf: values } },
      render: (args, value) => (typeof value === 'string' && variants.has('persistent') ? variants.get('persistent')! : first).output.render(args, value),
    },
    execute: (args, exec) => selected(exec.agent).execute(args, exec),
    finalizeContent: (exec, result) => selected(exec.agent).finalizeContent?.(exec, result),
    presentCall: args => [...variants.values()].map(def => def.presentCall?.(args)).find(value => value !== undefined),
    presentResult: (args, result) => [...variants.values()].map(def => def.presentResult?.(args, result)).find(value => value !== undefined),
  }
  shellDefinitions.set(definition, agent => variants.get(runtime.profile(agent).shell))
  return definition
}

export async function mountToolProviders(ctx: Context, runtime: ToolRuntime): Promise<{
  catalog(): ToolAvailability[]
  shellAvailable(kind: ToolProfile['shell']): boolean
}> {
  const registered = new Set<string>(), reasons = new Map<string, string>()
  const capture = (onInclude?: (registry: unknown) => void) => providerContext(ctx, (definition, options) => {
    registered.add(definition.name)
    const release = registerManagedTool(ctx, definition, options)
    return () => { registered.delete(definition.name); release() }
  }, onInclude)
  const mount = async (owner: Context, moduleName: string, config: object = {}): Promise<void> => {
    const module = await hostModule(ctx, '@deepseek-ai/' + moduleName)
    await owner.plugin((module.default ?? module) as Plugin.Object, config)
  }
  // 官方 Shell 同名但参数与返回值不同。只保留一份祖先注册，按会话选择原装实现。
  const shellVariants = new Map<string, Map<string, ToolDefinition>>()
  const shellContexts: Context[] = []
  for (const kind of ['standard', 'persistent']) {
    const shell = await providerContext(ctx, definition => {
      let variants = shellVariants.get(definition.name)
      if (!variants) { variants = new Map(); shellVariants.set(definition.name, variants) }
      variants.set(kind, definition)
      if (!registered.has(definition.name)) {
        registered.add(definition.name)
        registerManagedTool(ctx, shellDefinition(variants, runtime))
      }
      return () => { if (variants.get(kind) === definition) variants.delete(kind) }
    })
    shellContexts.push(shell)
  }
  try { await shellContexts[0]!.plugin({ name: 'super-code:profile-shell', inject: ['tools', 'systemPrompt', 'shell'], apply: applyShell }) }
  catch (error) { reasons.set('shell', String(error)) }
  try {
    const persistent = shellContexts[1]!.isolate('terminals')
    await mount(persistent, 'dsh-terminal')
    await mount(persistent, 'dsh-terminal-bash', {
      shellDialect: process.platform === 'win32' ? 'pwsh' : 'bash',
      timeoutMs: 300000,
      // macOS 桌面宿主最多等待 5 秒完成后台清理。交互式 Bash 会忽略 SIGTERM，需为其他清理留出时间。
      ...(process.platform === 'darwin' ? { disposeGraceMs: 1000 } : {}),
    })
    await mount(persistent, process.platform === 'win32' ? 'dsh-tool-pwsh-persistent' : 'dsh-tool-bash-persistent', { timeoutMs: 300000 })
  } catch (error) { reasons.set('persistent', String(error)) }
  const delegation = (await capture()).isolate('workflowEngine')
  let planContext: Context | undefined
  for (const group of toolGroups.filter(group => group.module && !['workflow', 'document'].includes(group.id))) {
    if (['plugins', 'market'].includes(group.id) && !ctx.get('profileContext')) {
      reasons.set(group.id, 'profileContext is unavailable'); continue
    }
    const owner = await capture()
    try {
      const target = group.id === 'plan' ? owner.isolate('planMode') : owner
      await mount(target, group.module!, group.config)
      if (group.id === 'plan') planContext = target
    }
    catch (error) { reasons.set(group.id, error instanceof Error ? error.message : String(error)) }
  }
  let documentProvider: { state: number } | undefined
  try {
    const module = await hostModule(ctx, '@deepseek-ai/dsh-tool-document', '@deepseek-ai/dsh-web-app')
    const documentNames = ['document_render', 'document_convert', 'document_recalculate']
    let documentRegistry: { set(agent: Agent, names: string[]): void } | undefined
    const owner = await capture(registry => {
      if (registry && typeof registry === 'object' && 'set' in registry && typeof registry.set === 'function')
        documentRegistry = registry as typeof documentRegistry
    })
    documentProvider = await owner.plugin((module.default ?? module) as Plugin.Object, {})
    const belongs = (agent: Agent): boolean => scopeChainOf(agent).includes(scopeOf(ctx)!)
    const activate = (agent: Agent): void => {
      if (belongs(agent)) documentRegistry?.set(agent, documentNames)
    }
    // PTC emits nested Skill results outside this provider's local event scope.
    ctx.on('tools/result', (exec, result) => {
      if (exec.agent && exec.name === 'skill' && !result.isError
        && typeof exec.arguments === 'object' && exec.arguments !== null
        && 'name' in exec.arguments && exec.arguments.name === 'office') activate(exec.agent)
    }, { global: true })
    const restore = (agent: Agent): void => {
      const tools = agent.session.requestHeader()?.tools
      if (Array.isArray(tools) && tools.some(tool => documentNames.includes(tool.name)
        || ['office_render', 'office_convert', 'office_recalculate'].includes(tool.name))) activate(agent)
    }
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message' || event.data.source.kind !== 'skill-invocation'
        || event.data.source.name !== 'office') return
      const agent = ctx.agents.get(session.id)
      if (agent?.session === session) activate(agent)
    }, { global: true })
    ctx.on('agent/created', ({ agent }) => restore(agent), { global: true })
    for (const agent of ctx.agents.list()) restore(agent)
  } catch (error) { reasons.set('document', error instanceof Error ? error.message : String(error)) }
  for (const [tool, moduleName, config] of [
    ['subagent', 'dsh-tool-subagent', { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true, maxDepth: 1 }],
    ['subagent_fork', 'dsh-tool-subagent', { provider: 'fork', toolName: 'subagent_fork' }],
    ['workflow', 'dsh-workflow-ptc', { provider: 'spawn' }],
    ['workflow', 'dsh-tool-workflow', {}],
  ] as const) {
    try { await mount(delegation, moduleName, config) }
    catch (error) { reasons.set(tool, error instanceof Error ? error.message : String(error)) }
  }
  // New hosts offer exit_plan_mode per agent after entering plan mode.
  const available = (name: string): boolean => name === 'exit_plan_mode' && !!planContext?.get('planMode')
    || (shellVariants.has(name) ? registered.has(name) && shellVariants.get(name)!.size > 0
      : registered.has(name) || !!registeredTool(ctx, name, scopeOf(ctx)))
  return { shellAvailable: kind => [...shellVariants.values()].some(variants => variants.has(kind)),
    catalog: () => [...toolGroups.flatMap(group => group.tools.map(name => ({ name, group: group.id,
    available: available(name) || group.id === 'document' && documentProvider?.state === 2
      || group.id === 'super-code' && !!registeredTool(ctx, name, scopeOf(ctx)),
    ...(available(name) || group.id === 'document' && documentProvider?.state === 2 ? {} :
      { reason: reasons.get(name) ?? reasons.get(group.id) ?? 'The host did not register this tool or its required service is unavailable.' }),
  }))), ...registeredToolSchemas(ctx, scopeOf(ctx)).filter(tool => tool.name !== 'run_code' && !isManagedTool(tool.name))
      .map(tool => ({ name: tool.name, group: 'external', available: true, description: tool.description }))] }
}
