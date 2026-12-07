# 构建、适配器与验收维护

本分支从 `7aceee3a` 改造构建和验收。默认 npm 分发仍包含全部离线运行依赖、七组 Skill、Windows 资源及对应源码；资源拆分只提供内部原型，不改变用户安装方式。

## 选择检查并固定候选

| 命令 | 实际范围 |
| --- | --- |
| `npm run check:plan` | 列出检查 ID 和全部测试文件，不执行 |
| `npm run check:fast` | 架构、类型、Skill 清单、`test/core`、独立 JS |
| `npm test` | 上述检查、全部 TS、Python 存储、冻结包内容及空缓存离线安装 |
| `npm run check:browser` | 递归登记的独立浏览器脚本，先核对构建 |
| `npm run candidate:build` | 生成完整候选及身份，不表示验收通过 |
| `npm run check:package -- --candidate /路径/Candidate.json` | 使用该冻结包检查分发，要求工作区输入相符 |

构建在专用空目录完成，发布输出失败时恢复上一份输出；改名不会遗留旧 JS。源码、资源、配置、锁文件、实际工具版本和输出分别记录摘要。`Candidate.json` 绑定唯一 tgz；包与离线安装读取它实际展开的内容，不能用工作区内容代替。

所有日志和机器报告写入 `.development/checks/run-*`，终端只返回摘要。`npm test` 已含分发检查，后面不用再紧接一次 `pack:check`。CI 的 push/PR 只运行 fast，手动选择 full 才运行完整源码与分发；真实 DSH、浏览器和外部设备另行记录。该 workflow 在本地准备，不代表已经在远端运行。

## 复用检查结果

在相同入口添加 `--previous /原Report.json`。已明确输入范围的类型、架构、Skill 检查按组匹配；其他组保守纳入全部登记输入。所有组都纳入 runner、命令、工具链和环境摘要，日志必须保持原 SHA。包检查始终实跑。收据保留 `execution=fresh/reused`、`testedCandidate`、`currentCandidate` 和 `originalRun`。

浏览器检查另外记录 `browserInputs`：显式 `SC_TEST_EXECUTABLE`、样式和窗口脚本的真实路径、内容SHA及执行权限。相同路径的内容改变也会使组级和逐脚本收据失效；执行结束再核对一次。默认浏览器安装、外部候选/基线目录及未知 `SC_TEST_*` 条件尚未建立完整身份时，保守禁用沿用，短摘要给出原因。该记录只覆盖显式执行文件，不等于完整系统或浏览器安装树的证明；环境维护改变浏览器依赖时使用 `--force`。

新选择规则先添加 `--shadow`：输出是否可沿用，但实际仍执行完整选择范围。`--force` 禁用沿用。新增动态依赖必须登记；不确定时保留整组依赖。复用只降低重复执行，不减少 `npm test` 的覆盖。类型与资源改动以外的跨候选真实宿主跳过没有默认启用。

`--mode plan` 输出每组检查的 `dependencies`，说明输入目录、执行代码、构建及候选前置步骤。Python 存储检查只依赖 `runtime/storage` 和执行入口。源码、脚本及浏览器组仍包含动态输入，使用完整清单。检查收据保存相同声明，便于核对为什么沿用或重新执行。

已用隔离副本中的真实行为故障核对完整执行与按需复验：工具业务规则、宿主结果协议、共享依赖分别检出相同的 8、50、10 项源码失败，相关检查没有漏选。共享依赖身份改变时全部检查重新执行。故障包仅用于实验；共享依赖实验不代表官方升级兼容。业务对照另遇到一次离线安装超时，保留原失败并只补包检查。单对耗时受缓存和负载影响，不能据此承诺稳定提速。

产品构建排除只消费产物的 `scripts/acceptance`、`scripts/updates` 和已登记检查工具，候选与测试输入仍完整记录这些文件。构建器、输入读取、进程执行及 Skill 生成脚本保留在构建身份内。新增构建依赖时同步核对 `identity.mjs` 的职责声明，未知文件保守使缓存失效。

## DSH 更新应修改哪里

纯工具选择规则位于 `src/core/tool-policy.ts`。`src/dsh/adapters` 负责加载宿主模块、获取能力、注册工具、调用执行器以及旧版注入兼容；服务初始化和重新注册时更新适配。DSH 新协议从已有三个能力分支扩展，业务不接收官方 `Agent`、`ScopeKey` 或 `ToolDefinition`。

