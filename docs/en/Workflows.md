# Workflows

Workbench, workflows and the Skill Library open from the tabs above the conversation and appear only when enabled. Workflow pages share headers, goal editing and conversations. Each module provides its own palette, heading fonts and content layout. See [Extending workflow pages](WorkflowModules.md) to reuse these components for another bundled workflow.

![Shared workflow structure with separate themes and working models (Chinese interface)](../images/workflow-modules-overview-zh.png)

Enable a package in Settings → Super Code → Preset Skills to reveal its independent conversation page: Matt Workflows, PStack Workflows or OpenSpec. Narrow windows may place the entry under More conversation views. Disabling the package hides the entry and preserves saved tasks and outcomes. oil-ui appears only in the Skill Library. The library lists enabled packages; the conversation preset must also allow Skills.

To get started, set a goal and choose what to work on. The page opens Current conversation beside the workflow and prepares a draft in the same session. Edit and send it, read recorded replies, and continue taking notes without switching pages. The pane sits below the workflow in narrow windows. Use Conversation in the header to open or close it. AI runs the instruction only after you send it. Each page follows its author’s working model:

- **Matt** uses warm paper task cards, forest-green ink, task numbers and status stamps. Separate layouts support multi-ticket builds, small changes, investigations and exploratory decisions. Click a card to inspect it, or use Work on this task to prepare its instruction and make it the current task.
- **PStack** uses a handwritten working journal. Choose the complete Feature or Refactoring playbook, record decisions and verification evidence by topic, and attach conversation files. Topics remain open for revisiting, without card-by-card acceptance. Save and prepare instruction saves all edited topics in the current playbook together and includes the latest notes in the draft. Save notes also remains available for saving just the current topic.
- **OpenSpec** uses a blueprint-style change index and document reader. Browse active and archived directories under the conversation workspace’s `openspec/changes`, including proposals, designs and nested specification files. Progress comes from the selected change’s `tasks.md` checkboxes; files and checked tasks do not prove that implementation is verified. Refresh change files rereads the workspace. An active change offers Implement the change until every task on its checklist is checked, then offers Verify the result. Other commands remain available under More actions. External stores are used through OpenSpec in the conversation and are not presented as local changes. Earlier manual outcomes remain accessible as historical notes.

The following task-card controls apply to Matt:

Author templates guide the work without locking every task into a fixed sequence. Add specific tasks, use the same Skill more than once, insert optional branches, reorder cards and edit prerequisites. A workflow supports up to 64 cards. Filter by state or search task names and Skills. Cycles are rejected without losing input.

Reopening an accepted task or changing its goal, required output, Skill or prerequisites marks it and every accepted task that depends on it as **Needs review**. Existing notes and file links remain available. Renaming or moving a card preserves acceptance. Updating accepted results or file links also requires review of dependent tasks.

For example, suppose writing a specification requires clarifying the requirements, and slicing tickets requires the specification. If you reopen the requirements, you must accept them again and then review and accept the specification before working on tickets. While waiting for prerequisites, you can save notes. Preparing or copying an instruction, making the task current and accepting its outcome remain disabled.

Task cards show saved outcomes and blockers. Acceptance requires an outcome or an attached file and remains an explicit user action. Tool success, completed conversation todos and an idle AI do not automatically accept tasks. Reopening preserves the outcome. Only one task per workflow is current.

Matt's multi-session guidance uses fresh context for each implementation ticket; prototypes are optional. Configure a project's tracker and documents with setup-matt-pocock-skills when needed. PStack uses poteto-mode with the Feature or Refactoring playbook, with model setup as needed and decision records throughout longer work. sharpen improves prompts rather than refactoring code. Author notes link to the bundled version's primary source. Delegation, remote changes and publication still follow project and session authorization.

Preparing an instruction places the real /skill-name, goal and context in the native draft and preserves existing text for review and sending. Matt includes the expected output and only those prerequisite outcomes that are accepted and up to date. Preparing another task or Skill replaces unchanged generated instructions and preserves your text and handwritten commands. If you edited the instructions or the page reloaded and cannot verify their origin, choose **Keep draft**. To replace them, move any text you want to keep below the first blank line, prepare again and choose **Replace instruction**. Rich drafts and sending are protected. Conflicting higher-priority Skills are identified and cannot be invoked through the bundled entry.

