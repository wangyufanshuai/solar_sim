# 美 7-c 木卫影子接星历（2026-12-05）

路线图：A11 / 美 7。验收条款为“影子落点与进出影时刻对星历”。这一轮把首页木星上 Io、Europa、Ganymede（以及 Callisto）的影子改为由 Codex 冻结的伽利略卫星星历驱动，取代页面 N 体积分的位置。

## 做了什么

- 新文件 `app/lib/galileanShadowSource.ts`。
  - 时间落在星历窗口（TDB 0–30 天，JD 2451545–2451575）内时，返回太阳和四颗卫星相对木星中心的位置，单位 km，坐标系为 ECLIPJ2000。
  - 采样直接用 Codex 的 `sampleGalileanShadowVector`：节点间隔 900 s，节点之间做三次 Lagrange 插值。
  - 窗外、星历未加载、或开发开关关闭时返回 null，页面照旧用 N 体位置。
- `app/lib/eclipseShadow.ts`：`updateEclipseUniforms` 增加可选参数 `overrideKm`。只有接收体、太阳和全部遮挡体都在其中时才使用，否则仍用 `posAu × AU_KM`。
- `app/components/SolarSystemBodies.tsx`：每帧取物理时钟的 TDB 秒数。
  - 只在选中木星系统天体、且时钟在窗口内时才请求星历。
  - 之后把位置传给木星和四颗卫星的食 uniform。
- 加载方式：约 507 KiB 的夹具和 Codex 的采样模块都走动态 `import()`，首屏只多出 `galileanShadowSource.ts` 这一个小文件。没有做生产构建（D 盘空间不够），首屏 JS 的增量没有实测，只能由下面的请求记录佐证：聚焦木星前没有请求，聚焦后请求 1 次。
- 开发探针：
  - `window.__atlasGalileanEphemerisV1(on?)`：开/关星历并触发加载，用于同一时刻的前后对照；
  - `__atlasShadowAxisV1` 的返回值多了 `galilean` 字段。

**近似**：只有影子用了星历，卫星本体仍画在 N 体位置上。从 J2000 开始走的时钟下，两者在影轴落点上相差 72–107 km（下表），聚焦视图里不到 0.5 px。用开发起始历元 `?epoch=` 时，外层卫星的相位本身就是近似的，本体可能离星历影子很远。代码注释里写了这一点。

## 验收

脚本：`scripts/a11/galilean-ephemeris-check.mts`，判据写在文件头。结果在 `docs/screenshots/m7c-galilean-ephemeris/galilean-ephemeris-check.json`。

### 1. 进出影时刻（页面 uniform 对 `ephemeris.events`）

- 方法：在事件前后 ±30 s 用 `?epoch=` 各打开一次页面（暂停）。读木星 uniform 中卫星的影轴到木星中心的距离 `impactKm`，对 f = impactKm − 69 911 km 做线性插值求零点。
- 这一项检查的是“uniform 等于星历”这条链路。原来 −10.5 至 −13.7 s 的误差，来自页面 N 体积分（`m7-io-shadow-position.md`）。

| 卫星 | 进影 | 出影 |
| --- | ---: | ---: |
| Io | +0.009 s | −0.009 s |
| Europa | +0.020 s | −0.020 s |
| Ganymede | +0.071 s | −0.071 s |

正负对称，来自用线性插值求一段弯曲曲线零点的误差。判据 < 1 s：**通过**。

### 2. 画出的影心对星历投影

- **页面**：默认页面，时钟从 J2000 走，与用户看到的一致。先通过搜索聚焦木星，再由 requestAnimationFrame 监视器在下一次凌影中点暂停。
- **机位**：用 `__atlasBodyViewV1` 把相机放在影点的表面法线方向，正对影子。
  - 原因：2000 年太阳偏离木星赤道约 3°，Ganymede 的影子落在约 50° 纬度。在聚焦视图里它靠近边缘，质心法会有约 3 px 的偏差。
  - 距离被聚焦相机钳住，木星盘半径为 209.4 px，约 334 km/px。
- **方法**：开食和关食各截一张图，算亮度差，取加权质心（与 `shadow-position.mts` 相同）。

| 卫星 | 暂停时刻 | uniform 落点对 Codex `shadowAxisSurfaceKm` | 之后：画出对预测 | 之前：画出对预测 | 前后影心移动 |
| --- | --- | ---: | ---: | ---: | ---: |
| Io | 9.825 d | < 0.001 km | **0.075 px** | 0.051 px | 0.41 px（107 km） |
| Europa | 10.705 d | 0.0001 km | **0.091 px** | 0.088 px | 0.30 px（72 km） |
| Ganymede | 14.264 d | 0.0002 km | **0.355 px** | 0.365 px | 0.30 px（85 km） |

判据 < 0.5 px：**通过**。

- “之前”是同一时刻、同一机位关掉星历的画面。它对自己的预测同样准，区别在于预测本身来自 N 体位置。
- 前后只差 72–107 km，不到半个像素，所以同机位截图肉眼看不出区别：`docs/screenshots/m7c-galilean-ephemeris/<卫星>-before.jpg` 和 `-after.jpg`。

## 测试

- `npx vitest run app/lib/eclipseShadow.test.ts`：12/12。新增两项：override 相对接收体生效；缺少遮挡体时退回 N 体位置。
- `npx tsc --noEmit`：55 个错误，与合入前逐条相同，新文件里没有。

## 重跑

```
SOLAR_SIM_GALILEAN_ARCHIVE_DIR=<Codex 工作区>/output/a11-horizons BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a11/galilean-ephemeris-check.mts [outDir]
```

- 全程约 10 分钟。
- 设 `REUSE_TIMING=1` 只重跑第 2 部分，约 3 分钟。

## 没做的

- 星历窗口只有 30 天，窗外仍用 N 体位置。窗口要扩展，由 Codex 决定（建议 3）。
- 卫星本体没有移到星历位置。

## 文件

- 新增：`app/lib/galileanShadowSource.ts`、`scripts/a11/galilean-ephemeris-check.mts`、`docs/screenshots/m7c-galilean-ephemeris/*`
- 修改：`app/lib/eclipseShadow.ts`、`app/lib/eclipseShadow.test.ts`、`app/components/SolarSystemBodies.tsx`、`app/components/AtlasBodyScreenProbe.tsx`
