# 美 4 死文件审计

审计从 `f33d64ab` 的 112 条文件删除记录和父提交 `2a413d1d` 开始，以 Claude 已提交的 `f07ceb94` 和合并后 Codex 的 `49436d61` 复核。两边的路由和保护入口结论相同，采用 Codex 快照的行号记录当前引用。全程读取本地 Git 对象。此次交付为审计清单，删除数为 0。

| 范围 | 复核结果 | 逐文件证据 |
| --- | --- | --- |
| 四个旧页面的剩余导入闭包 | 377 个仍在库的文件。374 个仍可由现有路由到达，3 个仍被星云版权检查脚本和元数据测试导入。此前约 245 个无版本号文件按现有快照复核为 247 个，247 个都有首页入口链。 | [旧链依赖清单](m4-chain-dependencies.csv) |
| 候选 profile 面板 | 41 个明示候选 profile 条件的面板。40 个仍经首页的相对论工作台直接或间接导入。另一个面板和旧 A/B 开关已从首页拆下，仍有证据脚本引用。 | [候选面板清单](m4-candidate-profile-panels.csv) |
| 旧脚本文字引用 | 42 个脚本包含已删文件路径、模块路径或唯一文件名，51 个脚本包含旧路由名，两组重合 11 个，共 82 个脚本。删除提交后的快照与两份现有快照的脚本集合一致。 | [旧脚本和命令清单](m4-stale-script-references.csv) |

## 保留依据

- `nebulaVisualAssetsV592.generated.ts`、`nebulaExtendedVisualAssetsV592.generated.ts`、`nebulaClosureVisualAssetsV592.generated.ts` 仍由 `app/data/mainlineAAssetCoverageV607.ts:1–3` 导入。当前使用方包括 `scripts/verify-mainline-a-web-nebula-rights-v648.mjs` 和 `app/data/mainlineAMetadataV607.test.ts`。清单把生成脚本的输出路径和静态导入都列了出来。
- 首页的 `relativity-observables` 面板仍通过 `AtlasRuntimePanelLayer.tsx:179` 进入 `RelativityObservableAtlasPanel.tsx:396`，由科研工作区懒加载 `RelativityResearchWorkbenchV280`。40 个面板的静态导入仍存在，直接删除会留下未解析的模块。构建依赖和候选 profile 的运行条件分别记录在表中。
- `a203843c` 拆下了 `ScienceCinematicVisualSurfaceV261.tsx` 和 `AtlasVisualABControlV261.tsx`。最后的首页挂载见该提交父节点的 `AtlasRuntimeWorkbenchSurface.tsx:475–476`。两者仍见于 `scripts/build-shadow-candidate-v270.mjs:195–196` 等脚本和现有测试，完整引用列在面板清单。
- `/lab` 及其输入、默认视图、`KerrBlackHole.tsx`、`KerrRendererV4.tsx`、`app/lib/kerr-v4/`、`app/lib/visual-physics/`、`scripts/kerr-v4/`、`scripts/a8-*.mts` 属于保护范围。旧链清单中有 89 条带受保护入口的静态依赖见证。82 个旧链脚本命中中，A8 或 Kerr 保护路径为 0。

## 受影响的命令

沿脚本入口和显式调用链追到 8 个 `package.json` 命令。每个脚本的直接使用者和命令见 CSV。

- `build:atlas:celestial-v590`
- `verify:atlas:celestial-v590`
- `verify:atlas:celestial-v590:readonly`
- `seal:atlas:celestial-v590`
- `build:atlas:final-art-v593`
- `build:atlas:final-art-v593:browser-gate`
- `verify:atlas:final-art-v593`
- `seal:atlas:final-art-v593`

`test:atlas:final-art-v593` 仍指向代理契约测试，留在现有测试范围。`app/lib/skyFrame.test.ts:40` 仍有两个旧文件名，用途是候选文件排除清单。对已删目标的悬空静态模块导入为 0。

## 证据口径

以 Next 的页面、路由和布局等约定入口、首页、`/lab`、保护路径、脚本和测试分别追踪。解析 TypeScript 静态模块声明、字面量动态导入、字面量 `require`、worker URL 和 CSS 引用，再对代码和命令做文件路径、唯一文件名、旧路由名与面板标识符搜索。无版本号按文件名里是否出现 `V` 加三位数字判断。链路径和当前行号都绑定到表首注明的提交。

脚本表统计文本命中。备注、历史清单与实际读文件的脚本可以命中同一路径，关联命令列记录静态可见的调用。计算型路径、未跟踪数据和脚本执行结果需要各自的运行证据。源码和路由无此轮差异，像素比较留待将来如有删改时按同机位验收。

## V590–V593 退役复核（2026-12-02）

在集成源码 `8dbc6b90` 回查 `f33d64ab` 的 112 条删除记录，恢复数为 0，四条路由均无页面文件。开发服务访问 `/local-shadow-v590` 到 `/local-shadow-v593` 各返回 307 并指向首页。源树还有 25 个其他 `local-shadow` 页面。对 Claude 的提交 `3716f49a` 比较，A8、Kerr 和 GPU 验证目录的受跟踪路径差异为 0。

既有清单的 82 个历史脚本，23 个已在后续历史中移除，59 个仍在且文件对象无变化。当前 38 个脚本文件含旧路由字样。应用内搜索只在 `skyFrame.test.ts` 找到旧模块名，属于候选排除清单。正式页面、本轮保护目录及历史证据沿用原树。旧页面和链独占测试已由 `f33d64ab` 删除，本次没有重复删除。[原删除清单](m4-v590-chain-removal.md) · [残留引用](m4-stale-script-references.csv)

A7 在 RTX 4060 上通过 96/96，Kerr 独立验证最小状态一致率为 0.999755859375。重跑所生成的结果保存在本机发布回执目录，两个受跟踪基线按原字节恢复。
