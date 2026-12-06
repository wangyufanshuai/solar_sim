# E2 空档：类型错误清零（CC 文件）（2026-12-06）

路线图：E2 工程清理，CC 队列“空档”项。验收：`tsc` 错误数与归属。

## 结论

`npx tsc --noEmit` 报 55 个错误，**全部不在仓库跟踪的文件里**：

| 文件 | 错误数 | 状态 |
|---|---|---|
| `output/f4-keep-FlightView.tsx` | 47 | `output/` 被 `.gitignore` 忽略（第 13 行），是 2026-11-17 的本地旧备份 |
| `output/SolarSystemIntegrator.fixed.tsx` | 8 | 同上 |

`tsconfig.json` 的 `include` 有 `**/*.tsx`，会把被 git 忽略的 `output/` 也扫进去。用一份只在 `exclude` 里多加 `output` 的临时配置（`extends ./tsconfig.json`，跑完即删）检查，结果是 **0 个错误**。所以 CC 文件里没有可清的类型错误，这一轮没有改任何源码。首页、`/flight`、`/fiction/*` 默认视图不受影响，逐像素不变无需另验。

## 需要用户决定（二选一）

1. 在 `tsconfig.json` 的 `exclude` 加 `"output"`。这样 `tsc` 直接归零，不删任何文件。按约定 CC 不提交 `tsconfig.json`（`next dev` 会改写它），所以需要用户同意，或由用户自己提交这一行。
2. 删除 `output/` 下这两份旧备份。它们不在 git 里，删了无法恢复。`output/` 共 738 MB，大多是各批次的临时产物，也可以一并清理。
