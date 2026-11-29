# 在 SDK 程序中使用 Super Code

中文 · [English](en/Headless.md)

一个进程共享插件代码和预设，每个会话保留独立状态。Super Code 不提供另一套 Agent 执行循环；工具、权限、取消和会话持久化仍使用 Harness。

先在 SDK 使用的 profile 中离线安装同一个插件包，而不是把预设文字复制到应用的系统提示词：

```sh
dsh plugin --profile sdk add --offline /absolute/path/dsh-super-code-0.4.4.tgz
```

使用同版本的 Harness CLI 与 SDK。插件和宿主必须解析到同一份 Cordis、scope、tools、agent、session、system-prompt 及实际使用的预设注册表；不能给每位员工安装一套旧的 peers，也不能把开发目录里的依赖直接混进发布宿主。安装器负责依赖解析，下面的检查不会安装、修改或补链接。

新版声明式宿主通过插件的 `cordis.patch.yml` 登记 `super-code`，还需要启用宿主的 `@deepseek-ai/dsh-agent-preset-registry` 服务。旧目录式宿主沿用 `@deepseek-ai/dsh-agent-presets` 和现有 preset roots。两种宿主都由原生 `AgentPresets.mount` 完成会话绑定。

SDK 默认配置不保证主动挂载预设。嵌入方应在现有 Agent 工厂的创建入口增加 `setup`；`presets` 必须来自实际宿主的 `agentPresets` 服务：

```js
const handle = await agents.create({
  ...options,
  async setup(agentCtx, agent) {
    await presets.mount(agentCtx, 'super-code');
    return options.setup?.(agentCtx, agent);
  },
});
```

保持 SDK 原生的会话创建、取消与结束接口，只在创建前插入这个挂载步骤。连续会话共享宿主的 standing mount，不逐会话重新安装。若需要给 JSON-RPC server 接入工厂适配层，将它挂在该 server 自己的 agents 隔离服务中；其他消费者继续使用原工厂。不要改写整个宿主的 agents 服务，也不要手工发出 Agent 已创建事件。

插件提供 `dsh-super-code/headless` 入口。原生 Agent 创建和预设挂载完成后，读取就绪回执：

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

`hostAnchor` 是实际运行 Harness 的模块解析起点，不是员工工作区。回执包括真实 sessionId、挂载预设、挂载时保存的插件/预设版本、已应用的工具目录和 peer 检查结果。它核对的是运行中的预设，修改磁盘上的预设文件不会把已有会话的版本伪装成新版本。只要求当前任务确实需要的工具；禁用的工具不会被算作就绪。错误包括未挂载、预设版本不一致、工具配置未应用、工具缺失、依赖缺失、同版本不同实例和宿主版本不匹配。

新建会话、连续第二个会话都要分别保存回执。取消时调用原生 SDK 的取消接口，并保留原会话、父子工具调用和已完成结果；不能自动另起一个循环或重放写操作。回执仅证明运行准备状态，不代表模型已完成任务或验收通过。

向 Agent 提供明确的代码、只读数据和结果目录映射；默认 shell 使用自身 `timeoutMs`，先发现平台上可用的编译器。PTC 按本会话 SDK 的输出类型读取正文，同时保留 `exitCode`、`timedOut`、`signal`、`aborted`。`isError=false` 只说明工具分发成功，不能单独证明命令、编译或测试成功。

`setup` 同时接收上下文和 Agent，转发回调时必须把两个参数都传下去。`agents.resume` 也要保留这个约定，SDK 的恢复回调需要通过 Agent 恢复模型选择。只对 SDK server 生效的工厂适配应完整保留原工厂的 `get`、`create`、`resume` 行为，不能只提供 `create`。

SDK profile 选择 PTC 时，还需启用对应宿主的运行服务；旧目录式宿主使用 codeRuntime，新宿主使用 ptcRuntime。旧版本可启用，例如 `@deepseek-ai/dsh-code-runtime-worker-thread`。没有此服务时，先启用宿主运行服务，或选择 native 执行。就绪检查会报告 `ptc-runtime-unavailable`，不能把“工具已注册”当作“可以执行”。

实验任务可以通过 `super_code_method` 的 `{team:"verify", method:"performance", recipe:"experiment"}` 获取可运行的记录与报告示例。它演示显式对照参数、独立保存每次尝试、从已有结果恢复报告；按需读取，不强制运行，也不替代项目的求解器。

SDK 的 `prompt` 入队不等于运行中的模型步骤已收到干预。只有部署的 SDK 确实提供相应接口时，才使用其原生干预能力，并分别记录消息被接受和实际纳入执行的状态；Super Code 不另建对话循环。
