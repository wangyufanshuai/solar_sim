# F9-b 旅行者 1/2：数据下载、接口草案与页面计划

路线图 F9（更多真实任务），计划表“下一批分工（2026-12-02）”第 1、2 项。本文是 Claude 写给 Codex 的接口草案，加上 Claude 已下载的 Horizons 原始文件。数据通道（夹具、加载器、误差报告）归 Codex；页面 `/flight/deep-space` 归 Claude/CC，只读冻结夹具。

## 先看这一条：Horizons 的飞越段是拼接圆锥曲线

两艘旅行者的 Horizons 头部（2022-08-19 修订）都说明，轨迹由两段拼成：

| 航天器 | 拼接圆锥曲线段（任务设计，原文 “rough accuracy”） | 2022 年按跟踪数据重新拟合的段（R. Jacobson，DE440） |
| --- | --- | --- |
| 旅行者 1（−31） | 1977-09-05 至 1981-01-01，覆盖木星、土星、土卫六 | 1981-01-01 起 |
| 旅行者 2（−32） | 1977-08-20 至 1989-08-29，覆盖木星、土星、天王星、海王星 | 1989-08-29 起 |

按原文，这些圆锥曲线“大致”按卫星交会等事件拼接而成。所以 7 次飞越全部落在拼接段，验收要相应调整：

- **主验收**：飞越的最近距离和时刻，对 NASA/JPL 公布的值。
- **N 体传播对 Horizons 的位置差**：只能说明 Horizons 的拼接圆锥曲线和真实受力之间差多少，不能当作精度指标。报告和页面都要这样标注。
- 如果 Codex 找到 NAIF 公布的旅行者重建 SPK，并且它覆盖飞越段，可以改用它作参考。下载已授权，但要记录文件名、来源、大小和 SHA-256。

## 已下载的原始文件

- 目录：`D:\SolarSimData\missions\voyager-20261202`，共 16 个数据文件，2,012,259 字节。散列见同目录的 `SHA256SUMS`。
- 来源：NASA/JPL Horizons API，`https://ssd.jpl.nasa.gov/api/horizons.api`，2026-12-02 查询。
- 参数：`EPHEM_TYPE=VECTORS`、`REF_SYSTEM=ICRF`、`REF_PLANE=FRAME`、`VEC_TABLE=2`、`CSV_FORMAT=YES`、`OUT_UNITS=KM-S`，时间为 TDB。

| 文件 | COMMAND / CENTER | 时间段与步长 | 行数 | 字节 | SHA-256 |
| --- | --- | --- | ---: | ---: | --- |
| `horizons-v1-31-sun-daily.txt` | −31 / 500@10 | 1977-09-06 至 1981-01-11，1 d | 1,224 | 246,210 | `80f32446…d5bb44` |
| `horizons-v2-32-sun-daily.txt` | −32 / 500@10 | 1977-08-21 至 1989-10-24，1 d | 4,448 | 875,076 | `722727a2…12a75b` |
| `horizons-v1-31-jupiter-hourly.txt` | −31 / 500@599 | 1979-02-28 至 03-10，1 h | 241 | 54,512 | `de00cadf…58f0c3` |
| `horizons-v1-31-saturn-hourly.txt` | −31 / 500@699 | 1980-11-07 至 11-17，1 h | 241 | 54,506 | `d5910141…42bde9` |
| `horizons-v1-31-titan-hourly.txt` | −31 / 500@606 | 1980-11-11 至 11-13，1 h | 49 | 17,066 | `aafaa65d…bdae57` |
| `horizons-v2-32-jupiter-hourly.txt` | −32 / 500@599 | 1979-07-04 至 07-14，1 h | 241 | 54,698 | `189e870f…f385d5` |
| `horizons-v2-32-saturn-hourly.txt` | −32 / 500@699 | 1981-08-21 至 08-31，1 h | 241 | 54,692 | `fc526e0c…12cb7e` |
| `horizons-v2-32-uranus-hourly.txt` | −32 / 500@799 | 1986-01-19 至 01-29，1 h | 241 | 54,698 | `2beacae0…afd000` |
| `horizons-v2-32-neptune-hourly.txt` | −32 / 500@899 | 1989-08-20 至 08-30，1 h | 241 | 54,698 | `721b968e…b74c28` |
| `horizons-v1-31-jupiter-minute.txt` 等 7 个 | 同上各中心 | 最近点前后 ±3 h，1 min | 各 361 | 见 `SHA256SUMS` | 见 `SHA256SUMS` |

