# linktree folder

linktree folder 是一个独立开发的 Obsidian 社区插件。它读取 Markdown 笔记的「上级概念」链接，把知识库展示为可浏览、搜索和排序的树。同一篇笔记可以出现在多个上级下，打开的是同一份原始笔记。

## 开始使用 / Getting started

1. 在 Obsidian 的「设置 → 第三方插件」中启用 linktree folder。
2. 点击左侧功能区的树形图标或运行「打开知识树 / Open tree」。打开面板后就能看到第一、第二层。
3. 给下级笔记关联已有的上级笔记。默认读取「上级概念」属性，也可以在插件设置中选择已有的其他属性名。

下面这篇笔记同时属于「项目总览」和「团队知识库」。

```yaml
---
上级概念:
  - "[[项目总览]]"
  - "[[团队知识库]]"
---
```

属性接受单条链接或列表，支持双向链接和 Markdown 链接。使用日常笔记已有的上级属性即可。面板的「新建顶层笔记」按钮可以建立一个还没有下级的入口。

## 拖拽、排序和回收

| 操作 | 结果 |
| --- | --- |
| 把笔记拖到目标行中部 | 把目标作为新上级追加到属性末尾。已有链接、别名和顺序保留，重复链接和会形成环的操作会被拦截。 |
| 在「手动排序」下拖到同组同级笔记的上沿或下沿 | 把笔记排到目标之前或之后。排序按上级分别保存。同一篇笔记在另一个上级下有自己的位置。 |
| 在树中右键选择「移除当前上级链接」 | 解除当前分支的关联，其他上级和笔记文件继续保留。 |
| 右键选择「回收此分支的独有笔记」 | 预览回收范围，确认后把文件移入本库 `.trash`。仍属于其他分支的笔记及其下级会保留，包含未解析上级的节点也会受到保护。 |
| 右键选择「将笔记移入回收站」 | 确认后只回收这一个文件。共享笔记会显示所有分支都会受影响的提示。 |

在「同级排序」中可选文件名、笔记标题、创建时间、修改时间和手动排序。「节点排序优先级」可选默认、分支优先或自定义条件优先。置顶笔记始终先于其他节点，反向排序作用于各组内部。自定义条件可填写一个完整标签，也可填写属性名和属性值。两项均配置时，满足任意一项即可。属性可为文本或文本列表。

## 搜索与导航

- 输入普通关键词搜索标题、文件名、路径和标签。多个关键词默认同时匹配，可用大写 `OR`、双引号及前缀 `-` 组合条件。
- 使用 `file:项目`、`path:项目/`、`tag:索引`、`property:类型=索引` 或 `content:关键词` 缩小范围。正文搜索会在当前可见范围内读取 Markdown 内容。按 Esc 清除搜索。
- 展开箭头可独立控制分支。点笔记标题打开原文，携带 Command 或 Ctrl 时在新标签打开。命令面板可定位当前笔记，或跳转到上级、首个下级和相邻同级。重复定位共享笔记可以切换其上级路径。
- 设置页还可切换孤立笔记分组、包含和排除规则、标签高亮、自动定位。笔记右键菜单提供置顶、图标和新建下级等操作。

## 安装、迁移与恢复

正式上架后可通过 Obsidian 第三方插件目录安装。手动试用时，从 Release 下载 `main.js`、`manifest.json`、`styles.css`，放进验收库的 `.obsidian/plugins/linktree-folder/`，重新打开 Obsidian 后在第三方插件页启用。也可直接解压安装包中的 `linktree-folder` 目录。

版本 1.1.0 的设置、菜单和提示在同一行按「中文 / English」显示。置顶和图标默认分别写入 `linktree_pinned` 和 `linktree_icon`。如需继续显示历史字段，可在保留原配置备份后，于插件 `data.json` 中设置 `fallbackPinField`、`fallbackIconField` 为原字段名。切换置顶或图标时以当前字段的值为准。

升级本插件时，先保存当前版本的安装文件及 `data.json`，再替换三个安装文件并重新启用。恢复旧插件时，在设置中关闭 linktree folder，切回旧插件面板。双链树已追加或移除的上级链接是笔记自身的编辑，恢复插件本身不会回退这些编辑。需要恢复笔记时可使用备份或 Obsidian 的文件恢复功能。

## Quick start in English

linktree folder builds a tree from parent links in Markdown note properties. A note can have several parents, and each branch opens the same file. Settings, menus, and messages show Chinese and English together.

1. Enable **linktree folder** under Community plugins. To install manually, copy the release's `main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/linktree-folder/`.
2. Select **Open tree** from the ribbon or command palette. The top two levels are shown on first open. Set **Parent property** to the name you already use. The default is `上级概念`.
3. Drop a note onto the middle of a row to append that note as a parent. In Manual sorting, drop on the top or bottom edge of a sibling in the same priority group to move it. Pins always appear first.
4. Use **Remove this parent link** to unlink a single branch. To trash a branch, review the preview. Shared descendants are kept.

The default annotation properties are `linktree_pinned` and `linktree_icon`. Older properties can be read via `fallbackPinField` and `fallbackIconField` in the plugin's `data.json`. For updates or rollback, keep a copy of the current release files and `data.json`. Changes to a note's parent links remain in Markdown files.

## 构建

需要 Node.js 22.18 或更高版本和 npm。

```sh
npm ci
npm test
npm run build
```

构建生成 `main.js`。安装时同时使用仓库中的 `manifest.json` 和 `styles.css`。安装包的运行代码使用 Obsidian API，在本地处理笔记和插件设置，无联网、遥测或外部服务。

完整交互在 macOS 的 Obsidian 1.12.7 中验证。移动端触屏拖拽尚未实测。面板使用自己的关键词语法，Obsidian 核心搜索的高级表达式请在核心搜索中使用。查看 [测试结果](docs/测试结果.md)。

本项目以 MIT 许可证发布。见 [LICENSE](LICENSE)。