Current conversation in the pane shares the full conversation’s draft, messages and send actions. Closing it preserves the draft. It displays replies and tool records written to the session log; use Open full conversation for streaming output, approvals, attachments and references. Returning from the full conversation or workbench restores the workflow and the pane’s open state.

Long questions and those with many lines initially show a short preview. Choose Expand question to read the original; short questions stay fully visible. Questions on this page locates and expands a prompt, and View reply jumps to its last reply in the loaded records. The button is disabled when no corresponding reply is loaded. Intermediate or interrupted replies do not prove completion, and tool and error records remain available. Switching agents preserves each conversation's expanded questions and navigation target until the client reloads.

For long replies, select Expand conversation in the pane header to read across the page. The existing Agent bar stays at the top for searching and switching. Back to workflow restores the layout, pane width and workflow scroll position, retaining unfinished outcomes, notes and drafts and keeping the original reading passage in view where space permits. Close conversation pane returns to the full workspace; reopening uses the side-by-side or vertical layout. Expanded mode survives page changes until the client reloads.

Matt methods such as `code-review` and PStack’s `poteto-mode` workflows include delegation to multiple agents. OpenSpec manages specifications and changes; it does not dispatch agents itself. Its page can display child agents created by the host during execution.

Once the conversation has child agents, an Agent bar appears on the left. Select a name to read that agent’s own messages and tool records on the right while keeping tasks, notes or documents in place. The bar stays at the top of the content as you scroll through the workflow. The list follows the current conversation’s parent and child relationships, including nested agents, and excludes unrelated conversations. It stays hidden when there are no child agents. Tasks and topics are not automatically assigned to agents.

Each reply from another agent has a Quote in current conversation button. Click it to quote the whole reply, or select text first to quote a passage. If a selection spans multiple replies, quoting or saving an excerpt takes only the selected text from the reply you clicked. The quote includes the agent name, ID and message number, is appended to the existing draft, and returns focus to the current conversation’s input. It preserves the original draft and does not send automatically. Add instructions and review before sending. Back to reply returns to the agent for another look. Quotes are plain text; they do not update outcomes, notes or task acceptance. For replies longer than 12,000 characters, select a shorter passage. Drafts containing attachments or native references, and busy input, must be handled in the full conversation before quoting.

While viewing a Matt task or PStack topic, replies also offer Add to “the selected task or topic”. Select text for an excerpt, or click directly to add the whole reply. The agent name, full ID and message number accompany the text, which is appended to the visible record’s draft while preserving its existing text, files and blocker.

Focus moves to the end of the record; expanded reading returns to the workspace with the same agent selected. If the window is too short to show the editor, the conversation pane closes to make room; click the agent name or Conversation to reopen it.

Review the text, then choose Save record or Save notes. Adding an excerpt does not save, send or accept a task. The 4,000-character record limit includes the source; content that does not fit is rejected with a message instead of being truncated. Recording excerpts remains available when the conversation draft has attachments or input is busy. OpenSpec continues to use project change files and has no note excerpt action.

Return to current conversation also lets you continue without quoting. Preparing an instruction returns to the current conversation before filling its draft. Closing and reopening the pane, or leaving and returning to the page, restores the selected agent. The last 12 conversation addresses retain their reading position and expanded tool records until the client reloads. This page does not send directly to child agents.

Find an agent appears when there are more than six agents. Search the loaded catalog by name or ID; the current conversation remains available while filtering. After entering a query, press Enter to open the first readable match, Down to focus the matching list, or Escape to clear the search. An empty result leaves the selected agent unchanged, and composing text with an input method does not open a result. With an agent name focused, use Left and Right to move and Enter to open it; Home and End move to either end of the displayed list. Use Show more agents for longer lists and the refresh button if the list fails to update.

On wide screens, drag the divider between the workflow and conversation to adjust the reading width, or focus it and use Left and Right. Reset conversation width in the upper right restores the default. Closing the pane or switching pages retains its width. Narrow screens use a vertical layout without a horizontal resize control.

Conversation progress reads actual current tasks, next actions, todos, tool calls and file operations. Default Super Code PTC tasks are supported; native todo availability depends on tool configuration. Open recorded files in the enabled code workbench or attach them to a task. These records do not replace Git diffs or content verification.

