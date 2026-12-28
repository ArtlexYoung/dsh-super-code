# dsh-super-code

[中文](README.md) · English

[![npm total downloads](https://img.shields.io/npm/dt/dsh-super-code?label=npm%20downloads)](https://npmtrends.com/dsh-super-code) [![Latest npm release](https://img.shields.io/npm/v/dsh-super-code)](https://www.npmjs.com/package/dsh-super-code) [![17 supported Harness versions](https://img.shields.io/badge/Harness-18%20versions-blue)](docs/en/Compatibility.md) [![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A coding plugin for DeepSeek Harness designed to make development easier and use fewer tokens. It includes the Super Code preset, a code workbench, workflow consoles, Windows compatibility, and remote development support.

[Install](#3-install) · [Get started](#4-get-started) · [Workflow guide](docs/en/Workflows.md) · [Compatibility](docs/en/Compatibility.md) · [Evaluation](#5-evaluation)

# 1 Core features

## 1.1 Super Code preset

One preset for coding tasks.

1. **Batched tool calls** let you run several tools together in PTC mode.
2. **Layered memory** keeps tasks, project knowledge, and global preferences separate.
3. **Context budgets** use compression settings selected from previous evaluations by default.
4. **Deletion protection** prompts agents to move files to the trash so they can be recovered.
5. **Tool customization** lets you choose which tools the preset can use. Changes apply after the current turn.
6. **Remote projects** use `dsh-ssh-workspaces` to run commands on a server. Full remote sessions run Super Code on the server. Lightweight sessions keep task and memory tools and use `remote_bash` for commands and file edits. Subagents and the workflow tool are unavailable in that mode. [Remote project guide](docs/en/UsageGuide.md#remote-projects)
7. **dsh-Go / NEXT** remote sessions can call tools and manage tasks and memory. [Remote control guide](docs/en/UsageGuide.md#dsh-go--dsh-next-remote-control)
8. **MCP connection** lets MCP-compatible coding tools delegate tasks to DSH. It is off by default.
9. **Preset strength** keeps 0.4.X behavior in Balanced mode. Enhanced mode uses token totals close to Official Standard while improving pass rates. Set a global default or override individual conversations; changes apply after the current turn finishes.

**Task sets can change between releases. Removing tasks that every configuration solved can lower pass rates. For a fair comparison, use results from the same tasks, model, and settings.**

> Earlier 100-task evaluations used SWE-bench Pro V1 Hard-100. The official V2 update revised the tasks and fixed issues in the grading code.
>
> Most of the V2 tasks we tried were solved readily, making it hard to distinguish configurations. We added LarryE135/dsh-bench as a more demanding benchmark.
>
> **Dev27.** 27 bug-fix tasks from SWE-bench Dev with available container images. We selected them from the earlier 35-task Dev set after excluding tasks that were consistently solved or never solved in prior runs.
>
> **Pro V2.** 8 SWE-bench Pro V2 tasks remained after we excluded tasks that `ds-v4.1-flash` could solve directly.
>
> **Test100.** LarryE135/dsh-bench evaluates DeepSeek Harness plugins across long tasks, programming, everyday office work, and other categories. We balanced the split across categories and task types, setting aside 60 tasks for development and 100 for evaluation. The evaluation set is Test100.
>
> | Task set and metric | Official Standard | Official PTC | 0.4.X (Balanced) | 0.5.X (Enhanced) |
> |---|---:|---:|---:|---:|
> | **Development 35 · Passed** | 5/35 | 4/35 (-20.0%) | 5/35 (0.0%) | **7/35** (+40.0%) |
> | ↳ Dev27 | 0/27 | 0/27 (0.0 pp) | 0/27 (0.0 pp) | **1/27** (+3.7 pp) |
> | ↳ Pro V2 | 5/8 | 4/8 (-20.0%) | 5/8 (0.0%) | **6/8** (+20.0%) |
> | Development 35 · Total tokens | 1,889.18 × 10⁴ | 1,950.02 × 10⁴ (+3.2%) | 1,655.38 × 10⁴ (-12.4%) | 1,897.11 × 10⁴ (+0.4%) |
> | Development 35 · Model requests | 584 | 566 (-3.1%) | 471 (-19.3%) | 616 (+5.5%) |
> | Development 35 · Total solving time | 92.8 min | 73.0 min (-21.3%) | 74.3 min (-19.9%) | 141.3 min (+52.3%) |
> | **Test100 · Passed** | 86/100 | 83/100 (-3.5%) | 86/100 (0.0%) | **89/100** (+3.5%) |
> | Test100 · Total tokens | 1,840.89 × 10⁴ | 1,915.94 × 10⁴ (+4.1%) | 1,713.09 × 10⁴ (-6.9%) | 1,729.85 × 10⁴ (-6.0%) |
> | Test100 · Model requests | 977 | 872 (-10.7%) | 886 (-9.3%) | 962 (-1.5%) |
> | Test100 · Total solving time | 158.2 min | 144.0 min (-9.0%) | 162.3 min (+2.6%) | 138.3 min (-12.6%) |

[Historical summary](#54-historical-summary) · [Benchmark suites and runner](https://github.com/ArtlexYoung/dsh-super-code/blob/main/eval/preset-strength/README.md)

## 1.2 Extension panels

### 1.2.1 Code Workbench

Read and edit code directly in DSH.

1. **Files and code** support ordinary and large files, JSON formatting, and encoding, line-ending, and indentation conversion.
2. **Reading and navigation** provide IntelliJ IDEA New, IntelliJ IDEA, and VS Code workbench themes, plus Reader mode, quick navigation, outlines, and keyboard controls.
3. **Browser and Git** share the tab strip with code, while Git covers diffs, history, staging, and branches. Select a change in a Git diff and choose **Comment on change**. Collect comments across files and add them to your conversation draft together. You can edit the draft before sending it.
4. **Performance** uses parallel directory and index prefetching, reuses symbol and search caches, and prioritizes foreground file operations.
5. **Learning mode** explains code and implementation choices using the current project.

Explore more in the [Code Workbench guide](docs/en/CodeWorkbench.md).

[![Code Workbench: file tree, editor, outline, and conversation](docs/images/readme-workbench-en.png)](docs/images/readme-workbench-en.png)

### 1.2.2 Workflow consoles

Enable the corresponding workflow under **Settings → Super Code → Preset Skills** to show its console.

1. **Matt** uses task cards to break down work, set dependencies, and record what passed review.
2. **PStack** organizes notes by topic, including the current state, design decisions, implementation plans, and checks.
3. **OpenSpec** shows project change folders, proposals, designs, specifications, and task progress.

<details open>
<summary>Matt task cards</summary>

[![Matt task cards](docs/images/readme-workflow-mattpocock-en.png)](docs/images/readme-workflow-mattpocock-en.png)

</details>
<details>
<summary>PStack work journal</summary>

[![PStack work journal](docs/images/readme-workflow-pstack-en.png)](docs/images/readme-workflow-pstack-en.png)

</details>
<details>
<summary>OpenSpec change documents</summary>

[![OpenSpec change documents](docs/images/readme-workflow-openspec-en.png)](docs/images/readme-workflow-openspec-en.png)

</details>

[Workflow guide](docs/en/Workflows.md) · [Update bundled Skills and dependencies automatically](docs/en/Workflows.md#maintaining-bundled-resources)

> The bundled Skills include Matt Pocock Skills, PStack, OpenSpec, and grill-me. The Frontend Skills group includes oil-ui, UI UX PRO MAX, taste-skill, and impeccable. The packs are off by default. Changes apply to existing conversations.

## 1.3 Windows compatibility

- **Command compatibility.** The Windows preset uses Bash by default so agents can run Bash commands directly. It uses Git Bash when available and falls back to the bundled Bash.
- **Workspace permission checks and repair.** If a program in a conversation's workspace fails to start or crashes on launch, open **Settings → Windows** in a desktop host that supports this feature. From there you can scan the local NTFS workspace and repair the affected directories.

# 2 Recent releases

**0.5.9** adds support for DSH `0.4.0-alpha.1`.

- **Independent review** can add files from Git changes. It flags unsaved edits before a disk review and lists files the parent session modified again after review started. Staged reviews use only the displayed request and diff, including staged deletions.
- **Tasks and teamwork** can carry a requirement, its file and its check into later turns. Unfinished work can be collected in an editable handoff. Shared tasks show observed changes in ownership, and files edited by multiple agents link to each agent’s recorded edits for the turn.
- **Checks and diagnostics** identify reruns by command and arguments so a similarly named check cannot hide a failure. A single run can link to several errors, the previous result and suggested rerun arguments for recognized pytest and Jest cases. Execution log search now finds individual occurrences and can continue into earlier records.
- **Project memory** lets you pause or resume individual rules and limit a rule to a Git branch. Quote a whole memory or a selection in the current draft for one-time use.
- **Search and replace** can limit searches to files with Git changes. Multiple hits can be added to a draft with overlapping lines merged. Project replacement lets you skip individual matches within a file.
- **Navigation and recovery** add source bookmarks and optional local save history. Restore individual changes into the editor. JS and TS files support direct call navigation and a preview of relative import changes before a move or rename.
- **Git review** filters files by name or path. Bulk staging respects the filter, and a warning identifies hidden staged files before a commit. Compare cumulative changes against a local branch, keep branch comments separate and find older commits by ID, author, message or path.
- **Diffs and conflicts** add side-by-side image comparisons, optional folding of trailing whitespace changes in code and a common ancestor view for merge conflicts. Unsent comments remain accessible after the working tree is clean.
- **Browser and terminal.** A selected browser region can be previewed and copied as a PNG. The bundled Bash startup check on Windows no longer retries a busy file when too little time remains.

**0.5.8** adds support for DSH `0.3.0-rc.5`.

- **Git review** uses the same selected block for comments and staging. Comments link back to their original block, and diffs link to source lines. Long diffs fold unchanged sections, narrow windows stack the panes, and Next File follows the filtered list order.
- **Comments and revert.** Cross-file comments are batched without splitting individual comments. Git comments and browser notes wait when a draft has attachments or references or the input is busy. Reverting an untracked file now requires confirmation before deletion.
- **Tasks and checks** prioritize running actions, recent problems, and files changed in the main conversation during the current turn. The sidebar adds uncommitted diffs, failure excerpts, source links, and diagnostic drafts. Earlier failures are marked as historical after a check with the same name passes.
- **Review, teamwork, and memory** show files omitted from independent review drafts, delegation status, and each agent’s latest action. Memory details show summaries used in the current turn, their sources, and previous titles. The project rule editor shows similar rules.
- **Workflow drafts and quotes.** Replacing edited workflow instructions now requires confirmation. Quotes and excerpts from a selection spanning replies are limited to the chosen reply.
- **Quick conversations.** Search covers file paths and question summaries and restores the list’s scroll position when closed. The list flags changed source selections and keeps the original conversation available.
- **Tool settings and responsiveness** collapse execution mode, shell, and tool lists in built-in profiles by default. Status polling pauses while tool settings are hidden, and collapsed tool output renders on expansion.

**0.5.7** lets you link each requirement to a changed file and a check, and confirm an independent read-only review. Git keeps viewed markers for unchanged diffs, and tool profiles show what will change before you apply them.

**0.5.6** fixes [an issue](https://github.com/ArtlexYoung/dsh-super-code/issues/9) where the Super Code preset listed the computer use tool `cua_run_code` but returned `UNKNOWN_TOOL` when the model called it.

**0.5.5** adds support for DSH `0.3.0-rc.4`, verified on macOS, Linux, and Windows Web hosts.

[Full changelog](docs/en/Changelog.md)

Versions follow `major.performance.maintenance`. The second number changes for coding-result or efficiency improvements; the third covers fixes, UI, and compatibility. Releases go through regression testing, so intervals may be longer.

# 3 Install

The current development branch supports the following 23 DeepSeek Harness versions. See the [compatibility record](docs/en/Compatibility.md) for released builds. If you use `0.2.1-rc.1` through `rc.4`, upgrade to `0.2.1-rc.5` first.

- `0.1.5-rc.3`, `0.1.7-rc.2`, and `0.2.0-rc.2`
- `0.2.1-rc.5`
- `0.2.2-rc.1` through `0.2.2-rc.5`
- `0.2.3-alpha.1` through `0.2.3-alpha.4`
- `0.3.0-alpha.1` and `0.3.0-rc.1` through `0.3.0-rc.5`
- `0.4.0-alpha.1` through `0.4.0-alpha.3`, and `0.4.0-rc.1`

The routine acceptance matrix covers 19 of these versions. Results for `0.2.3-alpha.1` through `0.2.3-alpha.4` are available in the [compatibility record](docs/en/Compatibility.md).

> On macOS, the official Web build of DSH `0.2.3-alpha.1` can fail to start before loading plugins. We recommend `0.2.3-alpha.4` if you need the 0.2.3 series.

## 3.1 Desktop

Open **Plugins → Add plugin** in the left sidebar, enter `dsh-super-code`, then click **Install** and **Enable now**. On older versions, reload or restart when prompted. Desktop includes its own runtime, so Node.js is not required.

## 3.2 Web / CLI

Harness `0.2.2-rc.1` through `0.2.3-alpha.1` requires Node.js `24.9.0` or later. For `0.2.3-alpha.2` through `0.2.3-alpha.4` and the 0.3.0 and 0.4.0 versions listed above, use `24.22.3` or later in the 24.x series, or `26.13.1` or later. The plugin itself supports Node.js `22.0.0`.

```bash
npm install -g @deepseek-ai/dsh            # skip if dsh is already installed
dsh plugin --profile web add dsh-super-code
```

<details>
<summary>Install from a Release package (including offline installation)</summary>

Download the `.tgz` file from [GitHub Releases](https://github.com/ArtlexYoung/dsh-super-code/releases).

Desktop: enter the full path of the package in "Package name or address", then click **Install**.

[Illustrated installation steps](docs/en/UsageGuide.md#installation-and-first-use)

Web: run the following command (use the actual file name):

```bash
dsh plugin --profile web add ./dsh-super-code-0.5.9.tgz
```

For offline installation, download the `.tgz` and install Harness in advance. For Web, add `--offline` to prevent the installer from making network requests.

```bash
dsh plugin --profile web add ./dsh-super-code-0.5.9.tgz --offline
```

</details>

# 4 Get started

[Full usage guide](docs/en/UsageGuide.md)

1. Open **Settings → Agent Presets** and select **Super Code** (identifier `super-code`).
2. Create a new session and describe the task.

The Code Workbench is on by default. To use a workflow console, enable its Skill pack under **Settings → Super Code → Preset Skills**. Models, reasoning effort, permissions, and tools follow the Harness settings. Child agents use the parent agent's model by default. Preview a tool profile to see which tools it enables or disables and how execution changes.

If the preset is not listed, check its status in **Settings → Super Code**, or see [troubleshooting](docs/en/UsageGuide.md#cant-find-the-preset).

[View settings and tool profiles](docs/en/UsageGuide.md#settings)

The **Super Code** right sidebar has three sections.

- **Tasks** shows parent and child tasks and blockers when the active DSH timeline changes during this turn. Otherwise it shows the checklist or the actions the agent took. **Checks** lists test, type check, lint, and build results. Select an action or file to open its execution record.
- **Agents** shows the main agent’s work and the session’s delegation status. Once a subagent starts, select a node in the tree to see its details.
- **Memory** shows what was included, read, or saved this turn. Manage global preferences or save a project note as a rule to give its title priority in new conversations in the same project.

Only one section is open at a time, with Tasks open by default. Clicking the active heading does not collapse it.

<a href="docs/images/readme-task-sidebar-en.png"><img src="docs/images/readme-task-sidebar-en.png" alt="Task sidebar: goal, step progress, and changed files" width="340"></a>

[More sidebar screenshots and instructions](docs/en/UsageGuide.md#sidebar)

_Screenshots use sample data and show the interface only._

# 5 Evaluation

## 5.1 Plugin comparison

The table shows the full SWE-bench Pro hard-100 results, sorted by tasks passed. All configurations use Harness `0.2.1-rc.2`, `Evaluation model B`, high reasoning effort, and legacy budgets. Each group reuses the same environment across its tasks.

| Configuration | Passed/valid | Mean total tokens (M) | Mean time (min) | Mean model calls | Mean tool calls | Cache rate |
|---|---:|---:|---:|---:|---:|---:|
| Super Code 0.3.5 | **51/100** | 6.435 | 24.751 | 76.660 | 75.840 | 98.927% |
| Official Standard | 50/100 | 8.030 | 17.198 | 91.990 | 113.880 | 99.167% |
| Unmodified dsh-ops 0.4.4 · Standard | 49/100 | 7.099 | 23.132 | 82.500 | 102.360 | 99.062% |
| Official Standard + billion-context 0.1.209 | 45/100 | 6.359 | 18.471 | 108.950 | 131.140 | 97.654% |
| Unmodified dsh-ops 0.4.4 · PTC | 44/100 | 7.322 | 23.695 | 81.490 | 80.960 | 99.056% |

M means one million tokens, including reasoning tokens. Time includes some in-run service waits. These additional results are recorded separately from the opening comparison and the historical budget experiments below. [See full results and methodology](docs/en/EvaluationResults.md#pro100-continuous-environment-comparison).

## 5.2 Method

- **Task set**: The official grader evaluates SWE-bench Pro hard-100. Tuning uses only 33 hard tasks selected from the SWE-bench dev split. Hard-100 is reserved for frozen-candidate evaluation and issue investigation, rather than tuning, to avoid overfitting to the evaluation tasks.
- **Baseline**: Comparisons use the official Standard preset and third-party plugin configurations. In the historical DSH `0.1.5-rc.2` comparison, Standard + high passed 51 tasks and Minimal + high passed 46, while Standard used 23.5% fewer tokens per task. Standard was therefore selected as the baseline.
- **Controlled variables**: Comparisons on the same DSH version keep the model, reasoning effort, and budgets fixed. Experiments across DSH versions or models are identified separately.
- **Metrics**: Results record tasks passed, mean total tokens, time, model and tool calls, and cache rate. The table above includes some in-run service waits; the historical budget experiments below use net time after excluding failed requests and retry waits.

## 5.3 Historical process

1. **DSH `0.1.5-rc.2` baseline** (`Evaluation model B`, high): the Super Code `0.3.0` candidate passed 56 tasks, the official Standard preset passed 51, and Minimal passed 46. Compared with Minimal, Super Code used 47.6% less time and 44.9% fewer tokens.
2. **Drop after moving to DSH `0.2.1-rc.2`**: with `Evaluation model B` and default budgets, Standard dropped to 46 and Super Code `0.3.4` to 41. Investigation found that DSH `0.2.1-rc.2` had reduced the context budgets: the compression threshold fell from 800,000 to 550,464 tokens, and retained verbatim context from 160,000 to 98,560 tokens.
3. **Retest with legacy budgets**: Standard remained at 46 with 14.2% more tokens. Super Code `0.3.5` rose to 49 with only 0.4% more tokens and 19.4% less net time. Version `0.3.6` made these budgets the default. Starting with `0.5.3`, compression also accounts for the output limit and extra headroom.
4. **Cross-model check** (`glm-5.3-flash`, max): Super Code `0.3.4` passed 45 tasks and native ZCode passed 29. Super Code used less net time per task (32.9 vs 52.3 min) and more tokens (5.50 M vs 3.61 M).

## 5.4 Historical summary

Each run uses its own task set and metrics.

| Comparison | Passed | Efficiency |
|---|---|---|
| SWE-bench Pro hard-100, DSH `0.2.1-rc.2`: Super Code `0.4.0` vs Official Standard + high | 52/100 vs 47/100 (+5 tasks) | Time per task +8.6%, tokens per task -10.7%, model calls per task -11.3% |
| DSH `0.2.1-rc.2`, legacy budgets: Super Code `0.3.5` vs Standard + high | 49 vs 46 | Net time -21.3%, tokens -34.6%, model calls -25.5% |
| DSH `0.2.1-rc.2`, default budgets: Super Code `0.3.4` vs Standard + high | 41 vs 46 | Tokens -25.5%, net time +13.9% |
| DSH `0.1.5-rc.2`: Super Code `0.3.0` candidate vs Standard + high | 56 vs 51 | Raw time -34.9%, tokens -27.9% |
| DSH `0.1.5-rc.2`: Super Code `0.3.0` candidate vs Minimal + high | 56 vs 46 | Time -47.6%, tokens -44.9% |
| GLM-5.3-flash: Super Code `0.3.4` vs native ZCode | 45 vs 29 | Time -37.1%, tokens +52.4% |

### SWE-bench Pro hard-100 comparison

On SWE-bench Pro hard-100, all three configurations used DSH `0.2.1-rc.2`, the same model, and high reasoning effort.

| | Official Standard + high | Super Code 0.3.11 | Super Code 0.4.0 |
|---|---:|---:|---:|
| Passed | 47/100 | 50/100 (+3 tasks) | **52/100 (+5 tasks)** |
| Time per task | 16.26 min | 16.69 min (+2.7%) | 17.66 min (+8.6%) |
| Tokens per task | 7.718 M | 6.673 M (-13.5%) | 6.895 M (-10.7%) |
| Model calls per task | 89.54 | 76.44 (-14.6%) | 79.42 (-11.3%) |

Results can vary between runs with the same configuration. [Historical results and methodology](docs/en/EvaluationResults.md)

## 5.5 Limitations

- Each configuration was run once. The same task can pass in one run and fail in another; run-to-run variance for a fixed configuration has not been estimated.
- The default-budget and legacy-budget runs used different plugin versions (`0.3.4` → `0.3.5`), so the gain cannot be attributed entirely to budgets.
- `0.3.6` – `0.3.10` have not been re-evaluated on the 100 tasks.
- The cross-model comparison is between two complete systems and cannot isolate the plugin's contribution.

[Results and methodology](docs/en/EvaluationResults.md) · [All result tables](https://github.com/ArtlexYoung/dsh-super-code/blob/main/eval/results/swebench-pro-final-100/ResultsTables.md)

# 6 Trends

**npm download trends**

<a href="https://npmtrends.com/dsh-super-code">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/npm-downloads-dark.svg">
    <img alt="dsh-super-code npm downloads over the last 13 weeks" src="docs/images/npm-downloads.svg" width="800">
  </picture>
</a>

**GitHub star history**

<a href="https://star-history.com/#ArtlexYoung/dsh-super-code&amp;Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/star-history-dark.svg">
    <img alt="dsh-super-code Star history" src="docs/images/star-history.svg" width="800">
  </picture>
</a>

# 7 Acknowledgements

Thanks to the [LINUX DO](https://linux.do) community.

| Project | Reference |
|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (MIT) | Provides Agents, sessions, tools, PTC, Skills, UI extensions |
| [ZCode](https://github.com/zai-org/ZCode) (Apache-2.0) | UI design |
| [Agent Skills](https://agentskills.io/specification) | File format of the frontend Skill |
| [oil-ui](https://github.com/oil-oil/oil-ui) (MIT) | Bundled frontend design Skill: design workflow, style comparisons, and rendered UI review |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) (MIT) | Specification-driven workflow Skill package |
| [Matt Pocock Skills](https://github.com/mattpocock/skills) (MIT) | Engineering workflow Skill package |
| [PStack](https://github.com/cursor/plugins/tree/main/pstack) (MIT) | Collaborative architecture, development, verification and review Skills |
| [SWE-bench](https://github.com/SWE-bench/SWE-bench), [SWE-bench Pro](https://github.com/scaleapi/SWE-bench_Pro-os) (code MIT) | Tuning and evaluation tasks |
| [LarryE135/dsh-bench](https://github.com/LarryE135/dsh-bench) | Task source for DSH-Bench Test100 |
| [js-yaml](https://github.com/nodeca/js-yaml), [Zod](https://github.com/colinhacks/zod) (MIT) | YAML parsing, data validation |

[Detailed acknowledgements and licenses](docs/en/Acknowledgements.md) · This project is licensed under [Apache-2.0](LICENSE).