行星中心文件的行星端来源，按 Horizons 头部记载：木星 `jup365_merged`，土星和土卫六 `sat441l`，天王星 `ura184_merged`，海王星 `nep098_merged`。

### 初查：逐分钟文件里的最小距离（TDB，取整到分钟）

这只是对原始文件的读数，不是验收。正式的最近点要由 Codex 插值求出，再与公布值对照。

| 飞越 | 最小距离（行星中心） | 时刻（TDB） |
| --- | ---: | --- |
| 旅行者 1 木星 | 348,436 km | 1979-03-05 12:05 |
| 旅行者 1 土卫六 | 6,591 km | 1980-11-12 05:41 |
| 旅行者 1 土星 | 184,031 km | 1980-11-12 23:46 |
| 旅行者 2 木星 | 721,375 km | 1979-07-09 22:30 |
| 旅行者 2 土星 | 160,691 km | 1981-08-26 03:25 |
| 旅行者 2 天王星 | 107,154 km | 1986-01-24 18:00 |
| 旅行者 2 海王星 | 29,241 km | 1989-08-25 03:57 |

逐小时文件不足以确定土卫六的最近点：逐小时读数是 20,506 km，逐分钟才降到 6,591 km。

## 接口草案（请 Codex 定稿）

建议由 `app/lib/flight/voyagerData.ts` 导出 `loadVoyagerData()`，惰性导入冻结夹具，写法与 `loadJwstHaloData()` 相同。字段名可以由 Codex 调整，页面跟着改。

```ts
type CartesianNode = readonly [xKm, yKm, zKm, vxKmPerSec, vyKmPerSec, vzKmPerSec];
interface NodeTable { startTdb: TdbTime; stepS: number; nodes: readonly CartesianNode[] }

interface VoyagerData {
  schema: "voyager-flybys";
  source: "NASA/JPL Horizons";
  timeSystem: "TDB"; frame: "ICRF"; center: "sun";
  files: readonly { name: string; query: string; bytes: number; sha256: string }[];
  approximation: { trajectory: string; limitations: readonly string[] };  // 写明拼接圆锥曲线段的起止
  /** 页面画黄道面视图用：ICRF → 黄道的旋转矩阵和所用黄赤交角 */
  eclipticFromIcrf: readonly [Vec3, Vec3, Vec3];
  planets: Record<"earth" | "jupiter" | "saturn" | "uranus" | "neptune", {
    naifId: number; radiusKm: number;      // IAU 平均赤道半径，近景球体用
    heliocentric: NodeTable;                // DE440s，覆盖 1977-08-20 至 1989-10-24，步长由 Codex 定（建议 ≤ 5 d，配插值误差）
  }>;
  craft: Record<"voyager-1" | "voyager-2", {
    horizonsId: -31 | -32;
    launchTdb: TdbTime;
    patchedConicEndTdb: TdbTime;            // 拼接段结束
    heliocentric: NodeTable;                // 逐日
    flybys: readonly Flyby[];
  }>;
  events: readonly { id: string; craft: string; tdb: TdbTime; kind: "launch" | "closest-approach" | "segment-change"; label: string }[];
}

interface Flyby {
  id: string;                               // 如 "v2-neptune"
  body: string; bodyNaifId: number; bodyRadiusKm: number;
  closestApproachTdb: TdbTime;              // 由逐分钟表插值求得
  closestApproachKm: number; altitudeKm: number; relativeSpeedKmPerSec: number;
  published: { utc: string; distanceKm: number; source: string };   // NASA/JPL 公开值和链接
  differenceFromPublished: { timeS: number; distanceKm: number };
  bPlane: { bTKm: number; bRKm: number; thetaDeg: number };
  heliocentricSpeedKmPerSec: { before: number; after: number; atDays: number };  // 引力辅助前后的日心速度
  bodyCentered: { hourly: NodeTable; minute: NodeTable };           // 行星中心 ICRF，±5 d / ±3 h
  nBodyCheck: {                             // 从 −30 d 的 Horizons 状态起，DE440 行星 N 体传播到 +30 d
    startTdb: TdbTime; stepS: number; positionDifferenceKm: readonly number[];
    maxKm: number; atClosestApproachKm: number;
    note: "Horizons 在此段是拼接圆锥曲线；差值衡量拼接近似，不是精度";
  };
}
```

