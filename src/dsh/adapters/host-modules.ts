import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

/** Resolve the running host's modules, including installed directory presets and Desktop profiles. */
export function hostRequire(ctx: Context): NodeJS.Require {
  const profile = ctx.get('profileContext') as { installAnchor?: string } | undefined
  // Directory-preset hosts predate profileContext; their root retains the profile's module fallback links.
  const anchor = profile?.installAnchor ?? (ctx.root.baseUrl
    ? new URL('package.json', ctx.root.baseUrl)
    : new URL('../../../package.json', import.meta.url))
  return createRequire(anchor)
}

export async function hostModule(ctx: Context, name: string, fromPackage?: string): Promise<Record<string, unknown>> {
  const load = hostRequire(ctx)
  const resolve = fromPackage ? createRequire(load.resolve(`${fromPackage}/package.json`)) : load
  return await import(pathToFileURL(resolve.resolve(name)).href)
}
