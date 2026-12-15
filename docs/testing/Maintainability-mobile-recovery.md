# 手机远程验收的软件渲染恢复

2026-12-06 接手后，产品候选 `9d8ac95b2801f372279d154ec153fb3e7c8b40234c305db835c788cbd628b277` 的 Go SSH、AA 和 Relay 共13项手机远程场景已有通过结果，全部使用官方 Web 宿主和 Android 模拟器。原启动失败保留，实际覆盖如下。

| 通道 | 场景 | 本次处理 | 结果 |
| --- | --- | --- | --- |
| Go SSH | 设置、允许、拒绝、取消、记忆 | 沿用12月5日软件渲染补验，核对5份结果哈希及清理收据 | 5项通过，原批次186.591秒 |
| AA | 允许、拒绝、取消、重新连接 | 本次实跑 | 4项通过 |
| Relay | 允许、拒绝、取消、重新连接 | 本次实跑 | 4项通过 |

AA 与 Relay 合计437.229秒；这是两个通道的补验耗时，不是完整矩阵耗时。取消后的延迟检查保留原时长。三个官方 DSH 主进程均以0退出，无信号终止；本次模拟器、adb、端口和版本锁均已释放，手机池和SDK保留。共享 `Resources.json` 仍使用 `host`，本次没有修改系统设置。

中断前新增的 `--android-graphics=swiftshader` 只覆盖本次运行，实际模式进入报告与运行身份；不支持的参数在获取锁前拒绝。软件渲染的独立启动和退出诊断已通过，两项新回归也已通过。本次核对执行器、测试及共享资源摘要仍与原验证一致，并确认90文件验收补丁、6文件Skill补丁的既有回放结果一致，因此沿用这些检查。原51项自动测试批次为50项通过、1项NEXT夹具失败；失败未改写，NEXT不在当前验收范围内，也未重新运行。

本次8项执行至首次收据与清理核对的用量快照为21次响应、2,907,935输入token（其中2,591,232缓存、316,703未缓存）、10,817输出token，美元费用未知。快照不含更早的任务恢复及后续文档交付，不能作为整项任务总量；这一窗口已超过验收建议的响应数、输入和输出目标。完整矩阵300秒及完整验收AI成本目标仍未达成。

两份运行报告分别位于外层 `source/validation/dsh-super-code/maintainability-20261203/product-input-mobile-swiftshader-r1/Report.json` 和 `product-input-mobile-swiftshader-r2/Report.json`。汇总与本次检查在设计目录 `evidence/S7/mobile-recovery/Recovery-results-20261206.json`，原Go SSH证据核对在 `Go-ssh-recovered-20261206.json`。这些确定性夹具和模拟器结果不代替真实模型、实体手机或iOS验收，也不将旧65项矩阵转为当前候选全部通过。

2026-12-06只读复核仍发现macOS规范官方应用签名核验失败、Windows原运行库挂载目录为空，分别保留阻塞。没有启动桌面应用、重新签名或绕过系统保护。后续按根计划补满足前提的缺项，已通过的13项不因换会话重新执行。

## 软件渲染快照复用

2026-12-06 随后复用现有SDK和两款APK，通过统一入口 `prepare-android` 准备了一份 `swiftshader` 系统快照，耗时47.212秒。原 `host` 快照保留，共享配置未改。快照中两款应用均已安装并清空应用数据，APK摘要与现有安装包一致；后续每个通道恢复后重新核对应用清单和APK摘要，不把“启动成功”当作身份验证。

使用同一产品候选，在新输出目录加 `--android-graphics=swiftshader --android-base --device-jobs=1 --phone-jobs=1`，Go SSH、AA、Relay的原13项全部实跑通过，589.286秒。三个DSH主进程均正常退出，临时模拟器、端口及版本锁已释放。原快照的只读文件清单和身份保持一致；再次执行相同准备命令在0.067秒内返回相同快照，原准备记录未改写。

| 通道 | 前轮冷启动Android准备（秒） | 本轮快照Android准备（秒） | 前轮总准备（秒） | 本轮总准备（秒） |
| --- | ---: | ---: | ---: | ---: |
| Go SSH | 31.640 | 4.201 | 34.700 | 30.482 |
| AA | 25.025 | 8.212 | 57.731 | 44.774 |
| Relay | 47.498 | 4.847 | 74.221 | 33.486 |

