# 外层验收与本机 Skill 的可重放改动

外层 acceptance 和本机 skill 不属于插件仓库 Git。本目录保存本轮补丁、逐文件前后 SHA 以及保守应用入口，避免只有本机修改而无法交付。

## 统一验收平台目录

实体目录为 `~/Code/images/dsh-plugin/unified-acceptance/dsh-super-code/`。执行器旁的 `resources/platforms` 直接指向它。镜像、固定安装及 `cache/` 随平台保存，项目里的评测入口直接指向 `~/Code/algorithm_library/datasets/dsh-plugin/`。

在插件仓库运行 `python3 -B scripts/acceptance/check_storage.py`。脚本核对模型、数据集、验收平台及 Linux 模板挂载，全程只读，不启动 Docker。数据集清单的 `paths` 记录历史入口与库内相对路径。评测脚本直接读取 `~/Code/algorithm_library/datasets/dsh-plugin/` 下的文件。镜像库沿用现有平台登记方式。

算法库内不得有符号链接或 Finder 替身。项目里也不为模型和数据集创建旧路径入口。运行 `node --test test/scripts/checks/acceptance-storage.test.mjs` 可验证这些规则。

`platform-layout` 保存 2026-12-15 基于本机执行器的独立改动。它更新 Windows 启动路径、Android SDK 检查、macOS 安装位置和 Linux 容器只读检查。适用于 [清单](Platform-layout-manifest.json) 中对应的基线。请在插件仓库根目录检查。

```sh
runner='../source/unified-acceptance/dsh-super-code/acceptance'
node scripts/acceptance/integration/apply.mjs --bundle platform-layout --root "$runner"
node scripts/acceptance/integration/apply.mjs --bundle pool-availability --root "$runner"
node "$runner/check-platforms.mjs"
```

先核对第一条 Node 命令的结果。如果显示 `ready`，给这条命令加 `--apply`。等它显示 `already-applied` 后，再用同一方法应用第二条命令的[容器检查补丁](Pool-availability-manifest.json)。已有修改会被保留。补丁不携带本机配置、磁盘或应用。目标机器需将 `resources/platforms` 链接到项目外的统一目录，并核对执行器的 `Resources.json`、平台版本清单和 Windows 控制文件登记。

- `windows/disks` 保存一台虚拟机的两盘和 UEFI 文件。`windows/runtime` 保存启动器、QEMU、Frameworks 和固件。`windows/preparation` 保存准备记录。执行器旁的三项磁盘链接应指向该目录里的对应文件。
- `android/sdk`、`android/snapshots` 和 `android/AndroidSDK.json` 保存 SDK、现用快照和安装说明。保留执行器原 SDK 逻辑路径及缓存入口，防止路径变化使快照失效。
- `macos/hosts` 和 `macos/desktop` 以版本号区分安装。未登记平台目录时，准备命令会停止。
- `linux/Linux-host-volume.json` 登记预装卷。安装模板存放在 `cache/installed-profiles`，按该实际路径绑定到容器。用 `node "$runner/check-platforms.mjs" --docker-inventory` 查看引擎、镜像和挂载，核实后登记为 `linux/Docker.json`。实际镜像和卷留在 Docker。可加 `--verify-linux-hosts` 单独核对运行中容器内的版本。

使用 `node --test "$runner/runtime-inputs.test.mjs" "$runner/pool-export.test.mjs"` 核对缺失输入、容器停止时的行为和安装位置。检查平台只验证输入和现有安装，正式验收仍需指定候选包并运行用例。

### 容器移除后怎样检查

`pool-availability` 改用环境摘要、引擎、镜像、挂载和版本登记 Linux 资源。用 `--docker-inventory` 核对本机清单时，第一次从原格式升级需要把单个容器编号换成 `poolDigest`。确认摘要对应工作卷的 `dsh.acceptance.pool` 标签，保留工作卷和预装卷。以后重建同一环境的容器时无需改清单。

默认检查不会启动或重建容器。当长期输入通过但容器缺失时，输出 `inputsVerified: true`、`preparationRequired: true`，并返回退出码 2。等需要运行 Linux 验收时，在项目的统一验收入口用 `prepare-linux-hosts` 准备一次。准备命令会检查原工作卷的归属，并拒绝复用标签不匹配的同名卷。用 `node --test "$runner/pool-export.test.mjs"` 可以检查这些情况，测试使用临时目录和模拟命令。

## 验收成功后的图形缓存

