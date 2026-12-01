# 预设强度评测的题集与运行方法

项目首页的预设强度成绩使用开发 35 题（Dev27 + Pro V2 8 题）和 DSH-Bench Test100 两组数据。[固定题单](tasks.json)保存 135 道题的题号、顺序和题面 SHA-256。Test100 每题还记录任务目录 SHA-256 和题目分类。

## 三套题从哪里来

| 题集 | 题数 | 来源与用途 |
| --- | ---: | --- |
| Dev27 | 27 | 从 `princeton-nlp/SWE-bench` 的 `dev` split 选出的 Dev28 移除 `pydicom__pydicom-1255` 后得到，顺序保持一致，用于开发阶段的仓库修复评测。旧批次的 `suite` 字段沿用 `Dev28`，本轮实际执行 27 题。 |
| Pro V2 8 题 | 8 | SWE-bench Pro V2 官方任务库 `66f92766bba642462d4bbe5479e83f91f9211862` 的固定离线子集，用于开发阶段的仓库修复评测。选题考虑本地工作区和官方评分器能否离线运行。 |
| Test100 | 100 | DSH-Bench v1.1.0 的固定回归集，由原 160 题划出 60 道开发题后保留。包含编程 33 题、日常办公 24 题、知识 8 题、长任务注意力 35 题。该集合有历史运行记录，用于比较冻结后的方案。 |

Dev27 和 Pro V2 的 8 题共用开发 35 题入口，成绩可按子集分别统计。开发题走各自的官方离线评分流程，Test100 按题型使用 DSH-Bench 对应评分器。历史结果里的 SWE-bench Pro Hard-100 是另一套题。

本轮冻结环境使用 Harness `0.2.1-rc.2`、`deepseek/deepseek-flash` 和 `high` 思考强度。Dev27 每题最多 24 次求解请求，已知用量达到 60 万 Token 后停止发起后续请求，墙钟上限 15 分钟。Pro V2 每题最多 64 次请求，已知用量门槛为 200 万 Token，墙钟上限 50 分钟。Test100 每题最多 64 次请求，已知用量门槛为 200 万 Token，墙钟上限按原题设置（10 至 40 分钟）。

## 查看题单

在仓库根目录运行。查看题单只需要 Python 3 和本仓库。

```bash
python3 eval/preset-strength/run.py list dev27
python3 eval/preset-strength/run.py list pro-v2
python3 eval/preset-strength/run.py list dev35
python3 eval/preset-strength/run.py list test100
```

## 核对题单和续跑已有批次

执行使用原评测工作区中的冻结 `Release.json`、宿主、驱动、题目输入、容器镜像和离线评分器。脚本默认读取仓库同级 `research/dev28-v040-tool-internals-20261120`，也可在子命令前加 `--research-root /path/to/frozen-workspace` 指定已有的原评测目录。历史 runner 内部仍使用冻结时的文件路径。全新的 Git 检出可以查看题单。续跑需要上述评测资料、模型账户，以及安装了原评分器依赖的 Python 环境。此工作区已有 `.development/v0.3.0/.venv/bin/python`，可用它执行续跑。

```bash
# 只核对所有批次的题号、题目顺序和 SHA-256，不启动原 runner。
python3 eval/preset-strength/run.py verify

# 查看各模式的原始结果文件数。组名可从下表选择。
python3 eval/preset-strength/run.py status test100-baselines

# 续跑已有批次。此命令可能发起真实模型请求。
.development/v0.3.0/.venv/bin/python eval/preset-strength/run.py resume test100-baselines
```

| 运行组 | 原批次 | 包含的模式 |
| --- | --- | --- |
| `dev35` | `round33` | 开发 35 题的 Super Code 0.4.0 和 Bash 修复对照 |
| `dev35-enhanced` | `harnessmm-original-dev35-20261128` | 开发 35 题的增强模式、失败回执、交付检查及其对照 |
| `test100` | `dsh-bench-test100-20261128` | Test100 原始 Super Code 0.4.0、Bash 修复、便签和四维便签 |
| `test100-baselines` | `dsh-bench-test100-20261128-baselines` | Test100 的正式 Super Code 0.4.0、官方标准和官方 PTC |
| `queued` | `queued-missing-20261128` | 开发 35 题的官方标准和官方 PTC，随后运行 Test100 的增强模式、失败回执和交付检查 |

`resume` 沿用原 runner 的暂停标记、并发调度、预算和结果目录。题号、顺序或 SHA-256 不一致时，脚本会在启动原 runner 前退出。`status` 统计各组原始目录已有 `Result.json` 的题数，可能包含无效评分，也可能少于最后采用的答卷数。补评分及用量重跑个案由 2026-12-01 的 `gap-recovery-20261201/ScoreTable.md` 汇总，项目首页采用这张汇总表。

[返回项目首页的成绩表](../../README.md#11-super-code-预设)
