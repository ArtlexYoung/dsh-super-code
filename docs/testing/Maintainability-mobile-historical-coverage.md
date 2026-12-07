# 手机验收的 17 项历史用例

2026-12-03，候选 `a4d767beead1dcc8ac01d2f9c23ca04da1533194dac14d67f41734ce31ffa738` 分两次运行覆盖全部 17 项。四设备完整运行通过 Go SSH 的 5 项和 Relay 的 4 项。随后在双设备配置上单独验证 AA 和 NEXT，各通过 4 项。两轮共有的 8 个用例 ID 相同，但报告记录的 8 个用例指纹逐项均有变化。[四设备原报告](../../../source/validation/dsh-super-code/acceptance-optimization-20261203/real-mobile-matrix-resident/Report.json) · [双设备补测原报告](../../../source/validation/dsh-super-code/acceptance-optimization-20261203/real-mobile-aa-next-two-devices/Report.json)

2026-12-06，候选 `65d02b5dc472e4bcd6578b6cc5b1c1822d280b56c165d772403df7db778762b6` 在同一配置下通过当前范围内全部 13 项及收尾，命令耗时 581.857 秒。用户已明确今后只验证官方桌面版与 Web，Go SSH、AA 和 Relay 继续使用 Web，NEXT 的 4 项手机用例退出派发。[范围决定](../../.development/design/maintainability-20261203/PLAN.md) · [当前候选原报告](../../../source/validation/dsh-super-code/maintainability-20261203/final-mobile-r1/Report.json) · [完整运行记录](../../.development/design/maintainability-20261203/evidence/S6/final-mobile/Results.json)

## 逐项结果

“受阻”表示运行在执行该项前遇到错误。“未安排”表示该项不在双设备补测名单中。

| 通道与操作 | 用例 ID | 旧候选四设备 | 旧候选双设备 | 当前候选单设备 |
| --- | --- | --- | --- | --- |
| Go SSH · 设置 | `phone-settings` | 通过 | 未安排 | 通过 |
| Go SSH · 允许 | `phone-allow` | 通过 | 未安排 | 通过 |
| Go SSH · 拒绝 | `phone-decline` | 通过 | 未安排 | 通过 |
| Go SSH · 取消 | `phone-cancel` | 通过 | 未安排 | 通过 |
| Go SSH · 记忆 | `phone-memory` | 通过 | 未安排 | 通过 |
| AA · 允许 | `phone-aa-allow` | 失败 | 通过 | 通过 |
| AA · 拒绝 | `phone-aa-decline` | 受阻 | 通过 | 通过 |
| AA · 取消 | `phone-aa-cancel` | 受阻 | 通过 | 通过 |
| AA · 重连 | `phone-aa-reconnect` | 受阻 | 通过 | 通过 |
| Relay · 允许 | `phone-relay-allow` | 通过 | 未安排 | 通过 |
| Relay · 拒绝 | `phone-relay-decline` | 通过 | 未安排 | 通过 |
| Relay · 取消 | `phone-relay-cancel` | 通过 | 未安排 | 通过 |
| Relay · 重连 | `phone-relay-reconnect` | 通过 | 未安排 | 通过 |
| NEXT · 允许 | `phone-next-allow` | 受阻 | 通过 | 退出范围 |
| NEXT · 拒绝 | `phone-next-decline` | 受阻 | 通过 | 退出范围 |
| NEXT · 取消 | `phone-next-cancel` | 受阻 | 通过 | 退出范围 |
| NEXT · 重连 | `phone-next-reconnect` | 受阻 | 通过 | 退出范围 |

## 运行配置和失败时的现象

下表中的数字为调度时允许使用的额度。两轮旧候选都让 Android 冷启动，并使用同一版本的常驻界面读取器。当前候选从已有 Android 快照恢复，Go SSH 和 Relay 共用官方 rc.5 进程，AA 使用官方 rc.3。[当前宿主核对记录](../../.development/design/maintainability-20261203/evidence/S6/final-mobile/Host-audit.json)

| 运行 | CPU | 内存（GiB） | 并行启动 | 手机任务 | 设备槽 | mobileHosts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 旧候选完整运行 | 6 | 40 | 3 | 3 | 4 | 13 |
| 旧候选 AA/NEXT 补测 | 6 | 32 | 2 | 2 | 2 | 9 |
| 当前候选完整手机验收 | 4 | 24 | 2 | 1 | 1 | 9 |

旧候选四设备完整运行耗时 353.709 秒。AA 的允许操作等待目标界面超时，报告最后读到 Android 主屏，后续 3 项受阻。NEXT 准备设备时读到 `System UI isn't responding`，4 项都受阻。Windows 虚拟机正常关机，NEXT 缺少成功的连接器收尾记录。这一轮共 9 项通过、1 项失败、7 项受阻。双设备补测耗时 494.687 秒，8 项及 3 份清理记录全部通过。旧候选四设备同配置的 17 项整轮成功仍缺实测记录。[旧验收运行说明](../../../source/validation/dsh-super-code/acceptance-optimization-20261203/PLAN.md)

另有两轮四设备运行只选了每个通道的“允许”。其中一轮并行恢复快照时，3 个 QEMU 进程在 `virtqueue_fill` 处收到 SIGSEGV，4 项均受阻。后来使用常驻读取器的那轮，4 项全部通过，耗时 420.232 秒。这两轮的用例范围都只含 4 项。[快照恢复失败报告](../../../source/validation/dsh-super-code/acceptance-optimization-20261203/real-mobile-four-allow-prepared/Report.json) · [四项允许通过报告](../../../source/validation/dsh-super-code/acceptance-optimization-20261203/real-mobile-four-allow-resident/Report.json)
