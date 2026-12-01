# Extending workflow pages

[中文](../WorkflowModules.md)

Workbench, workflows and the Skill Library open from the existing tabs above the conversation and appear only when enabled. Workflow pages share headers, goal editing, conversations, command drafts and progress components. Each module owns its content layout and theme. Matt uses task cards, PStack uses topic notes, and OpenSpec reads change files from the project. A new module can use a different working model.

This is a source-level extension point for bundled pages. Downloading and dynamically loading third-party UI modules is not supported.

## Files and responsibilities

| File | Responsibility |
| --- | --- |
| `builtin/workflows/definitions.js` | Names, icons, view addresses, enable settings and localized descriptions. The DSH conversation tabs use this list for registration. |
| `builtin/workflows/modules/index.jsx` | Maps each workflow ID to its content component and CSS. |
| `builtin/workflows/Page.jsx` and `Page.css` | Shared header, route switcher, goal editor and control styles. |
| `builtin/workflows/Library.jsx` | Loads available skills, goals and records, then renders the registered module. |
| `builtin/workflows/Workspace.jsx` | Conversations, agent selection, reading layouts and reply excerpts. |
| `builtin/workflows/modules/Matt.jsx` and `mattpocock.css` | Task cards, editing and acceptance. |
| `builtin/workflows/PStack.jsx` and `modules/pstack.css` | Notebook and topic notes. |
| `builtin/workflows/OpenSpec.jsx` and `modules/openspec.css` | Change index, specification documents and progress from project files. |

Reuse `Compose` for native command drafts, `Execution` for conversation progress and files, and `WorkflowAgents` for agent selection. Modules should not implement separate sending, session or progress systems.

## Add a bundled module

1. Add an entry to `workflows` in `definitions.js`. Its `id` must match the skill package and recipe pack. Its `setting` must refer to an actual backend setting. `description` contains two strings: Chinese, then English.
2. Create a content component and theme CSS, then register `{ Component, stylesheet }` in `modules/index.jsx`. The shared page does not need another branch for the workflow ID.
3. To use shared goal and record storage, add the package’s recipes to `recipes.js` and include its actual skills through the existing skill catalog build. Backend settings and skill registration must still be implemented; registering a UI module does not create them.
4. Add checks for the module’s own interactions and run the existing conversation-tab registration and page regressions.

Components receive the existing props as needed: `recipe`, `run`, `goal` and `facts` contain workflow and session data; `memory` works with `usePageState` to retain temporary state; `skills`, `native`, `api` and the draft interfaces support `Compose`; `openFile` and `openChat` use existing host navigation. Card-editing props belong to the Matt adapter and can be ignored by other modules.

Render only the module’s content area. The outer page already provides its header, goal editor and route switcher. Conversations open alongside the page without adding a third window level. Goals and records retain the existing save behavior and failure messages.

## Theme and module styles

Scope theme variables under `:is(.sc-flow-layout,.sc-flows)[data-page=your-module-id]` so the content area and side conversation share a palette. Keep content styles under `.sc-flows[data-page=your-module-id]` with module-specific class prefixes. Do not change `body`, global buttons or another workflow’s selectors. Only the current module’s CSS is injected; switching pages removes it.

| Variables | Purpose |
| --- | --- |
| `--flow-bg`, `--flow-surface` | Page and panel backgrounds. |
| `--flow-text`, `--flow-muted`, `--flow-line` | Text, supporting text and borders. |
| `--flow-accent`, `--flow-soft`, `--flow-ink` | Primary action, selected surfaces and text on primary actions. |
| `--flow-good`, `--flow-warn` | Completion and attention states. |
| `--flow-font`, `--flow-heading-font` | Body and heading fonts; system fonts are the default. |
| `--flow-control-radius`, `--flow-panel-radius` | Control and panel corners, including multiple values for hand-drawn shapes. |
| `--flow-space` | Spacing between major content areas. |

Shared controls keep consistent action sizes, focus indicators, disabled feedback and layout rules. Modules may change colors, fonts, corners, backgrounds and content structure. Override a distinctive region in its module stylesheet instead of changing shared controls for one page.

Shared styles map `--flow-*` to the existing conversation tokens. Backgrounds, inputs, buttons, focus indicators and the resize divider follow the module palette without separate conversation styles for each module.

Provide dark tokens under `[data-ds-dark-theme] :is(.sc-flow-layout,.sc-flows)[data-page=your-module-id]` and respect reduced-motion preferences. The three bundled themes use local system fonts and do not download additional fonts.

## Validation

`test/builtin/workflows/modules.test.ts` checks that each definition has a component, a scoped theme and an enable setting. `registration.test.ts` covers conversation-tab registration, setting changes, localized labels and restoration after host services reconnect. `library.browser.mjs` exercises the real React pages, including cards, notes, documents, conversations and drafts, and checks module themes, typography, localization, dark mode, narrow layouts and 200% zoom.

Browser tests use local session and tool fixtures. They are not full DSH desktop or three-platform acceptance. The module validation record is in `docs/testing/Workflow-modules-20261128.md`; the checks after removing the duplicate sidebar are in `docs/testing/Top-tabs-20261128.md`. Both are kept in the source repository.