会话证据通过 `core/session-evidence.ts` 的事件与来源接口进入 `core/evidence-reader.ts`，按页读取和关联。`core/tool-evidence.ts`、`core/host-messages.ts` 保留公开兼容门面，内部调用不再依赖门面。预设共享定义位于 `dsh/preset-schema.ts`，文件规则位于 `workbench/file-rules.ts`，已解除两组运行时循环。 保存入口的行为与耗时对照见[保存性能补测](Maintainability-save-performance.md)；当前文件结果一致，但共享负载使稳定性能结论仍未确定。

`scripts/checks/architecture.mjs` 检查四个已迁移纯模块的宿主导入边界，并检查全部源码运行时循环。它不是“所有 core 都已无宿主依赖”的证明。新增适配器优先使用已有策略、工具注册和事件测试，按实际影响补真实宿主协议族；单元替身不能代替平台验收。

## 增加或更新 Skill

七包唯一登记表是 `builtin/skills/catalog.json`：设置键、运行目录、许可证、上游与更新政策在此维护。版本和 revision 继续取各包的 `distribution.json`。人工固定包仍显示检查状态，但不会被自动联网升级。

运行 `npm run skills:build` 更新转换资源、工作流目录和 `resources.json`。资源摘要与 npm 实际分发一致；PStack 按已有 `.npmignore` 排除未适配上游副本，完整 DSH 适配内容保留。分发检查逐包校验文件集合、内容与可执行位，新增忽略规则不能静默遗漏资源。

本地资源导入使用 `node scripts/skills/import-resources.mjs --store /专用资源库 --directory /已解包资源目录 --package <catalog中的ID>`。它校验受信清单、拒绝链接和路径越界、暂存后原子发布；重复导入幂等。用户修改过的已同步 Skill 保留原保护规则。正常入口使用 DSH 专用目录下的资源库，已有启用开关保持；导入后重新启动以发现资源。

`scripts/skills/split-prototype.mjs --candidate /路径/Candidate.json --output /新目录` 从已验完整包生成精简主包与独立资源归档，保存不同 SHA 和大小，并验证元数据、缺资源及本地导入。它只用于内部验证，不发布、不改默认渠道。官方 macOS Web 管理器已验证精简包新装、从完整 0.4.4 升级、导入中断后重试，以及已启用 Skill 和用户修改的保护。跨系统推广精简分发前，仍需验证相应的官方安装器。

## 外层验收与唯一宿主

最新完整包的当前范围、Linux 与手机合批结果和 macOS 退出复验见[统一验收进度](Maintainability-unified-closeout.md)。

外层脚本在 `source/unified-acceptance/dsh-super-code/acceptance`，不属于本仓库 Git。独立目录登记验收配置、固定资源、每轮输出及历史证据。旧入口通过同一目录的链接供旧命令读取。改造补丁和前后摘要保存在 `scripts/acceptance/integration/`，按其中说明核对基线后应用。项目入口接收显式 `--candidate=/包.tgz` 和 `--source-evidence=/源码Report.json`，或显式 `--build-workspace=<Suite.json 中登记的工作区 ID>`。选择场景使用 `Suite.json`。当前支持范围调整为 16 版；`retiredVersions` 排除已退役版本的当前与历史派发，原历史证据保留。配置变更通过 integration 中的 `support-scope.mjs` 重放，不把本机宿主路径写进代码补丁。

`status --output=/运行目录` 只读短摘要。`finished + incomplete` 表示就绪任务已结束而验收有缺口；相同条件继续请求不再重开环境。恢复前先记录条件变化，使用 `--resume-condition=/条件.json`；明确失败用 `--retry=ID,...`。行为输入变化使用新目录，保留旧证据。`Recovery.json` 和导出暂存目录要求先核对副作用，不能盲目删除。

Android 模拟器在 `host` 模式下启动失败时，先保留失败并单独验证软件渲染启动及正常退出，再用新输出目录加 `--android-graphics=swiftshader` 补缺项。也可显式选择 `host`；参数仅作用于本次运行，不写共享 `Resources.json`，并参与运行和快照身份。`prepare-android` 与后续 `run` 必须使用相同模式才能复用快照。报告的 `executionContext.mobileAndroid.graphics` 记录实际模式；启动成功不能代替手机功能验收。现有结果见[手机补验记录](Maintainability-mobile-recovery.md)。

