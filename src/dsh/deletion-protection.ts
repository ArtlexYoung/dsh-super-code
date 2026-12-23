/** Global registration with per-preset eligibility; no shell rewriting or remembered grants. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { deletionModeFor } from './deletion-policy.js'
import type { DeletionProtectionMode } from './budgets.js'
import { deletionCommand } from '../core/deletion-command.js'
import { deletionNoticeMatches, revokeDeletionNotices } from './preset-recovery-runtime.js'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap { 'dsh-super-code/deletion-protection': { kind: 'dsh-super-code/deletion-protection' } }
}

export const DELETION_INSTRUCTION: string = '删除文件或目录默认用 trash <path>（可恢复）；仅清理临时文件、构建产物且我已确认时才用 rm。脚本、内联脚本和间接调用也不允许直接使用 rm 或其他永久删除命令，不得用脚本绕过删除保护；同样优先移动到回收站。确需清理临时文件或构建产物时，必须对具体命令和路径取得用户二次确认，仅对当前调用有效。trash 不可用时，改用其他可恢复的回收站方式或先停止，不得静默退回 rm。\nUse trash <path> (recoverable) by default for files and directories. Use rm only to clean temporary files or build artifacts after the user explicitly confirms the exact operation. Scripts, inline scripts, and indirect invocations must also avoid rm or other permanent deletion commands; never use a script to bypass this protection. Prefer a recoverable trash mechanism. An exception requires a separate user confirmation for this exact command and its paths, valid for this call only. If trash is unavailable, use another recoverable trash mechanism or stop; never silently fall back to rm.'

export const RELAXED_DELETION_INSTRUCTION: string = '删除文件或目录默认用 trash <path>（可恢复）；仅清理临时文件、构建产物且我已确认时才用 rm。脚本、内联脚本和间接调用中也建议使用 trash 等可恢复命令，尽量避免 rm。当前为宽松模式：用户已明确说明需要使用 rm 时，可以按用户指定的范围使用，包括在脚本中使用；该明确要求可作为确认，无需本插件额外二次确认。用户没有明确要求时，不要自行改用永久删除。trash 不可用时，改用其他可恢复的回收站方式或先停止，不得静默退回 rm。宿主原有权限检查仍然有效。\nUse trash <path> (recoverable) by default for files and directories; use rm for temporary files or build artifacts after confirmation. Scripts, inline scripts, and indirect calls should also prefer recoverable trash commands and avoid rm when possible. In relaxed mode, an explicit user request to use rm is sufficient confirmation within the requested scope, including in scripts; this plugin requires no additional confirmation. Without an explicit request, do not silently switch to permanent deletion. If trash is unavailable, use another recoverable trash mechanism or stop; never silently fall back to rm. Host permission checks still apply.'

function instruction(mode: DeletionProtectionMode): string {
  return mode === 'strict' ? DELETION_INSTRUCTION : mode === 'relaxed' ? RELAXED_DELETION_INSTRUCTION : ''
}

const corrective = 'SUPER_CODE_DELETE_PROTECTED: 已拦截永久删除命令。请使用 trash <path> 等可恢复的回收站命令，脚本也不得绕过。仅清理临时文件或构建产物且用户对当前命令二次确认后才可执行。\nPermanent deletion blocked. Use trash <path> or another recoverable trash command, including in scripts. Only temporary/build cleanup with a separate one-time user confirmation may proceed.'
interface Presets { composedPreset(ctx: Context): string | undefined }
interface Approver {
  request(request: { agent: Agent; toolName: string; callId: ToolExecution['callId']; reason: string; signal: AbortSignal }): Promise<string>
}

export async function applyDeletionProtection(ctx: Context): Promise<void> {
  await ctx.inject(['tools', 'systemPrompt'], owner => {
    let active = true
    owner.effect(() => () => { active = false })
    const modeFor = (agent?: Agent): DeletionProtectionMode => deletionModeFor(owner, agent)
    owner.systemPrompt.section({ name: 'super-code:deletion-protection', order: 95,
      text: ({ agent }) => instruction(modeFor(agent)) })
    // Minimal owns a complete system prompt and suppresses global context.
    // Use its public pre-step message seam so the policy remains logged and replayable.
    owner.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (!active) return next()
      const desired = (): string => (owner.get('agentPresets') as Presets | undefined)?.composedPreset(agent.ctx) === 'minimal'
        ? instruction(modeFor(agent)) : ''
      const retireStale = (text: string): void => {
        if (text && deletionNoticeMatches(agent.session, text)) return
        signal.throwIfAborted()
        revokeDeletionNotices(agent.session, createUserMessage)
      }
      retireStale(desired())
      const result = await next()
      if (!active || result.kind !== 'enter') return result
      const text = desired()
      // Configuration can change while the host waits for pre-step maintenance.
      retireStale(text)
      if (!text || deletionNoticeMatches(agent.session, text)) return result
      const notice = createUserMessage({ source: { kind: 'dsh-super-code/deletion-protection' }, content: [{ type: 'text',
        text,
      }] })
      return { ...result, messages: [...result.messages, notice] }
    }, { prepend: true })
    owner.on('tools/execute', async (exec, next) => {
      if (!active || !['bash', 'pwsh'].includes(exec.name) || modeFor(exec.agent) !== 'strict') return next()
      const args = exec.arguments as { command?: unknown; workdir?: unknown } | null
      if (typeof args?.command !== 'string' || !deletionCommand(args.command, exec.name === 'pwsh')) return next()
      exec.signal.throwIfAborted()
      const approval = owner.get('approval') as Approver | undefined
      if (!approval || !exec.agent) throw new Error(corrective + '\n当前宿主无可用确认渠道，命令未执行。 No approval channel is available; nothing ran.')
      const reason = `删除保护：建议改用 trash。仅在本次操作是临时文件或构建产物清理时，确认以下命令的永久删除；其他文件请选择拒绝。\nDeletion protection: prefer trash. Approve permanent deletion only for temporary files or build artifacts in this exact call; reject other deletions.\n${typeof args.workdir === 'string' ? `工作目录 / Workdir: ${args.workdir}\n` : ''}${args.command}`
      let outcome: string
      try { outcome = await approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, reason, signal: exec.signal }) }
      catch { throw new Error(corrective + '\n确认渠道不可用，命令未执行。 Approval failed; nothing ran.') }
      exec.signal.throwIfAborted()
      if (outcome !== 'allowed-once') throw new Error(corrective + `\n确认结果 / Approval: ${outcome}`)
      return next()
    })
  })
}
