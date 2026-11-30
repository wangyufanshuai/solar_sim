# C10：合并 Codex X1-c、X2-a 与回放能量诊断

日期：2026-11-19。分支 `claude/f1-flight-visuals-a9-candidate`。

## 合并

- `git merge 552694ff`，合并提交 `45692bf6`，无冲突。带进来的提交：
  - a04832e6：X2-a 只读光速信号回放（`fictionSignalReplay.ts`、`fiction-signal-demo.json`）；
  - 87620f2d：回放节点能量诊断（`fictionReplayEnergy.ts`，`FictionReplay.diagnostics`）；
  - 552694ff：X1-c 集合稳定性审计（55 AU，`x1-hourglass-lyapunov.json`）；
  - d20bcabb：Codex 的计划文档。

## 页面改动

- `/fiction/hourglass` 的 HUD 能量读数改为读回放的 `diagnostics.maxRelativeEnergyError` 和 `diagnostics.reportFile`，页面不再自己按节点算能量。
- `?data=demo` 的接口假数据没有 `diagnostics`，HUD 显示“本数据未提供”。
- `hourglassDisplay.ts` 删掉不再使用的 `newtonianEnergy` 和 `nodeEnergyDrift`。`replayG` 还在用（瞬时二体椭圆）。
- `hourglassDisplay.test.ts` 的能量测试改为检查三份回放都带 `diagnostics`，范围是 `replay-knots`，数值在界内（沙漏系 < 1e-9，Burrau < 5e-9，8 字解 < 1e-12），`reportFile` 在 `docs/handoff/` 下存在；假数据没有 `diagnostics`。

页面读到的数和 X1-v 时页面自己算的数：

| 场景 | 回放 `diagnostics` | X1-v 页面自算 |
| --- | --- | --- |
| 沙漏系 | 1.28×10⁻¹³ | 1.28×10⁻¹³ |
| Burrau | 2.03×10⁻⁹ | 2.03×10⁻⁹ |
| 8 字解 | 3.2×10⁻¹⁵ | 1.9×10⁻¹⁵ |

8 字解的差别在舍入噪声量级：两边的求和顺序不同。

## 重跑

- **测试**：`npx vitest run app/components/flight app/components/fiction app/lib/flight app/lib/astro app/lib/fiction app/workers kerrReference app/lib/atlasProxyContractV562.test.ts` 为 54 个文件、413 项通过。比 X1-v 多的 1 个文件、4 项是 Codex 的 `fictionSignalReplay.test.ts`。
- **tsc**：`app/` 下 29 个错误，与基线相同。
- **`x1v-hourglass-check.mts`**（输出到 `output/playwright/x1v-c10`，不覆盖已提交的截图）：
  - 标识检查全部通过。
  - 光照拟合：五个视角的外推误差为 0.014°、0.011°、0.020°、0.019°、0.004°，与 `x1v-hourglass.md` 的结果只差 10⁻¹³° 量级。
  - 基准时间：最近交会 t = 15.829920271580901（报告 …903），抛出 t = 80，距离 51.5984，与之前相同。
  - 星历隔离：377 字节，前后和新开页面三份逐字节相同。
  - 控制台只有 `/flight` 内容包的 404，与之前相同。
- 已提交的 X1-v 截图没有重拍：截图都关了 HUD，只有 `x1v-benchmarks.jpg` 里开 HUD 的那一格能看到能量这一行的文字变化。
