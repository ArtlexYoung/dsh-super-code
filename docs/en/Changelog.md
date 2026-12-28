# Changelog

[中文](../Changelog.md) · English

Versions are `major.performance.maintenance`. The second number changes when coding results or efficiency improve; the third covers fixes, UI, and compatibility. See [Compatibility](Compatibility.md) for what each release was tested on.

## 0.5.10

- Added support for DSH `0.4.0-alpha.2`, `0.4.0-alpha.3`, and `0.4.0-rc.1`. All 20 previously supported versions remain compatible.
- Updated the optional peer dependency ranges for 18 DSH packages, Cordis 4.3.0, and Schemastery 3.21.0. The Web test matrix now includes all three new versions on macOS, Linux, and Windows.

## 0.5.9

- **Independent review** can add files from Git changes. It flags unsaved edits before a disk review and lists files the parent session modified again after review started. Staged reviews use only the displayed request and diff, including staged deletions.
- **Tasks and teamwork** can carry a requirement, its file and its check into later turns. Unfinished work can be collected in an editable handoff. Shared tasks show observed changes in ownership, and files edited by multiple agents link to each agent’s recorded edits for the turn.
- **Checks and diagnostics** identify reruns by command and arguments so a similarly named check cannot hide a failure. A single run can link to several errors, the previous result and suggested rerun arguments for recognized pytest and Jest cases. Execution log search now finds individual occurrences and can continue into earlier records.
- **Project memory** lets you pause or resume individual rules and limit a rule to a Git branch. Quote a whole memory or a selection in the current draft for one-time use.
- **Search and replace** can limit searches to files with Git changes. Multiple hits can be added to a draft with overlapping lines merged. Project replacement lets you skip individual matches within a file.
- **Navigation and recovery** add source bookmarks and optional local save history. Restore individual changes into the editor. JS and TS files support direct call navigation and a preview of relative import changes before a move or rename.
- **Git review** filters files by name or path. Bulk staging respects the filter, and a warning identifies hidden staged files before a commit. Compare cumulative changes against a local branch, keep branch comments separate and find older commits by ID, author, message or path.
- **Diffs and conflicts** add side-by-side image comparisons, optional folding of trailing whitespace changes in code and a common ancestor view for merge conflicts. Unsent comments remain accessible after the working tree is clean.
- **Browser and terminal.** A selected browser region can be previewed and copied as a PNG. The bundled Bash startup check on Windows no longer retries a busy file when too little time remains.

DSH 0.4.0-alpha.1 changes request completion events and listener order. Super Code now handles both changes, reports the retired `workflow` tool as unavailable and shows each subagent’s actual tool availability.

## 0.5.8

- **Compatibility** adds DSH `0.3.0-rc.5` support. Routine acceptance covers 15 active Harness versions.

- **Drafts and quotes** ask before replacing edited workflow instructions. Git comments and browser notes leave drafts with attachments or references intact. When a selection spans replies, quotes and excerpts include only the selected part of the chosen reply.
- **Quick conversations** lets you click the count to search file paths or question summaries. Changed selections are marked in the list and the conversation history remains available.
- **Git review** lets you return to a comment’s original change and open source lines from the diff. Narrow windows stack the panes. Large diffs fold unchanged code. Comments and staging follow the selected change. Long comment lists can be added to drafts in batches. Reverting prompts for confirmation if it would delete a file from disk.
- **Tasks** prioritizes running actions and recent problems when a plan or checklist is present. Changed files appear next to the final reply, with the main agent’s files for this turn first when known. Choose **Diff** to see all uncommitted changes in a file.
- **Checks** flags files edited after a check and identifies earlier issues followed by a successful check with the same name. Open a failed check to see its result, inspect an error excerpt in a long log or follow a project source location when available. Review diagnostic summaries in your draft before sending.
- **Teamwork** keeps guidance collapsed when the main agent is working alone. Delegation attempts show their status immediately. Agent nodes show the current action or a problem with the last action. You can inspect omitted paths after editing an independent review request.
- **Memory** counts only summaries confirmed in the current context. Entry details show which summary was included and link to the source record when available. You can compare an earlier title with the current one and read similar project rules while editing.
- **Tool settings** hides execution mode, shell and tool lists for built-in profiles until you expand them. Custom profiles remain directly editable.
- **Rendering and background work** now defer collapsed tool output, pause status checks while tool settings are hidden and reuse unchanged tree labels during zoom. Reopening the same memory revision can reuse the last read.

## 0.5.7

