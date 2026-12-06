# 美 7-c 收尾：木卫本体移到星历位置（2026-12-06）

路线图：A11 / 美 7（计划表“下一批分工（2026-12-05 晚）”第 2 项）。设计见 `m7c-galilean-bodies-design.md`，本文是实现和验收。

## 实现

新文件 `app/lib/displayPositions.ts`：首页 Atlas 场景的单一显示位置层。

- `displayPosAu(p)`：平时直接返回 `p.posAu`（同一个数组对象）。以下三条同时满足时（星历已加载、开关开、TDB 0–30 天内），返回一份副本：
  - 副本里木卫一到木卫四改为“木星 N 体位置 + Codex 星历里的卫星相对木星矢量”（ECLIPJ2000 km ÷ AU_KM）；
  - 其余天体与 `posAu` 相同。
- 窗口两端各 1 天用 smoothstep 在 N 体和星历之间混合，权重 `galileanDisplayWeight`；窗口内权重为 1，直接用星历矢量。
- `jovianDisplayKm(p)`：同一几何的 km 形式，供 `updateEclipseUniforms` 的木系影子覆盖使用。影子和本体用的是同一份缓存，影轴从画出来的本体中心出发。
- 时间：
  - worker 物理用 `getSimDays()`，即已发布那一步的时刻；
  - 主线程物理由 `SolarSystemBodies` 登记 `simDaysRef`（`registerDisplayClock`），积分器在同一个 useFrame 里同时推进位置和时钟。
  - 各消费方按 physics 对象本身取时间，不依赖帧内执行顺序，所以相机不会落后一帧。

改读显示位置的地方（每处 1–3 行）：

| 文件 | 用途 |
|---|---|
| `SolarSystemBodies.tsx` | 本体位置；木系影子覆盖改用 `jovianDisplayKm` |
| `OrbitAtlasLabels.tsx` | 标签锚点和互相避让 |
| `AtlasSceneFocusCameraBridge.tsx` | 聚焦目标、过渡和锁定跟随 |
| `AtlasSceneCameraBridges.tsx` | 选中天体的距离读数、电影构图主体 |
| `AtlasBodyScreenProbe.tsx` | `__atlasShadowAxisV1` 的 physics 几何；新增 `__atlasGalileanDisplayV1` |

以下没有改：

- 密切轨道椭圆和尾迹：它们描述 N 体轨道本身（速度和历史），设计稿已说明。
- 设计稿列的 `labelPhysicsMetrics.ts`：没有调用方，是死文件。

## 验收

脚本：`scripts/a11/galilean-display-check.mts`。打开 `/?dev=1&opening=0&epoch=<EPOCH>`，用“搜索 → 木卫一”聚焦，等相机稳定后测量。结果在 `docs/screenshots/m7c-galilean-bodies/`。

| 条款 | 结果 |
|---|---|
| 本体中心对星历投影 < 0.5 px | 窗口内（EPOCH 2000-01-05，TDB 第 3.5 天，权重 1）：四颗卫星画出的中心与“木星 N 体位置 + 星历矢量”的投影之差都是 0.000 px。预测由探针直接读 `galileanShadowPositionsKm`，不经过显示位置层。同一时刻与 N 体位置相差：Io 3.8、Europa 4.4、Ganymede 43.4、Callisto 67.5 px（`?epoch=` 下 N 体相位是近似的） |
| 本体与影子同源 | 本体和影子都取自 `displayPositions.ts` 的同一份缓存（`displayPosAu` / `jovianDisplayKm`）；权重为 1 时影子覆盖与以前逐位相同 |
| 窗外 `displayPosAu` 与 `posAu` 逐位相同、画面逐像素不变 | EPOCH 2000-03-01（第 59.5 天）：`displayIsPosAu` 为 true；修改前后截图逐像素最大差值 0 |
| 聚焦 Io 时相机无逐帧抖动 | 锁定 Io、播放 120 帧时 Io 的屏幕中心：修改后偏离中位最多 30.0 px、二阶差分 RMS 8.56 px；修改前 25.6 px、8.85 px。同一水平，没有引入新的抖动，详见下方“已有问题” |
| 同机位前后截图 | `before-after-in-window.jpg`（左：修改前，右：修改后，同一流程）；窗外截图 `after-out-window.jpg`，与修改前逐像素相同，所以只留一张 |

其他检查：

- `npx tsc --noEmit`：仍是 55 个错误，新代码里没有。
- `npx vitest run app/lib/displayPositions.test.ts app/lib/eclipseShadow.test.ts`：14 个测试全部通过。新单测覆盖混合权重，以及无星历时返回 `posAu` 本身。

## 已有问题（不是这次引入的）

- **锁定跟随时的晃动。** 播放时锁定木卫一，屏幕中心有几十像素的来回。修改前后幅度相同，原因在锁定相机的跟随方式（worker 步发布节奏和跟随平滑），不在卫星位置。没有在本项里改。
- **首页木卫是块状程序贴图。** 截图里 Io 的表面是块状的，和月球修复前一样，是 `getProceduralPlanetTexture` 的分段常数噪声。`public/textures/candidate-v592/major-moons/official-preview/` 里其实有四颗伽利略卫星的 albedo（KTX2 和 WebP），首页没接上。已记进计划表，作为后续美术项。
