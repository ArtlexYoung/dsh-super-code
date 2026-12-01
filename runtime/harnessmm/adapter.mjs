import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import { apply as applyHarnessMM } from './dsh-plugin/harnessmm-desktop/lib/index.js'

export function apply(ctx, enabledForAgent, enabledForSession, options = {}) {
  applyHarnessMM({
    get: ctx.get.bind(ctx),
    tools: {
      schemas: options.schemas || (() => ctx.tools.schemas()),
      register: options.register || (tool => typeof ctx.tools.resolve === 'function'
        ? ctx.tools.register(tool, { when: ({ agent }) => enabledForAgent(agent) })
        : ctx.tools.register(tool)),
    },
    systemPrompt: {
      section(section) {
        return ctx.systemPrompt.section({ ...section, text: context => enabledForAgent(context.agent) ? section.text(context) : '' })
      },
    },
    on(event, handler) {
      if (event === 'llm/stream') return ctx.on(event, (options, next) => {
        if (!isAgentLoopRequest(options) || !enabledForSession(options.sessionId)) return next()
        // The controller reads native receipts. The host still sends the original request.
        const messages = options.messages.filter(message => message.source?.kind !== 'runtime-context')
        return handler(Object.freeze({ ...options, messages: Object.freeze(messages) }), next)
      })
      if (event === 'tools/execute') return ctx.on(event, (exec, next) => enabledForAgent(exec.agent) ? handler(exec, next) : next())
      if (event === 'tools/result') return ctx.on(event, (exec, result) => {
        if (enabledForAgent(exec.agent)) handler(exec, result)
      })
      throw new Error(`Unsupported HarnessMM hook: ${event}`)
    },
  }, { policy: { enabled: true } }, { writeReceipts: false })
}
