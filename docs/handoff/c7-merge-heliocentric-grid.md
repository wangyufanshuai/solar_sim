# C7：合并 Codex cfc486df，发射窗口页换日心网格（2026-11-18）

路线图：F5-v 的数据跟进（`claude-next-plan.md` “2026-11-18 之后”表的 C7）。验收：flight / astro / Kerr 测试通过；热力图最优格 C3 = 9.018890。

## 合并

`codex/f1-time-scales` 从 9bbd04ea 到 cfc486df 的 6 个提交，合并提交 0eb35117，无冲突，没有改 Claude 的组件：
- P1 有限日盘进出影事件：`app/lib/flight/eclipseEvents.ts`，夹具 `scripts/fixtures/f4-eclipse-events.json`，说明 `f4-eclipse-events.md`。画面接入是下一步 F4-e。
- P2 精化 worker：`lambertRefinementWorkerService.ts`、`app/workers/lambertRefinement.worker.ts`，说明 `f5-refinement-worker.md`。页面接入是 F5-w。
- 网格改为日心初筛：`f5-earth-mars-grid.json` 重算。旧网格用太阳系质心作原点，却用太阳的 μ。

## 页面数据

用 `scripts/flight/f5-window-assets.mts`（未改）从新网格重新生成 `app/components/flight/data/` 的两个文件：

- `f5-launch-windows.json`：12,971 个值变化，`target.center` 由 `SSB` 变为 `sun`。
  - 最优格仍是 2028-11-30 / 320 天，C3 9.075467 → 9.018890 km²/s²。
  - C3 < 20 的格子相对变化最大 8%。
  - 绝对变化最大的是 2030-10-03 / 140 天（1406 → 3097），本来就在色标上限 100 以上，颜色不变。
- `f5-earth-mars-transfer.json`：只有 `lambertC3Km2PerSec2` 一个值变化（同上）。精化轨迹本身逐值不变，脚本复现了 Codex 的 `f5-de440-refinement.json`：到达残差 0.0019139 km、速度修正 0.0926095 km/s、到达 v∞ 3.2773391 km/s。

页面说明文字原本就写“ICRF 日心零圈 Lambert”。旧网格其实以质心为原点，换数据后文字才与数据一致，所以没有改文字。

## 验证

- `npx vitest run app/components/flight app/lib/flight app/lib/astro app/workers`：39 个文件、314 项通过。
- `PW_CHANNEL=msedge npx tsx scripts/flight/f5-window-check.mts output/c7/check`（Edge，1440×900）：
  - 4323 个格子，位置、颜色不符均为 0；
  - 白框在 best 格（9.018890）；
  - 转移路径 321 点，最大差 8126 km，在 0.01 px 路径取整的上限内（与 F5-v 相同）；
  - 滑块三个点误差 0 px，无控制台错误。
- `npx vitest run kerrReference`：23 项通过。
- `scripts/kerr-v4/validate.mts`：常规配置一致率 100%；a = 0.99、i = 85° 为 99.9756%，有 1 条光线耗尽步数预算，与已有基线相同。报告 JSON 已还原。

同机位对照 `docs/screenshots/c7/windows-before-top-after-bottom.jpg`：上为改前，下为改后，1440×900 页面顶部 560 px。低 C3 带的变化在一个色阶以内，肉眼几乎看不出差别；能看到的差别是来源日期从 11-17 变为 11-18。
