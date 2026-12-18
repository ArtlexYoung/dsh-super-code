import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { applyToolRegistries } from '../../src/dsh/tool-registries.js'
import { projectToolSchemas } from '../../src/dsh/tool-providers.js'
import { registeredTool, registeredToolSchemas, selectToolPresentation } from '../../src/dsh/tool-access.js'
import type { ToolSource } from '../../src/dsh/tool-access.js'

test('root registries retain definition identity, filter program bindings and isolate per-agent selection', async t => {
  const root = await mkdtemp(join(tmpdir(), 'super-code-registries-')), ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.provide('profileContext', { installAnchor: join(root, 'package.json') })
  const modules = {
    'dsh-tool-registry-native': `export class NativeToolRegistry {
      include(source) { this.source=source; return ()=>{} }
      get(name,scope) { return this.getAll(scope).find(entry=>entry.name===name) }
      getAll(scope) { return this.source.getAll(scope) }
    }`,
    'dsh-tool-registry-ptc': `export class PtcToolRegistry {
      entry={name:'run_code'};
      include(source) { this.source=source; return ()=>{} }
      get(name) { return name==='run_code'?this.entry:undefined }
      getAll() { return [this.entry] }
      declaredBy() { return false } renderSdk() { return '' }
    }`,
  }
  for (const [name, source] of Object.entries(modules)) {
    const directory = join(root, 'node_modules/@deepseek-ai', name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'index.js' }))
    await writeFile(join(directory, 'index.js'), source)
  }
  const definition = { name: 'bash', description: 'Shell', parameters: {} } as ToolDefinition
  const programTool = () => ({
    name: 'cua_run_code', description: 'Desktop',
    get parameters() { return { type: 'object', required: ['code', 'description'] } },
    output: { schema: { type: 'string' }, render: () => [] }, execute: async () => 'ok',
  }) as ToolDefinition
  let cua = programTool()
  const raw: ToolSource = {
    get: name => [definition, cua].find(tool => tool.name === name),
    getAll: () => [definition, cua],
  }
  const roots = new Map<object | undefined, ToolSource>()
  class Tools extends Service {
    constructor() { super(ctx, 'tools') }
    setRoot(registry: ToolSource & { include(source: ToolSource): () => void }) {
      const scope = scopeOf(this.ctx)
      registry.include(raw)
      return this.ctx.effect(() => { roots.set(scope, registry); return () => { roots.delete(scope) } })
    }
  }
  new Tools()
  ctx.provide('systemPrompt', { getSectionOrder: () => 10, section: () => () => {} })
  const preset = createScope(ctx, {}), parameters = { required: ['command'] }, enhanced = new Set<Agent>()
  await applyToolRegistries(preset.ctx, { native: agent => !!agent && enhanced.has(agent),
    project: (definitions, agent) => definitions.flatMap(value => value === definition
      ? [{ ...value, parameters }] : projectToolSchemas(preset.ctx, [value], agent)) })
  const agent = () => {
    const value = { session: {} } as Agent
    Object.assign(value, { ctx: createScope(ctx, value, { parent: scopeOf(preset.ctx) }).ctx })
    return value
  }
  const first = agent(), second = agent(), inherited = roots.get(scopeOf(preset.ctx))!
  assert.equal(inherited.getAll(first)[0]!.name, 'run_code')
  selectToolPresentation(preset.ctx, first, 'native')
  assert.equal(roots.has(first), false, 'a session must not retain the preset registry after rebinding')
  const selected = inherited
  const captured = selected.getAll(first)[0]
  assert.equal(selected.get('bash', first), captured, 'the executed entry must be the exact model-declared definition')
  assert.equal(selected.getAll(first)[0], captured)
  const declared = selected.getAll(first).find(tool => tool.name === 'cua_run_code')
  assert.equal(selected.get('cua_run_code', first), declared, 'DSH checks the exact entry declared for the step')
  assert.equal(declared, cua, 'the program registry must retain its own tool definition')
  cua = programTool()
  assert.equal(selected.get('cua_run_code', first), cua, 'a replacement must invalidate the previous declaration')
  assert.notEqual(cua, declared)
  assert.equal(inherited.getAll(second)[0]!.name, 'run_code')
  assert.equal(registeredTool(preset.ctx, 'bash', second), definition)
  assert.equal(registeredTool(preset.ctx, 'missing', second), undefined)
  assert.equal(registeredToolSchemas(preset.ctx, second)[0], definition)
  selectToolPresentation(preset.ctx, first, 'ptc')
  assert.equal(selected.getAll(first)[0]!.name, 'run_code')
  enhanced.add(first)
  assert.equal(selected.getAll(first)[0], captured)
  enhanced.delete(first)
  assert.equal(selected.getAll(first)[0]!.name, 'run_code')
  await preset.dispose()
  assert.equal(roots.has(scopeOf(preset.ctx)), false)
})
