# 工作空间 UI 重构回归记录

2026-11-28，新加坡时间。分支 `feat/workbench-vetta-ui`，基线 main `2a8839d`，包版本 0.4.4。

本轮验证插件公共框架、导航、设置和二级窗口。测试使用 macOS arm64 上已有的 Chromium headless、项目现有依赖和浏览器夹具，没有下载新浏览器，也没有安装新的 DSH 实例。

## 结果

| 检查 | 结果 | 覆盖内容 |
| --- | --- | --- |
| `npm run typecheck` | 通过 | 后端 TypeScript 检查；前端 JSX 由实际 esbuild 入口构建验证。 |
| `npm run build:client` | 通过 | 主客户端、工作台、分析 worker、Git 与独立窗口 bundle。 |
| 相关自动测试 | 272 项通过 | 公共导航、工作流注册／模型／执行、窗口 host／proxy／route、工作台注册、布局、设置、工具栏、键盘、控制器生命周期与集成、客户端模块隔离。 |
| `test/builtin/workflows/library.browser.mjs` | 13 项通过 | 三种工作方式、实际组件中的指令准备、多 Agent 切换、记录摘录、草稿、滚动位置、不同视口和三个公共外框截图。 |
| `test/builtin/workbench/components/workspace-shell.browser.mjs` | 5 项通过（含主测试） | 开启状态、导航、设置保存、真实容器收缩、手机工具切换、二级文件窗口、Esc 返回、内联关闭确认和草稿保留。 |
| `test/builtin/workbench/components/settings-window.browser.mjs` | 3 项通过（含主测试） | 主页面与真实独立窗口中的设置搜索、逐项恢复、跨窗口同步、写入失败与重试。 |
| 关闭确认键盘补测 | 14 项通过 | 最后补充内联确认的 Esc 后，重测 `dialog-keyboard.test.ts` 与 `tabs.test.ts`；另重跑工作台浏览器 5 项，确认 Esc 取消关闭并保留草稿。 |
| `git diff --check` | 通过 | 无新增空白格式错误。 |

## 关键操作证据

公共导航只出现开启的工作流。关闭 PStack 后入口消失，重新开启后恢复；oil-ui 不会出现为工作流页面。工作台自身的开关变化也会通知已打开的公共导航，避免入口过期。

工作台设置修改字号后保存到原控制器，关闭设置仍停留在同一文件。独立文件窗口通过真实窗口服务和 RPC 交接，打开设置后原位显示，“返回编辑器”和 Esc 都可以回到文件；窗口内没有再次分离工具的按钮。编辑文件后关闭标签，确认在当前窗口内显示，取消仍保留刚输入的草稿。

窄屏初次截图发现左右栏过窄，已调整为一次显示文件／结构、编辑器或选中的对话工具。浏览器测试检查了 390px 时编辑器可用宽度、文件与对话切换、返回操作，并确认切换前后保存的宽屏布局一致。

覆盖中文／英文、浅色／深色，工作台 1440、1024、390px 与实际根容器 900px。200% 使用 CSS zoom 模拟布局与文字放大，没有把它当成系统缩放或原生浏览器菜单缩放。工作流沿用现有多视口检查，并增加三种主体在公共框架中的实际截图。

## 截图

截图使用演示目录和数据，不含用户会话。它们是实际产品组件的浏览器运行结果，不是静态设计图。

| Matt | PStack | OpenSpec |
| --- | --- | --- |
| ![Matt](../images/workspace-ui-matt.png) | ![PStack](../images/workspace-ui-pstack.png) | ![OpenSpec](../images/workspace-ui-openspec.png) |

![工作台浅色](../images/workspace-ui-light.png)

![工作台深色](../images/workspace-ui-dark.png)

## 证据范围

构建、自动测试、浏览器夹具和真实独立窗口服务分别验证了代码与接口行为。本轮未运行完整 DSH 桌面／官方 Web 的安装、冷启动与真实模型验收，也没有在 Windows／Linux 上重新执行原生 UI 检查。

三个工作流的专属样式和主体文件没有变化，已有工作流浏览器测试在新增框架下重新运行通过。DAP 与内置浏览器仅完成源码、协议、依赖和许可证调研，没有宣称断点调试或网页交互已接入。

截图由主代理逐张自查，没有进行独立视觉评审。完整过程日志与原图保存在本工作区 `.development/tasks/workbench-vetta-ui-20261128/`；长期保留的设计决定、一手来源和后续验收条件见 `docs/research/`。
