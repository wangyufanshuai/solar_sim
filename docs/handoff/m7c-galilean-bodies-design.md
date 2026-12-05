# 美 7-c 收尾：木卫本体移到星历位置——设计草案（2026-12-05）

路线图：A11 / 美 7。计划表第 2 项规定：读卫星位置的地方超过 5 处时，只写设计草案，不动代码。这次数出来至少 8 处，所以本文只是草案，没有改代码。

## 读卫星位置的地方

首页 Atlas 场景里，下面这些地方各自直接读 `physics.posAu`（N 体状态），没有一个统一的“显示位置”入口：

| # | 文件 | 用途 |
|---|---|---|
| 1 | `app/components/SolarSystemBodies.tsx`（约 548 行） | 本体网格的位置 |
| 2 | `app/components/OrbitAtlasLabels.tsx`（94、110 行） | 标签锚点和标签互相避让 |
| 3 | `app/components/AtlasSceneFocusCameraBridge.tsx`（394 行） | 聚焦相机的目标 |
| 4 | `app/components/AtlasSceneCameraBridges.tsx`（187、253 行） | 选中天体的相机跟随 |
| 5 | `app/components/AtlasBodyScreenProbe.tsx`（249 行） | 开发探针（验收测量用） |
| 6 | `app/components/OsculatingOrbitEllipse.tsx`（109、133 行） | 密切轨道椭圆（还要读速度） |
| 7 | `app/lib/labelPhysicsMetrics.ts` | 标签里的距离读数 |
| 8 | `app/components/OrbitTrail.tsx` / `PhysicsHistoryBridge.tsx` | 轨迹尾迹（历史 N 体位置） |

影子已经在 `eclipseShadow.ts` 的 `overrideKm` 里改用星历（`m7c-galilean-ephemeris-shadows.md`）。

## 方案

1. **单一显示位置层**：新建 `app/lib/displayPositions.ts`。
   - 每帧从 `physics.posAu` 复制一份 `displayPosAu`，长度 n×3，约 1 KB。
   - 星历窗口内（TDB 0–30 天）、星历已加载时，把四颗卫星改写为：`木星 N 体位置 + galileanShadowPositionsKm(tdb)[卫星] / AU_KM`，坐标系都是 ECLIPJ2000。
   - 上表 1–5、7 改读 `displayPosAu`，各自只改一行取数。
   - 6、8 不改：密切椭圆和尾迹描述的是 N 体轨道本身，换成星历会和速度、历史对不上。在注释里写明“椭圆/尾迹为 N 体，本体为星历，窗口内相差约 100 km”。
2. **窗口边缘过渡**：在窗口两端各留 1 天，用 smoothstep 在 N 体位置和星历位置之间混合，避免跳变。
   - 从 J2000 走的时钟下，两者相差 72–107 km，聚焦视图里不到 0.5 px，混合主要是为了 `?epoch=` 的情形。
   - `?epoch=` 下外层卫星的相位本身就是近似的，可能差到上万公里，混合段会看到卫星滑动，需要在注释里写明。
3. **验收**（沿用计划表）：
   - 本体中心对星历的投影 < 0.5 px（用 `AtlasBodyScreenProbe`，它改读 `displayPosAu` 后测量的就是画出来的位置）；
   - 本体与影子几何一致：影轴从本体中心出发，`overrideKm` 与 `displayPosAu` 同源；
   - 窗口外画面逐像素不变：`displayPosAu` 与 `posAu` 逐位相同；
   - 同机位前后截图。

## 估计工作量

- 改 6 个文件，每处 1–3 行，再加一个约 60 行的新文件。
- 风险在相机：聚焦相机跟随的目标会从 N 体位置换成显示位置，要确认聚焦 Io 时没有每帧抖动。星历是 900 s 节点上的三次 Lagrange 插值，导数连续，预计不会抖。
- 建议作为下一批单独一项做，不在本批收尾时顺手改。