每个模式和通道各一份观测，只说明这组样本；宿主与Android准备有并行关系，不能把各阶段节省量相加。冷启动证据来自两条命令，不能与本轮一条命令相减后宣称完整队列稳定提速。取消观察时长保持，300秒完整矩阵目标仍未达到。

本轮三次APK安装变为零次，改为恢复后核验。新增可复用快照含33个文件，逻辑大小5,032,152,843字节，文件分配量4,977,111,040字节；此值不表示APFS共享块均由本任务独占。2026-12-15 起，现用快照集中在 `~/Code/images/dsh-plugin/unified-acceptance/dsh-super-code/android/snapshots/`。复用时核对 SDK、APK、渲染配置和快照指纹。本文中的早期快照数据只说明当次结果。本轮没有修改执行器、产品或本机Skill。

本轮执行至首次收据与快照完整性核对的用量快照为18响应、3,829,516输入（缓存3,728,640、未缓存100,876）、10,006输出token，美元未知；不含快照准备、此前诊断和后续交付。覆盖与前轮8项不同，不用两批token直接计算优化比例，完整成本目标仍未达到。

原始报告为外层 `source/validation/dsh-super-code/maintainability-20261203/product-input-mobile-snapshot-r1/Report.json`，准备报告在相邻 `android-swiftshader-base-r1/Preparation.json`。设计目录 `evidence/S6/android-swiftshader-base/Results.json` 保存13份结果摘要、分阶段计时、正常退出、磁盘占用和计量窗口；`Base-after.json`、`Prepare-reuse.json` 分别记录原快照完整性与重复准备结果。此前冷启动结果和失败现场保留。

## 原始失败记录

2026-12-05，使用产品候选 `9d8ac95b2801f372279d154ec153fb3e7c8b40234c305db835c788cbd628b277` 补验官方 Web 的手机远程场景，选中 Go SSH 五项、AA 四项、Relay 四项，不包含 NEXT。此次没有执行任何功能用例，最终为九项阻塞、四项待执行；报告状态为 `interrupted / incomplete`，不能记为通过。

Go SSH 的官方宿主准备完成，但 Android 模拟器等待启动完成超过180秒。模拟器使用 `host` 图形模式，日志同时出现 `TextureDraw: Could not create/link program` 和 OpenGL `0x501`。这些是排查线索，目前尚未证明图形错误是唯一原因。AA 开始准备后，核对本轮 runner 的入口与输出目录，向其发送 SIGTERM，停止继续派发相同配置下的场景；Relay 未开始。整轮耗时251.003秒。

Go SSH 和 AA 的清理收据均通过：宿主控制器正常退出，模拟器及本轮 adb 停止，端口释放，临时 AVD 删除，共用 SDK 保留。AA 临时服务完成回收。原手机容器 `dsh-mobile-pool-1276587e4e3e0441` 保留供后续复用，未下载 SDK、APK 或重复安装官方宿主。容器空闲进程退出码143属于其收尾结果，不表示 DSH 功能验收通过。

本轮使用的外层 `mobile/environment.mjs` 包含其他会话的已有修改，其 SHA-256 为 `5eba8f2f112c257fcb7b24b4c4b72e08b035225eaeab399a4845d68ee73ae773`。该修改按原约定保留，没有纳入交付补丁；因此不能声称本次运行环境与补丁交付内容完全一致。本轮没有修改产品、执行器、本机 Skill 或系统设置。

此后复用原SDK完成独立软件渲染启动诊断，再分别补验Go SSH及AA/Relay，结果见上文。原 `host` 模式失败的唯一原因仍未证明；软件渲染成功不改变macOS签名和Windows运行库各自的前提。

原报告位于外层 `source/validation/dsh-super-code/maintainability-20261203/product-input-mobile-r1/Report.json`。设计目录 `evidence/S7/mobile-recovery/Results.json` 汇总报告摘要、取消依据、两通道清理收据及外层文件身份；私密诊断日志继续留在原运行目录，不复制到交付说明。
