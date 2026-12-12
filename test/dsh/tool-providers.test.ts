import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import { mountToolProviders, projectToolSchemas } from '../../src/dsh/tool-providers.js'
import { renderToolsSdk } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRuntime } from '../../src/dsh/tool-access.js'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { bindScopeParent, createScope } from '@deepseek-ai/dsh-scope'

test('isolated provider services activate before mounting tools and all release with their owner', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'super-code-providers-'))
  const ctx = new Context(), registered = new Map<string, ToolDefinition>()
  t.after(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(directory + '/').href
  for (const [module, name] of [['dsh-tool-bash', 'bash'], ['dsh-tool-bash-persistent', 'bash'], ['dsh-tool-fs', 'read'], ['dsh-tool-ask-user', 'ask_user_question'], ['dsh-terminal', ''], ['dsh-terminal-bash', ''], ['dsh-plan-mode', '']]) {
    const location = join(directory, 'node_modules', '@deepseek-ai', module!)
    await mkdir(location, { recursive: true })
    await writeFile(join(location, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
    const isTerminalBackend = module === 'dsh-terminal-bash'
    const dependency = module === 'dsh-tool-bash' ? 'shell' : module === 'dsh-tool-bash-persistent' ? 'workingDirectory' : undefined
    await writeFile(join(location, 'index.js'), `export const inject = ['tools'${dependency ? ', ' + JSON.stringify(dependency) : ''}];
      ${isTerminalBackend ? 'export let mountedConfig;' : ''}
      export function apply(ctx, config) { ${isTerminalBackend ? 'mountedConfig = config;' : ''} ${module === 'dsh-tool-fs' ? `ctx.inject(['attachments'], nested => nested.tools.register({ name: 'read_image', parameters: {}, output: { schema: {} } }));` : ''}
        ${module === 'dsh-plan-mode' ? `ctx.provide('planMode', {});` : ''}
        ${name ? `ctx.tools.register({ name: ${JSON.stringify(name)},
        parameters: { type: 'object', properties: { command: { type: 'string' }, ${module === 'dsh-tool-bash' ? "description: { type: 'string' }" : ''} },
          required: ['command'${module === 'dsh-tool-bash' ? ", 'description'" : ''}], additionalProperties: true },
        output: { schema: {} } })` : ''} }`)
  }
  const webApp = join(directory, 'node_modules', '@deepseek-ai', 'dsh-web-app')
  const document = join(webApp, 'node_modules', '@deepseek-ai', 'dsh-tool-document')
  await mkdir(document, { recursive: true })
  await writeFile(join(webApp, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-web-app' }))
  await writeFile(join(document, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
  await writeFile(join(document, 'index.js'), `export const inject=['tools']; export function apply(ctx) {
    ctx.tools.register({ name: 'document_render', parameters: {}, output: { schema: {} } })
  }`)
  class Tools extends Service {
    constructor(ctx: Context) { super(ctx, 'tools') }
    register(definition: ToolDefinition) {
      return this.ctx.effect(() => { registered.set(definition.name, definition); return () => { registered.delete(definition.name) } })
    }
    get(name: string) { return registered.get(name) } schemas() { return [{ name: 'third_party', description: 'Search project notes.' }, { name: 'run_code' }, { name: 'bash' }] } guard() {} restrict() {} execute() {}
  }
  new Tools(ctx)
  ctx.provide('systemPrompt', {} as any)
  const shellOwner = await ctx.plugin({ apply(scope: Context) { scope.provide('shell', {} as any) } })
  const directoryOwner = await ctx.plugin({ apply(scope: Context) { scope.provide('workingDirectory', {} as never) } })
  ctx.provide('attachments', {} as any)
  let providers!: Awaited<ReturnType<typeof mountToolProviders>>
  const standard = { id: 'standard' } as Agent, persistent = { id: 'persistent' } as Agent
  const runtime = { profile: (agent?: Agent) => ({ shell: agent === persistent ? 'persistent' : 'standard' }) } as ToolRuntime
  const owner = await ctx.plugin({ async apply(scope: Context) { providers = await mountToolProviders(scope, runtime) } })
  assert.equal(providers.catalog().find(tool => tool.name === 'document_render')!.available, true)
  assert.equal(providers.shellAvailable('standard'), true)
  assert.equal(providers.shellAvailable('persistent'), true)
  const terminalModuleUrl = pathToFileURL(join(directory, 'node_modules', '@deepseek-ai', 'dsh-terminal-bash', 'index.js'))
  const terminalBackend = await import(terminalModuleUrl.href) as { mountedConfig: { disposeGraceMs?: number } }
  assert.equal(terminalBackend.mountedConfig.disposeGraceMs, process.platform === 'darwin' ? 1000 : undefined)
  const parameters = registered.get('bash')!.parameters
  assert.equal(parameters.type, 'object')
  assert.deepEqual(parameters.required, ['command', 'description'])
  assert.deepEqual(parameters.properties, { command: { type: 'string' }, description: { type: 'string' } })
  assert.equal(parameters.oneOf, undefined, 'overlapping host shell parameters cannot use an exclusive union')
  const shells = [registered.get('bash')!]
  const standardSchema = projectToolSchemas(ctx, shells, standard)[0]!
  const persistentSchema = projectToolSchemas(ctx, shells, persistent)[0]!
  assert.deepEqual(standardSchema.parameters.required, ['command', 'description'])
  assert.deepEqual(persistentSchema.parameters.required, ['command'])
  assert.deepEqual(persistentSchema.parameters.properties, { command: { type: 'string' } })
  assert.match(renderToolsSdk([standardSchema]), /command: 'pwd', description: 'Show current directory'/)
  assert.match(renderToolsSdk([persistentSchema]), /command: 'pwd' \}/)
  assert.deepEqual(projectToolSchemas(ctx, shells, standard)[0]!.parameters, standardSchema.parameters, 'another conversation must not change this schema')
  assert.deepEqual(providers.catalog().filter(tool => tool.group === 'external'), [{ name: 'third_party', group: 'external', available: true, description: 'Search project notes.' }])
  for (const name of ['bash', 'read', 'read_image', 'ask_user_question']) {
    assert(registered.has(name), `${name} must already be registered when mounting finishes: ${ctx.logger.buffer.flatMap(message => message.args.map(String)).join('\n')}`)
    assert(providers.catalog().find(tool => tool.name === name)!.available)
  }
  assert.equal(registered.has('exit_plan_mode'), false)
  assert.equal(providers.catalog().find(tool => tool.name === 'exit_plan_mode')!.available, true)
  const unrelated = await ctx.plugin({ apply() {} })
  assert.equal('tools' in unrelated.inject, false, 'provider dependencies must stay inside their own tool scope')
  assert.equal(ctx.logger.buffer.some(message => message.type === 'error'), false)
  await shellOwner.dispose()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(providers.shellAvailable('standard'), false)
  assert.equal(providers.shellAvailable('persistent'), true)
  assert.equal(providers.catalog().find(tool => tool.name === 'bash')!.available, true)
  await directoryOwner.dispose()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(providers.shellAvailable('persistent'), false)
  assert.equal(providers.catalog().find(tool => tool.name === 'bash')!.available, false)
  assert.deepEqual(projectToolSchemas(ctx, shells, standard), [], 'losing a shell must not abort the entire prompt')
  assert.deepEqual(projectToolSchemas(ctx, shells, persistent), [])
  await ctx.plugin({ apply(scope: Context) { scope.provide('workingDirectory', {} as never) } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(providers.shellAvailable('standard'), false)
  assert.equal(providers.shellAvailable('persistent'), true)
  assert.deepEqual(projectToolSchemas(ctx, shells, persistent)[0]!.parameters.required, ['command'])
  await ctx.plugin({ apply(scope: Context) { scope.provide('shell', {} as any) } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(providers.shellAvailable('standard'), true)
  assert.equal(providers.shellAvailable('persistent'), true)
  assert.equal(providers.catalog().find(tool => tool.name === 'bash')!.available, true)
  await owner.dispose()
  assert.equal(registered.size, 0)
})

test('legacy SDK projection includes registered canonical output rather than guessing from input schemas', async t => {
  const { default: Tools, defineTool } = await import('@deepseek-ai/dsh-tools')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const { default: SystemPrompt } = await import('@deepseek-ai/dsh-system-prompt')
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  const output = { type: 'object', additionalProperties: false, properties: { lines: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } } } } }
  ctx.get('tools')!.register(defineTool({ name: 'read', description: 'Read file', parameters: { file_path: { type: 'string', required: true } },
    output: { schema: output, render: () => [] }, execute: async () => ({ lines: [] }) }))
  const original = ctx.get('tools')!.schemas()
  assert.ok(!('output' in original[0]!))
  const projected = projectToolSchemas(ctx, original)
  assert.deepEqual('output' in projected[0]! ? projected[0].output : undefined, ctx.get('tools')!.get('read')!.output.schema)
  assert.match(renderToolsSdk(projected as Parameters<typeof renderToolsSdk>[0]), /lines:.*|lines:/)
  assert.ok(!('output' in original[0]!))
})

test('Office Skill result activates the document registry for its preset agent only', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'super-code-document-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(directory + '/').href
  const webApp = join(directory, 'node_modules', '@deepseek-ai', 'dsh-web-app')
  const document = join(webApp, 'node_modules', '@deepseek-ai', 'dsh-tool-document')
  await mkdir(document, { recursive: true })
  await writeFile(join(webApp, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-web-app' }))
  await writeFile(join(document, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
  await writeFile(join(document, 'index.js'), `export const activated = [];
    export const inject = ['tools'];
    export function apply(ctx) { ctx.tools.include({ set(agent, names) { activated.push([agent.id, names]) } }) }`)
  class Tools extends Service {
    constructor(scope: Context) { super(scope, 'tools') }
    register() { return () => {} }
    include() { return () => {} }
    get() { return undefined }
    schemas() { return [] }
    guard() {}
  }
  new Tools(ctx)
  let ownAgent: Agent
  ctx.provide('agents', { list: () => [], get: (id: string) => id === 'own-session' ? ownAgent : undefined } as never)
  const presetKey = {}, otherKey = {}
  const preset = createScope(ctx, presetKey)
  const runtime = { profile: () => ({ shell: 'standard' }) } as ToolRuntime
  await preset.ctx.plugin({ async apply(scope: Context) { await mountToolProviders(scope, runtime) } })
  const ownSession = { id: 'own-session', requestHeader: () => ({ tools: [] }) }
  ownAgent = { id: 'own', session: ownSession } as unknown as Agent
  const otherAgent = { id: 'other' } as Agent
  bindScopeParent(ownAgent, presetKey)
  bindScopeParent(otherAgent, otherKey)
  const module = await import(pathToFileURL(join(document, 'index.js')).href) as { activated: [string, string[]][] }
  const result = { isError: false }
  ctx.events.emit('tools/result', { agent: ownAgent, name: 'skill', arguments: { name: 'office' } }, result)
  ctx.events.emit('tools/result', { agent: otherAgent, name: 'skill', arguments: { name: 'office' } }, result)
  ctx.events.emit('tools/result', { agent: ownAgent, name: 'skill', arguments: { name: 'other' } }, result)
  ctx.events.emit('session/event', ownSession, { type: 'user/message', data: { source: { kind: 'skill-invocation', name: 'office' } } })
  assert.deepEqual(module.activated, Array.from({ length: 2 }, () =>
    ['own', ['document_render', 'document_convert', 'document_recalculate']]))
})
