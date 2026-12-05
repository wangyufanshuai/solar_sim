# 美 7 / A11 木卫影子星历

2026-12-04 Claude 交接的第 4 项。向画面交付木星和四颗伽利略卫星的几何阴影状态及事件时刻。

## 接入

从 `app/lib/astro/galileanShadowEphemeris.ts` 调用 `await loadGalileanShadowEphemeris()` 延迟加载约 507 KiB 的冻结夹具。`sampleGalileanShadows(ephemeris, tdb)` 给出该时刻木星中心到太阳、四颗卫星的 ECLIPJ2000 向量，单位 km，以及各卫星影轴在木星球面上的首个交点。画面可以把向量交给已有有限日盘遮挡计算，也可将交点直接映射到球面。影轴未与球面相交时 `shadowAxisSurfaceKm` 为 `null`。回放时间轴直接使用 `ephemeris.events`，其中 `tdbSecondsSinceJ2000` 是数值秒。

覆盖 JD TDB 2451545.0–2451575.0，含两端。时刻出窗时采样返回 `null`，调用方可以继续采用原有模拟位置。事件中 `shadow-*` 表示日心到卫星中心的射线穿越木星球面边缘。`umbra-*`、`penumbra-*` 表示卫星中心在木星背日侧进出有限日盘影锥。当前交付的是物理数据接口，首页画面接入由 Claude 完成。

## 对照结果

| 卫星 | 盘面影轴触边 | 本影触边 | 半影触边 | 最大时差 | 影轴落点最大差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Io | 34 | 34 | 34 | 0.3 ms | 34.80 m |
| Europa | 17 | 16 | 16 | 0.1 ms | 4.15 m |
| Ganymede | 8 | 8 | 8 | 0.1 ms | 1.64 m |
| Callisto | 0 | 0 | 0 | — | — |

四颗卫星在 5,760 个留出的 5 分钟节点上核对位置，最大误差 33.40 m，盘面影轴有无的判定全部一致。Europa 有一段凌影跨过窗口边界，因此盘面触边数为奇数。Callisto 在这 30 天内没有上述三类触边。时间误差针对从 Horizons 源向量独立求根的同口径几何时刻。算法采用平均半径 69,911 km 的球形木星，使用同一 TDB 历元的几何位置。地球观察者光行时、观测地点及木星扁率需要另算。

从已归档的 Horizons `jup365_merged` 太阳中心向量相减得到卫星相对木星的位置。太阳方向用 DE440s 的木星系统质心和四颗卫星的质量分数还原木星中心，省略小卫星对质心的贡献。本表相对密集 Horizons 太阳向量最大差约 54.8 m。产品以 15 分钟存位置，三次 Lagrange 插值。参照使用完整的 5 分钟向量，以及独立的叉积射线和双球公切线影锥公式。逐事件、原始文件字节数和 SHA-256 见报告。[机器报告](m7-galilean-shadow-ephemeris-validation.json) · [旧积分事件对照](m7-galilean-eclipses.md)

```powershell
node --import tsx scripts/a11/generate-galilean-shadow-ephemeris.mts --check
node --import tsx --test scripts/a11/galilean-eclipse-timing.test.mts
```

生成器读取已归档的 `output/a11-horizons/`，可通过 `SOLAR_SIM_GALILEAN_ARCHIVE_DIR` 指定另一处归档目录。DE440s 路径沿用 `SOLAR_SIM_EPHEMERIS_DIR` 或 `SOLAR_SIM_EPHEMERIS_FILE`。公开源查询及既有归档说明见原有回执。[JPL Horizons API](https://ssd.jpl.nasa.gov/api/horizons.api)
