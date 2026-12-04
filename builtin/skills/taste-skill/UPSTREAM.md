# taste-skill in dsh-super-code

- Source: [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill)
- Release: [v2.5.1](https://github.com/Leonxlnx/taste-skill/releases/tag/v2.5.1)
- Revision: [`f6b76575f949707b4e3c37cd86cb44b0b98643e8`](https://github.com/Leonxlnx/taste-skill/tree/f6b76575f949707b4e3c37cd86cb44b0b98643e8)
- License: [MIT](LICENSE)

The folder uses the original Skill command name from its frontmatter. The Claude Stop hook is removed and the browser gate is invoked explicitly. The bundled edition ships the design kit, scripts, compact examples, and asset credits. Browser checks use Node.js 22+ and Chromium, Chrome, or Edge with a temporary browser profile. Optional photo and icon lookups use Wikimedia Commons, Picsum, or jsDelivr. The code is MIT. The photo and icon credits record the individual asset terms.

## 素材与完整版

Super Code 内置 29 张宽度最高 768 px 的离线 AVIF 照片。排版和动效样例用较小的预览图，3D 模型的遮罩和回退图用无损 WebP。高清图库和独立图标演示保留在完整的 v2.5.1 套件中。设计指南、模板、检查脚本和素材授权随内置版提供。

可以从上方的固定版本取得完整的上游套件。维护者也可从仓库的原始 DSH 适配版本生成完整离线包。

```sh
git archive --format=tar.gz --prefix=taste-skill-full-v2.5.1/ d7d2b1d126069743905a566d253b02bbd63f71e1:builtin/skills/taste-skill > taste-skill-full-v2.5.1.tar.gz
```

使用完整 DSH 适配包时，先关闭 Super Code 设置里的 taste-skill。解压后，把 `skills/design-taste-frontend` 放进 DSH 用户的 `skills` 目录。这个目录默认是 `~/.dsh/skills`，也可以从 Super Code 的「打开 Skill 目录」进入。

The bundled edition includes 29 offline AVIF photographs up to 768 px wide, compact demo images, and lossless WebP material masks and fallback renders. For the original full-resolution photos and icon gallery, use the linked upstream revision or build the full offline DSH archive with the command above. To use that archive, disable the bundled taste-skill and copy its `skills/design-taste-frontend` directory into the DSH user's `skills` directory.
