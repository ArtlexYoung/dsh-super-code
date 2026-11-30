# 扩展工作流页面

[English](en/WorkflowModules.md)

工作台、工作流和 Skill 目录统一从对话顶部的标签打开，只有开启后才会出现。工作流共用页头、目标编辑、对话、指令草稿和进度组件，内容布局与主题由各模块负责。Matt 使用任务卡，PStack 使用主题笔记，OpenSpec 使用项目中的变更文件。添加新页面时可以采用另一种工作方式，不需要继承任务卡。

这是内置页面的源码扩展方式。目前不支持用户下载后动态加载第三方 UI 模块。

## 代码放在哪里

| 文件 | 负责的内容 |
| --- | --- |
| `builtin/workflows/definitions.js` | 名称、图标、页面地址、启用设置、中英文简介。DSH 对话顶部的标签读取这份定义。 |
| `builtin/workflows/modules/index.jsx` | 把工作流身份编号映射到内容组件和独立 CSS。 |
| `builtin/workflows/Page.jsx`、`Page.css` | 共用页头、流程切换、目标编辑与控件样式。 |
| `builtin/workflows/Library.jsx` | 加载可用 Skill、目标与记录，通过注册表显示内容组件。 |
| `builtin/workflows/Workspace.jsx` | 对话、Agent 切换、阅读布局和回复摘录。 |
| `builtin/workflows/modules/Matt.jsx`、`mattpocock.css` | 任务卡、编辑与验收界面。 |
| `builtin/workflows/PStack.jsx`、`modules/pstack.css` | 笔记本与主题记录。 |
| `builtin/workflows/OpenSpec.jsx`、`modules/openspec.css` | 变更目录、规范文档与文件中的任务进度。 |

`Compose` 负责准备原生指令草稿，`Execution` 负责展示对话进度和文件，`WorkflowAgents` 负责选择 Agent。新模块应复用这些已有行为，避免各写一套发送、会话和进度逻辑。

## 添加一个内置模块

1. 在 `definitions.js` 的 `workflows` 中添加定义。`id` 必须与 Skill 包和流程定义中的包名一致；`setting` 指向真实存在的后端开关；`description` 按中文、英文保存两个字符串。
2. 创建内容组件和主题 CSS，在 `modules/index.jsx` 中添加 `{ Component, stylesheet }`。公共页面不需要再增加按工作流名称判断的分支。
3. 如果要使用共用的目标与记录保存，为新包添加 `recipes.js` 中的流程定义，并通过现有 Skill 目录构建流程加入实际 Skill。新包需要的后端设置和 Skill 注册仍须正常实现，界面注册不会自动创建它们。
4. 补充该模块自己的操作验证，并运行已有的顶部标签注册和页面回归。

模块组件按需接收已有属性：`recipe`、`run`、`goal` 和 `facts` 提供流程与会话事实；`memory` 配合 `usePageState` 保留临时状态；`skills`、`native`、`api` 和草稿接口供 `Compose` 使用；`openFile` 和 `openChat` 交给现有宿主入口处理导航。Matt 的卡片编辑属性由其适配组件使用，其他模块可以忽略。

组件只负责自己的内容区。共用页头、目标编辑和流程切换已由外层提供；对话仍在同一页展开，不增加第三级窗口。目标和记录继续沿用现有保存逻辑与失败提示。

## 调整主题与模块样式

主题变量使用 `:is(.sc-flow-layout,.sc-flows)[data-page=你的模块编号]`，让内容区与侧边对话共享同一套配色；内容样式继续使用 `.sc-flows[data-page=你的模块编号]` 和模块专属的类名前缀。不要修改 `body`、全局 `button` 或其他工作流的选择器。只会注入当前模块的 CSS，切换页面时会移除它。

常用变量：

| 变量 | 用途 |
| --- | --- |
| `--flow-bg`、`--flow-surface` | 页面和面板背景。 |
| `--flow-text`、`--flow-muted`、`--flow-line` | 正文、辅助文字和边框。 |
| `--flow-accent`、`--flow-soft`、`--flow-ink` | 主操作、浅色选中区域和主操作上的文字。 |
| `--flow-good`、`--flow-warn` | 完成与需要处理的状态。 |
| `--flow-font`、`--flow-heading-font` | 正文和标题字体，默认使用系统字体。 |
| `--flow-control-radius`、`--flow-panel-radius` | 控件和面板的圆角，也可使用多个值保留手绘效果。 |
| `--flow-space` | 主内容区之间的间距。 |

共用控件保留同样的操作尺寸、焦点提示、禁用反馈和布局规则。模块可以改变颜色、字体、圆角、背景与内容排布。需要调整某个特色区域时，在模块 CSS 中覆盖对应区域，不改公共控件来迁就单个页面。

侧边对话在公共样式中把 `--flow-*` 映射为现有对话组件变量，背景、输入框、按钮、焦点和拖动分隔线都会跟随模块。不需要为每个模块重写对话样式。

深色主题在 `[data-ds-dark-theme] :is(.sc-flow-layout,.sc-flows)[data-page=你的模块编号]` 下提供对应变量；减少动态效果时关闭装饰动画。不要下载额外字体来实现这三个内置主题。

## 验证

`test/builtin/workflows/modules.test.ts` 检查每份定义都有内容组件、独立主题和启用设置。`registration.test.ts` 覆盖对话顶部标签的注册、开关、中英文和服务重连后的恢复。`library.browser.mjs` 从真实 React 页面操作任务卡、笔记、文档、对话和草稿，检查各模块主题、字体、中英文、明暗主题、窄屏和 200% 缩放。

这些浏览器测试使用本地会话与工具夹具，不等同于完整 DSH 桌面或三系统验收。模块化验证记录见 `docs/testing/Workflow-modules-20261128.md`，移除重复侧栏后的验证见 `docs/testing/Top-tabs-20261128.md`。