手机队列恢复专项可使用 `--interrupt-after=phone-allow`，在已选择场景的成功完整收据写入后暂停派发。外部监督程序等待通道目录的 `InterruptionReady.json`，再向本轮统一入口发送SIGTERM；30秒内未收到信号会失败。确认中断退出和清理成功后，保留原候选、场景、参数及输出目录，加真实的 `--resume-condition` 续跑；原收据应保持不变，完成后再次执行不新增attempt。这个开关不用于普通验收。历史 `queue-resume` 总项通过 `--queue-evidence=/恢复证据.json` 核对已有专项，无需再次启动手机。生成证据使用 `node queue-evidence.mjs collect <恢复summary.json> <真实signal.json> <完成后noop.json> <新proof.json>`；三个输入由外部监督程序记录，原始报告、attempt、清理及用例文件仍须保留。入口核对候选、源码、原收据摘要、真实SIGTERM和续跑选择，伪造UI取消或缺清理不能通过。原始文件内容或attempt数量变化会使沿用身份失效；该证据只证明记录时的验收器行为，报告保留原运行fingerprint。

查看本次可执行矩阵，用 `plan --scope=current --compact`；执行同一矩阵，用 `run --scope=current`。两者均沿用相同的候选和源码证据参数。包含 macOS 原生桌面时加 `--allow-foreground`。摘要列出当前用例数和范围外的历史定义数，完整清单可省略 `--compact` 查看。默认 `--scope=all` 也列出缺执行器的历史用例。

Windows输入分别保存：候选tgz使用完整包SHA作为名称，脚本使用内容摘要作为目录，pnpm缓存由验收环境共用。改变并发数或所选用例不会复制同一个候选；改变候选不会重建未变脚本和缓存。Windows环境收据的 `inputs`、`filePreparation` 记录路径、命中及下载字节；该计量只覆盖执行脚本与候选包，控制消息、宿主清点及结果回传另计。旧测试目录和证据保留。

官方桌面与 Web 的 `Result.json.timing.phases` 统一记录 `install` 和 `host-start`。手机的准备计时保存在通道 `Result.json` 和 `Host-startup.ndjson` 中，同一通道多个场景共用准备过程，汇总时只计算一次。`MobileHostExits.json` 同时包含 SSH 等服务，统计 DSH 主进程时须按 `MobileHostProcesses.json` 的 PID 匹配；有冷重启时另核对 `Cold-restart.json`，不能把全部退出项都算作 DSH。模板命中的 `installation.durationMs` 是原安装耗时，本轮只计算准备与复制耗时。

在新输出目录追加 `--inherit-from=/原运行目录` 可以沿用已通过的宿主结果。运行器逐项核对候选、用例输入、原始证据摘要及环境清理。源码检查的 `--previous` 接收报告文件，宿主验收的 `--inherit-from` 接收运行目录。

跨包前置调查使用统一入口 `compare-candidates`，核对实际归档内容和属性，不启动环境。输出内容等价本身不授予沿用资格；完成源码绑定、当前包生命周期与影子验证后，已登记 Linux Web 设置场景可受限跨包沿用。其他组继续要求同候选。比较命令见[候选内容核对](Maintainability-candidate-content.md)，门槛、实测和范围见[跨候选设置验收](Maintainability-cross-candidate.md)。

同时选择普通 Go SSH 和 Relay 场景时，两通道共用一个官方 rc.5 进程、profile 和版本锁，独立保存会话与事件；队列负责最后的正常退出和安装副本回收。冷启动、精简及中断专项保留原流程。已完成的功能证据、首轮收尾失败和两项补验分别见[共享手机宿主记录](Maintainability-shared-mobile-host.md)。

原生外观专项由 `plan --group=native-ui --compact` 列出，执行时选择已登记的 `*-appearance` ID。它复用官方 Desktop 安装与版本锁，通过真实设置界面切换中英文和浅深主题，检查插件工具页、关闭重开及正常退出后的冷启动。外观写入只执行一次，再等待页面语言和颜色实际更新；旧版设置页因刷新关闭时最多恢复一次导航。历史总项仍包含系统对话框与其他平台要求，子场景通过不能代替总项。

