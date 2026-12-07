# 冻结候选内容核对

外层统一入口新增 `compare-candidates`，从实际 tgz 读取内容，替代临时的包比对脚本。此命令只读两个候选并创建新的报告，不加载环境配置、解包安装、取得宿主锁或运行功能检查。

```sh
node "$acceptance/run.mjs" compare-candidates \
  --previous="$previous_tgz" --previous-sha="$previous_sha256" \
  --candidate="$current_tgz" --candidate-sha="$current_sha256" \
  --output="$new_report_json"
```

两个 SHA 都必须与实际文件一致，读取完成后再次核对，已有输出文件拒绝覆盖。报告保留两个候选的路径、SHA、版本、内容摘要、忽略条目及每项差异。命令退出 0 表示比对完成；内容是否相同要读 `equivalentContent`。

只忽略非可执行的普通 `.DS_Store` 文件。其余文件和目录按路径、类型、权限、UID/GID、所有者名称、修改时间、大小、PAX 属性及文件 SHA 比较。归档顺序不影响结果。包外路径、重复路径、文件充当目录、链接和特殊条目拒绝处理；不能因为名称是 `.DS_Store` 而忽略链接或可执行文件。

## 实测与适用范围

2026-12-06，统一入口用 **1.283 秒**核对原 `9d8ac95b…` 与最终 `65d02b5d…` 冻结包：8,051 项内容和上述属性一致，只有原包的 22 份 Finder 元数据被排除。成功摘要 253 字节。两个原包和旧功能收据保持不变。

17 项归档检查、14 项入口及相邻收据检查、1 项执行依赖检查，共 32 个不同检查取得通过结果。覆盖内容、可执行权限、时间、所有者、未知隐藏文件变化，以及路径、重复条目、链接、错误包名/版本、错误 SHA 和已有报告保护。统一入口在损坏的 `Resources.json` 和 `Suite.json` 夹具中仍可完成比对，未启动宿主或取得锁。

首轮入口夹具失败保留：macOS 的 `tar` 自动加入 `._package`，触发包外路径拒绝。改用 Python 生成规范归档后单项复查通过，没有放宽入口校验。新增代码与相关文件语法检查通过，101 文件外层补丁和 6 文件 Skill 补丁回放一致，本机 Skill 格式及引用核对通过。其他会话的 `mobile/environment.mjs` 差异保留。

按 lizard 统计，非测试增加 99 逻辑行、测试增加 90 行。新增 `archive_identity` 为 41 行、复杂度 21：分支集中在归档边界的类型、候选、清单、重复路径及目录关系校验，保留在同一读取流程中便于核对读取前后 SHA，未拆成转发包装。此提醒保留在 `Code.json`，不是零复杂度增长。

本批计划写入至计量快照为 15 次响应、2,955,999 输入 token、1,850,496 缓存输入、1,105,503 未缓存输入、17,549 输出；美元未知。窗口不含此前调查及其后文档交付，不代表整个任务或稳定验收成本。253 字节摘要也不能代表上述 token 开销。

## 本前置阶段的边界

后续已完成受限的 Linux Web 设置沿用，详见[跨候选设置验收](Maintainability-cross-candidate.md)。以下保留本前置阶段的结论，不能当作最新实施状态。

报告始终记录 `hostReuseAuthorized=false`。归档内容相同只是前置证据，还缺完整的用例、执行器和环境行为键，源码检查绑定、新候选分发与离线安装/冷加载，以及影子执行验证。源码/包报告不能仅因版本号或构建产物相同而拼成通过，原宿主收据也不能改写为新包实跑。

本次两个候选的源码输入仍有 `scripts/checks/candidate.mjs` 和文档差异；最终包只有 package 模式报告，尚无与原完整源码证据组合的自动核对流程。下一阶段需实现这些证据的绑定和保守回退，再决定哪些功能检查可以跨候选沿用。当前 `--inherit-from` 继续要求同候选，离线安装及冷加载门槛保留。

本机证据位于设计根 `evidence/S5/candidate-content/`：`Actual-entry.json`、`Actual-command.json`、`Tests-final.log`、`Entry-tests.log`、`Entry-recheck.log`、`Integration.json`、`Code.json` 和 `Usage.json`。此项推进 S5 的自动沿用前置条件；完整 Goal、平台环境缺口、300 秒与 token 目标仍未完成。
