# 美 7-a 土星投在环上的影子（2026-12-04）

路线图：美 7 / A11（“未做”中的“行星投在环上的影子”）。计划表：`claude-next-plan.md`“下一批分工（2026-12-04）”第 1 项。

## 做了什么

- 环着色器（`app/lib/saturnRingMaterial.ts`）去掉原来的软边判断。原来的做法是对展示用太阳位置取 `smoothstep(0.985 R, 1.015 R)`。现在改用卫星影子的同一套几何计算：
  - 把片元放到物理空间：p = q·R_km，q 是它相对土星中心的偏移，单位为展示半径；场景轴与物理轴相同。
  - 从 p 看，土星是角半径 asin(R/|p|) 的圆盘，太阳是角半径 asin(R_☉/|S−p|) 的圆盘。
  - 按日面临边昏暗分 16 个环带，积分可见流量的比例（RGB），由此得到本影和半影。
- 共用的 GLSL 拆成 `ECLIPSE_DISC_GLSL`，放在 `app/lib/eclipseShadow.ts`；月球、卫星的食和环影都用它，算法没有改。
- 输入：土星本体的食 uniform，每帧复制到环材质（`SaturnRingLayers.tsx`、`SolarSystemBodies.tsx`），包括：
  - 太阳相对土星中心的矢量，单位 km；
  - IAU 太阳半径；
  - 土星平均半径 58 232 km。
- 开发开关 `__atlasEclipseV1("saturn", false)` 同时关掉环上的行星影（`uPlanetShadow`），用来在同一时刻拍开、关对照。
- 近似，已写进注释：
  - 土星按画出来的球处理，没有建模真实扁率 0.098；
  - 忽略光行时；
  - 环的反射、透射项仍用展示太阳位置，只有影子是物理的。

## 验收

脚本 `scripts/a11/saturn-planet-shadow-on-rings.mts`，判据写在文件头。

- **参考**：Horizons 太阳矢量，以土星中心为原点，取自已入库的 `scripts/a11/horizons-saturn-ring-reference.json`（2000-01-01 至 03-01）。
- **页面**：主图集 `/?dev=1&opening=0`，聚焦土星，暂停。机位放在太阳一侧，仰角 40°，方位离日下点 135°，距离 4.5 R；1920×1200。
- **方法**：对每个像素，射线与环面求交，在交点处算参考可见比例；可见比例 < 0.5 记为预测影子。实测影子取开/关亮度比 < 0.5。
- **排除的像素**：
  - 射线打到球体的像素。原因：环在本体前方时是半透明的，亮的本体透过来会主导亮度比。
  - 离球体轮廓 2 px 以内的像素。原因：轮廓边有抗锯齿。

| | IoU | 边界距离中位数 | p90 | p99 | 最大 | 超过 1.5 px 的边界像素 | 影外开/关比 p1 / 中位 / ±1 % 内 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 之前（软边，展示太阳） | 0.959 | 3.2 px | 5.1 | 6.1 | 6.3 | 305 / 323 | 0.39 / 1.00 / 94.1 % |
| 之后（几何本影和半影） | **0.9995** | **0 px** | **0** | **1** | **1** | **0 / 327** | 0.96 / 1.00 / 95.1 % |

- 页面 `uEclSun` 与 Horizons 的太阳方向相差 0.0003″。
- 预测半影宽 69 px，按面积计。
- 影外亮度不变：中位数正好是 1。旧版 p1 为 0.39，来自影边外侧的软边带；新版 p1 为 0.96。剩下约 5 % 的像素偏离超过 1 %，原因没有查证，可能是暗环区 8 位量化的噪声。

截图都在 `docs/screenshots/m7a-ring-planet-shadow/`：

- `before-on.jpg`、`after-on.jpg`：机位规则相同，整帧；
- `before-after-crop.jpg`：左为之前，右为之后；
- `before.json`、`after.json`：数值。

两次的时刻分别是 JD 2451562.43 和 2451557.83，相差 4.6 天，因为页面时钟加载后先走一段才暂停。机位按日下方向定义，4.6 天里土星只移动约 0.15°。两次都只和各自时刻的参考比较。

**GPU 回归（A7）**：`npm run validate:visual-physics` 结果 97/97，见 `app/lib/visual-physics/validation/visual-physics-gpu.json`。

