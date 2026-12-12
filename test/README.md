# 测试目录

源码测试与 `src` 保持对应：`core/`、`connection/`、`dsh/` 分别测试同名模块，`test` 根目录保留 `src` 根目录模块的测试。

其他入口按实现位置归类：

- `client/`：通过实际构建的 `dist/client.js` 验证前端交互、模块故障、设置自动保存与渲染；统一检查入口会先核对构建收据，修改客户端源码后也可运行 `npm run build`。
- `scripts/skills/pstack/`：PStack 转换及配套脚本。
- `package/`：npm 分发资源与公开入口。
- `workbench/`、`builtin/workbench/`：工作台文件、Git、语言与窗口后端及实际编辑器界面。

合并工作台与工具方案时，先在外层验收目录固定双方已验快照和本次修改范围；原15版本×3系统结果只覆盖原包和未变路径。本轮差异通过唯一批量入口执行，包含前后端独立加载、依赖撤销/恢复、模型及Git异常隔离、共享Shell选择、资源闭包和正常收尾，不手工逐版本运行。

`validation-root.ts` 是共用的临时资源路径助手，验证产物统一放在 `source/validation/dsh-super-code`；隔离环境可通过 `SUPER_CODE_TEST_ROOT` 指定目录。

运行全部测试：

首次运行先执行 `npm install`，它会自动构建。`lib` 是本地生成的编译产物，不纳入 Git。构建先在独立空目录生成 `lib/dist`，成功后替换本工作区产物；输入与产物摘要未变时沿用构建收据。删除或改名后的旧模块不会留进下一次构建。

验收调度、更新工具及已登记的检查脚本只消费构建产物，修改它们不会触发产品重新编译。构建器、输入读取、进程执行、Skill 生成和产品资源仍参与构建身份，未知脚本按完整输入处理。候选与检查清单继续登记全部工具文件。

```sh
npm test
```

`npm test` 保留全部 TypeScript 测试覆盖，同时执行已登记的 README、存储工具检查。它先核对构建，再冻结一份候选 tgz；包内容和空缓存离线安装检查使用这一份包。完整日志、输入身份、检查结果和 `Candidate.json` 保存在 `.development/checks/run-*`，终端只显示摘要。

日常检查可用 `npm run check:fast`（架构、类型、Skill 清单、`test/core` 及独立 JS 脚本测试，不含其他 TS、分发和浏览器）；分发专项用 `npm run check:package`；独立浏览器脚本由 `npm run check:browser` 执行。`npm run check:plan` 列出全部检查和测试文件。快速检查只用于开发反馈，全部 TypeScript 覆盖仍由 `npm test` 执行，不能将两种不同范围的耗时当作同覆盖提速。Python 存储工具测试使用 `python3`，可通过 `SUPER_CODE_PYTHON` 指定已有解释器。

浏览器检查为每个脚本保存独立日志，某个脚本失败后继续执行其余脚本。相同输入下再次运行 `npm run check:browser -- --previous /原运行/Report.json` 时，只补失败、缺失或日志摘要发生变化的脚本；终端列出失败文件。

`scripts/checks/browser-inputs.json` 登记已核对读取范围的浏览器脚本和共享测试夹具。登记的内容摘要匹配时，每个脚本单独计算行为键，其他测试文件变化不使其失效；产品、分发、执行器、依赖、构建输出及外部浏览器输入仍完整登记。脚本或共享夹具改变时自动退回完整输入，新增脚本也直接执行；核对实际读取范围后才更新对应摘要，不批量重生成清单代替审查。收据中的 `inputScope` 说明采用哪种范围，`--force` 和 `--shadow` 均实际执行全部选择项。

需要沿用已有检查时传 `--previous /原Report.json`；只有行为输入、环境摘要和日志内容一致的成功项可沿用，包检查始终实跑。`--shadow` 会记录原本可沿用的项但仍执行全部选择项，用于对照选择器；`--force` 强制执行。新检查、未知输入或损坏证据保守重跑。

`check:plan` 为每组检查列出 `dependencies`，包含输入目录、执行代码、构建或候选前置步骤，以及可沿用条件。类型、架构、Skill 和 Python 存储检查使用已经核对的范围。核心快速测试保留全部产品代码、资源、脚本、依赖配置及核心测试输入；只修改 README、文档或其他测试组时可沿用原核心测试结果。新增动态读取时须同步登记依赖，读取审计仅作补查。完整源码、独立脚本及浏览器组总项继续记录完整输入；浏览器逐脚本沿用按上述清单决定。

仅构建候选用 `npm run candidate:build`，它不表示验收通过。复验已有候选时运行 `npm run check:package -- --candidate /绝对路径/Candidate.json`，要求使用与候选输入匹配的工作区。`pack:check` 是分发入口的兼容名称；`npm test` 已包含它的覆盖，不必紧接着重复执行。

运行 `npm pack` 时，打包脚本在本次输出目录中创建独立的 `pack-cache-*`，避免把候选包再存进用户的 npm 缓存。写入 `Candidate.json` 后，脚本移除本次缓存和临时源码目录，保留候选包、记录 JSON 清单的 `Pack.log` 和记录 npm 提示及报错的 `Pack.stderr.log`。如果打包或校验失败，临时目录留在原处，方便排查。

分发检查读取 tgz 实际展开的资源和依赖，确保全部运行依赖及其传递依赖随包携带，并排除 DSH 模块和开发工具。`offline-install.test.ts` 用该 tgz、空安装目录和空 npm 缓存执行离线安装，保留默认 peer 解析和安装脚本，防止 DSH peer 被自动补装。实际 DSH 管理器安装、加载和工具运行仍需在已安装 DSH 的隔离环境中验收。

离线安装检查通过全部断言后，移除本轮 `安装 目录/node_modules` 和 `cache/_cacache`；候选 `.tgz`、`Candidate.json`、`Pack.log`、`Pack.stderr.log`、检查日志和摘要保存在运行目录。整组检查成功后回收临时安装与展开目录，任一检查失败时保留现场。复查旧包可在新的空目录用原 `.tgz` 执行 `npm install <tgz 的绝对路径> --offline --cache <空缓存目录> --no-audit --no-fund --legacy-peer-deps=false --force=false`，不覆盖历史结果。

连接模块加载方式变更时，还需在官方 Electron 桌面宿主中冷启动验证：确认 MCP 配置可写，在设置中切换并恢复一个 Skill 开关后，再拒绝和批准中文、空格路径的目录申请，核对服务端授权目录。连接功能入口已由独立子插件延迟加载，内部依赖应随入口一起加载；内部再次动态导入可能触发宿主热加载与 CommonJS 缓存冲突。普通 Node 测试和只检查配置默认值不能代替这项回归。

测试命令中的 glob 保留引号，由测试工具递归发现，避免 shell 提前展开而遗漏根目录或更深层的测试。
