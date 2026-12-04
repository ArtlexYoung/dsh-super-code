# Taste Skill in Super Code

- Source: [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill)
- Release: [v2.5.1](https://github.com/Leonxlnx/taste-skill/releases/tag/v2.5.1)
- Revision: [`f6b76575f949707b4e3c37cd86cb44b0b98643e8`](https://github.com/Leonxlnx/taste-skill/tree/f6b76575f949707b4e3c37cd86cb44b0b98643e8)
- License: [MIT](LICENSE)

Super Code 用自己的[入口](skills/design-taste-frontend/SKILL.md)注册 `/design-taste-frontend`。默认包只带文字指引、配色和字体资料。[原版 `SKILL.md`](skills/design-taste-frontend/references/upstream-workflow.md) 按固定版本原样保存为参考。模型用 DSH 和项目已有的工具实施和检查。脚本、模板、图片和演示在完整版里。

Super Code registers `/design-taste-frontend` through its own entry point. The default bundle ships the design guidance and text catalogs. The original upstream Skill file is preserved byte for byte as a reference. The model works with tools already available in DSH and the project. Use the full kit for scripts, templates, images, and demos.

## 完整版 / Full kit

可以从上方的固定版本取得完整的上游套件。维护者也可以从仓库的 DSH 适配版本生成完整离线包。

Use the linked upstream revision or build the full offline DSH archive from the original adaptation in this repository.

```sh
git archive --format=tar.gz --prefix=taste-skill-full-v2.5.1/ d7d2b1d126069743905a566d253b02bbd63f71e1:builtin/skills/taste-skill > taste-skill-full-v2.5.1.tar.gz
```

使用完整 DSH 适配包时，先关闭 Super Code 设置里的 taste-skill。解压后，把 `skills/design-taste-frontend` 放进 DSH 用户的 `skills` 目录。默认是 `~/.dsh/skills`，也可以从 Super Code 的「打开 Skill 目录」进入。完整版的浏览器脚本需要 Node.js 22+ 和 Chrome、Chromium 或 Edge。

To use the full DSH kit, disable the bundled taste-skill and copy `skills/design-taste-frontend` from the extracted archive into the DSH user's `skills` directory. Its browser scripts require Node.js 22+ and Chrome, Chromium, or Edge.
