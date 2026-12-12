import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolRegistration } from '../tool-access.js'

/** 通过公开服务注入接管注册，工具本身的校验、输出、权限和终端实现仍由宿主提供。 */
export async function providerContext(ctx: Context, register: (definition: ToolDefinition, options?: ToolRegistration) => () => void,
  onInclude?: (registry: unknown) => void): Promise<Context> {
  const tools = ctx.get('tools')!
  const owner = ctx.isolate('tools')
  const methods = Object.fromEntries(
    ['get', 'getAll', 'setRoot', 'schemas', 'guard', 'restrict', 'execute', 'checkGuards'].flatMap(name => {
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
    include(registry: unknown): () => void {
      const method: unknown = Reflect.get(tools, 'include')
      if (typeof method !== 'function') throw new Error('The host tool registry does not support inclusion')
      const release = method.call(tools, registry) as () => void
      onInclude?.(registry)
      return release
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
