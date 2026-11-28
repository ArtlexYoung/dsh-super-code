# 工作流模块与主题验证

2026-11-28 · `feat/workbench-vetta-ui` · 基线 `7f53271` · 包版本仍为 0.4.4。

## 本轮交付

公共导航、页头、流程切换、目标编辑和控件使用同一套结构与尺寸。每个工作流有自己的内容组件和主题 CSS：Matt 保留暖纸与森林绿的任务卡，PStack 保留手绘笔记，OpenSpec 保留蓝图和变更文档。标题字体、配色、圆角和背景可以由模块分别定义。

`definitions.js` 同时供宿主注册与侧栏使用；`modules/index.jsx` 提供内容组件和主题。公共页面已经移除按三个工作流名称选择组件的分支。共享对话、记录保存、失败提示与已有工具入口继续使用原控制器。没有新增生产依赖、下载字体、增加页面层级或修改后端接口。

## 本次结果

| 检查 | 结果与范围 |
| --- | --- |
| `npm run typecheck` | 通过。 |
| 相关单元与契约测试 | 27 项通过；覆盖工作流模块、宿主注册、导航启用、记录、依赖关系、执行事实与规范文件读取。 |
| `node test/builtin/workflows/library.browser.mjs` | 13 组通过；真实 React 页面中的任务卡、笔记、规范文件、草稿、Agent、摘录、切页恢复和保存失败。 |
| `node test/builtin/workbench/components/workspace-shell.browser.mjs` | 4 组通过，Node 含父项报告 5 项；导航、设置保存、容器宽度适配与独立窗口。 |
| npm 打包清单 | `npm pack --dry-run --ignore-scripts --json` 确认中英文工作流与模块说明、并排截图均在发布包中；未执行生命周期脚本。独立大图与本轮测试报告保留在源码仓库，不额外放入 npm 包。 |
| CSS 与 JSX 检查 | 页面 JSX 可经 esbuild 打包；6 份变更 CSS 解析无警告；`git diff --check` 通过。 |
| 代码量 | `builtin` 的可分析逻辑代码从 31,299 行、259 个文件增至 31,343 行、263 个文件，净增 44 行、4 个文件；`ui` +3 行，`workflows` +41 行；没有新增或消除超过提醒线的项目。统计按 artlex `check_code.py` 默认范围，CSS、测试、文档和图片不在这项逻辑代码统计内。 |

命令使用项目已有 `tsx`、esbuild 和 Playwright。Chromium 使用本机已有的 headless-shell 1228，没有安装另一份浏览器。本轮不跑生产构建或项目全量测试：修改集中在前端结构与主题，组件入口的浏览器回归和定向打包已经覆盖相关部分。

主题检查覆盖三个工作流的明暗主题、1440px 与 390px 页面、200% 缩放；原页面回归还覆盖中英文、更多中间宽度和键盘操作。检查了每页实际使用的主题样式、标题字体、简介文案与页头按钮尺寸。过程日志保存在 `.development/tasks/workflow-modules-20261128/`。

初轮检查发现两处布局尺寸偏差及一次样式迁移遗漏，均已修正后重新运行相关检查。截图自查还发现 Matt 深色任务编号和成果文字的颜色问题，已改为使用主题变量。其后的完整 13 组工作流回归通过。未跳过或削弱原有测试。

## 截图与限制

- [三个页面并排](../images/workflow-modules-overview-zh.png)。
- [Matt](../images/workflow-module-mattpocock-zh.png)、[PStack](../images/workflow-module-pstack-zh.png)、[OpenSpec](../images/workflow-module-openspec-zh.png) 的独立截图。
- 深色、窄屏和 200% 截图保存在本轮过程目录的 `shots/` 中。

截图来自真实组件与本地会话、文件和工具夹具，不能替代完整 DSH 桌面或 Windows/Linux 原生验收。本轮没有性能基准，不宣称实测速度提升。按用户不委派的约定，由主代理逐张自查，没有独立视觉评审。

浏览器与后端接口本轮未修改；完整 DSH 浏览器宿主联调仍沿用 [浏览器标签验收记录](Browser-tabs-20261128.md) 中列出的待验证范围，没有将其写成本轮已经验收。

新增工作流的源码接入与主题约定见 [扩展工作流页面](../WorkflowModules.md)。UI 注册仍需配合真实后端设置、Skill 包和流程数据；本轮不提供下载后动态加载第三方模块的功能。
