# F9-c 新视野号深空回放

`loadNewHorizonsData()` 为 `/flight/deep-space?mission=new-horizons` 提供冻结数据。它和旅行者共用 `sampleDeepSpaceTable`，以 TDB 秒采样，返回 ICRF 位置 km、速度 km/s，覆盖外返回 `null`。[加载器](../../app/lib/flight/newHorizonsData.ts) · [共用采样](../../app/lib/flight/deepSpaceData.ts)

- `craft["new-horizons"].heliocentric` 有 4,790 个逐日节点，从 2006-01-20 至 2019-03-02 TDB。2006-01-19 19:00 UTC 发射是档案覆盖前的历史标记。[NASA 任务资料](https://science.nasa.gov/mission/new-horizons/)
- 全景用 `planets`，外行星与冥王星为 DE440s 系统质心；阿罗科斯以 Horizons 的小天体编号 486958 查询，矢量中心的 SPK ID 为 2486958。近景使用 flyby 的物理中心，优先用逐分钟表。
- `plutoSystem.charonRelativeToPluto` 是 CSPICE 采样的 PLU058 冥卫一相对冥王星状态。冥王星与冥卫一参考球体半径分别为 1,188.3 和 606 km。阿罗科斯保留非球形天体中心，球形高度和 B 平面字段为空。[PLU058 内核说明](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/a_old_versions/plu058.cmt)
- 最近点事件直接使用 `closestApproachTdb`，相对状态由逐分钟 Hermite 插值求解 `r·v=0`。日心速度取最近点前后各 5 日的直接 Horizons 节点。

## 飞越对照

表中差值为 Horizons 减公布值。木星中心距使用约 230 万 km 的公布精度。冥王星和冥卫一采用 PDS 所列的物理中心距和 UTC。阿罗科斯使用任务 REX 论文的中心距和时刻。[木星时刻](https://science.nasa.gov/mission/new-horizons/) · [木星中心距](https://www.nasa.gov/wp-content/uploads/2015/03/168024main_011607_jupiterpresskit.pdf#page=7) · [PDS 任务概览](https://pdssbn.astro.umd.edu/holdings/pds4-nh_documents-v4.2/mission/documents/nh_mission_overview.pdf#page=6) · [REX 论文](https://doi.org/10.3847/psj/ac5d45)

| 飞越 | 公布 UTC | Horizons 中心距 km | 公布中心距 km | Δ 距离 km | Δ 时刻 s |
| --- | --- | ---: | ---: | ---: | ---: |
| 木星 | 2007-02-28 05:43:40 | 2,304,504.762 | 约 2,300,000 | +4,504.762 | +0.303 |
| 冥王星 | 2015-07-14 11:48:28.771 | 13,676.207 | 13,674 | +2.207 | +0.163 |
| 冥卫一 | 2015-07-14 12:02:22.072 | 29,431.943 | 29,428 | +3.943 | −0.052 |
| 阿罗科斯 | 2019-01-01 05:33:23 | 3,536.924 | 3,539 | −2.076 | −0.611 |

## 冥王星系统内的相对位置

用 CSPICE 从 `plu058.bsp` 求 241 个逐小时的 `901 w.r.t. 999` 几何状态。Horizons 对同一段返回 `plu060_merged`。两版本的位置差 RMS 为 11.9215 km，最大差为 16.8750 km，速度最大差为 0.1512 m/s。页面使用 PLU058 的冥卫一位置时，这个版本差应保留在说明里。[PLU058 数据](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/a_old_versions/plu058.bsp) · [Horizons API](https://ssd.jpl.nasa.gov/api/horizons.api)

另从新视野号相对冥王星和相对冥卫一的同历元状态做差。所得冥卫一相对冥王星位置与 Horizons 的直接查询最大差为 1.643×10⁻⁹ km，与 PLU058 最大差为 16.8750 km。

## 原始文件与复跑

原始数据默认在 `D:\SolarSimData\missions\new-horizons-20261202`，可用 `SOLAR_SIM_NEW_HORIZONS_DATA_DIR` 覆盖。15 个 Horizons 文件、PLU058 和 DE440s 的查询或 URL、字节数和 SHA-256 都在夹具的 `files` 中。PLU058 为 45,627,392 字节，SHA-256 `1a00f2d4776bc6e4c74b7c95cc7804667c2728d22ed325ec4542da7ba137819e`。

[冻结夹具](../../app/lib/flight/fixtures/new-horizons-flybys.json)为 2,080,327 字节，SHA-256 `cb32337b266a9a2acaeb194405f865af8ed9e8a0d177cafd9352dc2104c14732`。本地 CSPICE 路径可用 `SOLAR_SIM_CSPICE_LIBRARY` 覆盖。

```powershell
node --import tsx scripts/flight/new-horizons-assets.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/deepSpaceData.test.ts --maxWorkers=1
```
