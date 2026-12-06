# 美 11：首页月球近景换 LRO + Hapke（2026-12-06）

路线图：A11 / 美 11，CC 队列第 3 项。推进的验收：首页选中月球时，月面亮度按 Hapke 模型计算，并逐像素核对。

## 做了什么

- 新文件 `app/components/moonHapkeSurface.ts`：
  - 首页月球材质（`MeshPhysicalMaterial`）的 `onBeforeCompile` 补丁，把太阳直射漫反射换成 `E · r_Hapke(i, e, g) · detail`。
  - `E` 取 `pointLights[0].color`，即太阳光的颜色 × 强度。首页太阳光 decay 0、distance 0，所以这就是垂直入射面上的辐照度，和 three 的 Lambert 项用的是同一个 `E`。
  - Hapke 参数用 Sato et al. (2014) 1° 图，在格心之间双线性插值；±70° 以外沿用边缘行（近似，与 Orion 近景相同）。
  - `detail` = LROC 彩色图（线性）÷ 该处 1° 平均亮度（近似：假定细部反照率比值不随几何变化）。
  - 法线用 LOLA 坡度，放在局部东-北-天坐标里；坐标基由顶点着色器在视空间算好再插值（近似，两极附近“东”方向变化快）。
  - 贴图与参数和 Orion 近景（美 11-a）共用 `public/textures/moon-lro/`，没有新下载。
- `app/components/Planet.tsx`：
  - 只在 **月球、选中、真实贴图已加载、LRO 贴图已到** 时切换到 Hapke 补丁，程序缓存键加 `hapke`。
  - 月食补丁先执行，它的 `eclV` 乘在 Hapke 结果之后，所以本影、半影照样起作用。
  - Hapke 月球上关掉三个叠加层：选中填充层、深度光照层、调色层。它们是给 Lambert 表面补亮用的，叠在 Hapke 上会重复计光。
- `app/components/AtlasBodyScreenProbe.tsx`：新开发钩子 `__atlasMoonHapkeV1`，用于检查时开关细部、法线和间接光，并读太阳辐照度。
- 新检查脚本 `scripts/a11/moon-hapke-home.mts`：
  - 固定历元下按相角 60°、120° 摆相机，先隔离月球再截图。
  - 逐像素与 CPU 版 `hapkeReflectance` 对比，并计算盘积分。
- `scripts/a11/lunar-eclipse-page.mts`：等 Hapke 表面生效后再读数，保证几次读数是同一种着色。

### 顺带发现并修复

1. **选中天体的贴图自发光填充。**
   - `Planet.tsx` 每帧都把选中天体的 `emissiveIntensity` 设成 ≥ 0.105，`emissiveMap` 用表面贴图。这让月球夜面也亮着，就是改前截图里整个圆盘都亮的原因。
   - 第一次亮度检查因此偏了 39%（中位）到 143%（p95）。
   - Hapke 补丁把 `totalEmissiveRadiance` 置 0；其它选中天体不变。
2. **LOLA 法线图有网格。**
   - `scripts/flight/build-moon-lro-maps.mts` 把 5760 × 2880 的 DEM 降到 2048 × 1024 时，每格按固定的 `fx·fy = 7.91` 去除。实际落入一格的源像素是 4、6 或 9 个，高度被周期性放大或缩小，法线图上出现约 3.6 像素周期的网格。
   - 晨昏线附近光照掠射，这个网格会被放大成明显的竖纹。
   - 改成按实际计数平均，用原始下载（`D:/SolarSimData/lunar/lro-20261130`）重建。只有 `lola-normal-2k.webp` 变了：2 858 708 → 2 302 198 字节，sha256 `719a82af…`。另外两个文件逐字节相同。
   - Orion 近景也用这张图；它的验收是关掉法线后做的，数值不受影响，画面会少掉网格。

## 验收

### 亮度对 Hapke 模型（逐像素）

- 历元 2000-01-15T00:00Z，相机距离 3.2 倍显示半径，PSF 关，细部、法线、间接光全关。
- 渲染出的线性 HDR 亮度 Y 与 CPU `hapkeReflectance × Y(E)` 逐像素对比。
- 只统计 e < 78°、i < 85° 的像素。

