# dsh-super-code

中文 · [English](README.en.md)

[![npm 总下载量](https://img.shields.io/npm/dt/dsh-super-code?label=npm%20downloads)](https://npmtrends.com/dsh-super-code) [![npm 当前发布版本](https://img.shields.io/npm/v/dsh-super-code)](https://www.npmjs.com/package/dsh-super-code) [![支持 18 个 Harness 版本](https://img.shields.io/badge/Harness-18%20versions-blue)](docs/Compatibility.md) [![许可证：Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

更聪明、更节省、更好用的 DeepSeek Harness 编程工具，包含 Super Code 编程预设、代码工作台、工作流工作台、Windows 兼容、远程支持以及更多功能。

[安装](#3-安装) · [开始使用](#4-开始使用) · [工作流说明](docs/Workflows.md) · [兼容性](docs/Compatibility.md) · [评测](#5-评测)

# 1 主要功能

## 1.1 Super Code 预设

一个预设搞定编码任务。

1. 批量工具调用：PTC 模式增强，支持批量调用工具。
2. 分层记忆：任务、项目经验和全局偏好分层管理。
3. 上下文预算：默认使用效果更好的压缩预算。
4. 删除保护：默认提示 Agent 使用删除至回收站，避免直接删除无法恢复。
5. 工具自定义：支持手动调整预设能够使用的工具，修改及时生效。
6. 配合 `dsh-ssh-workspaces` 使用远程项目。全量模式在服务器上运行 Super Code。轻量模式保留任务和记忆工具，通过 `remote_bash` 执行命令和修改文件，不支持子 Agent 和工作流工具。[查看使用说明](docs/UsageGuide.md#远程项目)。
7. dsh-Go / NEXT：支持从 dsh-Go / NEXT 的远程会话调用工具、管理任务和记忆。[使用说明](docs/UsageGuide.md#dsh-go--dsh-next-远程控制)。
8. MCP 连接：支持 MCP 的 AI 编码工具可以把任务交给 DSH 执行。此功能默认关闭。
9. 预设强度：均衡模式沿用 0.4.X 行为；增强模式使用接近官方标准的 Token 获得更高通过率。支持全局默认和按对话选择，修改在当前轮完成后生效。

**不同版本的评测题目可能有变化。例如，去掉各方案都能答对的题目后，通过率可能下降。比较版本效果时，请看相同题目、模型和设置下的结果。**

> 旧 100 题评测均使用 SWE BENCH PRO V1 的 HARD 100 进行，V2 版本为官方进行了升级并修复了题目、验证代码等问题。
>
> 但是经过测试，绝大部分都能直接回答出来，没有区分度，为了更严格的测试，引入了 LarryE135/dsh-bench 作为新的评测基准。
>
> Dev27：SWE BENCH DEV 有错误的/有镜像的27题（也就是DEV 35题中去掉了都能答对的题目，和怎么都答不对的题目）。
>
> Pro V2：SWE BENCH PRO V2 中剔除了直接调用ds-v4.1-flash就能答对的题目，只剩下8题。
>
> Test100：LarryE135/dsh-bench 的插件评测基准，涵盖长任务、编程、日常办公等，根据分类、题目，平均各个维度，提取了60题作为开发使用，100题作为评估使用（也就是Test100）。
>
> | 题集与指标 | 官方标准 | 官方 PTC | 0.4.X（均衡模式） | 0.5.X（增强模式） |
> |---|---:|---:|---:|---:|
> | **开发 35 题 · 通过数** | 5/35 | 4/35 (-20.0%) | 5/35 (0.0%) | **7/35** (+40.0%) |
> | ↳ Dev27 | 0/27 | 0/27 (0.0 个百分点) | 0/27 (0.0 个百分点) | **1/27** (+3.7 个百分点) |
> | ↳ Pro V2 | 5/8 | 4/8 (-20.0%) | 5/8 (0.0%) | **6/8** (+20.0%) |
> | 开发 35 题 · Token 总量 | 1,889.18 万 | 1,950.02 万 (+3.2%) | 1,655.38 万 (-12.4%) | 1,897.11 万 (+0.4%) |
> | 开发 35 题 · 模型请求 | 584 | 566 (-3.1%) | 471 (-19.3%) | 616 (+5.5%) |
> | 开发 35 题 · 累计求解耗时 | 92.8 分钟 | 73.0 分钟 (-21.3%) | 74.3 分钟 (-19.9%) | 141.3 分钟 (+52.3%) |
> | **Test100 · 通过数** | 86/100 | 83/100 (-3.5%) | 86/100 (0.0%) | **89/100** (+3.5%) |
> | Test100 · Token 总量 | 1,840.89 万 | 1,915.94 万 (+4.1%) | 1,713.09 万 (-6.9%) | 1,729.85 万 (-6.0%) |
> | Test100 · 模型请求 | 977 | 872 (-10.7%) | 886 (-9.3%) | 962 (-1.5%) |
> | Test100 · 累计求解耗时 | 158.2 分钟 | 144.0 分钟 (-9.0%) | 162.3 分钟 (+2.6%) | 138.3 分钟 (-12.6%) |

[历史结果汇总](#54-历史结果汇总) · [评测题集与运行方法](https://github.com/ArtlexYoung/dsh-super-code/blob/main/eval/preset-strength/README.md)

## 1.2 扩展面板
### 1.2.1 代码工作台

现在，你可以在 dsh 中阅读与编写代码了。

1. 代码编辑：接近 IDEA、VS Code 的轻量级体验，都是你最熟悉的。
2. **Git** 支持查看差异、追溯函数历史、管理分支和推送改动。在差异中选中一段代码，点击「本段批注」。你可以把多个文件的批注一起加入对话草稿，核对后再发送。
3. 索引优化：做了很多的缓存、索引、异步等优化提升工作台性能。
4. 学习模式：结合当前项目讲解代码和实现思路。
5. 更多功能等待你的发现...

[![代码工作台：文件树、编辑器、文件结构和对话](docs/images/readme-workbench-zh.png)](docs/images/readme-workbench-zh.png)

### 1.2.2 工作流控制台

在「设置 → Super Code 模式 → 预置 Skill」启用对应的工作流后，才会出现。

1. Matt：用任务卡拆解工作、安排依赖并记录验收结果。
2. PStack：按主题记录现状、设计决定、开发安排和检查结果。
3. OpenSpec：浏览项目中的变更目录、提案、设计、规格和任务进度。

<details open>
<summary>Matt 任务卡</summary>

[![Matt 任务卡](docs/images/readme-workflow-mattpocock-zh.png)](docs/images/readme-workflow-mattpocock-zh.png)

</details>
<details>
<summary>PStack 工作笔记</summary>

[![PStack 工作笔记](docs/images/readme-workflow-pstack-zh.png)](docs/images/readme-workflow-pstack-zh.png)

</details>
<details>
<summary>OpenSpec 变更文档</summary>

[![OpenSpec 变更文档](docs/images/readme-workflow-openspec-zh.png)](docs/images/readme-workflow-openspec-zh.png)

</details>

[工作流使用指南](docs/Workflows.md) · [自动更新内置 Skill 与依赖](docs/Workflows.md#自动维护内置资源)

> 预置 Skill 中内置了 Matt Pocock Skills、PStack、OpenSpec 和 grill-me。「前端 Skill」分组包含 oil-ui、UI UX PRO MAX、taste-skill 和 impeccable。默认关闭，修改及时生效。

## 1.3 Windows 兼容

解决 Windows 使用中的常见问题，默认生效。

- 命令兼容：通过使用内置 Bash 替代 PowerShell，提升大模型命令执行成功率。
- 工作区权限检查与修复：如果存在对话的工作区（文件夹）中程序打不开或启动崩溃的情况，可以在「设置 → Windows」扫描本地 NTFS 工作区并进行修复。

# 2 最近更新

**0.5.9** 新增对 DSH `0.4.0-alpha.1` 的支持。

- **独立复查**可以从 Git 变更中添加文件。复查磁盘版本前会提示哪些文件尚未保存，复查开始后也会标出主会话再次修改的文件。单独复查暂存区时，只提交预览中的要求和差异，包含已暂存的删除。
- **任务与协作**支持把一条要求及关联的文件、检查结果保留到后续回合，也能将未完成工作整理成可编辑的交接草稿。共享任务可查看负责人变化，同一文件由多名智能体修改时可分别查看本轮改动片段。
- **检查与排错**按实际命令和参数区分重跑，避免同名检查掩盖先前的失败。一次检查可定位多处报错、回看上次结果，并为可识别的 pytest 和 Jest 失败用例生成重跑参数。执行记录支持逐处匹配和继续查找更早的内容。
- **项目记忆**可以暂停和恢复单条约定，也可以让约定只在指定 Git 分支生效。记忆全文或选段可以一次性加入当前对话草稿。
- **搜索与替换**支持只在 Git 变更文件中查找，选取多处结果合并引用到草稿，自动合并重叠的代码行。全局替换可跳过同一文件内的个别匹配。
- **代码导航与恢复**新增源码书签和可选的本地保存历史，旧版本可按段恢复到编辑区。JS 和 TS 文件支持查看直接调用关系，移动或重命名前可预览相对导入路径的变化。
- **Git 审阅**支持按文件名和路径筛选，批量暂存只处理列表内文件，提交前会提醒隐藏的已暂存文件。可比较当前分支与本地基准分支的累积改动，单独保存分支批注，并按提交号、作者、说明或路径查找更早的提交。
- **差异与冲突**支持并排比较图片、临时折叠仅行尾空白不同的代码行，以及在解决冲突时查看共同原文。工作区恢复干净后，仍可找回未发送的批注。
- **网页与终端**支持框选网页局部画面、预览并复制为 PNG。修复了 Windows 内置 Bash 启动检查在文件被占用且即将超时时重复尝试的问题。

**0.5.8** 新增对 DSH `0.3.0-rc.5` 的支持。

- **Git 审阅**统一按段批注和暂存的选区，支持从批注回到原段、从差异定位源码。长差异折叠大段未改动的内容，窄窗口使用上下对比。「下一文件」按筛选后的列表顺序切换。
- **批注与还原**支持按完整条目分批将跨文件批注加入草稿。草稿带有附件或引用，或输入框正忙时，暂缓写入 Git 批注和网页标注。还原未跟踪文件时新增删除确认。
- **任务与检查**优先显示正在执行的操作、近期异常和主会话本轮修改的文件。新增未提交差异、失败日志片段、源码定位和诊断草稿。同名检查通过后，之前的失败标为历史异常。
- **复查、协作与记忆**显示独立复查草稿遗漏的文件、委派状态和各 Agent 的最新操作。记忆详情显示本轮带入的摘要、来源和旧标题，编辑项目约定时可查看相似约定。
- **工作流草稿与引用**替换已编辑的工作流说明前会先确认。跨回复选区的引用和摘录限定在所选回复内。
- **快速对话**新增文件路径和问题摘要搜索，关闭搜索后恢复列表滚动位置。源码选区变化时标记对应记录，并保留原问答。
- **工具设置与界面响应**内置方案默认收起执行方式、Shell 和工具清单。工具设置隐藏时暂停状态查询，收起的工具输出延迟到展开时渲染。

**0.5.7** 可以逐项关联本轮要求、改动文件和检查结果，确认后可启动独立只读复查。Git 保留未变化文件的已查看标记，切换工具方案前可以预览差异。

**0.5.6** 修复了 Super Code 预设下[电脑操作工具调用失败的问题](https://github.com/ArtlexYoung/dsh-super-code/issues/9)，模型调用已列出的 `cua_run_code` 时不再误报 `UNKNOWN_TOOL`。

**0.5.5** 新增对 DSH `0.3.0-rc.4` 的支持，并通过 macOS、Linux 和 Windows 的 Web 验收。

[完整版本记录](docs/Changelog.md)

版本号采用「主版本.效果版本.维护版本」。第二位变化表示编码效果或效率有提升，第三位用于修复、界面和兼容性更新。发布前会运行回归测试，因此更新间隔可能较长。

# 3 安装

当前开发分支适配以下 23 个 DeepSeek Harness 版本。已发布版本的支持范围见[兼容性记录](docs/Compatibility.md)。如果你使用的是 `0.2.1-rc.1` 至 `rc.4`，请先升级到 `0.2.1-rc.5`。

- `0.1.5-rc.3`、`0.1.7-rc.2`、`0.2.0-rc.2`
- `0.2.1-rc.5`
- `0.2.2-rc.1` ～ `0.2.2-rc.5`
- `0.2.3-alpha.1` ～ `0.2.3-alpha.4`
- `0.3.0-alpha.1`、`0.3.0-rc.1` ～ `0.3.0-rc.5`
- `0.4.0-alpha.1` ～ `0.4.0-alpha.3`、`0.4.0-rc.1`

当前常规验收清单覆盖其中 19 个版本。`0.2.3-alpha.1` 至 `0.2.3-alpha.4` 的测试结果可查阅[兼容性记录](docs/Compatibility.md)。

> 在 macOS 上，官方 DSH `0.2.3-alpha.1` Web 版可能在加载插件前就启动失败。如果需要使用 0.2.3 系列，建议选用 `0.2.3-alpha.4`。

## 3.1 桌面版

在左侧打开「插件 → 添加插件」，输入 `dsh-super-code`，依次点击「安装」和「立即启用」。旧版本请按提示重载或重启。桌面版自带运行环境，不需要另外安装 Node.js。

## 3.2 Web / 命令行版

Harness `0.2.2-rc.1` 至 `0.2.3-alpha.1` 要求 Node.js `24.9.0` 或更新版本。`0.2.3-alpha.2` 至 `0.2.3-alpha.4` 以及上面列出的 0.3.0 和 0.4.0 各版本需要 24.x 中的 `24.22.3` 及以上版本，或 `26.13.1` 及以上版本。插件单独运行时支持 Node.js `22.0.0`。

```bash
npm install -g @deepseek-ai/dsh            # 已安装 dsh 命令可跳过
dsh plugin --profile web add dsh-super-code
```

<details>
<summary>使用 Release 安装包（含离线安装）</summary>

从 [GitHub Releases](https://github.com/ArtlexYoung/dsh-super-code/releases) 下载 `.tgz` 文件。

桌面版：在「包名或地址」中填写安装包的完整路径，然后点击「安装」。

[安装图解](docs/UsageGuide.md#安装与首次使用)

Web 版：运行以下命令（文件名以实际下载的为准）：

```bash
dsh plugin --profile web add ./dsh-super-code-0.5.9.tgz
```

离线安装：安装前，请先下载 `.tgz` 并安装 Harness。Web 版还需要显式添加 `--offline`，避免安装器尝试联网：

```bash
dsh plugin --profile web add ./dsh-super-code-0.5.9.tgz --offline
```

</details>

# 4 开始使用

[完整使用说明](docs/UsageGuide.md)

1. 打开「设置 → Agent 预设」，选择 **Super Code 模式**（标识符 `super-code`）。
2. 新建会话，描述任务即可。

代码工作台默认开启。需要工作流页面时，再到「设置 → Super Code 模式 → 预置 Skill」启用对应 Skill。模型、推理等级、权限和工具沿用 Harness 的设置。子 Agent 默认使用父 Agent 的模型。切换工具方案前，可以预览哪些工具会启用或停用，以及执行方式的变化。

若未找到预设，可在「设置 → Super Code 模式」中查看状态，或参阅[排查方法](docs/UsageGuide.md#找不到预设)。

[查看设置页与工具方案](docs/UsageGuide.md#设置页)

右侧的「Super Code」边栏包含三个部分。

- **任务**优先显示本轮更新的 DSH 时间线，包括父子任务和受阻原因。没有可用的时间线时，面板会显示待办清单或本轮实际操作。「检查结果」单独列出测试、类型检查、代码检查和构建结果。点击操作或文件可查看执行记录。
- **协作执行**显示主 Agent 的工作和当前会话的委派能力。子 Agent 启动后，可以在执行树中点击节点查看详情。
- **记忆**显示本轮带入或读写的内容。你可以管理全局偏好，也可以把已有项目笔记另存为约定，让同一项目的新对话优先带入它的标题。

一次只展开一个部分，默认显示「任务」。再次点击当前标题不会将它收起。

<a href="docs/images/readme-task-sidebar-zh.png"><img src="docs/images/readme-task-sidebar-zh.png" alt="任务侧边栏：目标、步骤进度和已修改的文件" width="340"></a>

[更多侧栏截图与操作说明](docs/UsageGuide.md#侧边栏)

_截图使用演示数据，仅用于展示界面。_

# 5 评测

## 5.1 插件方案对比

下表是 SWE-bench Pro hard-100 的完整成绩，按通过数量排序。所有方案均使用 Harness `0.2.1-rc.2`、`评测模型 B`、high 和旧预算；每组任务连续复用同一环境。

| 方案 | 通过/有效 | 平均总 Token（M） | 平均耗时（分钟） | 平均模型调用 | 平均工具调用 | 缓存率 |
|---|---:|---:|---:|---:|---:|---:|
| Super Code 0.3.5 | **51/100** | 6.435 | 24.751 | 76.660 | 75.840 | 98.927% |
| 官方标准 | 50/100 | 8.030 | 17.198 | 91.990 | 113.880 | 99.167% |
| 原版 dsh-ops 0.4.4 · 标准 | 49/100 | 7.099 | 23.132 | 82.500 | 102.360 | 99.062% |
| 官方标准＋billion-context 0.1.209 | 45/100 | 6.359 | 18.471 | 108.950 | 131.140 | 97.654% |
| 原版 dsh-ops 0.4.4 · PTC | 44/100 | 7.322 | 23.695 | 81.490 | 80.960 | 99.056% |

M 表示百万 Token，其中包含思考 Token。耗时包含部分运行内服务等待。这批追加成绩与开头的对比、下方的历史预算实验分别记录。[查看完整结果与口径](docs/EvaluationResults.md)

## 5.2 评测方法

- **题集**：使用官方评分器评测 SWE-bench Pro hard-100。调优只使用 SWE-bench dev 中筛选的 33 道困难题；hard-100 只用于评测冻结候选和排查问题，不参与调优，以免对评测题过拟合。
- **基线**：使用官方标准预设和第三方插件方案。历史对比中，DSH `0.1.5-rc.2` 的标准 + high 通过 51 题，minimal + high 通过 46 题，且标准每题 token 少 23.5%，因此选择标准预设作为基线。
- **控制变量**：在同一 DSH 版本下，保持模型、思考等级和预算不变，再比较不同预设和插件组合。跨 DSH 版本或跨模型的实验会单独注明。
- **指标**：记录通过数、平均总 Token、耗时、模型与工具调用次数和缓存率。上表的耗时包含部分运行内服务等待；下方历史预算实验使用净耗时，扣除失败请求和重试等待。

## 5.3 历史评测过程

1. **DSH `0.1.5-rc.2` 基线**（`评测模型 B`，high）：Super Code `0.3.0` 候选通过 56 题，官方标准预设通过 51 题，minimal 通过 46 题。与 minimal 相比，Super Code 耗时减少 47.6%，token 减少 44.9%。
2. **换到 DSH `0.2.1-rc.2` 后下降**：在 `评测模型 B` 和默认预算下，标准预设降至 46 题，Super Code `0.3.4` 降至 41 题。排查发现 DSH `0.2.1-rc.2` 收紧了上下文预算：压缩阈值从 800,000 降至 550,464 token，保留原文从 160,000 降至 98,560 token。
3. **恢复旧预算后复测**：标准预设仍通过 46 题，token 增加 14.2%；Super Code `0.3.5` 提升到 49 题，token 只增加 0.4%，净耗时减少 19.4%。`0.3.6` 将这套预算设为默认值。`0.5.3` 起，压缩阈值还会考虑模型输出上限和额外预留量。
4. **跨模型验证**（`glm-5.3-flash`，max）：Super Code `0.3.4` 通过 45 题，原生 ZCode 通过 29 题。Super Code 每题净耗时更少（32.9 vs 52.3 分钟），token 更多（550 万 vs 361 万）。

## 5.4 历史结果汇总

各批次沿用各自的题集和统计口径。

| 对比 | 通过 | 效率 |
|---|---|---|
| SWE-bench Pro hard-100，DSH `0.2.1-rc.2`：Super Code `0.4.0` vs 官方标准 + high | 52/100 vs 47/100（+5 题） | 每题耗时 +8.6%，每题 Token -10.7%，每题模型调用 -11.3% |
| DSH `0.2.1-rc.2`、旧预算：Super Code `0.3.5` vs 标准 + high | 49 vs 46 | 净耗时 -21.3%，token -34.6%，模型调用 -25.5% |
| DSH `0.2.1-rc.2`、默认预算：Super Code `0.3.4` vs 标准 + high | 41 vs 46 | token -25.5%，净耗时 +13.9% |
| DSH `0.1.5-rc.2`：Super Code `0.3.0` 候选 vs 标准 + high | 56 vs 51 | 原始耗时 -34.9%，token -27.9% |
| DSH `0.1.5-rc.2`：Super Code `0.3.0` 候选 vs minimal + high | 56 vs 46 | 耗时 -47.6%，token -44.9% |
| GLM-5.3-flash：Super Code `0.3.4` vs 原生 ZCode | 45 vs 29 | 耗时 -37.1%，token +52.4% |

### SWE-bench Pro hard-100 对比

三组均在 SWE-bench Pro hard-100 上运行，使用 DSH `0.2.1-rc.2`、同一模型和 high 推理等级。

| | 官方标准 + high | Super Code 0.3.11 | Super Code 0.4.0 |
|---|---:|---:|---:|
| 通过 | 47/100 | 50/100（+3题） | **52/100（+5题）** |
| 每题耗时 | 16.26 分钟 | 16.69 分钟（+2.7%） | 17.66 分钟（+8.6%） |
| 每题 Token | 771.8 万 | 667.3 万（-13.5%） | 689.5 万（-10.7%） |
| 每题模型调用 | 89.54 次 | 76.44 次（-14.6%） | 79.42 次（-11.3%） |

大模型输出会有波动，同一配置在不同批次中可能得到不同结果。[历史结果与评测口径](docs/EvaluationResults.md)

## 5.5 限制

- 每组配置只运行一轮。同一道题在不同轮次中结果可能不同，目前尚未估计固定配置下的随机波动。
- 默认预算与旧预算两组的插件版本不同（`0.3.4` → `0.3.5`），收益不能全部归因于预算。
- `0.3.6` ~ `0.3.10` 未重新运行 100 题评测。
- 跨模型对比是两套完整系统之间的比较，无法单独分离插件的贡献。

[评测结果与口径](docs/EvaluationResults.md) · [完整成绩表](https://github.com/ArtlexYoung/dsh-super-code/blob/main/eval/results/swebench-pro-final-100/ResultsTables.md)

# 6 趋势

**npm 下载趋势**

<a href="https://npmtrends.com/dsh-super-code">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/npm-downloads-dark.svg">
    <img alt="dsh-super-code 最近 13 周 npm 下载趋势" src="docs/images/npm-downloads.svg" width="800">
  </picture>
</a>

**GitHub Star 趋势**

<a href="https://star-history.com/#ArtlexYoung/dsh-super-code&amp;Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/star-history-dark.svg">
    <img alt="dsh-super-code Star history" src="docs/images/star-history.svg" width="800">
  </picture>
</a>

# 7 致谢

感谢 [LINUX DO](https://linux.do) 社区。

| 项目 | 参考内容 |
|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT） | 提供 Agent、会话、工具、PTC、Skill、界面扩展 |
| [ZCode](https://github.com/zai-org/ZCode)（Apache-2.0） | 界面设计 |
| [Agent Skills](https://agentskills.io/specification) | 前端 Skill 的文件格式 |
| [oil-ui](https://github.com/oil-oil/oil-ui)（MIT） | 内置前端设计 Skill，提供设计流程、风格对比与画面评审 |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec)（MIT） | 规范驱动工作流 Skill 包 |
| [Matt Pocock Skills](https://github.com/mattpocock/skills)（MIT） | 工程工作流 Skill 包 |
| [PStack](https://github.com/cursor/plugins/tree/main/pstack)（MIT） | 架构、开发、验证与评审的协作 Skill 包 |
| [SWE-bench](https://github.com/SWE-bench/SWE-bench)、[SWE-bench Pro](https://github.com/scaleapi/SWE-bench_Pro-os)（代码 MIT） | 调优题与评测题 |
| [LarryE135/dsh-bench](https://github.com/LarryE135/dsh-bench) | DSH-Bench Test100 的题目来源 |
| [js-yaml](https://github.com/nodeca/js-yaml)、[Zod](https://github.com/colinhacks/zod)（MIT） | YAML 解析、数据校验 |

[详细致谢与许可证](docs/Acknowledgements.md) · 本项目采用 [Apache-2.0](LICENSE) 许可证。