`graphics-cache` 单独更新成功用例的清理脚本和测试。先按[文件清单](Graphics-cache-manifest.json)核对当前内容。

```sh
runner='../source/unified-acceptance/dsh-super-code/acceptance'
node scripts/acceptance/integration/apply.mjs --bundle graphics-cache --root "$runner"
node --test "$runner/cleanup-graphics.test.mjs"
```

显示 `ready` 时给第一条 Node 命令加 `--apply` 后再运行测试。桌面驱动退出且用例通过后，清理器只检查本次用例的 `electron-data` 和 `home/electron-user-data`。它先核对缓存格式、文件名和文件身份，再逐项删除。发现锁、链接、未知格式或其他资料时保留相应目录。结果写入 `Cache-cleanup.json`。失败用例、共享配置、会话和用户数据保留。

## 以前的增量

批次常开与请求队列使用单独的 `batch-session` 补丁包。先应用原来的 `acceptance` 补丁，再执行 `node scripts/acceptance/integration/apply.mjs --bundle batch-session --root /实际的/acceptance` 核对，准备写入时加 `--apply`。独立补丁保留此前的大补丁及其他会话差异；前摘要不匹配时拒绝覆盖。实现范围、使用方式和实测限制见 [批次会话说明](../../../docs/testing/Acceptance-batch-session.md)。

第二轮优化使用 `throughput` 增量，必须在 `batch-session` 之后应用：`node scripts/acceptance/integration/apply.mjs --bundle throughput --root /实际的/acceptance`。核对后加 `--apply`。它包含保存结果核对、Unix 逐用例取锁、依赖与等待记录，以及启动和睡眠计时；实测范围见 [吞吐优化说明](../../../docs/testing/Acceptance-throughput.md)。

后续 `reuse-scope` 增量在 `throughput` 之后应用：`node scripts/acceptance/integration/apply.mjs --bundle reuse-scope --root /实际的/acceptance`。它按当前平台计算已登记生命周期用例的环境身份，减少其他平台配置变化引起的重复验收；未知输入和原证据校验继续保留。实测与使用方式见[按平台复用验收结果](../../../docs/testing/Acceptance-reuse-scope.md)。

在 `reuse-scope` 之后应用 `batch-reuse`，可在同一活跃批次内沿用已成功退出的 Windows 生命周期用例。使用 `node scripts/acceptance/integration/apply.mjs --bundle batch-reuse --root /实际的/acceptance` 核对，准备写入时加 `--apply`。清单同时登记上一版补丁及已知本地维护版本的前后摘要，两种状态都已重放。用法见[Windows 开机期间复用验收结果](../../../docs/testing/Acceptance-batch-reuse.md)。

```sh
node scripts/acceptance/integration/apply.mjs --bundle acceptance --root /外层/source/unified-acceptance/dsh-super-code/acceptance
node scripts/acceptance/integration/apply.mjs --bundle skill --root /技能目录/dsh-super-code-test
```

默认只核对并输出 `ready` 或 `already-applied`。需要写入时加 `--apply`。已匹配修改后摘要的文件保留，只应用仍匹配修改前摘要的文件，因此可以继续完成部分应用的补丁。任一文件与前后基线均不符时，整批在写入前停止，手工合并该文件，不覆盖其他会话修改。2026-12-06 核对时，本机 Skill 的 6 份文件和外层验收目录的 109 份文件匹配修改后摘要。外层的第 110 份文件 `mobile/environment.mjs` 另有两处模拟器目录清理改动，已原位保留。

`acceptance.patch` 保存统一候选、复验终态、版本独占、Linux/手机持久池、官方 Desktop 内置 Harness 共用及回归测试。`skill.patch` 保存入口说明与按需读取规则。只有默认完整包用于正常分发，外层与 Skill 改动不进入 npm 包。

原统一验收补丁应用后，可按下列顺序核对并应用单容器增量。每次省略 `--apply` 可以先核对文件摘要。Linux 离线用例、手机 DSH 宿主和 SSH 工作区服务共用一个断网容器，复用原镜像、预装卷和工作卷。手机与 SSH 用例只在运行期间打开本机测试端口。

```sh
node scripts/acceptance/integration/apply.mjs --bundle single-linux --root /外层/source/unified-acceptance/dsh-super-code/acceptance --apply
node scripts/acceptance/integration/apply.mjs --bundle single-linux-skill --root /技能目录/dsh-super-code-test --apply
```