Each author page restores its last-used workflow. In narrow windows the workflow selector scrolls horizontally to show the selected option. Matt cards, PStack journal entries and page goals are saved in the current browser by conversation and workflow, without cross-device synchronization. The 32-conversation limit applies only to conversations where you browsed workflows without saving any work. Opening a new conversation preserves earlier outcomes. If browser storage fills up, the page warns you and keeps your input. The same tab also tries to restore unsaved edits after a reload. If draft recovery is unavailable, save or copy your input before reloading or closing the page. A damaged record is preserved and cannot be overwritten; records in other conversations remain usable.

Stable task identities preserve Matt outcomes when reordering. Returning from the conversation, workbench or another workflow restores Matt’s selected card, filters and unfinished outcomes, PStack’s topic and unfinished notes, and OpenSpec’s selected change, document and reading position. In the same tab, reloading tries to restore unsaved Matt outcomes, PStack notes and goals. Restored edits are marked as drafts; they are not saved, accepted or sent. Other tabs do not share temporary drafts. Saving one task, topic or goal preserves other drafts.

If two pages edit different fields of the same record, saving merges those fields. If they edit the same goal, PStack note or Matt outcome field, the later page keeps its input and shows the text or attachments saved by the other page. **Keep my changes** confirms an intended replacement of that field but does not save it until you select Save again. **Load latest goal** or **Load latest note** discards only the conflicting field and keeps other drafts. Matt outcomes offer **Load latest record**. A conflict stops the whole **Save all notes** or **Save and prepare instruction** action until you resolve it. Pages share favorites and recent use without overwriting another page's work. OpenSpec reads artifacts and task progress directly from project files; earlier manual records remain available only as historical notes.

The Skill Library supports package, keyword, favorites and recent-use filtering, with 24 entries per page. Task cards are local working records; they do not automatically create GitHub/GitLab issues, schedule AI work or verify file contents. Skills and the host perform execution.

The workbench command palette opens with Ctrl+Shift+P (Cmd+Shift+P on macOS). Search existing commands or open files, select with arrow keys and Enter, and close with Escape. Unsaved and disabled states remain visible.

## Maintaining bundled resources

Run from a clean source checkout with Node.js 22+, npm, Git, authenticated GitHub CLI and installed development dependencies:

```sh
npm run updates:check
npm run updates:apply -- --branch chore/bundled-updates
npm run updates:apply -- --branch chore/oil-and-marked --only oil-ui,dependencies:marked
```

Use `npm run updates:install` to prepare a maintenance environment. It temporarily matches development peers to the existing locked DSH test versions, then restores the public compatibility metadata on success or failure. It does not ignore peer conflicts, and verifies that host dependency versions have not changed.

Checking writes a report without changing product files. Checks still complete when a target needs review, such as after a license change. Failed upstream requests or invalid version metadata fail the check. Applying creates or reuses an isolated local branch. A local commit is created only after building, type checking, testing and distribution checks succeed. The command never pushes, merges or publishes. Repeating it from the same base does not commit already applied updates.

Skills use fixed sources, revisions and file hashes. Only required, changed content is downloaded. Upstream installers are not executed, and oil-ui's standalone updater remains excluded. Compatible npm updates check direct and changed transitive licenses, sources, integrity and lifecycle scripts. Host compatibility versions are excluded.

Targets requiring review are reported while other eligible targets continue. PStack requires review of its DSH adapter before changing the pinned revision. OpenSpec Skills must match the bundled CLI; major upgrades require coordinated adaptation. Failed validation leaves an uncommitted candidate and logs. Existing candidate edits are never overwritten. Inspect interrupted candidates and reports before removing a reported stale lock.

Reports default to `.development/updates/run-*/report.json`; use `--report` to select another path. Reports include local paths and should not be published as documentation.

The included weekly GitHub Actions workflow becomes scheduled after reaching the default branch. It only checks by default. Set repository variable `SUPER_CODE_AUTO_UPDATE=true`, or select `apply` on a manual run, to push verified updates to `chore/bundled-updates-<run-id>`. It never merges or publishes. Reports remain available as run artifacts.
