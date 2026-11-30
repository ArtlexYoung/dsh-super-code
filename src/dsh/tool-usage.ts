import type { ToolSchema } from '@deepseek-ai/dsh-llm'

/** Only demonstrate fields actually advertised by this host and shell. */
function field(value: unknown, ...path: string[]): unknown {
  let current = value
  for (const key of path) {
    if (!current || typeof current !== 'object' || !(key in current)) return undefined
    current = Reflect.get(current, key)
  }
  return current
}

type Schema = ToolSchema & { output?: unknown }

function readExample(tool: Schema, python: boolean): string {
  if (!field(tool.parameters, 'properties', 'file_path')
    || field(tool.output, 'properties', 'lines', 'items', 'properties', 'text', 'type') !== 'string') return ''
  return python
    ? 'r = await tools.read({"file_path": path}); print("\\n".join(line["text"] for line in r["lines"]))'
    : "const r = await tools.read({file_path: path}); console.log(r.lines.map(line => line.text).join('\\n'));"
}

function shellExample(tool: Schema, python: boolean): string {
  const variants = field(tool.output, 'oneOf')
  const shapes: unknown[] = Array.isArray(variants) ? variants : [tool.output]
  if (!shapes.some(shape => field(shape, 'properties', 'stdout', 'properties', 'text', 'type') === 'string')) return ''
  return python
    ? 'r = await tools.bash(args); print({**{k: r[k] for k in ("exitCode", "timedOut", "signal", "aborted") if k in r}, "stdout":r["stdout"]["text"], "stderr":r["stderr"]["text"]} if "stdout" in r else {k:r[k] for k in ("kind", "jobId") if k in r})'
    : 'const r = await tools.bash(args); console.log("stdout" in r ? {exitCode:r.exitCode,timedOut:r.timedOut,signal:r.signal,aborted:r.aborted,stdout:r.stdout.text,stderr:r.stderr.text} : {kind:r.kind,jobId:r.jobId});'
}

function mutationExample(tool: Schema, python: boolean): string {
  const status = tool.name === 'write' ? 'written' : 'edited'
  const acceptsContent = tool.name === 'write' && field(tool.parameters, 'properties', 'file_path', 'type') === 'string'
    && field(tool.parameters, 'properties', 'content', 'type') === 'string'
  if (python) {
    const args = acceptsContent ? '{"file_path": path, "content": content}' : 'args'
    return `await tools.${tool.name}(${args}); print({"path": path, "status": "${status}"})`
  }
  const args = acceptsContent ? '{file_path:path,content}' : 'args'
  return `await tools.${tool.name}(${args}); console.log({path, status:'${status}'});`
}

const examplesByTool: Readonly<Record<string, (tool: Schema, python: boolean) => string>> = {
  read: readExample, bash: shellExample, write: mutationExample, edit: mutationExample,
}

export function toolUsageExamples(tools: readonly Schema[], language: string): string {
  const python = language === 'python'
  const examples = tools.map(tool => examplesByTool[tool.name]?.(tool, python)).filter(Boolean)
  if (!examples.length) return ''
  return `\n\nUse the SDK's current argument/output types. Examples use path/args/content variables. Read a required input at its mapped path. Store complex scripts as write content, then execute the file with bash. Never print whole write/edit returns or assume read.text or string stdout. Catch tool errors per call and retain their messages; shell exitCode/timedOut/signal/aborted are separate from tool dispatch success. Promoted/background job handles are still pending: retain jobId, collect with job_output, and stop irrelevant jobs with job_kill; do not rerun the command. Persistent-shell strings follow their declared type.\n\`\`\`${python ? 'python' : 'js'}\n${examples.map(example => python ? example : `{ ${example} }`).join('\n')}\n\`\`\``
}