从旧版迁移时，先结束验收队列，核对旧离线容器只有保活进程，并保留工作卷及所需证据。移除经核对的空闲旧离线容器时省略 `-v`。运行 `prepare-linux-hosts`，用已有镜像和卷登记新容器，随后核对并移除已停用的手机和 SSH 池。原安装与历史收据继续使用。

日常验收从统一入口复用预装环境。维护环境时，用 `prepare-linux-hosts` 核对规范卷并准备已有镜像的运行容器，用 `prepare-windows-hosts` 核对规范虚拟机或补装缺失的官方 CLI，用 `prepare-macos-hosts` 核对本机预装版本。Android 快照及 AA 网页资源通过 `prepare-android` 准备。候选更新时直接运行统一验收。具体用法随外层 README 一并交付。
Windows 用例的可写目录使用登记的来宾工作盘。系统磁盘上的固定脚本与候选包缓存继续按内容摘要复用。两套候选的实际运行、环境复用及收尾结果见[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)。

已将外层补丁应用到保存的修改前快照，并逐文件核对应用后 SHA；本机目标也按摘要核对。`mobile/queue.mjs` 的快照晚于最初两处 lease 改动，因此 Manifest 明确标注该文件的基线由快照反向恢复；如果目标前摘要不同，应人工审阅这一段，应用脚本不会强行覆盖。其余文件使用原始快照。

回退前保存新证据和已修改文件。只有目标仍匹配本目录的 after 摘要时，才可审阅对应反向补丁；回退代码不会删除环境、用户 profile、持久卷或历史证据。旧入口不具备跨通道唯一宿主锁，回退后不能并行启动同版本宿主。

版本范围配置与代码补丁分开处理，避免把本机路径和历史日志复制进仓库：

```sh
node scripts/acceptance/integration/support-scope.mjs --root /外层/source/unified-acceptance/dsh-super-code/acceptance
```

核对待调整文件后加 `--apply`，会从当前矩阵和三系统宿主映射移除七个退役版本，包括 `0.2.1-rc.1` 至 `0.2.1-rc.4`，并登记 `retiredVersions`。同时按用户要求登记 NEXT 的 `excludedChannels` 和 `excludedCaseIds`，从当前与历史队列排除 NEXT；保留历史用例、其它配置及已安装程序。先结束正在运行的队列，再调整配置。重新执行不会产生额外改动。

补丁使用零行上下文，并由逐文件前摘要保护；应用时需要 `--unidiff-zero`。前摘要不匹配时必须合并，不能靠减少上下文绕过文件身份校验。

登记 0.3.0 时，同时传入 `--dsh030-macos`、`--dsh030-linux`、`--dsh030-windows`，各自指向存放版本子目录的预装根目录。脚本按版本号拼接目录，为 alpha.1、rc.1、rc.2 和 rc.3 添加三平台 Web 用例，并沿用 alpha.4 的 Node 运行时。先核对路径和变更清单，再加 `--apply`。登记本身不会安装 DSH 或执行验收。

登记 `0.2.3-alpha.4` 时，在 `support-scope.mjs` 命令同时传入 `--alpha4-macos`、`--alpha4-linux`、`--alpha4-windows`，值为三个规范安装路径。命令添加三条 Web 生命周期用例和相应 Node 运行时登记。有相应的官方桌面包时，传入 `--alpha4-macos-desktop-sha256` 或 `--alpha4-windows-desktop-exe` 登记桌面用例，Web 同时使用该应用内置的 Harness。先停止现有队列，再加 `--apply`。安装程序和 Linux 只读卷收据仍按外层验收入口的准备流程处理。

Windows 来宾控制程序需要更久才能注册时，可在验收命令上设置 `DSH_ACCEPTANCE_WINDOWS_REGISTRATION_SECONDS`。默认等待 420 秒。`Boot-timing.json` 分别记录等待上限与实际耗时。Windows 来宾核对官方桌面应用内置的 Harness 时，每个应用的启动探测最多等待 90 秒，以容纳 ARM64 虚拟机运行 x64 桌面应用的冷启动。

Windows 预检最多等待 90 秒查询正在运行的桌面应用，并核对预装列表由本次探测生成。官方桌面启动后，另行记录主窗口出现的时间，最多等待 180 秒。工作台保存检查核对编辑器内容、待保存状态清除及真实磁盘内容；状态文字只记录，不等待容易被异步索引覆盖的短暂“已保存”提示。