- **Tasks** lets you link individual requirements to files and checks from the current turn. Running checks and recent failures are easier to find. Each check type shows subsequent file changes, and failure details can be expanded and copied.
- **Teamwork** offers an independent read-only review after confirmation. The draft keeps the current request and complete file paths that fit. You can open the child conversation and quote its reply in the parent draft.
- **Project rules** previews the titles that would be replaced before you confirm saving them to memory.
- **Code Workbench → Git** supports adding comments from multiple files to the draft together. Viewed markers and verifiable comments stay attached to unchanged diffs after repository changes.
- **Tool settings** previews changes in execution, shell and enabled tools before you apply a profile.

## 0.5.6 · 2026-12-20

- Fixed [#9](https://github.com/ArtlexYoung/dsh-super-code/issues/9). The Super Code preset could list `cua_run_code` and then return `UNKNOWN_TOOL` when the model called it. Super Code now keeps the original tool definition when DSH generates parameters dynamically. This works for direct calls and for calls through `run_code` in PTC mode. [Compatibility](Compatibility.md)

## 0.5.5 · 2026-12-18

- Added support for DSH `0.3.0-rc.4` across all 18 optional DSH peer dependencies. The existing 17 versions remain supported. Web acceptance passed on macOS, Linux, and Windows. The macOS Bash check also confirmed that a call without `description` runs and appears in the task panel. [Compatibility](Compatibility.md)

## 0.5.4 · 2026-12-16

- **Tasks** now uses the active DSH timeline when it changes during the current turn. It shows parent and child tasks, status, and blockers. When neither a timeline nor a checklist is available, the panel numbers actions in execution order if the full history is available.
- **Checks** groups recognized test, type check, lint, and build commands. It shows exit status and extracts pass and failure counts from supported Node.js and pytest summaries.
- **Code Workbench → Git** lets you comment on individual changes across files and append the comments to an existing draft. The workbench checks the repository again before adding comments and keeps stale comments for review. You decide when to send the draft.
- Added support for DSH `0.3.0-alpha.1`, `0.3.0-rc.2`, and `0.3.0-rc.3` alongside `0.3.0-rc.1`. Headless mode now recognizes supported alpha versions. Only `0.2.1-rc.5` remains supported in the 0.2.1 series. See [Compatibility](Compatibility.md).
- The acceptance tools now check the locations of shared resources and verify that the Linux image and working volume remain available after container removal.

## 0.5.3 · 2026-12-14

- Fixed [#7](https://github.com/ArtlexYoung/dsh-super-code/issues/7). Window mode reserves space for model output and extra headroom, and bases retention on the message budget. When a gateway reports the requested token count and the lower model limit as `INVALID_REQUEST`, DSH can compress and retry within its overflow retry limit.
- Expanded the default Super Code tool profile with todos, scheduled tasks, goals, plan mode, subagents, file presentation, and document tools. Corrected the plan-mode tool availability indicator.
- The sidebar shows current progress and recent tool actions even without a todo list. Task, workflow, and team panels distinguish running, completed, failed, and interrupted work. Settings shows current collaboration and memory records.
- When teamwork is enabled, guidance follows the host's policy for parallel delegation. The sidebar shows delegation capability and shared assignments. Prompts reflect the available tools and preserve the selected model configuration.
- Ordinary conversations can include manually selected project rules. The memory panel distinguishes records from the current turn from inherited context summaries. Direct calls inside tool batches are linked to their results.
- Fixed draft recovery across pages and for large files, preservation of saved workflow results, checks after dependency changes and edit conflicts, and missing files after interrupted indexing. Hidden file panels do less background reading, and changes in other projects do not refresh the current sidebar's Git view.
- Added support for official DSH `0.3.0-rc.1`: the optional peers accept its exact version, the new document tools and consolidated Cordis inspection tool are recognized, document tools appear in the turn after a successful Office Skill load, and workbench conversation recovery supplies `parentSource`. Older version ranges and tool names remain available. [Tested scope](Compatibility.md)
- Acceptance and packaging reuse valid results by platform and batch, isolate npm caches for candidate packaging, and record package listings separately from diagnostics. See the [compatibility record](Compatibility.md) for test results.

## 0.5.2 · 2026-12-08

- On DSH versions that support embedded conversations, Code Workbench uses the host's messages and input box, with agent teamwork available in the model menu. Quick questions now stream answers, show progress and elapsed time, and can be stopped. Fixed lost keystrokes during UI refreshes and lost focus when retrying failed drafts.
- Drag files from the system file manager into the workbench. The drop location determines the destination directory. Individual files up to 8 MiB are supported, existing files with matching names are skipped, and successful imports can be undone.
- Restored conversation search and turn navigation, updated the conversation history and display settings, and added automatic font sizing based on sidebar width. Font size, line spacing, and text margins can be adjusted manually. Improved diagram scaling, usage tooltip positioning, and selection while scrolling.
- Reopening the workbench in the same conversation automatically restores tabs, splits, and reading positions per file, including Markdown preview scroll positions and large-file chunks. File links take priority when opening the workbench.
- Project indexing reuses directory snapshots and applies incremental changes, reducing repeated directory scans during search and file watching. Large index caches are transferred and validated in batches before saving. Small index updates use bounded change records, and search misses are reused according to file versions. Opening ordinary files reuses path and attribute lookups and avoids redundant editor configuration.
- Coalesced continuous UI updates to reduce layout work during streaming and repeated background reads and writes, improving sidebar resizing and editor interaction.
- Taste Skill now bundles textual design guidance, color palettes, and typography references by default. The full kit remains available separately. Built-in Skills share a resource inventory with verified local imports. Packaging excludes Finder metadata.
- Refactored DSH tool protocol adapters and execution policy to handle differences between host versions. Extracted conversation record reading and parsing to reduce circular dependencies between core modules.
- Added support for official DeepSeek Harness `0.2.3-alpha.4` and fixed workbench mounting on older desktop hosts. The supported range includes 17 Harness versions, with `0.1.7-alpha.1`, `0.2.2-alpha.2`, and `0.2.2-alpha.3` retired. [Compatibility requirements](Compatibility.md)
- Unified build, distribution, and acceptance checks reuse preinstalled DSH versions on each operating system, with a shared canonical installation per version. Checks can reuse valid results based on their actual inputs, diagnose failures, resume interrupted runs, and compare frozen packages. Stage timings and resource cleanup are recorded. The pre-release candidate passed 70 host acceptance cases (21 macOS, 17 Linux, 19 Windows, 13 Android), including all three Web and both Desktop platforms for `0.2.3-alpha.4`. All 54 Chromium scripts passed.

## 0.5.1 · 2026-12-03

- Open, save, and convert GBK files. Large files support chunked editing, saving, and plain-text search across chunks. Search results jump to the matching chunk. Fixed line navigation, editor switching after disk changes, and file operations in separate windows.
- Fixed tab and focus synchronization, draft recovery when closing multiple tabs, bulk-save conflicts, and refreshes after folder or Git changes.
- Folder authorization notifications resubscribe when the connection recovers, so pending requests can reappear. Fixed workflow drafts, Skill actions, and retry states after failures.
- On Windows, bundled Bash checks for busy runtime files before running the user’s command and responds promptly to cancellation. Busy-file messages remain visible when the pipeline’s final exit code would otherwise hide the error.

## 0.5.0 · 2026-12-01

- Added Balanced and Enhanced preset strengths. Balanced preserves the 0.4.X behavior, while Enhanced uses structured continuation. Choose the default for new conversations on the home page, or search history and override individual conversations in Settings; conversation update times distinguish identical names. Global and per-conversation changes take effect after the current turn. Results, tokens, requests, and elapsed time for the 35 development tasks and DSH-Bench Test100 are in the project README.
- Vetta UI unifies hierarchy, corner radii, theme variables, lightweight motion, and operation feedback across Settings, the sidebar, Code Workbench, and workflows. Settings support top navigation and continuous scrolling. The IntelliJ IDEA New, classic IntelliJ IDEA, and VS Code workbench themes keep their own layouts, while reduced-motion mode disables decorative animation.
- Code Workbench adds browser tabs that can be pinned, reordered, split, and restored alongside code files. It also supports chunked reading and editing of large files, long JSON formatting, and encoding, line-ending, and indentation conversion. File-tree, tab-strip, line and column navigation, file reveal, folder collapsing, and keyboard navigation are expanded.
- Expanded file copying, renaming, moving, search and replace, save-conflict handling, and undo feedback. Git reduces repeated scans, adds bulk unstage, diff and history retries, and improves staging operations and boundary handling.
- Project indexing, global search, symbol lookup, and directory recovery now prefetch in parallel and reuse compact caches. Foreground file operations take priority over background indexing, while continuous input, dragging, and long conversations trigger less repeated rendering.
- Workflows show actual execution progress, allow the current goal to be edited, find Agents, quote replies, and save excerpts to Matt results or PStack notes. OpenSpec switches its primary action to reviewing results after tasks finish. The sidebar improves final task replies, collaboration records, memory filters, pagination, and retry behavior.
- Added headless SDK entry points for mounting presets and checking readiness, plus extension guidance for workflow page modules. The Frontend Skills group includes oil-ui, UI UX PRO MAX, taste-skill, and impeccable, alongside Matt Pocock Skills, PStack, OpenSpec, and grill-me.
- Adapted to Harness `0.2.3-alpha.3` and its later compatible range, and fixed file-opening on older hosts. Added public task lists, validation scripts, and evaluation guidance for Dev27, Pro V2 8, and DSH-Bench Test100.

## 0.4.4 · 2026-11-28

- Adapted to the tool registries, Balanced and Enhanced modes, and workbench navigation in Harness `0.2.3-alpha.3`; later `0.2.3` releases can install alongside the existing version ranges.

- Matt, PStack, and OpenSpec have dedicated workflow pages. Enable the corresponding Skill pack to track prerequisites, results, and acceptance in Matt, keep design and implementation notes in PStack, or read change documents and task progress from the project in OpenSpec. Switching pages preserves the current task or reading position.
- Prepare and send instructions from a workflow page using the same draft as the full conversation. The conversation pane supports agent switching, keyboard search, navigation by question, and quoting replies in results or notes with a way back to the original. The Skill library supports filtering, search, favorites, and recent items. See the [workflow guide](Workflows.md).
- The Code Workbench and **Open files in workbench** are on by default. The workbench drops its Beta label. The two switches remain independent and saved choices carry over.
- Jump to a file, line and column, or project symbol, and browse sibling paths or scopes. Search results can be grouped by file and shown beside the editor. Search and replace share the same scope, with a preview and file selection before applying project-wide replacements.
- Rename, move, and undo file operations, save all files, recover drafts and closed tabs, review Git changes, stage individual hunks, and review or revert edits to selected code. Reopen the workbench to recover tabs, reading positions, pinned conversations, and learning progress. Settings are searchable and can be reset individually. Narrow windows use a compact layout, and the right pane can be expanded temporarily. See the [Code Workbench guide](CodeWorkbench.md).
- Lightweight SSH projects use `remote_bash` for commands and file edits on all platforms. Reads and searches can use a working mount. Switching tool profiles keeps tool lists and prompts tied to the remote session’s capabilities. Deletion protection tells agents to check for a trash command on the remote machine. See [remote projects](UsageGuide.md#remote-projects).
- The plugin rebuilds incomplete bundled Bash caches and fixes OpenSpec startup on long Windows installation paths. Desktop hosts with workspace repair can scan a local NTFS workspace and fix Low integrity labels under **Settings → Windows** after confirmation. The sandbox’s access rules are preserved, and later writable sessions may add the labels again.
- Added Harness `0.2.3-alpha.1` and `0.2.3-alpha.2` to the existing 15 supported versions. Fixed preset language synchronization on newer hosts and conflicts when saving language and theme together. See [compatibility](Compatibility.md) for the Cordis startup issue in the `alpha.1` npm host and the test scope.
- Fixed tool and shell inheritance on the first turn of child agents, persistent Bash shutdown timeouts on macOS, and the error message when a project-version argument is passed to global memory.
- Added automated maintenance for bundled Skills and dependencies. Scheduled checks cover sources, licenses, and compatibility. When automatic updates are enabled, validated changes can be committed to a separate branch. Updated bundled oil-ui and `marked` to 18.2.1. See [maintaining bundled resources](Workflows.md#maintaining-bundled-resources).
- New evaluation runs can use APFS file clones for session snapshots to reduce duplicate storage. See the [evaluation storage notes](../StorageUsage.md).

## 0.4.3 · 2026-11-19

- Aligned current support with 15 Harness versions, from `0.1.5-rc.3` to `0.2.2-rc.5`, updating DSH peers, lockfile and usage documentation while retaining historical acceptance records.
- Added five built-in tool profiles and up to 25 custom profiles, with per-conversation switching at idle boundaries, tool toggles, and persistent-shell state retention.
- Integrated the Code Workbench for file editing, navigation, Git, learning mode, and detached windows. It is off by default and can be enabled independently of the preset.
- Gave settings, tools, memory, connections, and the workbench separate lifecycles. Affected features release resources when optional services disappear and reconnect when restored; cancelled requests are not replayed automatically.
- Fixed a missing host-interface declaration that blocked workbench conversation reads, and improved directory recovery, failed profile application, and switching between remote sources.
- Tool profiles and the original workbench package each completed a 15-version, three-system matrix. Integration changes passed targeted checks on all three platforms, and the workbench passed three page-timing checks. See [Compatibility](Compatibility.md) for environments, historical evidence, and remaining limits.

## 0.4.2 · 2026-11-16

- Added lightweight remote projects with `dsh-ssh-workspaces` and tools, tasks, and memory in dsh-Go / NEXT remote conversations. Windows remote projects retain native reads and use `remote_bash` for file changes, preserving approvals, cancellation, and disconnection checks.
- Fixed task persistence interrupting model tool sequences, recovery after restart, and historical numbering while retaining forks and continued conversations.
- Marked existing DSH-provided peers as optional without changing their version ranges, fixing installers that fetch DSH during offline installation with an empty cache. Harness must be installed beforehand; use explicit `--offline`.
- Bundled patched x64 / ARM64 BusyBox binaries and their complete corresponding source to improve Windows long-file-path and Unicode operations. Long working directories, shell `cd`, and some shared-directory renames retain documented limits.
- Fixed Windows Skill-directory and command-environment compatibility, added tool-selection guidance after BusyBox errors, and updated README version badges and Zed-compatible images while retaining the originals.

This release excludes the Code Workbench, Git, and learning mode still in development and does not upgrade npm runtime dependencies. See [Compatibility](Compatibility.md) for final-package verification and the separate historical platform checks. The 100-task evaluation was not rerun for this release.

## 0.4.1 · 2026-11-14

- Fixed Windows sessions failing to load when Harness `0.2.2-rc.2` removed `agents.isOwnedBy()` ([#2](https://github.com/ArtlexYoung/dsh-super-code/issues/2)); retained older-host compatibility and inheritance of the direct creator’s command environment for child and grandchild sessions.
- Bundled existing runtime dependencies and their transitive dependencies. With Harness installed and a local `.tgz` downloaded beforehand, the plugin installs offline with an empty cache without additional npm downloads. Cloud models still need network access; local or LAN model services must be reachable.
- Added regression checks for runtime ownership and the package dependency closure. See [Compatibility](Compatibility.md) for macOS and Windows offline installation, session tools, and real-model validation coverage.

## 0.4.0 · 2026-11-12

**Task and memory tools**

- Simplified calls to `super_code_task` and `super_code_memory`, with action-specific field guidance, examples, and recovery instructions to reduce trial and error.
- Read a named project-memory topic without creating or switching the focused task. Writes retain source checks and revision-based conflict protection; historical information does not replace checking current code.

**Preset Skills and workflows**

- Added standalone grill-me alongside OpenSpec, oil-ui, Matt Pocock Skills, and PStack, grouped into Skills and workflows. All five default off, and saved choices are preserved.
- Enabled packages sync their complete resources to the DSH Skill directory and take effect in existing conversations. Each entry shows its version and a short usage hint, with a shortcut to open the directory. Existing user files and edits are protected; conflicts are reported and can be retried.
- Uses the native `/` menu and real Skill names. Search by package names such as `/pstack` or `/mattpocock`, then select a specific command. Disabled packages no longer supply commands or bodies; content already loaded into context is not withdrawn.
- OpenSpec's command environment ships with the plugin. Toggling a package does not initialize a project, install project dependencies, or modify project files; initialization runs only when requested.
- PStack retains upstream workflows and resources, with adaptations for DSH tools, child Agents, approvals, and image handling. Workflow adaptation targets Harness `0.2.1-alpha.1` and later.
- Bundled and adapted sources are published under `builtin/skills`, with upstream versions, provenance, and licenses.

**UI, compatibility, and fixes**

- Improved Settings autosave, draft retention across tabs, reconnection, concurrent edits, and recovery after failed saves.
- Improved task, execution, tool-status, and changed-file displays while retaining circular Agent nodes and the existing memory page.
- Fixed cancellation, reconnection, and repeated enable/disable issues in preset installation and uninstall recovery, MCP connections and approvals, deletion protection, and the Windows command environment.
- Updated compatibility records for newer Harness versions. See [Compatibility](Compatibility.md) for version and platform coverage, distinguishing SDK checks from full-host acceptance; interface tests do not establish that every workflow and platform has passed.

- Added version, license, and total npm download badges, with Star and npm trend charts refreshed daily.

See the [README](../../README.en.md) and [evaluation notes](EvaluationResults.md) for results and statistical limits. Skill installation, UI, and compatibility tests are not evidence of coding performance.

## 0.3.11 · 2026-11-06

**Uninstall recovery and preset management**

- Fixed Super Code conversations failing to continue after uninstall: registered conversations with matching ownership continue with the official Standard preset and show one switch notice. Existing parent/child history, model, directory, and permissions are preserved.
- Fixed stale deletion-protection rules in official Minimal after protection is disabled, official-preset coverage is removed, or the plugin is disabled or uninstalled. Changing levels no longer stacks duplicate rules. Existing summaries remain intact, followed by an explicit revocation notice.
- Fixed stale preset recovery during asynchronous reads, user selection changes, plugin re-enablement, and module replacement. Retired instances no longer overwrite newer records or take over the service again.
- Fixed installation/reinstallation rollback and locale synchronization overwriting external changes or losing ownership records. User edits and symbolic links are preserved, invalid records are rejected, and conflicting writes stop.

**Task sidebar, execution records, and usage**

- Fixed the task sidebar showing only the current request. It retains the latest 20 earlier requests and their recorded steps, with a notice when display limits are exceeded.
- Fixed unrendered execution details by using the host's Markdown and code components, preserving literal user/tool output and allowing long content to expand.
- Completed PTC child-tool call, result, failure, and terminal-error records, with correct interrupted status after crash recovery. Successful file-change evidence survives slow calls leaving the recent activity window.
- Fixed duplicate history reads, shifting boundaries, and lost reading positions during pagination and reconnection. Failed history reads can be retried, and closed views ignore late responses.
- Fixed inherited fork history being counted again in child and tree usage, and distinct model IDs being merged when they contain separator characters. Old caches are rebuilt.
- Fixed all sidebar sections collapsing: exactly one of Tasks, Collaborative execution, and Memory stays open, with Tasks as the default. Switching preserves reading positions and drafts.

**Settings, budgets, and memory**

- Fixed Home reverting to stale settings when a save succeeds but the following refresh fails. Reset now waits with controls locked during pending autosave, preventing duplicate submissions and revision conflicts.
- Fixed cancellation during a model-information lookup being ignored by automatic compaction or still allowing tool-record pruning. Existing compaction policy and budget defaults are preserved.
- Fixed retained legacy-memory drafts using a retired API after reconnection. Drafts are kept, explicit retries use the current API, and in-flight writes are not replayed automatically.
- Fixed empty topics continuing to consume the 200-topic allowance after their last entry is deleted. Capacity counts non-empty topics while retaining concurrent-edit checks, without adding content version history.

**MCP connection**

- Fixed asynchronous preparation using revoked directory access or disabled settings. Current authorization and cancellation are checked again before conversation creation, model selection, and prompt submission.
- Fixed `newConversation: false` creating a conversation without `taskId`. The caller must now choose a specific conversation first.
- Fixed failed create, continuation, or cancellation saves changing in-memory state prematurely, consuming capacity, or causing delayed cancellation. Preparation retains previous-request tracking; restart and reconnection never automatically replay saved requests.
- Fixed late approval being accepted after an approval wait is cancelled. One-time decisions recheck cancellation, directory access, and settings; undecided requests can return to DSH.
- Fixed directory requests being approved after path replacement, expiry during validation, or withdrawal. Reusing an old request cannot restore revoked access.
- Fixed symbolic-link aliases producing duplicate allowed directories that reappear after removal. Each real directory appears once, and unavailable entries remain removable.
- Added missing public PTC child-call records to `dsh_read`. Child-tool activity now counts toward progress observation instead of being mistaken for a long idle period.
- Fixed connection-capacity, port, and lock leaks during initialization, token rotation, shutdown, and unload races. Successful saves return the actual settings; cleanup failures are explicit and retryable without resending tasks.

**Commands and runtime**

- Fixed missed and false deletion detections in some shell wrappers, `find`, `xargs`, and PowerShell launch arguments. Existing protection levels and host approval still decide execution.
- Fixed Windows shell filters, official-budget adapters, and PTC wrappers surviving unload or overwriting other wrappers. Plugin resources are released after asynchronous initialization settles, preserving host and other-plugin state.

Fixes have regression checks scoped to their changes. Version contracts, frontend checks, and full-host acceptance are recorded separately; this does not mean every version on every platform has passed full-process tests. No new 100-task effectiveness evaluation was run.

## 0.3.10 · 2026-11-03

**Windows command environment**

- Bundles GNU Bash, required MSYS DLLs, BusyBox, and GNU grep, so Git is not required just to run Bash commands. Developer tools such as Git, Node, and Python still need separate installation.
- Bundled Bash defaults on. **Also apply to official presets** defaults off and covers Standard, PTC, and Create when enabled; Minimal retains its persistent terminal. Settings autosave, running Agents retain their selection, and children inherit it.
- Command environment switches are editable only on Windows hosts; other platforms show gray switches with an **Only available on Windows** tooltip. Fixed readiness alignment and long-version wrapping; tooltips follow light and dark themes.
- Fixed host-shell module resolution for legacy directory presets with nested dependencies, Windows PATH aliases and overrides of fixed BusyBox options, and failed parent/child Agents being reactivated by another conversation's recovery.
- Strict deletion protection recognizes MSYS `cmd.exe //c` and `//k` deletion commands. Confined Bash calls refuse before execution and require DSH approval for that invocation, without automatic permission changes or replay through another shell.

**Documentation and checks**

- Appended full Pro100 comparisons with official and third-party configurations to README, sorted by tasks passed, preserving the opening results and each batch's accounting conventions.
- Added Windows Web process records from the minimum version through rc.5, plus official rc.5 Desktop and NEXT Windows acceptance. Component and static-frontend checks remain separate. Historical native Windows desktops have not been accepted version by version; see [Compatibility](Compatibility.md) for full scope.
- The fixed command suite passes 97/100; remaining differences concern `.cmd` quoting and MSYS conversion of native arguments. This is not a complete Linux environment. No new 100-task effectiveness evaluation was run for this release.

## 0.3.9 · 2026-10-28

**UI**

- Refined Home, preset, budget, deletion-protection, and connection settings. Budgets autosave; invalid input and failed saves retain drafts with retry and reset controls.
- A compact task sidebar summarizes tool successes, failures, and running state, and shows workspace-relative file paths. Long lists remain virtualized.
- At most one of Tasks, Collaborative execution, and Memory opens at a time. Tasks opens by default; clicking the current heading collapses all. Circular nodes, running animations, top tooltips, and legacy memory CRUD are kept.
- Refined bilingual installation, usage, and evaluation docs; refreshed README screenshots; included the existing main-branch grading reconciliation while preserving original verdicts and correction evidence.

**MCP** (service still off by default)

- Added **Allow MCP to create conversations**, on by default; when off, explicit reuse is required. New conversations join an existing workspace, or register the directory under its own name, and use `[MCP]` titles.
- Query and select model/effort IDs, retaining the conversation's current/default choice when omitted. Selected choices persist in the conversation.
- Added `dsh_status`, `dsh_models`, `dsh_read`, and `dsh_approve` for capacity diagnosis, paged public history, and explicit failure/recovery guidance. Old failed child tasks no longer fail later continuations.
- Added **Allow caller approval**, off by default: decisions apply to one exact operation and fall back to DSH when unhandled. New directory access still requires user consent in DSH.
- Fixed MCP approval routing for child tools inside `run_code`: when caller approval is enabled, match the live Agent, call ID, and tool name to the actual arguments. Grants apply only to that call; rejection and cancellation clear the request. With the switch off, DSH still handles confirmation.
- Improved busy, retry, and disconnect handling; clarified stable request IDs, waiting for capacity, and releasing sessions with DELETE. Added the `super-code-mcp` CLI.

Only legacy memory is included, without experimental memory, type switching, or migration. Normal conversation prompts and model behavior are unchanged. No new 100-task evaluation was run; historical grading reconciliation is not a claim of better 0.3.9 results. See [Compatibility](Compatibility.md) for test scope.

## 0.3.8 · 2026-10-26

**MCP connection** (off by default). [Guide](UsageGuide.md#mcp-connection)

- Streamable HTTP MCP service on `127.0.0.1`, token-authenticated.
- Six tools: `dsh_sessions`, `dsh_run`, `dsh_wait`, `dsh_send`, `dsh_cancel`, `dsh_request_directory`. External clients can delegate DSH conversations, check progress, follow up, and cancel.
- Uses the host's model, preset, and permissions. Normal conversation prompts are unchanged and no permission is auto-approved.
- Call `dsh_sessions` first to see recent conversations and connection capacity per directory; the caller then explicitly picks reuse or new. The latest conversation is never reused automatically.
- Max connections and task concurrency are kept in sync, both defaulting to 3. Saved user values are kept.
- Working directories are a checkbox list refreshed on open. External requests for a new directory need your approval in a DSH dialog; revoked access can't be bypassed by reuse.
- Idempotent requests; interrupted tasks are marked, not replayed, after restart; bounded output; Git workspace observations.

**Settings**

- New Home tab: preset status and versions, deletion protection level, MCP switch, connected/past conversation counts.
- Client and linked-session details live in Connection; deletion protection has its own tab; preset configuration shows directly.
- Connection settings save automatically; the token is shown expanded.

**Fix**: workspace paths were read incorrectly, so valid directories showed as unavailable and the connection couldn't be enabled.

## 0.3.7 · 2026-10-24

**Deletion protection**: Off / Relaxed / Strict, Relaxed by default. [Guide](UsageGuide.md#deletion-protection)

- Relaxed: Agents are told to use recoverable `trash` by default, including in scripts; `rm` is fine when you explicitly ask.
- Strict: recognized permanent-deletion commands need your approval every time.
- Official presets have a separate switch, off by default. Legacy boolean settings and v4 logs are supported.

**Task status**: a read-only section in the sidebar, open by default. [Guide](UsageGuide.md#tasks)

- Shows recorded goals, step progress, actions, and successful file operations. Agent names appear only at task roots.
- Everything is expanded in a variable-height virtual list, with reading position, keyboard navigation, and running indicators.
- The Agent tree and memory library stay; the three sections switch exclusively.
- No change to prompts, model requests, tool definitions, or execution. File records aren't a full Git diff; missing or truncated data is labeled.

## 0.3.6 · 2026-10-20

Newer Harness versions cut budgets and results got worse. The plugin adds budget settings and restores the legacy budgets that did better in earlier Pro tests, with no manual setup. [Guide](UsageGuide.md#runtime-budgets)

- Defaults: full context window basis, compress at 80%, keep the last 16% verbatim, 8,192-token summary cap, one extra compaction attempt and one overflow retry; on hosts with the newer PTC, 600-second default and maximum deadlines.
- User values win; running Agents keep their config; unsupported deadline fields are disabled on old hosts; host ceilings always apply.
- Official presets still need opt-in.
- Settings split into Preset status / Context settings, with save, reset, and concurrent-edit conflict checks.
- Fix: language changes were lost when the page reloaded before the preference was saved.
- No historical scores were added or changed.

## 0.3.5 · 2026-10-18

- Supports Harness `0.2.1-rc.2`; minimum is still `0.1.5-alpha.1`.
- Fix: old task records disappeared after v4 log migration.
- Clearer official desktop install steps.

## 0.3.4 · 2026-10-15

- Adds official preset results on the same 100 tasks, plus how usage and time are counted.
- Adds the acknowledgements table and [detailed acknowledgements](Acknowledgements.md), included in the npm package.

## 0.3.3 · 2026-10-14

- Agent tree and memory library merged into one Super Code sidebar. Sections are exclusive; switching keeps state, filters, search, reading position, and drafts.
- Memory library supports add, edit, cancel, save, and confirmed delete. Manual entries are labeled and keep only current content; failed saves keep your input; concurrent overwrites are blocked.
- Clearer running animation; fixed overlapping halos, labels, and connectors.
- Bundled on-demand frontend Skill (alignment, comfortable controls, responsive layout, interaction states, browser checks). Existing presets need confirmed reinstall to get it.
- Cleaner bilingual install notes, evaluation purpose, and version rules.

## 0.3.2 · 2026-10-11

- Unified look for preset settings, Agent tree, and memory library; circular nodes kept. Toolbar shows "Collapsed" / "Organize" labels; button tooltips sit above; time/sort use keyboard-accessible dropdowns.
- Agent details show user messages, replies, and expandable tool calls, for both old and new logs.
- Memory library adds topic navigation, filtering, and related entries.
- Fixes: dropdown options unclickable when newer sidebars took focus; startup now waits for the host language, so presets don't resync and reload repeatedly.

## 0.3.1 · 2026-10-10

- Settings always expanded; plugin and preset versions shown separately, with a notice when they differ or aren't recorded.
- Declarative hosts get install, confirmed reinstall, rename, backup restore, and default-name language sync.
- Fixes: desktop management API resolved from the wrong place; Esc closed Settings after removing a row in the confirm dialog.
- Tested on 15 Harness versions (`0.1.5-alpha.1` – `0.2.1-alpha.2`) and 4 macOS arm64 desktop builds.

## 0.3.0 · 2026-10-09

- Harness-native PTC for combined tool calls and parallel independent reads (Batch.3).
- Memory activity now recorded for calls inside batches.
- Refreshed full 100-task results and usage guide.

## 0.2.1 · 2026-10-08

- Adapts to the new plugin metadata reader in Harness `0.2.0-rc.2` / `0.2.1-alpha.1`, with Chinese/English display resources.
- Native desktop for `0.2.1-alpha.1` not verified.

## 0.2.0 · 2026-09-30

- Layered task memory; new memory library and per-Agent memory activity.
- UI follows the Chinese/English setting.
- Adapted to Harness `0.1.5-alpha.1` – `0.2.0-rc.2`; official desktop checked.

## 0.1.4

- Supports both preset mechanisms: directory install on older hosts, bundle declaration on newer ones; Settings adapts to the host. The declarative path doesn't yet support rename, reinstall, or name language sync.
- Wider Harness dependency range; bilingual docs.
- Isolated smoke tests on 7 versions (`0.1.5-rc.3` – `0.1.7-rc.2`); no native desktop, external models, or new scores.

## 0.1.3

- Default names and descriptions follow the UI language; upgrades only touch fields you haven't changed.
- Install names support Chinese and spaces; confirmed reinstall with a new name and identifier keeps the old directory as backup.

## 0.1.2

Better on-demand guidance, failure diagnosis, and state recovery; minimum Harness `0.1.5-alpha.1`.

## 0.1.1

Fixes presets missing after install on some hosts; adds a collapsible status panel and custom-name install; supports Harness `0.1.5-rc.1`.

## 0.1.0

First unified Super Code coding preset, with multi-Agent tree, task memory, and usage display.

## 0.0.9

Package renamed to `dsh-super-code`; switches to Harness-native task memory and on-demand specialist guidance.

## Earlier (`dsh-super-agent`)

These belong to the predecessor `dsh-super-agent`; `dsh-super-code` never shipped these versions. There is no 0.0.8.

- **0.0.7**: unified Super Code preset, Agent graph, compact task context.
- **0.0.6**: first unified preset; better planning and model selection; Harness packages as peer deps.
- **0.0.5**: Harness Web support, host UI integration, model-pool routing; simple tasks plan only when needed.
- **0.0.4**: bounded multi-turn task context, repair hints on failed checks, evaluation aggregation.
- **0.0.3**: docs cleanup, Apache-2.0 license.
- **0.0.2**: typed task and metric protocols, first evaluation tool.
- **0.0.1**: scenario presets and installable plugin package.