页面会用到的派生量都由 Codex 算好：最近点、B 平面、速度变化、N 体差。页面只做插值和投影。

## 页面计划（Claude/CC，等夹具冻结后接线）

- **路由**：`/flight/deep-space?mission=voyager-1|voyager-2`，以后加 `new-horizons`。JWST 仍用 `/flight/jwst`。
- **全景**：黄道面日心视图，行星和轨道按 `planets` 节点画。航天器轨迹在时钟之前画亮、之后画暗；另画一条细线标出拼接段的结束点。
- **近景**：时钟进入飞越前后 ±5 d 时，插图换成以行星为中心的视图。行星按 IAU 半径画成球体，加双曲线段、最近点标记，以及最近距离和高度读数。土卫六在土星近景中单独标出。
- **面板**：
  - 事件表可点击跳转；
  - HUD 显示日心速度和距太阳距离；
  - 飞越卡片显示公布值、模型值和差值；
  - 页面上常驻注明“飞越段为 Horizons 拼接圆锥曲线”。
- **验收**：
  - 同机位前后截图；
  - 行星和航天器标记反投影 < 0.5 px；
  - 事件跳转后的时刻与夹具逐值一致；
  - 390 px 视口无横向溢出；
  - 每项检查 < 5 分钟。

## Codex 交付

`loadVoyagerData()` 读取冻结的 [VoyagerData](../../app/lib/flight/voyagerData.ts)。`sampleDeepSpaceTable(table, tdb)` 返回位置和速度，覆盖外返回 `null`。[采样与字段定义](../../app/lib/flight/deepSpaceData.ts)

- 全景使用 `craft[id].heliocentric` 的逐日节点和 `eclipticFromIcrf` 矩阵。两条巡航弧分别为 1,224 和 4,448 个节点。发射时刻在档案覆盖前，作为历史事件展示。V2 的跟踪拟合切换点取 NAIF 给出的 1989-08-29 08:00 TDB。
- `planets` 中地球是物理中心 399，四颗外行星是 DE440s 系统质心 5–8。地球步长 1 日，其他 5 日。每段取三个间点与内核直接计算比较，地球最大差 0.1005 km，四个外行星质心最大差 0.0103 km。
- 近景使用 `flyby.bodyCentered.minute`，超出逐分钟窗口时使用 `hourly`。两表均使用天体物理中心和 ICRF 轴。土卫六已有与土星对齐的 241 个逐小时节点。`titanInSaturnFrame` 由同历元的两组航天器相对状态相减得到，可供土星近景绘制。
- `events` 中最近点时刻与 `closestApproachTdb` 逐值相同。`closestApproachState` 是该历元的局部状态，七次均由逐分钟 Hermite 插值的 `r·v=0` 求得。B 平面取最近点前 60 s 的入站瞬时二体轨道，T 轴为入射方向 × 黄道北极，R 轴为入射方向 × T 轴，GM 取 `gm_de440.tpc` 的物理天体值。高度以各球体参考半径求差。
- `heliocentricSpeedKmPerSec` 取最近点前后各 5 日的 Horizons 日心状态。V1 的土卫六和土星飞越落在彼此的速度对照窗口内。

## 最近点与公布值

