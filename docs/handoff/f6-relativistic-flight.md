# F6 相对论航天物理交接

本阶段交付 GPS 钟差、Shapiro 延迟、移动光源的光行时、1g 世界线和光行差的物理内核，推进 ROADMAP F6 的参考误差验收。视觉组件、A10 相机和双钟 HUD 由 Claude 接入。2026-11-18 已按 R6 审核把 LocalRelativisticTrajectory 等类型定稿到共享 contract.ts，加载边界与迁移方法见 f6-contract-response.md；下文数值完成审计保留其 2026-11-17 的历史范围。

## 物理接口

- app/lib/flight/relativisticFlight.ts 提供 gpsClockRate、gpsGeoidClockRate、shapiroDelaySeconds、constantProperAcceleration、constantProperAccelerationFromCoordinateTime、constantProperAccelerationTrajectory 和 aberratePhotonDirection。
- app/lib/astro/lightTime.ts 的 receiveGeometricLight 使用已准备的 EphemerisEvaluator，求出接收事件对应的发光时刻、迟滞位置和单程光行时。内部固定使用 SSB 原点与 ICRF 轴，调用者须预取足够长的过去时间窗口。

所有相对论计算使用 SI 单位。receiveGeometricLight 沿用星历契约的 km、km/s 与 TDB 秒，距离除以精确的 299792.458 km/s。函数不会修改几何星历。

## GPS 参考钟与符号

gpsClockRate 使用圆轨道和静止球面参考钟，弱场关系为 dτ/dt = 1 - μ/(rc²) - v²/(2c²)。其结果是轨道钟相对参考钟的增益，正值表示轨道钟走得更快。

地球 GM 为 3.986004418e14 m³/s²、轨道半径 26,560,000 m、参考半径 6,378,137 m 时，引力项为 +45.650911 µs/day，运动学项为 -7.213600 µs/day，合计 +38.437312 µs/day。这是静止球面参考模型。

gpsGeoidClockRate 使用大地水准面的有效势 W₀/c² = L_G = 6.969290134e-10。它包含地面参考钟的旋转/势定义。半长轴 26,561,750 m 时，钟率增益为 +4.4647329950e-10，即 +38.5752930768 µs/day。预置的频率修正是相反的负号。与公开文献四舍五入值 +4.4647e-10 的差为 3.30e-15。

