# 美4：删除 V590–V593 链

日期 2026-11-16。用户决策见 `user-decisions.md`：按 Claude 建议，只删 V590–V593 链，不动其余约 60 个 `local-shadow-*` 页面。

## 删除范围（112 个文件，−43,598 行）

| 类别 | 数量 | 说明 |
| --- | --- | --- |
| 路由页面 | 4 | `app/local-shadow-v590` … `v593/page.tsx` |
| 链独占源文件 | 84 | 文件名带 V590–V593，且只能从这 4 个页面经 import 到达，例如 `CelestialRenderingStageV590.tsx`、`CelestialBodiesV590.tsx`、`CelestialDeepSpaceV590.tsx`、`celestialDeepSpaceV590.ts`、`celestialStarfieldV590.worker.ts` |
| 导入上述文件的测试 | 24 | |
| 以源码文本读取上述文件的测试 | 4 | `CelestialBodiesV590.test.tsx`、`CelestialDeepSpaceV590.test.tsx`、`CelestialDeepSpaceV591.test.tsx`、`celestialStarfieldV590.worker.test.ts` |

“独占”的判定：以 `app/` 下所有路由入口和 `scripts/` 为根，排除这 4 个页面后求 import 闭包，不在闭包里的带 V590–V593 文件名的文件才删。测试只有在 import 或读取了被删文件时才删。

`package.json`：
- 删去 `test:atlas:celestial-v590`。
- `test:atlas:final-art-v593` 只保留仍存在的 `atlasProxyContractV562.test.ts`。

## 保留的带 V59x 名字的文件

这些文件还有链外使用者，所以保留：

| 文件 | 链外使用者 |
| --- | --- |
| `stellarHeroSelectorV593.ts` (+test) | `PostV593StellarRosterPanel.tsx` |
| `PostV593StellarRosterPanel.tsx` (+test) | `MainlineAWorkspaceNavigationV637.tsx` |
| `PostV593RelativityWorkbenchPanel.tsx` (+test)、`postV593RelativityDossier.test.ts` | `AtlasRuntimeWorkbenchSurface.tsx` |
| `stellarHeroesV592.ts` (+test)、`stellarHeroesV592.generated.ts` | `AtlasRuntimeWorkbenchSurface.tsx`、`SelectedSkyTargetProxy.tsx` |
| `celestialClockV592.ts` (+test) | `SelectedSkyTargetProxy.tsx`、`stellarPortraitRenderContractV594.ts` |
| `nebula{,Extended,Closure}VisualAssetsV592.generated.ts` | `mainlineAAssetCoverageV607.ts`、`scripts/build-v592-nebula-*.mjs` |
| `atlasVisualQaBoundaryV592.test.ts` | 不读取被删文件 |

## 验证（删除前后对比，同一工作区）

| 检查 | 删除前 | 删除后 |
| --- | --- | --- |
| `vitest run app` 测试文件 | 3420 suites / 1439 失败，5206 tests / 788 失败 | 3357 suites / 1432 失败，4969 tests / 785 失败 |
| 由通过变为失败的测试文件 | — | 0 |
| 不在删除表中但消失的测试文件 | — | 0 |
| `tsc --noEmit` 源码错误 | 509（已有） | 509，没有新增；另有 8 条来自 `.next/**/types/validator.ts` 的旧路由表，仍指向已删页面，下次 `next dev` / `next build` 重新生成后消失 |
| 悬空 import | — | 无 |
| `kerrReference` | — | 6 个文件、23 项测试通过 |
| `scripts/kerr-v4/validate.mts` | — | 通过，状态一致率 1.0；a0.99-i85 为 0.99976，与删前相同 |
| A7 `validate:visual-physics` | — | 96/96 通过（RTX 4060，D3D11） |
| 飞行视图测试 | — | 4 个文件、26 项测试通过 |

测试失败数下降，是因为删掉的 28 个测试文件中有 3 个本来就失败。

## 后续（未做，需另行决定）

1. **只能从这条链到达的无版本名文件，共 245 个。** 它们的文件名不带 V590–V593，按“只删 V590–V593 链”的范围没有动。现在它们不被任何路由引用，属于死代码，可在下一轮清理。
2. **脚本。** 有 42 个 `scripts/` 文件以字符串引用了已删路径，另有 297 个 `v59x` 证据脚本。它们不在 import 图里，不影响构建，但运行时会找不到文件。
3. **数据与证据。** `public/data` 中的清单、`dist/` 和 `docs/` 下与 V590–V593 相关的证据文件没有删除。
