# 手机远程验收的启动阻塞

2026-12-05，使用产品候选 `9d8ac95b2801f372279d154ec153fb3e7c8b40234c305db835c788cbd628b277` 补验官方 Web 的手机远程场景，选中 Go SSH 五项、AA 四项、Relay 四项，不包含 NEXT。此次没有执行任何功能用例，最终为九项阻塞、四项待执行；报告状态为 `interrupted / incomplete`，不能记为通过。

Go SSH 的官方宿主准备完成，但 Android 模拟器等待启动完成超过180秒。模拟器使用 `host` 图形模式，日志同时出现 `TextureDraw: Could not create/link program` 和 OpenGL `0x501`。这些是排查线索，目前尚未证明图形错误是唯一原因。AA 开始准备后，核对本轮 runner 的入口与输出目录，向其发送 SIGTERM，停止继续派发相同配置下的场景；Relay 未开始。整轮耗时251.003秒。

Go SSH 和 AA 的清理收据均通过：宿主控制器正常退出，模拟器及本轮 adb 停止，端口释放，临时 AVD 删除，共用 SDK 保留。AA 临时服务完成回收。原手机容器 `dsh-mobile-pool-1276587e4e3e0441` 保留供后续复用，未下载 SDK、APK 或重复安装官方宿主。容器空闲进程退出码143属于其收尾结果，不表示 DSH 功能验收通过。

本轮使用的外层 `mobile/environment.mjs` 包含其他会话的已有修改，其 SHA-256 为 `5eba8f2f112c257fcb7b24b4c4b72e08b035225eaeab399a4845d68ee73ae773`。该修改按原约定保留，没有纳入交付补丁；因此不能声称本次运行环境与补丁交付内容完全一致。本轮没有修改产品、执行器、本机 Skill 或系统设置。

下一步先复用现有 SDK，对一个无窗口模拟器进行有时限的软件渲染启动诊断，独立记录启动与清理结果。只有环境条件发生变化且启动得到验证后，才补跑对应缺项；不修改共享资源配置，也不重复派发全部13项。macOS 图形/签名和 Windows 运行库挂载仍是各自的前提，手机结果不改变它们的状态。

原报告位于外层 `source/validation/dsh-super-code/maintainability-20261203/product-input-mobile-r1/Report.json`。设计目录 `evidence/S7/mobile-recovery/Results.json` 汇总报告摘要、取消依据、两通道清理收据及外层文件身份；私密诊断日志继续留在原运行目录，不复制到交付说明。
