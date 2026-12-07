# 打包时排除 Finder 元数据

比较连续两个完整候选时，发现运行依赖中新增的 22 个 `.DS_Store` 文件进入了 npm 包。原源码清单已经排除这种 Finder 目录设置文件，运行依赖复制步骤却只排除了嵌套 `node_modules`，因此本机目录浏览也会改变分发内容。

`scripts/checks/candidate.mjs` 现在复制运行依赖到临时打包目录时同时排除 `.DS_Store`。本机文件保持原样，依赖、离线运行资源、许可和源码归档均按原清单分发。现有包内容检查增加对应断言；它先在含有这些文件的旧候选上失败，再用于新候选。这里没有调整默认完整离线渠道。

证据在 `.development/design/maintainability-20261203/evidence/S1/package-metadata/`：`before.log` 保存失败；`package/Report.json` 保存新候选的资源清单及空缓存离线安装检查；`Package-diff.json` 比较前后每个归档文件的内容与权限，并核对原依赖中的系统文件仍在。此改动只移除系统元数据，不能解释或解决完整包约 57.5 MB 的主要体积。

本次产品构建输出与已验收的网页输入修复候选一致。源码、浏览器及官方 macOS Web/Desktop 的原实测分别引用 `evidence/S5/browser-input/Delivery-check.json`，不重复运行。原宿主收据仍指向其实际安装的包，未转写新 SHA；最新包只新增分发检查与逐文件等价证据，其他平台及完整宿主矩阵仍以各自实际候选为准。
