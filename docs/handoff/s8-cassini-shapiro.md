# S8 ② 卡西尼号 2002 年合日 Shapiro 延迟

正式曲线采用卡西尼重建轨迹和地心台站近似，给出合日前后约 30 天的双程 Shapiro 延迟和频移。

## 外部输入

正式数据目录为 `D:/SolarSimData/missions/cassini/`。星历使用任务结束后归档的重建解。PDS 标签列出 2001-03-07 至 2004-07-17 的覆盖，离线脚本还会检查 SPK 内目标 −82 的实际覆盖及光行时留量。[PDS 档案](https://pds.nasa.gov/ds-view/pds/viewProfile.jsp?dsid=CO-S%2FJ%2FE%2FV-SPICE-6-V1.0) · [CSPICE 覆盖检查定义](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/cspice/spkcov_c.html)

| 文件 | 字节数 | 来源 |
| --- | ---: | --- |
| `041014R_SCPSE_01066_04199.bsp` | 38,464,512 | [NASA NAIF PDS 重建 SPK](https://naif.jpl.nasa.gov/pub/naif/pds/data/co-s_j_e_v-spice-6-v1.0/cosp_1000/data/spk/041014R_SCPSE_01066_04199.bsp) |
| `041014R_SCPSE_01066_04199.lbl` | 1,617 | [对应标签](https://naif.jpl.nasa.gov/pub/naif/pds/data/co-s_j_e_v-spice-6-v1.0/cosp_1000/data/spk/041014R_SCPSE_01066_04199.lbl) |
| `cassini-2002-horizons.txt` | 1,722,457 | [JPL Horizons API](https://ssd.jpl.nasa.gov/api/horizons.api) |

Horizons 申请的是 `COMMAND=-82`、`CENTER=500@0`、`EPHEM_TYPE=VECTORS`、`REF_PLANE=FRAME`、`REF_SYSTEM=ICRF`、`TIME_TYPE=TDB`、`VEC_CORR=NONE`、`VEC_TABLE=2`、`OUT_UNITS=KM-S`、`CSV_FORMAT=YES`、`format=text`。时间从 2002-05-22 00:00 到 2002-07-22 00:00 TDB，步长 10 分钟。该档案用来交叉核查卡西尼状态。独立几何光行时基准来自本机 CSPICE `CN`。[Horizons 参数说明](https://ssd-api.jpl.nasa.gov/doc/horizons.html)

本次下载和生成文件的 SHA-256 如下。SPK 为 `2447d3ae4fb4ae19ef169b86a8515b84ce3aedf12abcb6c29c3a41a93cdf071d`，标签为 `1423a9dfe67042cca5d1cc1b9b327c446ac9968086c786faf89323d28f9b8afc`，Horizons 状态表为 `43de496e1f854e8f98513fa78bac355807d01c632116374b69d28a0b34c4a241`。CSPICE 状态归档为 `8f8e9242ac48a522c606585b5ae1e3acdcb953374fa864288d488bdd83978492`，使用的 `de440s.bsp` 为 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。

## 计算接口

[Cassini Shapiro 模块](../../app/lib/flight/cassiniShapiro.ts) 接收从 J2000 算起的 TDB 秒数和太阳系质心 ICRF 米制位置。每个地心接收时刻用项目的几何光行时求解器先反解下行，再以同一瞬时转发事件反解上行。报告给出两段和双程的最大几何光行时误差，并另记时间戳舍入。

太阳一阶项复用 `shapiroDelaySeconds`。γ = 1 是广义相对论值，γ = 0 为其一半。每段对各自的迟滞端点计算延迟，太阳固定在该段的中点时刻。碰撞参数 (b) 取两段直线到日心最短距离的较小值，以太阳半径为单位。离日角取下行在地心接收时的太阳与卡西尼方向夹角。以 (b) 最小的地心接收时刻定义曲线的第零天，延迟峰值的时刻独立求出。

相对频移 (y = d(Δt)/dt) 沿用论文的导数约定。每个绘图节点包括首尾都用 ±30 秒中心差分，参考检查将半步长减为 15 秒。独立复核计算每段的直线积分，使用 `u = u_max sin(θ)` 换元和复合 Simpson 积分。[Bertotti、Iess 与 Tortora 2003](https://doi.org/10.1038/nature01997)

模型采用地心台站近似和真空中的球对称太阳单极。未计入地面站自转与站心偏移、转发器延迟、木星和土星引力延迟、太阳 (J_2)、二阶后牛顿项和日冕等离子体色散。论文用多频链路估计并消去色散项。[原始论文](https://doi.org/10.1038/nature01997)

## 生成与页面接入

```powershell
$env:SOLAR_SIM_CASSINI_DIR = 'D:/SolarSimData/missions/cassini'
python scripts/generate-cassini-shapiro.py
node --import tsx scripts/validate-cassini-shapiro.mts --write
node --import tsx scripts/validate-cassini-shapiro.mts --check
```

Python 用现有的 CSPICE、DE440s 及外部 SPK 生成本机状态档案，每 600 秒采样并在首尾各扩展 6 小时。TypeScript 在约 60 天的窗口逐节点比较 `CN` 上行、下行和双程，验证相对积分误差与 γ 的 2:1 比例。若输入轨迹需要更密的插值节点，可用 Python 的 `--state-step` 重采样。误差阈值仍为 1 ns。

正式曲线类型为 `CassiniShapiroCurve`。绘图节点在 6 月 6 日至 7 月 7 日的 TDB 日历范围内每 10 分钟取一点，其余每小时取一点，另含精化后的合日零点。行值包括距合日天数、双程几何光行时（秒）、两档 γ 的延迟（微秒）和相对频移、碰撞参数及离日角。延迟与频移分别作图，`conjunction` 用于标注时刻和最小碰撞参数。[正式曲线 JSON](../../app/lib/flight/fixtures/cassini-shapiro-2002.json)

## 正式验收

| 测量 | 结果 |
| --- | --- |
| CSPICE N0067 `CN`，8,785 个接收时刻 | 上行、下行、双程最大几何光行时差分别为 0.12824、0.13006、0.25830 ns，均小于 1 ns |
| 绝对 TDB 时间戳浮点舍入 | 最大 7.45058 ns，光行时用单独的时长值 |
| 独立直线路径积分，206 条链路 | 最大相对误差 3.76066×10⁻¹²，Simpson 分段加倍的最大相对变化 3.18582×10⁻¹⁴ |
| γ 缩放与频移差分 | γ = 0 的双程延迟逐点等于 γ = 1 的一半。中心差分半步长由 30 s 改为 15 s 时，频移在审计点最大变化 4.49989×10⁻¹⁷ |
| 轨迹数据交叉核查，8,785 个时刻 | Horizons 与 PDS 重建 SPK 最大位置差 340.173 km、最大速度差 4.52620×10⁻⁵ km/s。CSPICE 的光行时对照使用同一份 SPK |
| 交付曲线 | 5,306 点，577,322 字节。从重建 SPK 复算的状态档案散列一致，`--check` 复现曲线和误差报告 |

最小碰撞参数为 1.6666367 R☉，地心接收时刻为 2002-06-21 15:29:11.792 TDB，离日角 0.4446131°。γ = 1 的双程延迟峰值为 258.4494 μs，γ = 0 为 129.2247 μs。十分钟节点上，合日前的频移极值为 +4.23035×10⁻¹⁰，合日后为 −4.22830×10⁻¹⁰。各项最大误差的位置和时刻见 [误差报告](s8-cassini-shapiro-report.json)。

论文的观测期为 2002-06-06 至 2002-07-07，报告的最小碰撞参数约为 1.6 R☉，频移绝对峰值约为 6×10⁻¹⁰。本计算复现图 2 的正负双峰形状，频移峰值为论文所报的约 70.5%。对照的范围为地心太阳单极模型与论文的地面站双程实验。各近似对峰值差异的贡献尚未分解。[论文式 2、图 1 和图 2](https://doi.org/10.1038/nature01997)
