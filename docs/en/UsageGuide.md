# Usage Guide

[中文](../UsageGuide.md) · English

New here? Read the Install and Use sections of the [README](../../README.en.md) first. This page covers the details.

- [Installation and first use](#installation-and-first-use)
- [Using Super Code from the SDK](Headless.md)
- [Model](#model)
- [Can't find the preset](#cant-find-the-preset)
- [Settings](#settings)
- [Preset version and reinstall](#preset-version-and-reinstall)
- [Sidebar](#sidebar)
- [Code workbench](CodeWorkbench.md)
- [Batched tool calls](#batched-tool-calls)
- [Remote projects](#remote-projects)
- [Runtime budgets](#runtime-budgets)
- [Windows command environment](#windows-command-environment)
- [Deletion protection](#deletion-protection)
- [MCP connection](#mcp-connection)
- [Frontend Skill](#frontend-skill)

## Installation and first use

1. In the desktop app, open **Plugins → Add plugin**, enter `dsh-super-code`, then install and enable it. To install a downloaded `.tgz`, enter its full path in the same field. The screenshot shows archive installation.

[![Enter the downloaded archive path](../images/install-tgz-display.svg)](../images/install-tgz.png)

2. In **Settings → Agent presets**, select **Super Code** (`super-code`), then create a conversation. **Settings → Super Code → Preset configuration** shows the preset status and offers installation or reinstallation when needed.

[![Super Code preset settings](../images/preset-settings-display.svg)](../images/preset-settings.png)

3. In a conversation with a working directory, open **Code workbench** beside **Conversation** to browse and edit project files. [See the illustrated guide](CodeWorkbench.md).

## Model

The plugin has no model settings of its own. If you already have a working model, just use it. Otherwise add a provider under Harness **Settings → Models**, then pick a model and reasoning effort below the message input.

Child Agents use the parent's model by default. Harness manages permissions and tools.

### Image input

For a model that supports vision, enable **Image** under **Input types** in Harness **Settings → Models**, then select that model in the conversation. Add an image through the composer's **+** menu, paste a screenshot, or drag an image in. Preview or remove it before sending. Super Code uses the host's attachment, resizing and sending pipeline.

The model reads project images through native `read_image`, supporting PNG, JPEG, WebP and GIF. Screenshots and decoded video frames require actual image inspection; a path or text summary is not a visual check. If the host says the model does not declare image input, check the selected model's capability setting first. That error does not establish that the underlying model lacks vision. Keep image input disabled for text-only models.

## Can't find the preset

First make sure the plugin is enabled, then check your host version against [Compatibility](Compatibility.md). Then:

**Harness 0.1.7 and later (declarative presets)**: the plugin declares the preset and the host loads it. Go to **Settings → Super Code** and click **Install preset**. If the host doesn't expose management APIs, the page says so.

**Harness `0.1.5-rc.3` (directory presets)**: the plugin installs a user copy on first load. If it's missing, install it manually from **Settings → Super Code**.

- If the default identifier `super-code` is taken, pick another one. Existing presets are never overwritten.
- If you delete this copy yourself, a restart won't bring it back. Install it again manually.

Before plugin 0.2.0, the settings page lives under **Plugins → Plugin configuration**.

## Settings

The eight tabs under **Settings → Super Code** wrap into two rows in narrow windows. Use the arrow keys to switch tabs. Each tab keeps your unsaved input.

| Tab | Page | What you can view or change |
|---|---|---|
| Home | Home | Preset status and versions, deletion protection level, MCP switch and conversation counts |
| Preset | Preset configuration | Installation, reinstallation, name, preset strength and command environment on Windows |
| Tools | Tools | Five built-in tool profiles, custom profiles and the active profile in each conversation |
| Skills | Preset Skills | Bundled workflows and Skill switches |
| Editor | Code workbench | Editor, Git, learning mode and detached window settings |
| Context | Context settings | [Runtime budgets](#runtime-budgets) |
| Protect | Deletion protection | [Deletion protection](#deletion-protection) |
| MCP | Connection | [MCP connection](#mcp-connection) |

**Enable code workbench** and **Open files in workbench** are both on by default. You can change them independently under **Settings → Super Code → Editor**. [See the illustrated guide](CodeWorkbench.md).

Choose **Browser** in the workbench toolbar to open a live page in the code-file tab bar, select elements and append notes to the conversation draft. This requires DSH `0.1.7-alpha.1` or later and an enabled Playwright MCP browser provider. Incompatible hosts cannot enable the controls. [See browser usage](CodeWorkbench.md#web-pages-and-code-share-the-tab-bar).

### When a feature is unavailable

The MCP connection is off by default. File browsing and Git remain available when the model service is unavailable. Features that need a missing host interface are marked unavailable. If the working directory becomes invalid, follow the recovery prompt; in-flight requests are not replayed automatically. After updating the plugin, reload or restart when prompted, then check the preset version. Reinstall an older preset from **Preset configuration**.

### Tool profiles

Tools offers five read-only profiles: Super Code default, Standard, PTC, Minimal and Create. New configurations use Super Code default. Existing selections stay in place. The default profile uses PTC execution and offers tools for asking questions, tracking tasks, scheduling, managing goals, planning, delegating and presenting content. The model chooses which tools to use for each task. Create follows the official Create tool set. Standard, PTC and Create also include Super Code's method, task and memory tools; Minimal uses the official persistent shell and image reader. These profiles configure Super Code without selecting a different official preset.

Choose **Show execution mode and tools** to inspect a built-in profile’s execution mode, shell and tool switches. Custom profiles open for editing immediately.

Select another profile to preview changes to execution, the shell and enabled tools. Long lists show a few tool names and the total. Choose **Use this profile** to switch. **Copy and edit** and **New empty profile** create custom profiles with editable names, native/PTC execution, standard/persistent shells and individual tool switches. Edits save automatically; editing an inactive profile does not activate it. The limit is 30 profiles including five built-ins and up to 25 custom profiles. Deleting a profile opens a confirmation dialog; Cancel or Escape returns without deleting. Deleting an active custom profile selects Super Code default.

Each conversation applies changes after its own current turn ends. A can switch while B still awaits answers. All pending calls in the same conversation must finish first; repeated saves while busy keep only the latest target. Pending and failed application states are shown separately. Failed application retains the previous tool set. Persistent-shell state survives switching away and back.

The host supplies `ask_user_question`. Super Code default, Standard, PTC and Create enable it by default; Minimal does not. Enabling a mattpocock Skill supplies workflow guidance and does not enable the tool. `grill-me` still needs a profile that permits questions. Disabling a tool affects declarations, the PTC SDK and execution.

Unavailable components are marked and are not downloaded by saving. Host permissions, lightweight remote restrictions and Windows path rules take precedence. Other tools are enabled by default and can be disabled in custom profiles for Super Code conversations only, without uninstalling plugins or affecting other presets. Exclusions survive temporary plugin removal; newly installed tools remain enabled. Profiles persist independently. Reinstall an older Super Code preset to obtain the new tool-runtime entry.

[![Preview and copy a tool profile](../images/tool-profiles-en-display.svg)](../images/tool-profiles-en.png)

### Names and language

- The identifier selects the preset; the display name can be changed separately. Chinese characters and spaces are fine, up to 120 characters.
- Default names and descriptions follow Harness's Chinese/English setting. Fields you've edited are left alone.
- Changing the language only updates display fields, not preset content or version.
- When Harness caches the preset list, the page reloads once when the wording changes.
- Preset files on one host share one language; different clients can't show different languages at the same time.
- A read-only install directory or YAML the plugin can't safely parse may block syncing. Refresh and retry from Settings.

## Preset strength

Super Code starts in **Balanced** mode. **Enhanced** enables structured continuation so the model can reuse planned actions during complex tasks. Enhanced uses the host’s native tool executor and keeps the conversation’s tool permissions, model, and reasoning effort.

After choosing a workspace for a new conversation, select a mode for the draft on the main screen. In Settings → Super Code, change the default on Home or in Preset configuration. Search by title or message in Preset configuration to set a mode for a conversation or choose **Use default**. Message search uses the DSH full-text index. When the host disables it, you can still search by title and workspace path. The current response keeps the mode it started with. Saved defaults and conversation overrides apply on the next turn. A conversation override takes precedence over the default.

## Preset version and reinstall

Settings shows the **plugin version** and the **preset version** separately.

- Same version: the preset matches the installed plugin. It doesn't mean there's no newer release on npm.
- Old preset without a version: shows "Version not recorded" and isn't treated as current.
- Updating the plugin doesn't update an installed preset. To get the new preset, reinstall.

**Reinstall**: click **Reinstall preset** → the dialog lists the presets to be replaced plus the new name and identifier → check and confirm.

- You can remove entries, but not confirm an empty list. Cancel or Esc changes nothing.
- Reinstalling overwrites the old preset. Save your customizations first.
- Existing sessions keep the old preset; new sessions use the new one.

**Safety**:

- Directory preset status, language synchronization, and reinstallation verify the install record, UUID, path, and directory identity. Declarative presets verify the source marker or install record. Older copies and same-name declarations with unverified ownership are left unchanged and remain readable.
- The old content is backed up in `.super-code-backup-*`: under the user preset root for directory hosts, under the current profile for declarative hosts (ownership records in `.super-code-presets.json`).
- Failed installs roll back their writes and check directory identity before cleanup; substituted directories are preserved. The host then attempts to reload the restored configuration. An originally absent configuration file stays absent. After a crash, or if ownership records remain unwritable, inspect the backup before restoring manually.

### Continuing after uninstall

After loading a plugin version with recovery support, you can still read existing history when Super Code is uninstalled. Former Super Code conversations continue with the official Standard preset and display a one-time switch notice. The model, working directory and host permissions are preserved. Conversations already using an official preset keep that preset.

Turning off deletion protection, disabling its official-preset scope, or disabling or uninstalling the plugin revokes previously injected deletion rules on the next continuation, including Minimal's rules. Switching between strict and relaxed modes retires the previous rule; cold restarts do not add the same rule again. Original history and your own deletion instructions are preserved. If an older rule has already been compacted into a summary, an explicit revocation is added without discarding the summary's other context.

Disabling or uninstalling the plugin also releases its command filters, budget adapters, and MCP service. Host permission restrictions and changes owned by other plugins are preserved.

If the plugin is reinstalled or the selected preset changes during recovery, the current installation and latest selection take precedence over the fallback. Recovery module updates retain existing conversation registrations and stop late writes from the retired module.

If another process changes local recovery or preset ownership records while DSH is running, the plugin stops writing and preserves those files. Check the files, then restart DSH to reload them. An unrelated broken preset does not prevent other usable conversations from being registered.

The profile retains `.super-code-recovery` and its configuration entry so recovery works after a cold start without the npm package. It restores registered conversations and revokes old plugin deletion rules; it contains no Super Code tools or model configuration. An upgrade registers older conversations whose preset definitions still exist. If a preset was deleted or renamed before registration, first restore its definition from the installation backup, then reinstall and load the plugin to register the conversation. If Standard is also unavailable, the error is preserved rather than silently choosing another preset.

## Sidebar

In the right sidebar choose **Super Code**. Exactly one of the three sections stays open, Tasks by default. Clicking the open heading keeps it expanded. Switching keeps reading position, filters, and drafts. The UI follows Harness's Chinese/English setting.

### Tasks

The Tasks panel shows the current work and its status. When you make a new request, the two-line heading shows your request until the agent records a new task or updates the goal. A completed task stays in history without marking your next request complete. An explicit request to continue the previous task reuses an active task; changing topics or finishing the task does not revive its old goal. Expand **Latest request** to read the recorded text.

- **Current progress** shows the agent’s public updates. When a turn ends, the preview shows both ends of a long reply so you can spot failures or limitations mentioned at the end. Choose **Expand reply** to read the saved summary. The execution log has the full reply.
- **Task timeline** shows the active plan when DSH reports updates during this turn. Each task shows its status and any note about a blocker. Child tasks also show the parent’s title. If the plan is missing or out of date, the panel falls back to the checklist. With neither source, it numbers actions in execution order when all actions are available.
- **Checks** shows recognized test, type check, lint, and build commands, with running checks first. The three visible entries prioritize recent failures and interruptions after running checks. The collapsed list reports how many failures or interruptions it hides. Each command shows files changed since its latest completed run. A zero exit code describes the command. Test counts come from recognized Node.js, pytest, Jest, Vitest or single-suite Cargo summaries.
- For a single request, read **Checks** directly. For a numbered or bulleted list, expand **Review this request**, then choose **Link** beside one item to associate a file and a check. By default links last one turn. Pin an item to keep checking it in later turns in this tab. The panel flags files edited during or after a check. A successful command alone does not establish acceptance.
- Prepare an editable handoff from the current request, unfinished work, files, checks and recorded next step. Review the text before copying. Checks followed by edits are marked for another run.
- Choose **Show details** under a failed or interrupted action to copy its event number, tool, invocation method and outcome. The summary excludes arguments and tool output. If DSH supports draft editing, choose **Ask AI to investigate** on a record from the current conversation to append the summary to your draft. Review it before sending. Attachments, references and active message edits disable this action. Expand **Tool call summary** to see counts.
- **Recorded next step** shows the next action saved in an active task when no checklist is present, without inventing a completion percentage.
- **Checklist** shows the steps the model recorded. For lists longer than five steps, the panel previews up to three active or pending steps. Expand the list for the rest. A progress bar appears only when the full list is available. Public updates and tool activity remain visible even when the model skips `todo_write`.
- **Shared tasks** shows assignments, owners, and status. When DSH provides dependency information, waiting tasks list their unfinished prerequisites. Active tasks and tasks ready to start appear first. Choose **More shared tasks** to see entries beyond the first three. Shared tasks can span turns and stay separate from the current checklist.
- Expand a shared task to see owner and status changes observed in this tab. Entries are grouped by task ID and link to accessible owner sessions.
- With a plan or checklist, **Recent actions** prioritizes running calls and recent problems. It previews at most one other action or group of consecutive reads. Without a plan or checklist, **Steps this turn** previews up to six operations. The expand button flags running calls or failures in the remaining entries. Select an action to jump to its execution record. A successful call confirms only that operation. Expand **Earlier request** to review past requests and steps.
- Expand **File operations in this conversation** to see successful changes confirmed by tool arguments or diffs, including nested calls. When available, files touched by the main agent this turn appear first. Expand **Other files from earlier turns or subagents** to see the rest. Select a file to jump to the recorded result. **Source** opens a project file changed in the main conversation. The editor jumps to the change only if the recorded excerpt matches exactly once and the file has no unsaved edits. With Code Workbench enabled, choose **Diff** beside a file from this conversation to see all its current uncommitted changes, including manual edits and changes from other conversations. This action appears only for paths within the project. Changes made by terminal commands and external scripts may be missing. Open **Changed files** to see current uncommitted changes across the project.
- Inspect individual before and after snippets supplied by tools for this turn. Git still shows changes without tool evidence. When multiple agents edited one file in this workspace during the turn, their records are listed separately. This alone does not establish a conflict.

Select a failed check to open its result. If the same command fails again or is interrupted, **Show details** links to the previous result. The link is hidden for overlapping runs, different arguments or incomplete records. For long output, expand the error summary when available to see nearby log lines. If the workbench is available for this conversation and the log identifies a file and line in the project, select the location to open the source. Return to **Tasks** to continue reading the diagnostic. An earlier issue can be marked as historical only if the latest run started after it ended, used the same tool, command and execution parameters in the same turn, and returned exit code 0. A test summary reporting failures or no passing tests keeps the issue active. The display titles may differ.

The summary groups duplicate locations and lists up to 30 failures. When a pytest node ID or a single full Jest test name is available, inspect the suggested arguments for a focused rerun. The plugin never executes these arguments.

Choose **View execution log** for earlier entries, tool arguments, and output. Viewing progress and preparing a diagnostic draft do not send model requests.

[![Task progress and recorded file changes](../images/task-status-display.svg)](../images/task-status.png)

### Agent execution

When only the main agent is present, this view shows its task, public progress, and tool activity. It also shows whether agent teamwork is on when DSH provides that setting.

With teamwork on, DSH gives the model collaboration guidance and shared task tools. When the main agent is working alone and has yet to delegate this turn, expand **About delegation** to check whether delegation tools are loaded, the current profile disables subagents, or the project uses lightweight remote mode. If the session cannot report its status, the panel says availability is unknown. Even with the tools loaded, the main agent decides when to delegate. When it actually attempts delegation this turn, the panel distinguishes a running call, failure, interruption and a returned call without a confirmed subagent. Select **View delegation record** to inspect that call.

You can give it a specific assignment, such as “Update the export logic and have a subagent independently review the test cases.” Turning teamwork off hides shared tasks. Existing subagents remain visible in the tree.

**Add files from Git changes** lists changed files still on disk without merge conflicts, with the current Git selection first. Selecting a path appends it to the review draft. The review reads saved working files including unstaged changes. The panel flags listed files with unsaved edits before you confirm.

**Preview staged changes** compares HEAD with the index, including staged deletions. It lists omitted paths and includes up to 30 text files and about 40,000 characters. Changes detected at confirmation require another review of the preview. The reviewer receives the displayed request and snapshot with all tools disabled.

With teamwork enabled in the parent chat, open **Independent review**. The scope starts with your request and adds complete paths, most recent first. Expand the omitted file count to inspect the paths. The review box checks one path per line. Project-relative and absolute paths to the same file count once. Shorten requests over 2,000 characters before starting. Once you edit or clear the draft, it stays as you left it for this turn, even when you switch sections or more files change. Confirming the review starts a subagent and uses the current model. The agent can read and search saved files within project permissions. It does not inherit the parent conversation. Open the review log or result to see its reply. Where draft editing is available, **Quote in parent chat** appends the selection or the entire reply to your existing draft for you to send.

Once a subagent appears, the tree shows each agent’s status. Nodes show the current action or a problem with the last action when available. Hover over that line for usage. Otherwise the node shows usage and cache rate directly. Usage counts only calls made by that Agent; forked history is not charged again to the child or the tree total.

The latest independent review in this tab retains the paths listed when it started. If the parent session changes any of those files again, expand the notice beside the review and choose **Diff** to see all current uncommitted changes. Only recorded successful file operations in the parent session count. Terminal commands, manual edits and other sessions may be missing. Listing a path does not confirm that the reviewer read it.

- Drag empty space to pan; zoom with the wheel or buttons.
- Click a node to open its details in a new sidebar tab. The main conversation stays put.
- Details are shown as a chat: user task, Agent replies, expandable tool calls and results, including PTC sub-calls and terminal failures. Harness's Markdown and code components render lists, tables, and highlighted code, while tool arguments and output remain literal. The header shows status, tokens, and cache; open **Details** for more usage, task records, and memory activity.
- **Find in execution log** searches loaded records, including collapsed tool output and the rest of long logs. Each occurrence counts separately. Search up to eight earlier pages at a time, stop the search, or select an excerpt to open the original record.
- Running animations respect the system's reduced-motion setting.

[![Agent tree: select a node for details](../images/agent-tree-display.svg)](../images/agent-tree.png)

Screenshots show the current UI with sample data. Click an image to view it at full size.

### Memory library


Edit a project rule to pause it or limit it to the current Git branch. Resuming preserves the original text, source and order. Branch rules require a readable branch in the project’s .git directory. Detached HEAD, linked worktrees and non-Git directories skip these rules.
Open an entry and choose **Quote in parent chat** to append its title and body as reference material. Select a passage to quote only that text. Review the draft before sending. Quoting does not create an entry or change the rules included in future sessions. **Copy memory** is available instead when the draft has attachments, references or pending edits, or when viewing another session’s memory.

Pick **This project** or **Global preferences**, then browse by topic or search (topic, summary, identifier). Click an entry for details and source. You can add, edit, and delete (with confirmation). Manually edited entries are marked as manual, with current content only and no version history.

Memory has three layers:

| Layer | What it keeps | Scope |
|---|---|---|
| Task state | Current goal, constraints, progress, checks | Current conversation |
| Project memory | Sourced project facts, lessons, agreements | Same workspace path, by topic |
| Global preferences | Preferences you explicitly want across projects | Same Harness storage root |

To share a rule with new conversations in the same project, open **Memory → This project → Add memory** and select **Include automatically as a project rule**. This option is off by default. Put the key instruction in the title, such as “Run type checks before commit”, and put the command in the content.

- For short requests starting with “Always” or “From now on”, you can review the suggested project rule before saving. The title follows the text until you edit it separately. For text longer than 30 characters, the title field appears automatically. A warning identifies any rule that will stop loading automatically. It stays in the library.
- With the memory tool enabled, Super Code gives the most recently added project rule titles priority. Any remaining space and entries go to summaries from the active task’s topic. Pausing, completing, or canceling the task stops automatic inclusion of its topic.
- Each turn can include up to four project summaries totaling 2 KiB or less. Global preferences have a separate limit of four summaries totaling 1 KiB or less. The agent reads details as needed.
- To reuse a note, open it in **This project**, choose **Save as project rule**, review the title and content, and save. This creates an independent copy and preserves the original note and its source. You can edit them separately. Deleting the rule stops automatic inclusion and preserves past conversation records.
- You can also ask the agent to save a memory. It needs your exact words for project constraints, and an actual tool result and the corresponding code version for project facts or lessons. For global preferences, explicitly say that they apply across projects. Check the library to confirm the save.
- DSH stores memories on the machine where it runs and leaves project files untouched. Projects at different paths, including Git worktrees, have separate project memories.
- Memory can't override the current request, grant permissions, or prove code is unchanged since it was recorded.
- You can browse memory from past sessions without resuming an Agent or calling the model.

### Which memory each Agent used

The number on the **Memory** tab counts summaries confirmed in the current context. The tab hides the count when there are no summaries or DSH provides insufficient information.

Open **Memory** and expand **This turn** to see summaries added to context, reads, saves, and deletions. Select a record to see the current entry and its source. When DSH provides no turn boundary, the heading reads **This conversation**. The panel uses recorded summaries to explain limits from project rule slots, summary size and code version; it does not guess when the cause is unknown.

Entry details show whether this turn included the summary. If the title changed, the panel shows the earlier title used in this turn. Choose **View source record** when the original conversation and event number are available. When a project rule has a similar title, expand the hint to read the existing rule without leaving the draft. Both entries stay separate.

For earlier records, open **Agents** and choose **View execution log** or select a node in the tree. Open **Details** and expand **Memory activity**.

- These are actions recorded by the host, not proof that the model understood or followed them.
- History a child Agent inherits from its parent doesn't count as its own read; failed calls don't count as reads.
- Up to the latest 100 are shown; the full record is in the session log.
- If an entry is later edited or deleted, the record stays, but the library only shows current content.

## Batched tool calls

For local projects, Super Code defaults to Harness-native PTC: one model call can combine several tool operations, such as reading a few unrelated files at once, then decide what to do next. Tools settings can select native calls or a custom profile instead.

- Independent reads run in parallel; writes, tests, state changes, and dependent steps run in order.
- On partial failure, successful results are kept and only failed or stale reads are retried.
- The plugin declares which of its task and memory actions can run in parallel; unknown actions run alone. Other tools follow their own Harness declarations.
- The host handles permissions, cancellation, and result storage.

Batching cuts round trips between the model and tools. It doesn't make every operation faster.

## Remote projects

Keep Super Code selected when using lightweight remote mode in `dsh-ssh-workspaces`. Once the session provides `remote_bash`, Super Code automatically uses native tool calls: commands and file changes go through `remote_bash`, and task, method, and memory tools remain available. Native reads and searches require a working mount. If reads fail or a search is unexpectedly empty, inspect the remote project through `remote_bash` before concluding that files are absent. Selection follows the session's tools, not its directory name.

Lightweight mode does not support PTC, local terminals, background commands, worktrees, workflows, or subagent execution. Related tools and local command-environment guidance are hidden across tool profiles; local persistent-shell settings do not apply to remote commands. DSH and the remote plugin retain approval, cancellation, and disconnection checks; a disconnected session never falls back to local execution. Bundled local CLI programs and Skill scripts are not automatically installed on the server.

Full remote mode runs in a remote DSH instance, where Super Code must be installed. Sessions without `remote_bash` retain DSH PTC. The plugin does not synchronize remote models, plugins, or dependencies. After upgrading, reinstall the Super Code preset and start a new session; existing sessions' old preset compositions are not rewritten.

Lightweight remote projects on every platform use `remote_bash` for file changes. Native `write`, `edit`, `apply_patch`, and `str_replace_editor` are hidden, and calls from older conversations receive an explicit error. The plugin cannot currently verify the mount. Using remote commands avoids writing into an ordinary local directory and also avoids Windows SFTP failures caused by missing handle-permission changes and hard links. Commands are never executed or retried automatically. Read existing content before changing it and verify the result afterward; inspect effects after an error or interruption before deciding what remains. The original remote-command approval, cancellation, and disconnection checks remain in force.

A Windows mount must support recursive creation of an existing directory when DSH creates a session. In testing, SSHFS-Win `3.5.20357` incorrectly returns `EPERM`, preventing DSH `0.2.2-rc.2` from creating a session; a model cannot recover by choosing another tool. Real-mount acceptance uses Rclone `1.76.0` with WinFsp `2.1.25156`. Use the project path returned by the remote plugin; drive-letter aliases may not match the registered project.

### dsh-Go / DSH NEXT remote control

When a phone connects to DSH on another computer through dsh-Go or DSH NEXT's phone connection, Super Code, presets, models, and projects are on the remote machine. Install the plugin, reinstall the preset, and create a new session there, then select that machine and Super Code from the phone. The phone app does not install the plugin on the computer. Remote control does not imply a lightweight remote project; sessions without `remote_bash` retain DSH PTC.

Model tools and phone interfaces have separate compatibility requirements. dsh-Go can expose generic tool results and Skills through conversations. Dedicated native panels require its bridge, while web settings and sidebars depend on the connection and supported slots. In the reviewed dsh-Go `1.0.16`, SSH connections support web plugins, while relay connections offer neither in-app web pages nor the dedicated native bridge; see its [connection capability guide](https://github.com/ccch1mneyyy/dsh-Go/blob/ddaff424b9fa1ed1d0cca389823facc046135dae/docs/plugins/hosts.md). DSH NEXT `2.0.23-next`'s [phone connection](https://github.com/anywhere-labs/dsh-desktop/blob/59dce7d3289bb875415430082e75ee3b23326a54/dsh-plugin-desktop/src/remote-control-offer.ts) requires checks against its actual bridge and mobile client. A working desktop sidebar does not establish native phone-sidebar support.

The current fixes have been checked in Android emulators with dsh-Go `1.0.16` over SSH and relay, and NEXT `2.0.23-next`'s original bridge with Agents Anywhere `2.2.0`: real-model conversations, file operations, tasks, project/global memory, methods, approvals, cancellation, and cold recovery. Task records are now stored independently, fixing the HTTP 400 previously seen when continuing after saving a task. Physical phones remain untested. See the [compatibility record](Compatibility.md) and [acceptance follow-up](../testing/Acceptance-followup-20261115.md) for candidate identities, combinations, and limits. These changes were released in 0.4.2.

## Runtime budgets

Open **Settings → Super Code → Context settings** to adjust runtime budgets. The default window mode reserves room for the response automatically.

| Type | Includes | Applies to |
|---|---|---|
| Common budgets | Compression ratios, extra headroom, summary cap, PTC deadlines, retries | Super Code by default; also Standard, PTC, Minimal, and Create when "Also apply to official presets" is on |
| Super Code only | Active task record limit, task-memory capacity | Super Code only |

- "Also apply to official presets" is off by default. It only changes budgets, not official tools or prompts, and never touches custom presets.
- Saved changes apply to new Agents. Running Agents keep their settings and aren't restarted.
- Leave a field blank to use the plugin default; **Reset to defaults** clears UI overrides.
- A failed save keeps your input. If it says budgets were changed elsewhere, reload first.
- On Harness versions without `ptcRuntime`, PTC deadline fields are disabled; other budgets still work.

Window mode subtracts the request's output limit (`maxTokens`) from the context window to get the message budget. If omitted, the limit falls back to the model default, then to zero. Compression starts at the smaller of the window times the trigger ratio and the message budget minus extra headroom, rounded down. The retention ratio applies to the message budget.

For example, a 1,000,000-token window with a 384,000-token output limit leaves 616,000 tokens for messages. With the default ratios and 65,536 tokens of headroom, compression starts at 550,464 tokens and keeps about 98,560 tokens of recent messages verbatim.

Set **Extra headroom** (`headroomTokens`) under **More budgets**. Leave it blank to use the DSH margin, typically 65,536 tokens. If this default leaves too little room for retained messages on a small model, the trigger ratio applies to the message budget instead. Setting `0` still reserves the model output. An explicit margin must leave more room than the retained messages need. In `host` mode, DSH controls the trigger and ignores the plugin's extra headroom setting.

The plugin defaults are shown below. Only include fields you want to change in your configuration.

```yaml
budgets:
  pressureBasis: window      # reserve room for model output
  thresholdRatio: 0.8        # trigger at most at 80% of the window
  retainRatio: 0.16          # keep 16% of the message budget verbatim, below thresholdRatio
  # headroomTokens: 32768    # optional example, automatic when omitted
  summaryMaxTokens: 8192     # summary cap
  compactionRetries: 1       # extra compression attempts
  maxOverflowRetries: 1      # overflow retries
  ptcTimeoutMs: 600000       # default PTC deadline (ms, including tool waits)
  ptcMaxTimeoutMs: 600000    # PTC deadline cap, never above the host cap
applyToOfficialPresets: false
maxTasks: 32                 # Super Code: active task records
maxContextBytes: 32768       # Super Code: task-memory context bytes
```

- A shorter deadline set explicitly on a call still applies.
- After disabling or uninstalling the plugin, PTC calls whose execution inputs have not yet been resolved use the host deadline. Already-started calls keep their original deadline and are not restarted to restore settings.
- Record whether the tested Harness version measures PTC deadlines using busy CPU time or elapsed time. These measurements are not directly comparable.
- Raising `maxTasks` or `maxContextBytes` uses more context. The defaults are usually fine.

## Windows command environment

See [Compatibility](Compatibility.md) for the tested scope.

On Windows, Super Code first detects and validates a local Git Bash installation. If none is usable, it prepares bundled GNU Bash, BusyBox and GNU grep. Common Bash commands work without installing Git for its shell. Developer tools such as Git, Node and Python still need separate installation. macOS and Linux keep the host's existing environment.

Turn off **Preset configuration → Command environment → Use bundled Bash (Windows)** to use the host's PowerShell for new conversations. Changes save automatically; running Agents retain their environment, and child Agents inherit their conversation's shell and tool restrictions. Reinstall an older installed preset to pick up the new shell entry. Selection follows the DSH server's platform, independently of the browser's operating system. These switches are editable only on Windows hosts; other platforms show gray, disabled switches with an **Only available on Windows** hover tooltip.

Enable **Also apply to official presets** in the same section to use bundled Bash in Standard, PTC and Create; it is off by default. This choice is independent of the budget and deletion-protection scopes. Turning off the main Bash switch also restores the original shell for new official Agents while retaining the saved scope choice. Minimal keeps its persistent terminal; custom presets are not changed automatically. Official presets can use this setting without an installed Super Code preset copy.

The plugin carries its runtime and prepares it offline under `%LOCALAPPDATA%\dsh-super-code\shell` only when no usable Git Bash installation is found. It does not change the system PATH. Settings shows readiness and preparation errors; turn the switch off to use the host environment after an error. Failed commands are never replayed through a different shell. DSH continues to own approvals, deletion protection and process management.

The official Windows sandbox blocks the internal named pipes MSYS requires. Bash calls under `read-only` or `workspace-write` therefore fail explicitly before the command runs. If still needed, the Agent can request DSH approval for the **exact same command** with `sandbox_permissions="danger-full-access"` and a justification. Approval permits only that invocation; rejection, cancellation, or disabled approvals leave it unexecuted. The plugin never changes session permissions or switches shells automatically. If the outer PTC `run_code` program also needs wider access, it requires its own host approval; approving Bash does not authorize that outer program.

Programs still run on Windows. BusyBox does not implement every GNU option; `.cmd` quoting and native `/` arguments differ from Linux. MSYS converts some paths automatically. Use `MSYS2_ARG_CONV_EXCL` for an individual invocation that needs literal arguments rather than disabling conversion globally. The bundle does not include `trash`, and permanent deletion is never presented as a recycle-bin operation. On ARM64 Windows, Bash, grep and the MSYS DLLs run through x64 emulation. See [Compatibility](Compatibility.md) for tested scope and the [runtime notes](../../builtin/windows/README.md) for sources and licenses.

Bundled BusyBox file commands support long local absolute and relative paths and Unicode filenames without registry changes. Reads, copies and renames over UNC remain subject to Windows share constraints, with system errors preserved. This does not guarantee every applet or process startup in a long working directory.

When a Windows session starts in a working directory of 259 characters or more, Super Code uses DSH native tools to avoid PTC process-start failures. Other local sessions retain PTC. Native reads and writes have been checked with long paths; BusyBox, ripgrep, and other external programs retain their own path limits. After a path-related BusyBox read failure, the model can verify the path and use an available native file tool. A missing file, permission denial, or disconnection is not evidence of a long-path failure. Writes, deletions, redirections, and compound commands may have partially executed; inspect their effects before acting, without automatically replaying them.

## Deletion protection

Under the **Deletion protection** tab. Default is **Relaxed**.

| Mode | Behavior |
|---|---|
| Off | No instructions, no blocking |
| Relaxed (default) | Tells Agents to delete with recoverable `trash`, in scripts too. If you explicitly ask for `rm`, it's used without extra plugin confirmation |
| Strict | No direct `rm`, even in scripts. Recognized permanent deletions need your approval each time, and only temp-file or build-artifact cleanup is allowed |

The exact Relaxed instruction: **Delete files or directories with `trash <path>` (recoverable) by default; use `rm` only for temp files or build artifacts after I've confirmed.**

Both Relaxed and Strict guidance say to use another recoverable trash mechanism or stop if `trash` is unavailable. In lightweight remote sessions, check commands such as `gio trash` or `trash-put` on the remote machine; their availability on the local machine does not imply availability on the server.

- Only Super Code is protected by default. "Also apply to official presets" is off by default (independent of the budget switch with the same name).
- Saved changes apply to later commands.
- Legacy `true` means Strict, `false` means Off.

Strict mode checks terminal commands before they run for `rm`, common wrappers, inline shell scripts, and PowerShell deletion commands such as `Remove-Item`, including terminal calls inside PTC.

- Only a one-time host approval that you accept lets it through; rejection, cancellation, and errors all block. Each approval covers that one call.
- If `trash` isn't available, the Agent should use another recoverable method or stop.
- It isn't an OS sandbox: it doesn't inspect external script files, obfuscated programs, or every language's delete API. Use the host sandbox for process-level isolation.

Relaxed mode relies on instructions only and blocks nothing. Host permission checks still apply.

## MCP connection

Lets external MCP clients (such as other AI coding tools) hand tasks to DSH. Off by default, listens on `127.0.0.1` only, uses Streamable HTTP with token auth.

### Turn it on

Under the **Connection** tab:

1. Check the working directories to allow (subdirectories included).
2. Adjust the port and maximum connections if needed.
3. Turn the switch on. Changes save automatically.

**Allow MCP to create conversations** is on by default. Turning it off requires explicit reuse. New conversations join the existing workspace; an unregistered directory gets a workspace with the same name and no suffix. New titles start with `[MCP]`.

**Allow caller approval** is off by default. When enabled, an exact one-time tool approval for a delegated task can be sent to the caller through an interactive form or `dsh_approve`. Host policy remains authoritative, and directory consent always stays in DSH.

MCP tasks and connection settings are stored in the DSH profile. Keep this profile on a local filesystem with atomic hard-link support, such as APFS, NTFS or ext4, and do not share it across machines. exFAT and FAT cannot provide this lock mechanism; the startup log explains how to move the profile. This requirement applies to profile storage, not to the working directories you grant access to.

Directories:

- The DSH workspace list is reread every time you open the tab. On first setup, existing workspaces are preselected; workspaces added later are **not** granted access automatically.
- Add directories with the directory picker. Uncheck to revoke; unchecking the last one also turns MCP off.
- After revocation, the old directory request reports rejection. The caller must submit a new request to ask for access again.

Connections:

- Maximum connections defaults to 3, up to 32, and is also the task concurrency limit.
- Disconnect clients from the Connection tab; idle connections drop after 10 minutes. Disconnecting doesn't cancel accepted tasks.
- "Connected conversations" on Home means the linked MCP connection is still online, regardless of whether the task finished. After disconnect they count as past conversations.

Port conflicts are reported directly. Choose another port, or resolve the conflict and click **Retry**. If settings were saved but connection cleanup failed, **Retry** restores the connection using those settings. Failed saves retain your draft for retry. Use the URL shown on the page.

### Configure the client

1. Copy **Connection Prompt** from the Connection tab and give it to a client that supports Streamable HTTP MCP. It includes the URL, auth method, and tool notes, but **not** the real token.
2. Copy the token separately and configure it in the client as `Authorization: Bearer <token>`. Don't put the token in a repository or a shared prompt.
3. Keep DSH running. Rotating the token invalidates the old one immediately; update the client.

Whether a client can set up MCP from the prompt by itself depends on the client. You can also enter the URL and auth manually. The token is shown by default on the Connection tab and hidden when you leave.

### Tools

| Tool | Purpose |
|---|---|
| `dsh_status` | Inspect directories, policies, capacity, blocking tasks, and recovery guidance |
| `dsh_models` | List exact model/effort IDs for `dsh_run` and `dsh_send`; omission retains the current/default selection |
| `dsh_read` | Page through owned conversations and managed children, including public messages, tool calls/results (also PTC sub-calls), and failure details; excludes reasoning and private configuration |
| `dsh_approve` | Approve or reject one exact pending operation only when caller approval is enabled |
| `dsh_sessions` | Call first after connecting: lists recent conversations per directory with status, whether they can be reused, connection capacity, and task concurrency |
| `dsh_run` | Start a task. Pass `taskId` to reuse a specific conversation, or `newConversation: true` for a new one (passing neither also creates new). `newConversation: false` requires `taskId` and never creates or automatically picks the latest conversation. Same `requestId` + same input won't dispatch twice; different input is a conflict |
| `dsh_wait` | Read task status, output, workspace changes, and new events, waiting up to 30 seconds. Without a task ID, lists all tasks page by page |
| `dsh_send` | Add a follow-up or continue in the same conversation, with a new `requestId`. Never approves permissions for you |
| `dsh_request_directory` | Ask for a new working directory; you approve it in DSH |
| `dsh_cancel` | Request cancellation of the conversation and its child tasks. Keep checking status to confirm it actually stopped |

### Requesting a new directory

The client calls `dsh_request_directory` with a `requestId`, an existing absolute `path`, and a `reason`. DSH shows a global dialog (Settings doesn't need to be open) with the client name, directory, and reason.

Before approval, DSH rechecks the requested directory's identity and the request status. Replacing the directory at the same path, expiry, or withdrawal prevents the old request from granting access; use a new `requestId` to request consent again. Ordinary file changes inside that directory do not invalidate consent.

- Access is granted only when you click **Allow access**. A model's auto-approval can't do it for you.
- Repeat the same call to check status: `pending` / `approved` / `rejected` / `expired`.
- Tasks can't run in that directory until it's approved.
- At most 8 pending requests, expiring after 5 minutes. Rejection, stopping the service, or restarting never grants access.
- Client name and reason are filled in by the client; treat them as hints only.

### Task status and recovery

- Tasks use the conversation's current or explicitly selected model, the Super Code preset, and your permissions. Model/effort choices persist in that conversation. Permissions are never auto-approved.
- The client's sandbox doesn't carry over to DSH. Allowed directories only control where tasks can start; they aren't a file sandbox.
- Tasks in the same workspace don't run in parallel. For parallel work, prepare separate worktrees yourself; the plugin doesn't create, delete, or merge worktrees.
- `waiting_confirmation`: the caller can decide only when caller approval is enabled and an exact pending request exists; otherwise the user handles it in DSH.
- `finished`: execution ended, but `acceptance` is always `not-verified`. The caller must check the result.
- Returned file info is an observation of the Git workspace, including changes that existed before the task, so it doesn't prove the task made them. Non-Git directories or exceeded limits are marked unavailable.
- Wait timeouts and client disconnects don't cancel tasks. Turning off the connection just stops new requests.
- Requests still being prepared recheck authorization before creating a conversation, selecting a model, and sending a prompt. Closing the service, revoking its directory, or disconnecting stops unsent prompts; submitted tasks keep running. Reconnecting never automatically resends a saved intent, and an unsent continuation preserves the previous turn's state.
- Creation, continuation, and cancellation stop if saving their intent fails. A restart during continuation preparation preserves the previous turn's tracking. An unconfirmed new prompt never inherits completion from the previous turn. Task records share a 64 MiB read/write limit; oversized writes are refused without replacing the saved file.
- Cancelling an MCP wait or approval request prevents a late form answer from granting permission. Service, directory and caller-approval settings are checked again before the decision. A one-time approval already decided is neither undone nor granted again by a later cancellation.
- After a restart, prompts are never resent automatically. Find the ID via `dsh_sessions` or the task list, check the state, then continue explicitly. If the state can't be confirmed, it shows `interrupted` or `unavailable`; tasks not confirmed as stopped keep their concurrency slot.

On capacity refusal, retain the same `requestId` and input and wait through `dsh_status` and `dsh_wait`. Do not cancel other clients' tasks or reconfigure the serving app. Release SDK sessions with `transport.terminateSession()` before `client.close()`; closing alone does not release server capacity. The packaged `super-code-mcp` CLI accepts JSON on stdin and reads its token from the private `DSH_MCP_TOKEN` environment variable.

### Storage and limits

- Task records, settings, and the token are stored in the profile's `super-code-connection` directory (directory 0700, files 0600). One service instance per profile.
- Limits: 200 task records, 128 follow-ups per task, the latest 200 events, the last 12,000 output characters. Directory-request history keeps up to 100 entries, in memory only.
- When task records are full, new tasks are rejected explicitly; old records are never dropped silently.

## Preset Skill packages

Open **Settings → Super Code → Preset Skills**. All packages are off by default; existing saved choices are preserved. Individual Skills, frontend Skills, and workflows have separate groups; workflows remain whole-package switches:

| Category | Name | Purpose | Default |
|---|---|---|---|
| Skill | grill-me | Sharpen requirements, plans and decisions through rounds of questions. | Off |
| Workflow | OpenSpec | Organize requirements, design, tasks, implementation and verification around specifications. | Off |
| Frontend Skills | oil-ui | Design, improve and review frontend interfaces. | Off |
| Frontend Skills | UI UX PRO MAX | Use `/ui-ux-pro-max` for UI styles, palettes, typography, and design system guidance. | Off |
| Frontend Skills | taste-skill | Use `/design-taste-frontend` for model guidance on layout, palettes, copy, and review. | Off |
| Frontend Skills | impeccable | Use `/impeccable` to design, critique, and refine interfaces. | Off |
| Workflow | Matt Pocock Skills | Question requirements, plan, develop, test, debug and review code through complete engineering workflows. | Off |
| Workflow | PStack | Collaborative architecture, development, verification and review workflows. | Off |

The independent grill-me switch reuses Matt Pocock 1.3.2's original `grill-me` entry and its `grilling` dependency without enabling the whole workflow package. The complete Matt Pocock package still includes both; enabling both switches does not register duplicates.

Matt bundles the complete official plugin distribution (1.3.2, 27 Skills), not a selected subset. OpenSpec bundles its complete static skills.sh distribution (12 Skills). PStack is a Cursor plugin containing 58 standard `SKILL.md` entrypoints (0.15.36). All its Skills, references and helpers are bundled; Cursor plugins, agents and automations are not registered. Provenance, inventories and licenses are included in each package's `UPSTREAM.md` and `distribution.json` under `builtin/skills/`.

Changes save automatically. Once accepted, they update the Skill catalog, subsequent loads and native slash menus in existing conversations without refreshing the page, creating a conversation or switching presets. Disabling a package does not retract instructions already loaded into a conversation; start a fresh conversation when you need an empty context. Project/user Skills are unaffected, including same-name overrides. The original invocation rules remain: some Matt Skills require an explicit user invocation instead of automatic model selection.

Enabled packages are copied in full to `skills/dsh-super-code/` under the DSH user home, preserving references and helper paths. A custom `DSH_HOME` is respected. **Open Skill directory** opens `skills/` in the file manager on the device running DSH; it is unavailable on headless hosts. Disabling removes unchanged plugin copies. User edits and existing conflicting directories are preserved and reported; inspect them before retrying sync. Uninstalling the plugin stops registering these nested resources.

In a main conversation using the Super Code preset, type `/` to select a Skill from DSH’s native menu, or enter `/oil-ui`, `/grill-me`, `/openspec-propose` or `/poteto-mode` followed by your task. Disabled packages no longer supply commands or bodies. Search by package with `/pstack` or `/mattpocock` to find enabled Skills, then pick one to insert its real `/skill-name`. Package names are search terms, not standalone commands. The plugin uses public DSH APIs to supplement package search and refresh the native menu without restarting the host or changing drafts or model calls. In-flight model requests and instructions already in context remain.

Native same-name precedence is preserved: project/user Skills take priority. With Matt and PStack both enabled, `/tdd` and `/teach` use the earlier-registered Matt version; disable Matt to use PStack’s versions.

PStack uses a converted edition for **DSH `0.2.1` and `0.2.2` releases in the current support list**, retaining all 58 entrypoints and 23 playbooks. The adapter handles delegation, model selection, history access, Skill paths and long-run checkpoints. `/setup-pstack` writes only optional project `.dsh/pstack.md` preferences; `/make-bot-ui` uses the plugin's MCP connection. Models inherit the host selection by default and the root schedules dependent phases. Without history tools, workflows use explicit handoffs or project artifacts rather than private host records. Original upstream files remain for upgrade comparison; no global prompt is changed.

Configuration retains all 17 upstream role categories. Reasoning budget, panel size and concurrency are distinct; when per-call model or effort selection is unavailable, the workflow explicitly inherits the host. Reflect retains three reviews followed by independent synthesis. A host without timed resumption can preserve a checkpoint but cannot promise scheduled work after the turn ends.

Browser, Git/GitHub and model-checking workflows still require real tools. Helpers may need Bun, authenticated gh, mise/Java/TLC or Pele, subject to the environment and user authorization. Enabling the package runs no helpers or installs. Missing capabilities are reported; sequential self-review is not presented as independent or cross-model verification.

The plugin manages directory synchronization globally; reinstalling a preset is unnecessary. A preset must still expose the host's native Skill tools to load and invoke Skills in that conversation. The Super Code preset includes them.

Each bundled package displays its own pinned version. The matching OpenSpec CLI is installed with the plugin and exposed as `openspec` inside enabled Super Code shell calls, with no global installation. Switching, listing and loading Skills execute no commands and change no project files, dependencies or configuration. Run `openspec init` only after an explicit user request. Matt's tracker workflows may require an authenticated `gh`/`glab`; its setup workflow runs only when explicitly requested. Package switches do not grant permission for commands, commits, remote writes, or paid services. Skill resources update with this plugin.

## Frontend Skill

- [UI UX PRO MAX](../../builtin/skills/ui-ux-pro-max/UPSTREAM.md) uses Python 3 to search its bundled catalog without additional Python libraries.
- [taste-skill](../../builtin/skills/taste-skill/UPSTREAM.md) bundles design guidance and text references. The model works with tools already available in DSH and the project. The full kit includes scripts, templates, images, and demos.
- [impeccable](../../builtin/skills/impeccable/UPSTREAM.md) includes its DSH playbooks and reference files. The launcher can reuse an installed engine or download and verify the platform engine from GitHub Releases on first use. The Skill also describes how to inspect project context and review pages manually when the engine is unavailable.

### oil-ui

The plugin bundles [oil-ui](https://github.com/oil-oil/oil-ui) **0.32.0**, replacing `super-code-frontend` for designing, improving, and reviewing pages, apps, dashboards, and components. It covers:

- User tasks, design direction, visual hierarchy, and key interactions
- On-demand style comparison pages with local assets for offline viewing
- Reviewing and refining UI using rendered screenshots and interaction results

Enable oil-ui in Preset Skills settings first; it then loads through Harness's native Skill mechanism and follows the project's framework and implementation conventions. Normally only its name and short description go to the model; the body and relevant references load when a task matches. You can also ask for it directly: "use oil-ui".

- Existing directory presets are not overwritten automatically. After updating to a plugin containing oil-ui, back up customizations and reinstall the preset from Settings. Declarative presets read the resources directly from the current plugin package.
- A project or user skill with the same name overrides the bundled one, following host precedence.
- This bundled copy updates with the plugin; it does not check for updates separately or run the upstream installer. See [provenance, adaptations, and licenses](../../builtin/skills/oil-ui/UPSTREAM.md).
- The design guidance needs no extra dependencies. The optional comparison generator requires Python 3.10+; screenshot and image-processing scripts need Node.js 22+ and Chrome, Chromium, or Edge. Some media operations also need ffmpeg/ffprobe. Host tools can be used when these are unavailable, with unverified behavior stated explicitly.
- Optional media searches contact their providers. Oil image generation needs an account and explicit authorization to spend credits; plugin startup never invokes it. The upstream Pro recommendation script writes a one-time local marker only when used as directed by the Skill.
- Whether it improves frontend quality needs a separate real-task evaluation; install tests and SWE scores can't show that.

## Direct calls and action-local help

Both state tools support `{"action":"help","forAction":"read"}`. One help response includes fields, an example, outputs and recovery rules without accessing state or retrying persistence. Replace example sources/identities/versions with observed values.

`super_code_task {"action":"read"}` reads the focused task; no focus is an explicit error, never a guess. Updates still require an observed expectedRevision. Shape validation precedes task barriers; errors include repair examples. No automatic alias/type/source/revision correction is performed.

Since 0.4.2, task changes are stored in the `super_code_tasks` domain under DSH's configured storage directory. It no longer inserts task messages into the conversation or separates model tool calls from their results. It does not rely on experimental plugin records and supports the current [compatibility list](Compatibility.md#current-support-and-acceptance-scope-2026-11-19), starting at `0.1.5-rc.3`.

Task writes, history and archives use the returned `recordId`; archive pages use `nextBeforeRecordId`. Requirement sources and tool evidence still use conversation `eventSeq` values. These identities are separate. Existing conversation-based task records remain readable as `event:<original sequence>`; `history` and `restore` also accept their original `eventSeq`. Backups and migrations must include both conversations and the `super_code_tasks` domain. A conversation file alone does not contain newly saved full tasks.

This fix does not rewrite existing conversation messages. If a conversation already keeps failing with HTTP 400 because a task message separated a tool call from its result, continue in a new conversation. Existing task data remains readable; damaged model history is not automatically repaired.

`super_code_memory {"action":"read","topic":"build"}` reads a project topic without creating a task or changing focus/context injection. Omitted topic retains the focused-topic default. Explicit reads do not borrow another task's code version. details retains scope/topic; add id to read the selected entry. topic is accepted only for project read. Writes retain their existing focus, provenance and concurrency rules. All memory is historical.

Input rejection saves no business change; a failed persistence acknowledgement may follow a saved independent record. Confirm using list/read instead of replaying writes. Existing records remain readable and tool names are unchanged. Local verification does not establish model quality or token savings.
