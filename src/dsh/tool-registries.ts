import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { hostModule } from './windows-shell.js'
import { installToolPresentation, installToolSource } from './tool-access.js'
import type { ToolSource } from './tool-access.js'

interface Registry extends ToolSource {
  register(definition: ToolDefinition): () => void
  include(source: ToolSource): () => void
}
interface ProgramRegistry extends Registry {
  declaredBy(step: unknown): boolean
  renderSdk(step: unknown): string
}
interface RegistryTools { setRoot(registry: Registry): () => void }
interface RegistryPolicy {
  native(agent?: Agent): boolean
  project(definitions: readonly ToolDefinition[], agent?: Agent): ToolDefinition[]
}

/** alpha.3 的根注册表拥有真实工具定义，执行、权限和 PTC 绑定继续由官方实现负责。 */
export async function applyToolRegistries(ctx: Context, policy: RegistryPolicy): Promise<void> {
  const nativeModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-registry-native')
  const programModule = await hostModule(ctx, '@deepseek-ai/dsh-tool-registry-ptc')
  const { NativeToolRegistry } = nativeModule as unknown as { NativeToolRegistry: new() => Registry }
  const { PtcToolRegistry } = programModule as unknown as { PtcToolRegistry: new(ctx: Context, options: { name: string }) => ProgramRegistry }
  let registrations: ToolSource
  installToolSource(ctx, { get: (name, scope) => registrations?.get(name, scope), getAll: scope => registrations?.getAll(scope) ?? [] })
  const modes = new WeakMap<Agent, 'native' | 'ptc'>()
  const create = (owner: Context): Registry => {
    const native = new NativeToolRegistry(), program = new PtcToolRegistry(owner, { name: 'run_code' })
    // 每步执行会核对定义的对象身份；投影 Shell 参数时保留同一份定义。
    const projected = new WeakMap<ToolDefinition, ToolDefinition[]>()
    const definitions = (scope?: ScopeKey): readonly ToolDefinition[] => {
      const originals = registrations.getAll(scope)
      return policy.project(originals, scope && 'session' in scope ? scope as Agent : undefined).map(definition => {
        const original = registrations.get(definition.name, scope)!
        if (original === definition) return definition
        const variants = projected.get(original) ?? []
        const previous = variants.find(entry => entry.parameters === definition.parameters && entry.description === definition.description)
        if (previous) return previous
        variants.push(definition); projected.set(original, variants)
        return definition
      })
    }
    const source: ToolSource = { get: (name, scope) => definitions(scope).find(definition => definition.name === name), getAll: definitions }
    const choose = (scope?: ScopeKey): Registry => {
      const agent = scope && 'session' in scope ? scope as Agent : undefined
      return agent && modes.get(agent) === 'native' || policy.native(agent) ? native : program
    }
    const prompt = owner.systemPrompt as typeof owner.systemPrompt & { getSectionOrder(name: string): number }
    type Section = Parameters<typeof prompt.section>[0] & { interpolate: boolean }
    const instruction: Section = { name: 'tools:ptc-only', order: prompt.getSectionOrder('PTC_ONLY'), interpolate: false,
      text: context => program.declaredBy(Reflect.get(context, 'toolStep')) ? '`run_code` is the only directly callable tool. Call the SDK tools inside its TypeScript program.' : '' }
    const sdk: Section = { name: 'tools:sdk', order: prompt.getSectionOrder('TOOLS_SDK'), interpolate: false,
      text: context => {
        const step: unknown = Reflect.get(context, 'toolStep')
        return program.declaredBy(step) ? program.renderSdk(step) : ''
      } }
    prompt.section(instruction); prompt.section(sdk)
    return {
      register: definition => native.register(definition),
      include: incoming => {
        registrations = incoming
        const removeNative = native.include(source), removeProgram = program.include(source)
        return () => { removeNative(); removeProgram() }
      },
      get: (name, scope) => choose(scope).get(name, scope), getAll: scope => choose(scope).getAll(scope),
    }
  }
  const tools = ctx.tools as unknown as RegistryTools
  tools.setRoot(create(ctx))
  const installed = new WeakSet<Agent>()
  installToolPresentation(ctx, (agent, mode) => {
    modes.set(agent, mode)
    if (installed.has(agent)) return
    const scopedTools = agent.ctx.get('tools') as unknown as RegistryTools
    scopedTools.setRoot(create(agent.ctx))
    installed.add(agent)
  })
}