桌面退出按本轮PID及程序路径识别目标：macOS按应用名称匹配对应菜单和完整退出项，Windows调用目标进程的原生Exit菜单。macOS新菜单方式尚待真实桌面复验，现有自动测试只证明选择逻辑；详情见[目录选择专项](Maintainability-native-directory.md)。请求失败仍限时清理本轮进程；强制清理保留失败，不算正常冷重启。`hostExits` 记录退出方式、错误、端口、观察器和进程是否消失。Windows安装使用90秒单次请求上限，超时保留现场，不自动重新安装。退出后仍需恢复锁时，核对原进程及虚拟机关机收据后保存恢复记录。

历史正式宿主工作流使用 `--only=main-full-20261125--workflows`，复用macOS官方0.2.2-rc.5和已登记浏览器，检查Matt/PStack摘录与保存、OpenSpec、窄屏和200%缩放。它与设置页面共用 `drivers/ui-unix.mjs` 的官方安装、启动、取消和清理逻辑；候选逐文件校验，测试夹具只写入本轮profile。确定性子会话记录属于界面测试，不代替真实模型验证。

历史官方元数据项 `main-full-20261125--upstream` 与依赖复查项 `main-full-20261125--dependencies-recheck` 使用 `--upstream-evidence=/更新检查报告.json`。报告来自候选工作区的 `node scripts/updates/run.mjs --report /新报告.json`，记录全范围目标、检查时间和本地元数据摘要。统一入口要求Skill与dependencies查询完整，且package.json、锁文件、七包元数据与许可证匹配候选源码收据。查询失败或部分范围不能通过；待审查的升级仍在`blockedUpdates`中，不据此批准升级。沿用报告只代表记录日期的检查；需要刷新时生成新报告并使用新验收目录，此项的输入摘要随之改变。这个检查不启动DSH，也不改依赖。

以“系统 + DSH 版本”取得独占锁；同版本不同通道串行，不同版本按资源按需并行。Linux 离线池与 Go SSH、AA、Relay 手机网络池共用同一份只读官方宿主卷，各自持久复用容器；AA 桥接插件的依赖单独进入测试 profile。官方桌面版有对应 Web 用例时，两条入口使用应用内置的同一份 DSH。macOS 首次从已登记的官方归档解包到持久缓存，后续核对签名和摘要后直接复用。Windows 在规范磁盘使用已登记的官方应用。候选与脚本外置，不进入镜像。宿主操作失败且清理未知时保留锁。Windows 只允许 shared 模式并直接使用登记的规范可写磁盘，不按轮次创建 overlay；进入旧版或外部人工入口前仍须核对进程冲突，统一锁不能控制未接入入口。

已有固定五场景的六轮交替实测：macOS/Linux 各两版加 Go SSH 允许操作，30 次执行全部通过。将两个系统的并发数从各 1 改为各 2 后，观测墙钟中位数从 186.000 秒降到 127.847 秒；启动额度同时从 2 调为 3，但实际峰值始终为 2，不能据此增加默认启动额度。六轮分别复用同一个 Linux 池和手机池，清理通过。该结论只覆盖这五项，不能外推全矩阵；详细原始证据见设计目录 `evidence/S6/Mixed-scheduling-report.md`。

## 低 token 执行与回退

程序完成等待和汇总，按执行队列实时读取结果，不等整个平台结束才更新通过数。正常路径启动一次、等待原句柄、读一次摘要；失败才按 ID 读取有限日志。`scripts/checks/usage.mjs` 从显式清单收集每响应用量，以 provider 和响应 ID 去重，不累加继承的 thread 总量。验收代理、诊断和被测模型分账；缺日志或价格写未知，不能把日志字节当 token 或美元。

失败诊断可使用 `explain <failureId> --output=<原目录> --snapshot=<摘要snapshot>`，按需选择报告中登记的文件读取有限尾部或分页。成功摘要补全候选、实跑/沿用和清理统计，输出上限2 KiB；失败及解释最多8 KiB。具体参数和实测见[失败 ID 诊断](Maintainability-failure-explain.md)。