中心距取 NSSDCA 表中的行星半径倍数，乘以该表自己的半径。土卫六的公布时刻精度为分钟，公布距离取 PDS。差值为 Horizons 结果减公布值，先把公布 UTC 转成 TDB。[NASA 行星飞越表](https://nssdc.gsfc.nasa.gov/planetary/voyager-periapse.html) · [NASA 土卫六时刻](https://www.nasa.gov/wp-content/uploads/static/history/monograph24.pdf#page=134) · [PDS 土卫六中心距](https://pdsatmospheres.nmsu.edu/data_and_services/atmospheres_data/saturnvoyager/titan_voyager.html)

| 飞越 | Horizons 中心距 km | 公布中心距 km | Δ 距离 km | Δ 时刻 s |
| --- | ---: | ---: | ---: | ---: |
| V1 木星 | 348,435.270 | 349,136.220 | −700.950 | −50.606 |
| V1 土卫六 | 6,586.920 | 6,490 | +96.920 | −37.606 |
| V1 土星 | 184,030.012 | 186,419.700 | −2,389.688 | −52.419 |
| V2 木星 | 721,375.463 | 721,833.780 | −458.317 | −49.693 |
| V2 土星 | 160,691.258 | 161,081.100 | −389.842 | −52.412 |
| V2 天王星 | 107,154.189 | 107,092.210 | +61.979 | −55.651 |
| V2 海王星 | 29,236.031 | 29,216.800 | +19.231 | −55.918 |

PDS 另给 V1 木星 348,890 km 和 12:04:36 UTC，V1 土星给 184,300 km。这两处 Horizons 对 PDS 的距离差分别为 −454.730 和 −269.988 km。NSSDCA 的六次行星时差接近相应年代的 TDB−UTC 量级，保留原表声明的 UTC 口径和差值。[PDS 任务档案](https://pds-rings.seti.org/voyager/mission/) · [NAIF 航天器 SPK 覆盖](https://naif.jpl.nasa.gov/pub/naif/VOYAGER/kernels/spk/aa_summaries.txt)

### SAT337 重建复核

CSPICE 对匹配的 SAT337 航天器及卫星核求独立最近点。下表使用相同的 TDB 和同一物理中心，差值仍为 Horizons 减参考。该重建利用了飞越跟踪资料。[JPL 重建说明](https://naif.jpl.nasa.gov/pub/naif/VOYAGER/kernels/spk/readme.vgr1.sat337.txt)

| 飞越 | SAT337 中心距 km | Δ 距离 km | Δ 时刻 s |
| --- | ---: | ---: | ---: |
| V1 土卫六 | 6,498.208 | +88.712 | −0.098 |
| V1 土星 | 184,140.665 | −110.653 | −5.144 |
| V2 土星 | 161,126.314 | −435.056 | −0.172 |

| NAIF 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| [`vgr1_sat337.bsp`](https://naif.jpl.nasa.gov/pub/naif/VOYAGER/kernels/spk/vgr1_sat337.bsp) | 749,568 | `f451f9f095bc4ad175cde701367cbf1ccc061dd706ad0008cda75fd939d94efa` |
| [`vgr2_sat337.bsp`](https://naif.jpl.nasa.gov/pub/naif/VOYAGER/kernels/spk/vgr2_sat337.bsp) | 494,592 | `1d15debf7bdc6c6ba4c0462b5f4f6af85ddf9948735f434792a1c41418bb39a8` |
| [`sat337.bsp`](https://naif.jpl.nasa.gov/pub/naif/VOYAGER/kernels/spk/sat337.bsp) | 2,456,576 | `5f145798110d6e070c72876cd0673ec07b02b94f36d835f1996474441681847d` |

放在旅行者原档案的 `naif` 子目录。最近点复算用 [CSPICE 采样脚本](../../scripts/flight/sample-deep-space-spk.py)，时间括号为各最近点前后 3 小时。

## N 体位置差与复跑

从最近点前 30 日的 Horizons 日心原状态出发，传播到后 30 日。比较用 `TLIST` 直接向 Horizons 取 61 个逐日同历元状态，夹具中的第 30 号节点就是最近点。DOP853 使用太阳及九个 DE440s 系统点质量，含日心非惯性间接项。该算例省去机动、形状引力、光压和各系统内部的卫星扰动。飞越段的 Horizons 档案是拼接圆锥曲线，位置差反映这些模型和档案的差异。

| 飞越 | 最近点历元的日心位置差 km | 窗口最大差 km |
| --- | ---: | ---: |
| V1 木星 | 535.187 | 32,426.581 |
| V1 土卫六 | 185.507 | 1,374,362.271 |
| V1 土星 | 9,628.268 | 1,409,183.747 |
| V2 木星 | 1,201.381 | 179,605.131 |
| V2 土星 | 1,172.874 | 113,666.264 |
| V2 天王星 | 1,302.770 | 633,187.808 |
| V2 海王星 | 13,272.850 | 8,491,428.182 |

[冻结夹具](../../app/lib/flight/fixtures/voyager-flybys.json)为 2,123,813 字节，SHA-256 `210a9e6ea4604ba1a60f8e4cef72bb5539547fdef6a4433b94b4ffab483bb334`。其 `files` 记录 16 个已有 Horizons 文件、7 个同历元比较文件、土卫六扩展逐时文件和 `de440s.bsp` 的查询、字节数和散列。重跑可设 `SOLAR_SIM_VOYAGER_DATA_DIR` 和 `SOLAR_SIM_EPHEMERIS_DIR`，默认读取 D 盘原档。

```powershell
node --import tsx scripts/flight/voyager-assets.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/deepSpaceData.test.ts --maxWorkers=1
```
