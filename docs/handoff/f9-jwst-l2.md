# F9 JWST 日地 L2 晕轨道

页面从 [jwstHaloData.ts](../../app/lib/flight/jwstHaloData.ts) 调用 `loadJwstHaloData()`。冻结夹具 `app/lib/flight/fixtures/jwst-l2-reference.json` 为 872,664 字节，gzip 后约 405 KiB。真实轨道采用 NASA/JPL Horizons 历史重建星历的逐日点。

## 页面字段

| 字段 | 坐标、单位和读法 |
|---|---|
| `model.nodes` | 2,048 个等时节点，覆盖 `[0, periodS)`。每行前三项为位置 km，后三项为速度 km/s。循环展示可用 `sampleJwstHaloModel(model, elapsedS)`。 |
| `model.l2PositionKm` | 同坐标的 L2 标记，x 约 1,507,683.311 km。周期读 `model.periodS`，雅可比常数读 `model.jacobiConstant`。 |
| `comparison.nodes[i]` | 前三项为定相后的模型位置，随后三项为 Horizons 位置，最后一项为两者三维距离，单位 km。轨道与误差图使用同一行的历元。 |
| `reference.startTdb`、`stepS` | 第 i 行为 `startTdb.secondsSinceJ2000 + i * stepS`。步长 86,400 s TDB。 |
| `reference.jwstNodes`、`embNodes` | 同历元的日心 ICRF 位置与速度。旋转图从 `comparison.nodes` 取值。 |

旋转轴原点为地月质心 EMB。x 轴由太阳指向 EMB 并向 L2 延伸，z 轴沿瞬时 EMB 日心轨道角动量，y 轴补成右手系。模型长度固定为 1 au。页面区分“圆型 CR3BP 近似”和“NASA/JPL Horizons（重建星历）”，误差轴为“模型与 Horizons 的位置差（km）”。

## 模型与验收

用 DE440 的太阳、地月系统 GM。在轨道北侧 y = 0 交叉固定 z = 360,000 km，按半周期的 y = vx = vz = 0 做差分修正，用 DOP853 传播。模型将地球与月球合为一个质量点，假设日地轨道为圆，忽略太阳辐射压和轨道维持机动。

| 验收量 | 实测 |
|---|---:|
| 质量参数 μ | 3.0404234047636514×10⁻⁶ |
| 周期 | 179.769557813 天 |
| 雅可比常数 / 最大绝对漂移 | 3.00076763129945 / 8.88×10⁻¹⁶ |
| L2 轴向加速度残差（无量纲） | 4.51×10⁻¹⁷ |
| 半周期对称残差范数（无量纲） | 1.60×10⁻¹⁴ |
| 整周期位置 / 速度闭合差 | 0.0459 m / 2.45×10⁻⁸ m/s |
| 2,048 节点 Hermite 最大位置 / 速度差（每段三点对半步长传播） | 0.0631 m / 9.08×10⁻⁶ m/s |
| SciPy 独立 CR3BP 逐节点最大位置差 | 0.0441 m（节点 2047） |
| SciPy 独立求根的周期差 | 0.107 µs |
| 独立基底投影的最大位置差 | 5.70×10⁻¹⁰ km |

在 2022-02-01 至 2023-02-01 的前 366 个逐日点只拟合相位。北侧交叉相位距首历元 66.429295 TDB 日。拟合段 RMS 73,591.15 km，余下 1,383 点 RMS 72,146.64 km。全覆盖共 1,749 点，RMS 72,451.30 km，最大差 283,611.20 km，出现在首日 2022-02-01 TDB。表内积分误差和位置差分别对应数值精度与模型近似。

## 源文件与复算

档案默认目录为 `D:\SolarSimData\missions\jwst-20261201`，也可设置 `SOLAR_SIM_JWST_DATA_DIR`。两份文件是 2026-12-01 的 Horizons 文本响应，几何状态采用 TDB、日心 ICRF、KM-S。源头说明这段 JWST 覆盖在 FDF 跟踪重建段内。查询可由 [生成脚本](../../scripts/flight/jwst-l2-assets.mts) 的 `horizonsQuery` 函数复现。档案散列固定当时的输出。

| 档案 | 来源 | 字节数 | SHA-256 |
|---|---|---:|---|
| `horizons-jwst-170-vectors.txt` | 目标 −170，`JWST_merged` | 348,775 | `8d0433695e6f40386d4515fab489baa2a6b00c84cd6f1de2a0464ee9e818b07a` |
| `horizons-emb-3-vectors.txt` | 目标 3，DE441 | 346,287 | `45fe742c03a4b4e71b2b2b35d7ac04d1ce5df322bf4191ea29aaac83815284f9` |

[Horizons API](https://ssd.jpl.nasa.gov/api/horizons.api) · [DE440 GM](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/gm_de440.tpc)

冻结夹具 SHA-256 为 `a12d7f740ead88d7a18e9753b484db520cf0e0c77fc97e435262b74316bbd0ea`。

```powershell
node --import tsx scripts/flight/jwst-l2-assets.mts --check
node --import tsx scripts/validate-jwst-l2.mts
node --import tsx scripts/validate-cr3bp.mts
node node_modules/vitest/vitest.mjs run app/lib/flight --maxWorkers=1
```

独立验证使用 SciPy 1.17.1。F7-c 的夹具与参考报告通过原有逐字节复算，flight 定向测试 272 项通过。

## 页面接线与验收

CC 在 `/flight/jwst` 接入冻结的逐日对照，支持 XY／XZ 同尺度投影、键盘逐日定位、参考线显隐和三维位置差曲线。Next 服务端只把对照行与显示所需的模型、时间元数据传给客户端。

Edge 的 1440×1000 和 390×844 两个视口均返回 200，页面及控制台错误、横向溢出均为 0。每个视口对两个投影检查三条折线的全部 1,749 个点。24 个选点操作的 TDB、显示残差均与夹具相等，48 个模型／参考标记的最大反投影差为 0.000037 CSS px。

同机位截图取 2023-02-01 TDB。左侧显示参考线，右侧隐藏参考线，两个当前日期标记均保留。[桌面 XY](../screenshots/f9-jwst/desktop-xy-before-after.jpg) · [手机 XZ](../screenshots/f9-jwst/phone-xz-before-after.jpg) · [浏览器回执](../screenshots/f9-jwst/check.json)

```powershell
$env:PW_CHANNEL = 'msedge'
node --import tsx scripts/flight/jwst-halo-check.mts .tmp/jwst-halo-check http://127.0.0.1:3001
```