用量报告的 `complete` 只表示所列来源与时间窗口内的字段完整性。任一来源无匹配记录、缺输入/缓存/输出/推理/总量字段、时间戳不明或子集计数越界时，报告保持不完整并保留已知总量；`sourceCoverage` 显示各来源的匹配条数。零匹配可能是日志在该时段未活动，不能直接断定丢失请求或零费用。时间窗口按实际时刻比较，接受带时区的 ISO 时间；无效或倒置窗口在读取前拒绝。旧统计保留，复核写新报告；token 明细完整仍不证明已包含所有会话，也不代表美元已知。

遇到选择器漏选时用 `--force`，恢复保守范围；遇到资源导入问题继续使用默认完整包；遇到复用环境异常保留现场和恢复收据，不能复制第二份同版本宿主绕过锁。所有失败、阻塞、未测和原受测候选保留在报告中。

今后的验收覆盖官方 Desktop 和 Web，DSH NEXT 桌面和手机通道已退出验收。Suite 的 `excludedChannels`、`excludedCaseIds` 同时约束当前和历史用例派发。Go SSH、AA、Relay 使用 Web 宿主，继续按约定验证。

历史组件项 `main-full-20261125--components` 接收 `--components-evidence=<Components.json>`。先用外层 `component-inventory.py --candidate <冻结tgz> --source-evidence <full报告> --baseline <指定旧tgz> --output <新目录>` 生成清单；已有缓存可通过本次命令的 `npm_config_cache` 环境变量复用。采集器直接读取归档，保留全部文件摘要和package.json，区分实际安装组件与benchmark、模块格式等内部元数据，只对安装组件核对锁版本。报告保留基线差异、敏感内容扫描和16个官方元数据查询；GitHub没有稳定发布时读取含预发布版的发布列表，明确记录选择方式。已复核文档示例仅在路径、文件SHA和检查类别均匹配时沿用结论，源码变化会重新要求检查。查询错误、未解释扫描命中或锁版本不一致均失败。统一入口检查候选、源码、采集器、查询清单及文件清单摘要；报告和基线变化会影响此项。清单通过不代替安装、模型或设备行为验收。

Linux手机通道现复用经过内容核对的活动依赖目录，每轮保留独立配置和会话；安装身份、故障恢复与实测见[活动安装复用](Maintainability-active-installation.md)。

活动安装改用有界并发核对。两棵实际共享挂载文件树的对照结果与 13 项手机完整复验见[活动安装文件核对耗时](Maintainability-active-tree-io.md)。

官方 Linux rc.5 在两个 0.5.0 候选包之间切换后，Go SSH 设置用例的通过收据在中断和续跑期间保持一致。运行条件与逐阶段耗时见[候选包切换与中断续跑](Maintainability-active-switch-resume.md)。

Linux手机模板现将实际官方安装配方纳入身份，运行目录和观察器变化可以复用安装结果；适用边界及补验证据见[安装缓存身份修复](Maintainability-install-recipe.md)。

旧候选的 17 项手机用例分两轮完成。各用例的原始结果、运行配置和 NEXT 的范围变更见[手机历史覆盖表](Maintainability-mobile-historical-coverage.md)。

最终完整65d候选的Go SSH、Relay和AA共13项已在同一配置下新实跑并完整收尾通过，耗时581.857秒；相同命令0.742秒返回原报告。共享rc.5进程、取消观察、快照、成本及范围见[最终包手机整组验收](Maintainability-final-mobile.md)。

当前候选65项的实测与限制见[2026-12-04验收记录](Maintainability-acceptance-20261204.md)。首次失败及修复分开保留，52项Desktop/Web沿用后只重跑13项手机场景；成功复验的累计输入目标仍未达到。

工具策略、三协议注册及官方宿主进程启动的旧新对照见[工具适配性能补测](Maintainability-tool-performance.md)。样本未观察到可重复的额外调用或启动成本；测量范围和波动限制见该报告。

真实 SSH 服务改为持久容器复用，两轮原有 8 项断言及旧密钥拒绝、旧证据保持均通过；使用方式和恢复条件见[SSH 复用记录](Maintainability-ssh-reuse.md)。

浏览器检查支持按脚本沿用：只改测试时，已核对且未变的脚本可直接引用原收据；新脚本和未知读取范围保守执行。实测与首次失败说明见[浏览器复验记录](Maintainability-browser-reuse.md)。
