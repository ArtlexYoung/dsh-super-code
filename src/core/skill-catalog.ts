import { readFileSync } from 'node:fs'
import { z } from 'zod'

export interface SkillPackage {
  readonly id: string; readonly title: string; readonly directory: string; readonly configKeys: readonly string[]
  readonly metadata: 'distribution.json'; readonly license: 'LICENSE'; readonly runtimeRequirements: readonly string[]
  readonly update: { policy: 'check'; repo: string; prefix: string; manifest: string }
    | { policy: 'manual'; repo: string; prefix: string; reason: string; releasePattern?: string; license?: string }
}
const packageSchema: z.ZodType<SkillPackage> = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), title: z.string(), directory: z.string(), configKeys: z.array(z.string()).min(1),
  metadata: z.literal('distribution.json'), license: z.literal('LICENSE'), runtimeRequirements: z.array(z.string()),
  update: z.discriminatedUnion('policy', [
    z.object({ policy: z.literal('check'), repo: z.string(), prefix: z.string(), manifest: z.string() }),
    z.object({ policy: z.literal('manual'), repo: z.string(), prefix: z.string(), reason: z.string().min(1), releasePattern: z.string().optional(), license: z.string().optional() }),
  ]),
})
export const skillCatalog: readonly SkillPackage[] = z.array(packageSchema).parse(
  JSON.parse(readFileSync(new URL('../../builtin/skills/catalog.json', import.meta.url), 'utf8')),
)