Windows 官方桌面在页面显示“应用”菜单时，从原生菜单执行“退出”。如果点击“稍后设置”时欢迎窗口关闭，验收器确认原应用连接仍有效，再查找主窗口。菜单打开后找不到“退出”项时，验收器重新聚焦窗口并再打开一次菜单。页面没有“应用”菜单时，验收器核对本轮应用的 PID 和可执行文件路径，再请求 Windows 关闭主窗口。验收仍要求应用进程以状态码 0 正常退出并释放端口。

Go SSH 手机验收先确认“Attach only”和完整的 DSH 填写项都露出在底部“Save”按钮上方，再输入连接信息。遇到 Android 的“DSH Go 未响应”提示，选择一次“Wait”，确认原表单恢复后才继续。重填内容前从字段末尾清除已有文字，并核对重填后的完整文本。

Go SSH 记忆用例切到 Web 后，如果连接指示显示“Disconnected, reconnect now”，通过该按钮重连一次，确认原会话出现后再写入并回读记忆。

Relay 手机验收在官方登录表单里分段输入本轮测试账户的信息。应用明确拒绝登录时，立即记录该结果并执行清理。

历史设置页面驱动通过 `--group=settings --platform=darwin,linux` 运行。执行前在外层 `Resources.json` 的 `browsers` 中登记 `darwin`、`linux` 已有浏览器可执行路径。路径属于本机配置，不写入补丁；Linux 可从项目只读挂载使用缓存浏览器，不需要重建镜像。Windows x64 历史项保留原设备条件。

历史源码与浏览器总项通过 `checks` 阶段引用已有报告。浏览器另传 `--browser-evidence=/统一browser报告`，并同时提供候选绑定的 `--source-evidence=/统一full报告`。两者输入、工具链与构建必须一致；登记脚本发生改变时先复核覆盖再更新SHA，缺断言或跳过不能计通过。

原生外观专项与设置、工作流共用生命周期；相关驱动、Windows依赖上传及PID退出校验包含在补丁中。Skill通用入口保留在 `references/implemented-runner.md`，专项细节放到 `references/implemented-scenarios.md`，按所选场景读取。实际验证结果与未通过条件见 `docs/testing/Maintainability-native-appearance.md`。

真实 SSH 专项的持久服务池及退出校验也包含在补丁中。镜像保持不变，密钥、脚本和项目按轮次外置；复用记录及限制见 `docs/testing/Maintainability-ssh-reuse.md`。

macOS 原生目录选择子场景、精确退出菜单选择和缺失清理收据的诊断也包含在补丁中。相关自动检查通过，真实目录完整流程及新退出方式仍未通过，恢复条件见 `docs/testing/Maintainability-native-directory.md`；不要用旧外观记录代替修改后的生命周期验证。

外层 `README.md` 现在仅说明已实现的唯一安装、持久池、规范 Windows 两盘、复验与短报告。原330行全文保留在 `README-history-20261205.md`，历史容器、差分盘与 NEXT 操作不再作为日常入口。两份文档均纳入补丁，当前共83文件；`mobile/environment.mjs` 的他人既存差异仍排除在补丁刷新之外。

Windows运行库预检补丁新增三文件，当前外层共86文件。本机Skill仍为六文件。`windows/vm.py inputs <磁盘目录>` 只输出实际启动器、QEMU、固件、资源与磁盘路径，`preflight.mjs` 在获取宿主锁和启动VM前检查存在性，不自动挂载镜像。两项新回归及相邻共40项通过；真实缺QEMU环境在269毫秒内阻止17项派发，VM和版本锁均未创建。证据见设计目录 `evidence/S7/runtime-preflight/Delivery-check.json`，这不等于Windows功能验收通过。

设置页面补验又修复了异步路由观察绕过收尾和持久池导出硬链接被拒绝的问题，外层补丁现为90文件。UI观察辅助文件已登记到场景依赖与Windows上传清单；关闭浏览器前等待观察完成，错误仍进入失败收据。持久池与旧卷共用独立文件解包器。67个不同自动检查得到通过结果；Linux13版设置130断言通过，macOS/Windows相关真实UI仍待复验。原失败和恢复依据见 `docs/testing/Maintainability-settings-recovery.md`。

继承收据的入口现已核对来源结束状态、候选SHA和单项收据指纹。15项定向检查通过，已结束的部分失败运行仍可提供完整通过项；异常来源在派发前停止。外层仍为90文件、Skill为6文件，补丁回放通过。详见 `docs/testing/Maintainability-receipt-inheritance.md`。

