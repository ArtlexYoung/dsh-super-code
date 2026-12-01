# Using Super Code from the SDK

[中文](../Headless.md) · English

Share the plugin and preset within one process, while keeping each session's state separate. Super Code uses the Harness execution loop, tools, permissions, cancellation and session persistence.

Install the same plugin archive offline into the SDK's profile. Do not copy the preset text into your application's system prompt:

```sh
dsh plugin --profile sdk add --offline /absolute/path/dsh-super-code-0.4.4.tgz
```

Use matching Harness CLI and SDK versions. The host and plugin must resolve to the same instances of Cordis, scope, tools, agent, session, system-prompt and the preset registry in use. Do not install a separate set of old peers for each worker or mix development dependencies into the release host. Dependency resolution belongs to the installer; the checks below do not install packages or create links.

Newer declarative hosts register `super-code` through the plugin's `cordis.patch.yml` and need the host's `@deepseek-ai/dsh-agent-preset-registry` service enabled. Older directory-based hosts use `@deepseek-ai/dsh-agent-presets` and their existing preset roots. Both use native `AgentPresets.mount` to bind the session.

The SDK's default configuration does not guarantee that the preset will be mounted. Add `setup` at your existing Agent factory's creation point. Obtain `presets` from the running host's `agentPresets` service:

```js
const handle = await agents.create({
  ...options,
  async setup(agentCtx, agent) {
    await presets.mount(agentCtx, 'super-code');
    return options.setup?.(agentCtx, agent);
  },
});
```

Keep the SDK's native session creation, cancellation and completion interfaces. Only add the mounting step during creation. Subsequent sessions share the host's standing mount; do not reinstall for every session. If a JSON-RPC server needs a factory adapter, put it in that server's isolated `agents` service. Other consumers should keep the original factory. Do not replace the host-wide `agents` service or emit Agent-created events manually.

The plugin exports `dsh-super-code/headless`. After native Agent creation and preset mounting have completed, read the readiness receipt:

```js
import { headlessReadiness } from 'dsh-super-code/headless';

const receipt = headlessReadiness(ctx, handle.agent, {
  hostAnchor: '/absolute/path/to/runtime/package.json',
  presetId: 'super-code',
  requiredTools: ['super_code_method', 'read', 'write', 'edit', 'bash'],
});
if (receipt.state !== 'ready') {
  throw new Error(`Super Code is unavailable: ${receipt.issues.join(', ')}`);
}
```

`hostAnchor` is the module-resolution anchor of the running Harness, not a worker's project directory. The receipt includes the actual session ID, mounted preset, plugin and preset versions recorded at mount time, applied tools and peer checks. Changing a preset file on disk does not change the version reported for an existing session. Require only the tools the task needs; disabled tools do not count as ready. Issues distinguish an unmounted preset, preset version mismatch, unapplied tool configuration, missing tools or dependencies, separate instances of the same dependency version and an unsupported host version.

Save a receipt for both a new session and the next session. Cancel through the native SDK and preserve the session, parent/child tool calls and completed results. Do not start a replacement execution loop or replay writes. Readiness describes the runtime setup; task completion and acceptance still require their own evidence.

Give the Agent explicit mappings for code, read-only data and result directories. Use the shell's own `timeoutMs`, and discover available compilers before choosing commands. For PTC, read the output types declared by the current session's SDK and retain `exitCode`, `timedOut`, `signal` and `aborted`. `isError=false` means that tool dispatch succeeded; check command, build and test results separately.

The setup callback receives both the context and the Agent. Forward both arguments, including on `agents.resume`; the SDK resume callback uses the Agent to restore model selection. An adapter scoped to the SDK server must preserve the original factory's `get`, `create` and `resume` behavior. Do not replace it with a create-only facade.

SDK profiles selecting PTC need the host runtime: older directory-based hosts use `codeRuntime`, newer hosts use `ptcRuntime`. For older hosts, enable (for example `@deepseek-ai/dsh-code-runtime-worker-thread`) when selecting PTC. Without that service, use native execution or enable the host runtime before starting a turn. Readiness reports `ptc-runtime-unavailable` rather than treating registered tools as executable.

For experimental work, `super_code_method` can return a runnable record/report example with `{team:"verify", method:"performance", recipe:"experiment"}`. It demonstrates explicit control parameters, separate attempts and report recovery from saved results. It is optional and does not run an experiment or replace a project's solver.

SDK `prompt` queuing is not proof that a message interrupted a running model step. Use the native intervention APIs only when the deployed SDK exposes them, and distinguish accepted messages from messages actually incorporated. Super Code does not implement another conversation loop.
