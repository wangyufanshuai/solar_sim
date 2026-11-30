# F10-v1：地月页任务回放（Claude，2026-11-29）

路线图项：F10，Claude 队列第 3 项。

## 做了什么

- `/flight/earth-moon` 加了任务选择：NRHO（原 F7-c）和阿波罗式自由返回（Codex `apolloFreeReturn.ts`）。可以用 `?mission=free-return` 直接打开。
- 自由返回经 `flightPlayback.ts` 读取，坐标系用 `"earth-moon-synodic"`。换算和路径在 `app/components/flight/earthMoonMissions.ts`：
  - 共转系里照原样画。
  - 惯性系里，每个轨道点按它自己的时刻转过去，画的是实际走过的路径。
  - 时钟走到最后一个节点就停。
- 事件时间轴：
  - 面板里列出 5 个事件（TLI、近月点、进入再入界面、真空近地点、穿出再入界面），取自 `playback.events`；点击就跳到该时刻。
  - 时间条上方另有一条刻度带。
- 共转系可以叠画 NRHO 参考轨道。
- 零速度曲线在自由返回下不画：C = 1.0157，低于 L4、L5 的 2.988，z = 0 平面上处处可达。
- 面板底部是 Artemis I 工程基准，两个任务下都显示。数值直接读 `docs/handoff/f7-artemis-engineering-report.json`：
  - 滑行 6/12/24 h 误差 5.1/20.1/80.0 m；
  - 去程近月点火后，近月点早 0.654 s、高 223.7 m；
  - 同输入 GMAT 的差值，滑行 0.312 m，点火段 0.079 m。
- 颜色修正：地月页三个着色器原来直接输出线性颜色，所有标记和轨道线都比配色表暗。现在每个着色器末尾加了 three 的 `colorspace_fragment`，画出来就是配色表的颜色。改前改后对比见 `nrho-colour-before-left-after-right-rotating-moon.jpg`。

## 验收

`scripts/flight/f10-earth-moon-check.mts`，证据在 `docs/screenshots/f10-earth-moon/`。

- 标记反投影：24 个标记（飞船在 5 个时刻 × 3 个机位，加 L 点），最大 0.259 px，门限 < 0.5 px。
- 事件：页面刻度与夹具事件逐项一致（种类相同，时刻差 < 1 ms），每个刻度时刻的 `eventsAt` 都含该事件，点击后时钟落在事件时刻上。5/5 通过。
- 同机位前后截图：`before-left-after-right-{rotating-system,inertial-system,rotating-moon}.jpg`，第 2 天。左边是改前的 NRHO 页，右边是自由返回。
- 插值误差（`earthMoonMissions.test.ts`）：
  - TLI 后第一个 600 s 间隔，位置差 0.551 km，对照的是同一 CR3BP 的 0.375 s 步长积分（`integrateCr3bp`）；
  - 离地 12,000 km 以外，雅可比误差 < 10⁻⁶；
  - 惯性系路径转回 ICRF 后与夹具 `positionIcrfKm` 相差 < 50 m，差值来自 float32 顶点。
- 回归：
  - `f7c-earth-moon-check` 在颜色修正后仍通过，20 个标记最大 0.243 px；
  - flight 组件 Vitest 22 个文件、152 项全部通过；
  - 改动文件 tsc 0 错。

## 没做的、交给谁

- **Orion 执飞全程**：档案在 `D:/SolarSimData`（4.3 MB），浏览器读不到。需要 Codex 给一条数据通道，见计划表“给 Codex”第 6 项。仓库里的 `artemis-engineering.oem` 只有近月点火前后 50 分钟。另外这是真实星历下的轨迹，不能直接画在 CR3BP 的圆轨道月球旁边。
- **SLS 上升段**：只有几百公里，在地月尺度上看不出，留给近地视图。
- **自由返回夹具的近地段节点**偏稀，见上面的插值误差。建议 Codex 加密。