Go SSH 与 Relay 的普通场景现共用一个官方 rc.5 进程，外层补丁扩展为99文件，Skill仍为6文件，回放摘要全部一致。`mobile/environment.mjs` 中本次共享宿主改动已单独提取，其余既存差异继续排除。13项功能首轮的回收失败保留，修复后两项完整收尾补验通过；不能记成修复后完整13项重跑。详见 `docs/testing/Maintainability-shared-mobile-host.md`。

候选内容核对新增 `candidate-content.py` 及相关测试，外层补丁现为101文件、Skill为6文件，回放通过。统一 `compare-candidates` 只读实际归档并创建报告，不授权跨候选宿主沿用。适用范围与未完成门槛见 `docs/testing/Maintainability-candidate-content.md`。

Linux手机宿主的官方安装步骤已独立为 `mobile/linux-profile-installation.mjs` 并纳入安装模板身份；外层补丁现为107文件，Skill为6文件，全部回放SHA一致。真实三项首次安装与后续模板命中、正常退出均通过；每轮活动副本仍会复制。详见 [安装缓存身份修复](../../../docs/testing/Maintainability-install-recipe.md)。

Linux手机活动安装复用与收尾分支已纳入补丁，当前110个外层文件、6个Skill文件，回放SHA一致。目录按版本占用，文件修改或异常退出保留现场，显式恢复只处理原池内的已停止使用者。实现与实测范围见 [活动安装复用](../../../docs/testing/Maintainability-active-installation.md)。

工作台历史性能已接入统一入口。补丁回放核对了 114 个外层文件和 6 个 Skill 文件，逐文件 SHA 一致。`mobile/environment.mjs` 的他人既存差异仍排除在更新之外。性能输入由清单按 SHA 校验，运行时复用现有基线、历史协议和浏览器资产。真实演练结果及恢复条件见[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)。

Windows ARM64 官方 Desktop 目录选择通过 `--only=win32-desktop-latest-directory` 单独执行。驱动用该版本的规范虚拟机和官方安装，在来宾图形会话中检查原生对话框的进程归属、焦点和关闭，再核对插件配置。117 个外层文件与 6 个 Skill 文件的补丁已按摘要重放。实跑结论见[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)。

Go SSH 自动恢复通过 `--only=mobile-followup-20261126--go-reconnect` 执行。用本轮登记的 Go APK 和规范 Linux rc.5 Web 宿主，验证后台返回和宿主冷重启后原会话自动恢复。更新后的补丁已重放核对 118 个外层文件和 6 个 Skill 文件。[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)

Go SSH 原生切 Web 通过 `--only=remaining-acceptance-20261126--ssh-phone-native-and-web` 执行。场景核对两次会话目标、任务和记忆面板，以及原生插件设置的 Web 目标。补丁重放核对 119 个外层文件和 6 个 Skill 文件。四轮实测及失败条件见[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)。

Linux 真挂载专项由统一入口 `--only=linux-sshfs-rc5` 派发，复用规范 Linux rc.5 宿主卷和已登记的 SSHFS 夹具。在隔离容器中运行真实 SSHFS/FUSE，保存恢复、卸载、重挂及清理收据。[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)

Windows ARM64 离线运行使用 `--only=win32-package-runtime-offline`，复用规范来宾与版本锁，从冻结包检查并发初始化、资源哈希、NTFS 命令链接、真实 Bash、损坏拒绝和恢复。外层执行器 122 个文件与 Skill 6 个文件已按摘要重放。[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)

Go SSH 接受单次命令指定的 `--go-apk=<文件>` 和 `--go-apk-sha=<摘要>`。仅选择 Go SSH 场景，使用冷启动模拟器和现有规范宿主。执行器在计划和收据中记录 APK 摘要，并依据实际客户端输入检查结果能否沿用。[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)

工具方案通过 `--only=darwin-tool-profiles-rc5,linux-tool-profiles-rc5` 补验，复用规范的官方 Web 宿主及版本占用登记。两端验证 Native 官方 Tools 服务与 PTC `run_code` 在同参数下分别允许写入、禁用后明确拒绝且不再写入。交付补丁 127 个外层文件已按摘要重放。用于本机核对的外层 `mobile/environment.mjs` 保留其他会话的已有差异。本机 Skill 6 个文件核对通过。[统一验收进度](../../../docs/testing/Maintainability-unified-closeout.md)
