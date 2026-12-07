# 从失败 ID 读取有限诊断

验收入口的短摘要已有失败 ID，但原来没有对应的查询命令，排错仍需人工定位大报告。现在 `status`、`handoff` 与 `explain` 共用从原报告计算的失败索引，不另存一份会与报告不同步的诊断数据库。

## 使用方法

```sh
node "$acceptance/run.mjs" status --output="$run"
node "$acceptance/run.mjs" explain "$failure_id" \
  --output="$run" --snapshot="$report_snapshot"
```

`status` 返回当前候选 SHA/版本、选择数量、通过/失败/阻塞数、实跑、证据核对与沿用的通过数、环境和清理统计。成功输出连同换行最多 2 KiB，其他结果最多 8 KiB；被省略的问题仍有总数。`handoff` 分页提供未完成项的相同失败 ID，单项过长时也保留 ID 和原报告位置。

`explain` 默认读取原报告中的失败原因、责任归属、JSON Pointer 位置，以及报告明确记录的日志或证据路径。责任未知时保留 `unknown`。只有检查类型、用例/资源、原原因、证据路径和输入身份都相同的记录才合并；案例失败与清理失败不因文字相同而合并，更不据此断定根因相同。

需要文件内容时加 `--file=0`，编号对应 `files` 数组。默认读取约 1.5 KiB 尾部；只能选择报告中登记的文件，不接受任意文件路径。返回 `previousOffset=0` 时可从头分页：

```sh
node "$acceptance/run.mjs" explain "$failure_id" \
  --output="$run" --file=0 --offset=0 \
  --snapshot="$report_snapshot" --file-sha="$file_sha256"
```

后续使用返回的 `nextOffset`，为 `null` 时结束。字节分页保留 UTF-8 中文、emoji 和 BOM，输出总量仍受 8 KiB 限制。报告快照或文件内容变化会拒绝接续；缺文件、非普通文件、越界偏移和不存在的 ID 都明确报错。很长的原因标记 `reasonTruncated`，原报告字段位置仍在。诊断不会加载 Suite/Resources、取得宿主锁、启动环境或改写原证据，也不能用来证明旧进程已退出或授权重试。

分页按流读取文件计算 SHA，正文每次只读最多约 4 KiB，并在读后核对 SHA 与文件状态。控制的是返回上下文和正文内存，校验仍需读取整个文件；不能宣称大日志只发生 4 KiB 磁盘读取。

## 验证与限制

2026-12-06，90 个不同相关检查通过，包括现有沿用/恢复回归、新的 Unicode 与长行分页、文件变化、丢失证据、错误编号和预算边界。分页职责整理后定向复查 7 项通过；超长 handoff 保留 ID 的补充复查 7 项通过，均属于前述 90 项，不重复相加。随后将checks类的本轮证据核对单列为 `execution.verified`，7项摘要复查通过；`fresh` 不将这类核对当作宿主实跑。真实统一入口夹具把 Suite 和 Resources 置为无效 JSON，仍能查询、解释和读取证据，且无派发、无锁、无写入。

使用原生目录退出失败、签名受阻、手机共享宿主收尾失败和成功跨包沿用的四份真实报告，实际运行 9 次只读命令，共 0.456 秒：成功摘要初次为 640 字节，区分证据核对后为 653 字节，最大失败输出 7,142 字节。原报告和所读证据 SHA 不变。分页整理后再核对一次实际退出失败证据，返回 4,337 字节且内容与整理前相同。原始失败仍为失败；这些读取不是新的宿主行为验收。

8 个改动脚本语法检查、本机 Skill 格式检查通过。105 个外层文件和 6 个 Skill 文件补丁逐文件回放一致，保留他人 `mobile/environment.mjs` 差异和无关补丁段。测试 Skill 已同步查询顺序及分页参数。

按 lizard，本批非测试净增 110 逻辑行、测试净增 86 行。新文件把文件读取与纯报告汇总分开；字节解码和输出预算分别处理。`failureIndex`、`compactSummary`、`handoffSummary` 的复杂度为 14、11、12，分支来自旧报告可缺字段、来源归一、分页与输出限额；保留这些边界规则，未用重复存储或层层转发隐藏成本。

开发计量快照为 07:45:10–07:53:20 UTC：13 次响应，输入 2,149,054 token，其中缓存 1,786,368、未缓存 362,686，输出 18,339；美元未知。窗口不含之前的需求核对和之后的文档、修订、提交及回复，不代表一次独立成功验收或整个 Goal 成本。短摘要预算已得到本范围证据，完整低 token 目标仍未达成。

本次未改产品、冻结包、宿主配置或安装。源码与实跑证据沿用上一阶段 `cross-candidate/full/Report.json`、`Real-runs.json` 和 `Host-audit.json`，不因只读诊断改动重复运行。用例指纹对入口/摘要代码仍保守，历史宿主报告保留当时指纹，不补写为当前执行器实测。

证据在设计根 `evidence/S6/failure-explain/`：`Plan.json`、`Regression.log`、`Page-final.log`、`Summary-final.log`、`Summary-counts.log`、`Actual-entry.json`、`Actual-page-final.json`、`Integration-counts.json`、`Code.json`、`Usage.json` 和 `Results.json`。Goal 继续 active；macOS/Windows 环境、历史设备及模型覆盖、完整矩阵 300 秒和 S3 保存性能结论仍未完成。