| 相角 | 像素数 | 中位相对误差 | p95 | 最大 | 验收 |
|---|---|---|---|---|---|
| 60° | 100 780 | 0.048 % | 0.31 % | 3.3 % | < 5 %，通过 |
| 120° | 16 480 | 0.16 % | 0.59 % | 4.7 % | < 5 %，通过 |

### 盘积分

盘积分定义为 π·ΣY /（N·Y(E)），也就是该相角下的 p·Φ(α)。

| 相角 | 渲染（全开） | 渲染（全关） | CPU Hapke | 渲染全关 / CPU | Allen V 波段 p·Φ | 全开 / Allen |
|---|---|---|---|---|---|---|
| 60° | 0.04570 | 0.04550 | 0.04551 | 0.99987 | 0.02763 | 1.65 |
| 120° | 0.003004 | 0.002901 | 0.002899 | 1.0007 | 0.003208 | 0.94 |

计划表要求“盘积分亮度与美 9 相函数一致”，但 **`planetPhotometry.ts` 里没有月球条目**，美 9 从来没有给月球定过相函数，所以没有可对照的对象。这里改为两项对照：

1. 与 CPU Hapke 模型对照：误差 < 0.1%。
2. 与 Allen 的 V 波段月球相律对照：Φ = 10^(−0.4(0.026α + 4×10⁻⁹α⁴))，p = 0.122。60° 时偏亮 1.65 倍，120° 时偏暗 6%。

偏差来自与美 11-a 共用的 Sato 643 nm Hapke 参数。按 `m11a-moon-hapke.md`，这组参数的几何反照率去掉冲日增亮是 0.095，带上是 0.228，V 波段公认值 0.12 夹在中间。另外 643 nm 与 V 波段本来就不同。这组参数是 Orion 近景和首页共用的数据，我没有为了贴近 Allen 去缩放它。是否要按 V 波段重定标，留作待定。

### 月食颜色不变

`lunar-eclipse-page.mts`，2000-01-21 月全食，Hapke 月球。

| | 改前 | 改后 |
|---|---|---|
| 本影 R 中位误差 | 1.97 % | 2.00 % |
| 本影 G 中位误差 | 2.63 % | 2.67 % |
| 深本影 R 中位误差 | 2.03 % | 2.05 % |
| 本影 G/R 实测 / 预测 | — | 0.252 / 0.249 |

验收要求 ≈ 2%，通过。

### 同机位前后截图

截图在 `docs/screenshots/m11-home-moon-hapke/`：

- 白天：`compare-a60.jpg`、`compare-a120.jpg`。左边是改前（Lambert，加贴图自发光填充，夜面也亮）；右边是改后（Hapke，夜面黑，晨昏线附近能看到环形山）。
- 月食 +13 EV：`compare-eclipse-ev13.jpg`，原图在 `eclipse/`。
  - 改后月面明暗反差小于改前。这是 LROC 彩色图本身在满月几何下的反差。
  - 改前的 v49 albedo 来历不明，反差更大。

### 类型检查

`tsc` 仍为 55 个错误，新代码和改动的文件里都没有。

## 复现

```
# dev 服务器在 3002
BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome npx tsx scripts/a11/moon-hapke-home.mts after
BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=chrome EPOCH=2000-01-21T04:44:04.367Z npx tsx scripts/a11/lunar-eclipse-page.mts m11-after
```

- “改前”是把 `Planet.tsx`、`AtlasBodyScreenProbe.tsx` 临时换回上一提交后用同样命令跑的。没有 Hapke 钩子时，脚本只截图。
- 月食脚本的输出目录是 `docs/screenshots/m7b-lunar-eclipse/`，跑完后挪到本目录的 `eclipse/` 下。
- 重建法线图：`npx tsx scripts/flight/build-moon-lro-maps.mts D:/SolarSimData/lunar/lro-20261130`。

## 已知问题与后续

- 未选中的月球仍是原来的表面（有贴图自发光填充，夜面也亮）。美 9 没有月球的盘积分相函数，这次没动。
- Sato 参数相对 V 波段的定标见上文，待定。
- 选中其它天体时的贴图自发光填充同样会照亮夜面。这是 `Planet.tsx` 的既有设计（选中时补亮看清贴图），这次没改。