该定义来自 [Ashby 与 Nelson 的式 2.5](https://tf.nist.gov/general/pdf/2444.pdf)。两个接口均为 O(c^-2) 模型。GPS geoid 接口返回轨道平均项，偏心轨道的周期修正、天线/信号传播和完整导航解不在这个数值中。它给出相对于地面参考时间的钟率，不能直接当作 dτ/dTDB。

## Shapiro 与迟滞光行时

shapiroDelaySeconds 使用单个静态球对称质量的一阶后牛顿表达式：

Δt = 2μ/c³ × log[(r₁+r₂+R)/(r₁+r₂-R)]。

实现采用 log1p 保留短光路的微小信号，检查端点三角形并允许重合端点的零光程。穿过中心的退化几何被拒绝。这是 [IERS Conventions 2010 式 11.17](https://iers-conventions.obspm.fr/content/chapter11/tn36_c11.pdf) 的静态单质量近似，保留既有模型标签 schwarzschild-one-way。它不包含强场弯曲、多体运动、介质、旋转或遮挡判断。

独立 Simpson 积分的三个几何案例为：

| 几何 | Shapiro 延迟 |
| --- | --- |
| 太阳，两个端点及端点距离均为 1 AU，IAU nominal GM | 10.8224097656 µs |
| 地球，26,560 km 与 42,164 km 半径，40,000 km 光路 | 39.3830796741 ps |
| 地球，6,400 km 到 6,900 km 径向光路 | 2.2256596087 ps |

receiveGeometricLight 求解 tr-te = |x_source(te)-x_receiver(tr)|/c，接收者固定在接收事件。它只解几何迟滞，不自动叠加 Shapiro 或光行差。[NAIF 的 CN 定义](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/abcorr.html) 也不包含引力延迟，适合直接交叉验证。

24 个原版 CSPICE_N0067 CN 对照覆盖太阳、月球、火星/木星/海王星系统质心、地月互看和四个纪元。最大光行时差为 3.64 ps，迟滞位置差为 0.533 mm。绝对 TDB 纪元的 float64 舍入单独记录为 epochRoundoffSeconds，不能把皮秒级的延迟一致性解释成绝对事件时刻有皮秒精度。窗口不足、无穷值和不收敛都会报错。

## 1g 世界线与轨迹数据

世界线从局部惯性系原点静止出发，沿局部 +X 轴保持 9.80665 m/s² 的固有加速度：

t = (c/a)sinh(aτ/c)，x = (c²/a)[cosh(aτ/c)-1]，v = c tanh(aτ/c)。

实现避免短时段 cosh-1 的消减，坐标时反解保留调用者传入的坐标时间。在 float64 无法区分速度与 c 时拒绝输出。模型固定标记 hypothetical-constant-proper-acceleration，provenance 明确平直时空与不含引力。

app/lib/flight/fixtures/hypothetical-1g-to-09c.json 是可供画面读取的数据，共 4,097 个样本、约 1.3 MB，均带三维 posM/velMPerSec、properTimeS、coordinateTimeS、beta 和 gamma。末点 beta=0.9，固有时 45,006,225.3163 s、坐标时 63,119,817.7613 s。

这份数据使用局部惯性系和 SI 单位，没有绝对 UTC/TDB 锚点。它不是现有地月任务 Trajectory 的替代物，也不发布未经推进模型支持的质量、燃料、Isp 或 thrustN。

位置可按坐标时做三次 Hermite 插值，导数是 velMPerSec。固有时的 Hermite 导数是 1/gamma。逐区间中点最大位置差为 6 m，固有时差约 22.4 ns；这是采样插值误差。对短时细节需要更密数据时，由 Codex 重新采样。

独立无量纲 RK4 使用坐标时 ODE dx/dt=v、dv/dt=a/gamma³、dτ/dt=1/gamma，并用补偿累加减少舍入。32/64/128 步的位置收敛比为 15.30、15.66。20,000 步的一年/0.9c 对照位置差为 2 m、4 m，相对误差不超过 3.76e-16；固有时差不超过 3.73 ns。年尺度位置已经约 5e15 m，绝对误差须和 float64 的米级 ULP 一起解释。

另外 7 个 Python Decimal 80 位参考覆盖微秒、秒、日与年尺度，最大相对差为 1.99e-16。这验证了稳定求值，不能据此声称真实 1g 飞船已具备对应精度。

## 光行差

aberratePhotonDirection 的输入是惯性系的光子传播方向和观测者速度。输出同时含光子方向、相反的视源方向和观测频率比，避免相机用错正负号。

185 个角度/速度组合与独立极角公式对照，包含 beta=0.9，最大角度差为 6.37e-14°，低于 F6 的 0.1° 数值阈值。相机渲染和像素测量仍由 Claude 做 A10 联调，不能把数学函数结果记作新相机的像素验收。

## 复跑

在 Codex 工作树中运行：

~~~powershell
python scripts/validate-relativistic-reference.py
node node_modules/tsx/dist/cli.mjs scripts/validate-relativistic-flight.mts
node node_modules/vitest/vitest.mjs run app/lib/astro/lightTime.test.ts app/lib/flight/relativisticFlight.test.ts
~~~

第一条需要真实的 CSPICE DLL 与 de440s.bsp，可通过 CSPICE_REFERENCE_LIBRARY 和 SOLAR_SIM_EPHEMERIS_DIR 指定，默认使用 D:\SolarSimData 下的已下载数据。它不下载文件。第二条检查内核 SHA-256，重写本阶段报告，并只在所有物理检查通过后生成演示轨迹。

完整数值记录在 f6-relativistic-validation.json，冻结参考在 scripts/fixtures/relativistic-flight-reference.json。最终回归记录在 f6-regression.json。

本次定向回归覆盖 24 个测试文件、201 项测试及新增模块/验证器的严格 TypeScript。A7 96/96；既有 beta=0.9 相机测试的最大位置角误差为 0.0355883°。Kerr 常规配置一致率 100%，极端自旋保持 99.975586% 与一条既有步数耗尽光线。GPU 生成报告已恢复，摘要单独保留在本阶段回归记录中。没有进行生产构建、部署或新航天器相机的 UI 验收。

## Codex 目标完成审计

2026-11-17 对物理提交 eb4f18f7 重新核对以下要求，复跑数值验证、定向测试、严格类型检查、Kerr 与 A7。参考生成器强制 LF，7 个 Decimal 世界线与 24 个 CSPICE CN 参考重新生成后与冻结文件逐字节一致。

| 目标要求 | 当前证据 |
| --- | --- |
| GPS 钟差与公开参考 | gpsGeoidClockRate、f6-relativistic-validation.json 的 gpsGeoid 检查，参考钟和预置频率符号明确 |
| Shapiro 延迟与光行时 | 三个 Simpson 对照几何、24 个原版 CSPICE CN 迟滞位置和时间对照均通过 |
| 1g 双曲运动和独立误差 | 闭式解、坐标时 RK4 四阶收敛、7 个 80 位 Decimal 参考均通过 |
| 带固有时的数据接口 | RelativisticTrajectory 与 4,097 点 JSON，三维向量、双钟、单位、局部惯性系、模式和采样误差明确 |
| 真实效应与假想模式区分 | GPS/光行时接口独立；1g 数据固定 hypothetical 模式并注明无引力、无绝对时标锚点 |
| 协作范围和契约 | 三个 F6 提交的文件范围均在 Codex 归属内，共享 contract.ts 未修改，提案已写入交接文件 |
| 里程碑和回归 | 9ec1c0f4、95c7ebb7、eb4f18f7 已本地提交；当前 201 测试、严格类型检查、A7 96/96 及 Kerr 基线通过 |

以上覆盖当前 Codex F6 物理与数据目标。Claude 的契约审核、双钟 HUD 和新航天器相机联调仍按原分工继续，X0–X3 未提前开发。
