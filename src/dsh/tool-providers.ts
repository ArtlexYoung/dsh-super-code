import { Service } from '@deepseek-ai/cordis'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import { hostModule, apply as applyShell } from './windows-shell.js'
import { registerManagedTool, registeredTool, registeredToolSchemas } from './tool-access.js'
import type { ToolRuntime, ToolRegistration } from './tool-access.js'
import { isManagedTool, toolGroups } from './tool-profiles.js'
import type { ToolProfile } from './tool-profiles.js'
import { scopeOf } from '@deepseek-ai/dsh-scope'

export interface ToolAvailability { readonly name: string; readonly group: string; readonly available: boolean; readonly reason?: string; readonly description?: string }

const shellDefinitions = new WeakMap<ToolDefinition, (agent?: Agent) => ToolDefinition | undefined>()

/** 声明和 SDK 使用当前会话的原装参数，与执行时的严格校验保持一致。 */
export function projectToolSchemas<T extends ToolSchema>(ctx: Context, tools: readonly T[], agent?: Agent): T[] {
  return tools.flatMap(tool => {
    const registered = registeredTool(ctx, tool.name, agent ?? scopeOf(ctx))
    const select = registered && shellDefinitions.get(registered)
    const selected = select ? select(agent) : registered
    if (!selected) return select ? [] : [tool]
    return [{ ...tool, description: selected.description, parameters: selected.parameters,
      output: 'execute' in tool ? selected.output : selected.output.schema }]
  })
}

/** 通过公开服务注入接管注册，工具本身的校验、输出、权限和终端实现仍由宿主提供。 */
async function providerContext(ctx: Context, register: (definition: ToolDefinition, options?: ToolRegistration) => () => void): Promise<Context> {
  const tools = ctx.get('tools')!
  const owner = ctx.isolate('tools')
  const methods = Object.fromEntries(
    ['get', 'getAll', 'include', 'setRoot', 'schemas', 'guard', 'restrict', 'execute', 'checkGuards'].flatMap(name => {
      const method: unknown = Reflect.get(tools, name)
      return typeof method === 'function' ? [[name, method.bind(tools)]] : []
    }))
  class ProviderTools extends Service {
    constructor(scope: Context) {
      super(scope, 'tools')
      Object.assign(this, methods)
    }
    register(definition: ToolDefinition, options?: ToolRegistration): () => void {
      // Cordis 将服务方法里的 this.ctx 指向调用方，依赖撤销时随对应工具插件一起注销。
      return this.ctx.effect(() => register(definition, options))
    }
  }
  // 依赖方只看得到已经激活的服务；每个隔离服务须有独立且已完成初始化的拥有者。
  const provider = await owner.plugin({ apply(scope: Context) {
    new ProviderTools(scope)
    // 部分宿主无法在嵌套 inject 中继承隔离服务，明确声明同一工具服务的依赖。
    scope.on('internal/plugin', fiber => {
      if (fiber.uid !== null && fiber.parent.get('tools') instanceof ProviderTools && !('tools' in fiber.inject)) fiber.inject.tools = null
    })
  } })
  // 嵌套 inject 会沿父插件查找服务；工具插件必须挂在服务拥有者下面。
  return provider.ctx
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
  const capture = () => providerContext(ctx, (definition, options) => {
    registered.add(definition.name)
    const release = registerManagedTool(ctx, definition, options)
    return () => { registered.delete(definition.name); release() }
  })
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
  for (const group of toolGroups.filter(group => group.module && group.id !== 'workflow')) {
    if (['plugins', 'market'].includes(group.id) && !ctx.get('profileContext')) {
      reasons.set(group.id, 'profileContext is unavailable'); continue
    }
    const owner = await capture()
    try { await mount(group.id === 'plan' ? owner.isolate('planMode') : owner, group.module!, group.config) }
    catch (error) { reasons.set(group.id, error instanceof Error ? error.message : String(error)) }
  }
  for (const [moduleName, config] of [
    ['dsh-tool-subagent', { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true, maxDepth: 1 }],
    ['dsh-tool-subagent', { provider: 'fork', toolName: 'subagent_fork' }],
    ['dsh-workflow-ptc', { provider: 'spawn' }],
    ['dsh-tool-workflow', {}],
  ] as const) {
    try { await mount(delegation, moduleName, config) }
    catch (error) { reasons.set('subagent', error instanceof Error ? error.message : String(error)) }
  }
  const available = (name: string): boolean => registered.has(name) && (!shellVariants.has(name) || shellVariants.get(name)!.size > 0)
  return { shellAvailable: kind => [...shellVariants.values()].some(variants => variants.has(kind)),
    catalog: () => [...toolGroups.flatMap(group => group.tools.map(name => ({ name, group: group.id,
    available: available(name) || group.id === 'super-code' && !!registeredTool(ctx, name, scopeOf(ctx)),
    ...available(name) ? {} : { reason: reasons.get(group.id) ?? 'The host did not register this tool or its required service is unavailable.' },
  }))), ...registeredToolSchemas(ctx, scopeOf(ctx)).filter(tool => tool.name !== 'run_code' && !isManagedTool(tool.name))
      .map(tool => ({ name: tool.name, group: 'external', available: true, description: tool.description }))] }
}