- `ring-planet-shadow-edge`：太阳仰角 23.6°，边缘半径误差 0.0055 R_S，容差 0.015。
- 新增 `ring-planet-shadow-edge-low-sun`：太阳仰角 2.5°，相当于 2024 年底接近春分点时，误差 0.0094 R_S。

## 第二个日期：2024-12-15（补做，2026-12-05）

上一轮在页面上做不了这一项，原因是没有跳转。Codex 加了开发用的起始历元 `/?epoch=<UTC>`（`initial-epoch.md`，只在 `next dev` 下生效，页面加载后停在该时刻），现在可以补做。

- **参考**：没有重新下载，直接解析已有的原始文件，生成 `scripts/a11/horizons-saturn-ring-reference-2024-12.json`，共 93 行，覆盖 2024-11-01 至 2025-02-01。原始文件的 SHA-256 与下表一致。
- **页面**：`/?dev=1&opening=0&epoch=2024-12-15T00:00:00Z`，暂停在 JD TDB 2460659.5008。机位规则、像素筛选和判据都与 2000 年那次相同。

| 项 | 数值 |
| --- | ---: |
| 页面 `uEclSun` 对 Horizons 太阳方向 | 0.017″ |
| B′（太阳在环面上的仰角）：页面 | 2.10998° |
| B′：Horizons 太阳对 IAU 2015 土星极 | 2.10998° |
| B′ 差 | −7.6e-7°（0.003″），页面环法线与 IAU 极夹角为 0 |
| IoU | **0.9993** |
| 边界距离 中位 / p90 / p99 / 最大 | **0 / 0 / 1 / 1 px**，超过 1.5 px 的 0 / 295 |
| 预测半影宽 | 55 px |
| 影外开/关比 p1 / 中位 / ±1 % 内 | 0.94 / 1.00 / 95.7 % |

- 判据“影边 < 1 px”：通过。按 2000 年那次的口径，边界距离按像素网格计，没有一个边界像素离预测边界超过 1.5 px。
- 卫星影的位置不在这一项里判：起始历元下外层卫星的相位是近似的。

截图：

- `epoch-2024-12-15-on.jpg`、`epoch-2024-12-15-off.jpg`：同一时刻、同一机位，环上行星影分别开和关；
- `epoch-2024-12-15.json`：数值。

仰角只有 2.1°，影子在环上拉得很长，越过环的外缘。

重跑：

```
RAW=output/a11-horizons/horizons-10-wrt-699-1d-2024-11-01.txt REF=scripts/a11/horizons-saturn-ring-reference-2024-12.json npx tsx scripts/a11/saturn-planet-shadow-on-rings.mts --fetch 2024-11-01 2025-02-01
SAVE_OFF=1 EPOCH=2024-12-15T00:00:00Z REF=scripts/a11/horizons-saturn-ring-reference-2024-12.json BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/saturn-planet-shadow-on-rings.mts epoch-2024-12-15
```

- 第一行不联网，用已有原始文件生成参考；
- 第二行一次约 1 分钟。

原始文件：

| 文件 | 来源 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| `horizons-10-wrt-699-1d-2024-11-01.txt` | ssd.jpl.nasa.gov/api/horizons.api，VECTORS 10 @699，黄道 J2000，TDB，1 d | 15 733 B | `6c476a88e20b2b31648975ee6b371939a036f3920aab04a7d92c06d6250e1444` |

## 测试

- `npx vitest run app/lib/eclipseShadow.test.ts app/lib/saturnRingOptics.test.ts app/lib/flight/eclipseEvents.test.ts`：22/22。
- 用 `eclipse ring` 宽匹配会选中 14 个旧版本测试文件失败。改动前的干净树上失败数相同，与本项无关。
- tsc 对本项触及的文件无报错。

## 文件

- `app/lib/eclipseShadow.ts`
- `app/lib/saturnRingMaterial.ts`
- `app/components/SaturnRingLayers.tsx`
- `app/components/SolarSystemBodies.tsx`
- `app/lib/visual-physics/visualPhysicsSuite.ts`
- `app/lib/visual-physics/validation/visual-physics-gpu.json`
- `scripts/a11/saturn-planet-shadow-on-rings.mts`（2026-12-05 加 `EPOCH`、`RAW`、`SAVE_OFF` 和 B′ 输出）
- `scripts/a11/horizons-saturn-ring-reference-2024-12.json`
- `docs/screenshots/m7a-ring-planet-shadow/*`
