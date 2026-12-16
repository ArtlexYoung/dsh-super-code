import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { z } from 'zod'
import { toolRuntime } from './tool-access.js'
import { pluginVersion } from './preset-version.js'

const identities = new WeakMap<object, { pluginVersion: string; presetVersion?: string }>()
const manifestSchema = z.object({ version: z.string(), peerDependencies: z.record(z.string(), z.string()).default({}) })
const manifest = manifestSchema.parse(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')))
const peers = ['@deepseek-ai/cordis', '@deepseek-ai/dsh-scope', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-system-prompt'] as const

/** Capture the version actually composed, rather than rereading a changed preset file. */
export function installPresetIdentity(ctx: Context, presetVersion?: string): void {
  const scope = scopeOf(ctx)
  if (!scope) return
  identities.set(scope, { pluginVersion, presetVersion })
  ctx.effect(() => () => { identities.delete(scope) })
}

export interface HeadlessPeerStatus {
  name: string
  state: 'shared' | 'missing' | 'identity-mismatch' | 'version-mismatch'
  hostVersion?: string
  pluginVersion?: string
}

// Harness ships its modules together. Recognize the two release lines in the
// peer declaration alongside the pinned RCs, including the legacy registry.
const harnessVersions = manifest.peerDependencies['@deepseek-ai/dsh-tools']!.split(' || ')
function supportsHarness(version: string): boolean {
  if (harnessVersions.includes(version)) return true
  if (/^0\.3\.0-alpha\.[1-9]\d*$/.test(version)) return harnessVersions.includes('>=0.3.0-alpha.1 <0.3.0-beta')
  return /^0\.2\.3(?:-(?:alpha|beta|rc)\.[1-9]\d*)?$/.test(version) && harnessVersions.includes('>=0.2.3-alpha.1 <0.2.4-0')
}

/** Only inspect modules used by the preset; never install or link packages here. */
export function inspectHeadlessPeers(hostAnchor: string, pluginAnchor: string | URL = new URL('../../package.json', import.meta.url)): HeadlessPeerStatus[] {
  const host = createRequire(hostAnchor), plugin = createRequire(pluginAnchor)
  let registry = '@deepseek-ai/dsh-agent-preset-registry'
  try { host.resolve(registry) }
  catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'MODULE_NOT_FOUND') throw error
    registry = '@deepseek-ai/dsh-agent-presets'
  }
  return [...peers, registry].map(name => {
    try {
      const hostEntry = realpathSync(host.resolve(name)), pluginEntry = realpathSync(plugin.resolve(name))
      const hostManifest = manifestSchema.parse(JSON.parse(readFileSync(host.resolve(name + '/package.json'), 'utf8')))
      const pluginManifest = manifestSchema.parse(JSON.parse(readFileSync(plugin.resolve(name + '/package.json'), 'utf8')))
      const versions = { hostVersion: hostManifest.version, pluginVersion: pluginManifest.version }
      if (hostEntry !== pluginEntry) return { name, state: 'identity-mismatch', ...versions }
      if (hostManifest.version !== pluginManifest.version) return { name, state: 'version-mismatch', ...versions }
      if (name.startsWith('@deepseek-ai/dsh-') && !supportsHarness(hostManifest.version)) return { name, state: 'version-mismatch', ...versions }
      return { name, state: 'shared', ...versions }
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && ['MODULE_NOT_FOUND', 'ENOENT', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(String(error.code))) return { name, state: 'missing' }
      throw error
    }
  })
}

export interface HeadlessReadiness {
  state: 'ready' | 'unavailable'
  sessionId: string
  requestedPreset: string
  mountedPreset?: string
  pluginVersion?: string
  presetVersion?: string
  tools: string[]
  peers: HeadlessPeerStatus[]
  issues: string[]
}

function readinessIssues(receipt: Omit<HeadlessReadiness, 'state' | 'issues'>, applied: boolean, required: readonly string[]): string[] {
  const issues = receipt.peers.filter(peer => peer.state !== 'shared').map(peer => `${peer.state}:${peer.name}`)
  if (receipt.mountedPreset !== receipt.requestedPreset || !receipt.pluginVersion) issues.push('preset-not-mounted')
  if (receipt.pluginVersion && receipt.presetVersion !== receipt.pluginVersion) issues.push('preset-version-mismatch')
  if (!applied) issues.push('tool-runtime-not-applied')
  for (const name of required) if (!receipt.tools.includes(name)) issues.push(`missing-tool:${name}`)
  return issues
}

/** Check after native AgentPresets.mount and agents.create have both completed. */
export function headlessReadiness(ctx: Context, agent: Agent, options: {
  hostAnchor: string
  presetId?: string
  requiredTools?: readonly string[]
}): HeadlessReadiness {
  const requestedPreset = options.presetId ?? 'super-code'
  const peers = inspectHeadlessPeers(options.hostAnchor)
  const mountedPreset = ctx.get('agentPresets')?.composedPreset(agent.ctx)
  const identity = scopeChainOf(agent).map(scope => identities.get(scope)).find(Boolean)
  const runtime = toolRuntime(ctx, agent)
  const selection = runtime?.status().find(row => row.sessionId === String(agent.id))
  const tools = ctx.get('tools')?.schemas(agent).map(tool => tool.name).filter(name => runtime?.allows(agent, name)) ?? []
  const required = options.requiredTools ?? ['super_code_method', 'read', 'write', 'edit']
  const receipt = { sessionId: String(agent.id), requestedPreset, mountedPreset, ...identity, tools, peers }
  const issues = readinessIssues(receipt, selection?.state === 'applied', required)
  if (selection?.execution === 'ptc' && !agent.ctx.get('codeRuntime') && !agent.ctx.get('ptcRuntime')) issues.push('ptc-runtime-unavailable')
  return { state: issues.length ? 'unavailable' : 'ready', ...receipt, issues }
}
