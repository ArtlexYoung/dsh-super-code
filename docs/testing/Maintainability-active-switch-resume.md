# Linux 手机宿主切换候选包与中断续跑

2026-12-06，在 Linux ARM64 的官方 DSH 0.2.2-rc.5 上，通过 Go SSH 手机入口先切换到旧候选包，再切回最终候选包。切回后，设置用例通过，队列按信号停止。恢复时只执行待办的允许用例，最终两项都通过。两个候选包的版本号均为 0.5.0，其归档内容差异限于普通的 `.DS_Store` 文件。这次验证覆盖同版本包的实际替换。包内容的逐项比较见[候选包内容核对](Maintainability-candidate-content.md)。

## 运行和恢复

首次派发在启动 DSH 前退出，提示 `Run prepare-android before restoring the Android system snapshot`。两个历史快照均与当前输入身份不符。通过验收器的 `prepare-android` 入口复用本机 SDK 和 APK，花费 79.927 秒准备新快照，保留了原有快照。以下三次宿主运行均恢复新快照 `0b3bd54f…`，APK 收据均为 `installedThisRun=false`。

| 操作 | 队列和场景结果 | 命令耗时 | 活动插件依赖复制耗时 |
| --- | --- | ---: | ---: |
| 最终包切到旧包 `9d8ac95b…` | `phone-settings` 通过，正常收尾 | 170.380 秒 | 15.475 秒 |
| 切回最终包 `65d02b5d…`，在设置通过后发送 SIGTERM | 1 项通过，1 项待执行，队列记录为 `interrupted`，入口退出码为 1 | 131.875 秒 | 9.535 秒 |
| 在原运行目录恢复 | 只执行 `phone-allow`，通过并完成收尾 | 78.053 秒 | 0 秒 |
| 再次执行相同命令 | 返回同一份通过报告，共两次执行尝试 | 0.487 秒 | 未启动宿主 |

监督程序等到设置用例的通过收据出现，确认允许用例尚未执行，再向自己启动的验收入口发送 SIGTERM。中断后 DSH 正常退出，活动目录占用和版本锁均已释放。恢复前后核对了设置用例的场景文件及原始收据，两者的 SHA-256 均与中断时一致。最后一次调用前后，最终报告的 SHA-256 同为 `2f5b19bd6df7ee9ef377b1908e1160493f015006ae81d0e1a235aa0f1611dc8f`。

## 安装、容器和测量范围

每个阶段结束时，rc.5 只有一份当前活动插件安装，rc.3 的安装状态文件摘要始终一致。三次运行共用原手机池、镜像和只读规范宿主卷，DSH 的加载路径、包清单与锁文件摘要一致，三次宿主退出码均为 0。切换包时实际复制了新候选的依赖；在同一候选上续跑时直接复用了活动目录，准备该目录仍耗时 20.465 秒。上批测得两个版本的活动目录和状态文件合计占用 360,898,560 字节。本次核对的是各阶段安装份数，没有重新测量磁盘分配量。

正式宿主的结果限于队列收到 SIGTERM 后正常收尾并续跑。宿主所有者被强制终止、遗留占用记录的恢复，目前只有故障注入测试。另见[活动安装复用与异常退出测试](Maintainability-active-installation.md)。

## 证据与用量

本地设计目录 `.development/design/maintainability-20261203/evidence/S6/active-switch-resume/` 保存了命令与输入 `Plan.json`、初始状态 `Before.json`、首次预检日志 `previous.log`、快照准备结果 `prepare-result.json`，以及逐阶段记录 `Previous.json`、`Interrupted-report.json`、`Signal.json`、`Resume-condition.json`、`Resumed.json` 和 `Verified.json`。计时和资源核对汇总见 `Results.json`。两个包的源码检查分别沿用 `S5/browser-input/full/Report.json` 和 `S5/cross-candidate/full/Report.json`。

`Usage.json` 记录 UTC 12:17:37 至 12:27:44 的 51 次响应，主线程 33 次、历史覆盖核对线程 18 次。合计输入 8,541,988 token，其中缓存输入 8,044,226，未缓存输入 497,762，输出 14,031。该窗口包含历史用例核对、运行监督与收据检查，截止于文档整理前。美元费用未知，独立验收的用量仍待单独测量。
