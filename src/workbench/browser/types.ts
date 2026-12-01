import { z } from 'zod'

export const BROWSER_MINIMUM_VERSION = '0.1.7-alpha.1'
export type BrowserUnavailable = 'version' | 'provider' | 'session' | 'tool'
export interface BrowserAvailability {
  version: string
  minimumVersion: string
  available: boolean
  reason?: BrowserUnavailable
}
export interface BrowserElement {
  tag: string
  text: string
  selector: string
  url: string
  rect: { x: number; y: number; width: number; height: number }
}
export interface BrowserFrame {
  kind: 'frame'
  sequence: number
  data: string
  width: number
  height: number
  url: string
}
export type BrowserEvent = BrowserFrame | { kind: 'closed'; error: string }
export interface BrowserPoint { x: number; y: number; viewport: { width: number; height: number } }
export type BrowserAction = { action: 'navigate'; url: string }
  | { action: 'back' | 'forward' | 'reload' | 'stop' }
  | (BrowserPoint & { action: 'click'; button: 'left' | 'middle' | 'right' })
  | (BrowserPoint & { action: 'scroll'; deltaX: number; deltaY: number })
  | { action: 'resize'; width: number; height: number }
  | { action: 'key'; key: string } | { action: 'text'; text: string } | (BrowserPoint & { action: 'select' })
const point = { x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), viewport: z.object({ width: z.number().int().min(1).max(10000), height: z.number().int().min(1).max(10000) }).strict() }
export const browserActionSchema: z.ZodType<BrowserAction> = z.discriminatedUnion('action', [
  z.object({ action: z.literal('navigate'), url: z.url().max(8192).refine(value => ['http:', 'https:'].includes(new URL(value).protocol)) }).strict(),
  z.object({ action: z.enum(['back', 'forward', 'reload', 'stop']) }).strict(),
  z.object({ action: z.literal('click'), ...point, button: z.enum(['left', 'middle', 'right']).default('left') }).strict(),
  z.object({ action: z.literal('scroll'), ...point, deltaX: z.number().min(-10000).max(10000), deltaY: z.number().min(-10000).max(10000) }).strict(),
  z.object({ action: z.literal('key'), key: z.string().min(1).max(100).regex(/^(?:(?:Control|Meta|Alt|Shift)\+)*(?:[A-Za-z0-9]|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Enter|Tab|Escape|Backspace|Delete|Home|End|PageUp|PageDown|Space)$/u) }).strict(),
  z.object({ action: z.literal('text'), text: z.string().min(1).max(16000) }).strict(),
  z.object({ action: z.literal('select'), ...point }).strict(),
  z.object({ action: z.literal('resize'), width: z.number().int().min(320).max(2560), height: z.number().int().min(240).max(1600) }).strict(),
])
export interface BrowserCommandResult { element?: BrowserElement }

/** Compare the host release, including numeric prerelease identifiers, against the supported floor. */
export function browserVersionSupported(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(version)
  if (!match) return false
  const parts = match.slice(1, 4).map(Number), floor = [0, 1, 7]
  for (let index = 0; index < 3; index++) {
    if (parts[index] !== floor[index]) return parts[index]! > floor[index]!
  }
  if (!match[4]) return true
  const prerelease = match[4].split('.')
  if (prerelease[0] !== 'alpha') return prerelease[0]! > 'alpha'
  return /^\d+$/u.test(prerelease[1] ?? '') && Number(prerelease[1]) >= 1
}
