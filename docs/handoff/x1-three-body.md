# X1 三星积分与交接顺序

2026-11-18。按用户确认参考的分工表和 Claude 的 35854ea2 调整顺序。阶段 1 先核验标准算例，随后交 X1-v 可读取的短时假数据。真实沙漏系参数使用已批准的 X0 草案及后续两项决定。

| 阶段 | Codex | Claude | 交接验收 |
| --- | --- | --- | --- |
| 1 | 牛顿链坐标正则化，Burrau 与八字轨道 | C8、F4-e、F5-w、P3-v；C8 合并已见 7e29a238 | 对独立数值解，能量、最近交会与周期回位 |
| 2 | 只读轨道、三星光照与纬度温度接口草案，短时假数据 | /fiction/hourglass 骨架和常驻「虚构 · 反事实参数」标识，按数据设置三颗光源 | 样本和中间时刻可读取，光方向差 <0.1°，真实星历状态逐字节一致 |
| 3 | 沙漏系三星、旱海轨道、三光源和纬向气候 | 换成真实积分结果，同机位截图 | 10⁵ 年守恒、容差复跑的有限时 Lyapunov 时间、辐照与温度参考误差 |
| 4 | X2 规则型文明、光速因果与种子重放 | 波前、势力图和种子重放控件 | 信号到达时刻与光行时一致，同种子逐帧一致 |

F4-e 的事件标注采用「推导·有限日盘」。F5-w 的排队、计算、中止、失败由画面接已有 worker。P3-v 的 500、2,000 和 10,605 三档随画面测帧耗时，目录标为固定快照回放。

## 第一阶段数值验收

两组均采用归一化牛顿单位 `G = 1`。运行时使用相邻体的位置与速度差作为链坐标。LogH 把位置漂移的时间步按 `1/(T+B)` 缩放，把速度更新按 `1/U` 缩放，短边近遇时有效物理步长更小。对对称子步的增量用偶次幂外推，按误差和物理钟推进。链重排直接组合原边向量。模型是正质量点粒子，引力取平方反比；精确相撞的初态拒绝，验收的最近距离严格大于零。[Mikkola 和 Merritt 的 AR-CHAIN 论文](https://arxiv.org/abs/0709.3367)

| 算例 | X0 草案阈值与范围 | 实测 |
| --- | --- | --- |
| Burrau | 到 t = 80，相对能量误差 < 1e-10 | 两档容差的最大值 **8.015e-11** |
| Burrau 最近交会 | 容差减半，时刻变化 < 1e-6 | 质量 4 与 5 在 t ≈ 15.82992027158 交会，距离 **4.13824836e-4**。复跑时差 **1.171e-12**，与独立参考最大时差 **3.960e-12** |
| Burrau 终局 | 质量 3 离开，质量 4、5 留在束缚双星 | t = 80 时，质量 3 相对双星质心外行且比能为正，双星相对比能为负 |
| 八字轨道 | 100 周期，相对能量误差 < 1e-12，逐周期最大回位偏差 < 1e-5 | 相对能量误差最高 **3.175e-14**，最大回位偏差 **3.999e-6** |

Burrau 的初值与终局参考 Szebehely 和 Peters。八字轨道采用 X0 §4.5 记录的圆整初值与周期 T = 6.32591398。独立数值参考用物理时间的 28 阶 Cartesian Taylor 展开、IEEE binary128 内部算术。参考分别以 1e-25 和 1e-29 的末项控制复算。Burrau 的参考位移在 11 个比较时刻最大差 1.55e-12。链积分相对较细参考的最大位置差为 6.395e-5，出现在后期。能量统计覆盖所有接受步，位置误差按报告中的采样时刻解释。[Burrau 原论文](https://adsabs.harvard.edu/pdf/1967AJ.....72..876S) · [Chenciner 和 Montgomery 的八字轨道论文](https://arxiv.org/abs/math/0011268)

复跑命令 `node node_modules/tsx/dist/cli.mjs scripts/validate-x1-three-body.mts`。参考程序需要支持 binary128 的 GCC，实测 GCC 16.2.0。可用 `ORBIT_X1_GXX` 指定编译器路径。逐时刻误差、能量和角动量记录在 `x1-three-body-validation.json`。

## 第二阶段数据交接

接口为 `app/lib/fiction/sim/fictionReplayContract.ts`，当前是供双方审核的草案。固定假数据为 `app/lib/fiction/fixtures/hourglass-demo.json`，25 个位置和速度节点覆盖 0–0.75 个儒略年。轨道按解析圆周构造，纬向温度使用占位函数，`provenance.kind` 为 `fixture`。

```ts
import { loadHourglassDemo, sampleFictionReplay } from "../../lib/fiction/sim/fictionReplay";

const replay = await loadHourglassDemo();
const sample = sampleFictionReplay(replay, 0.125);
```

- `elapsedJulianYears` 从旱海纪年零年起计，物理单位为儒略年。位置和速度为重心系 AU 与 AU/儒略年，`si` 提供换算。恒星元数据存放半径、光度瓦数和色温 K。
- `sample.planetEnvironment.lights` 给每颗星的方向和旱海处法向辐照 W/m²。方向由旱海指向恒星。采样器在节点间做三次 Hermite，再用同一时刻的位置求三光源，方便直接交给画面。
- `spinAxis` 与连续 `spinAngleRad` 供姿态播放。`temperatureK` 按 `latitudeDeg` 的顺序排列。假数据的固定倾角和温度仅供界面接线。
- 标准算例可用同一个样本类型，帧 ID 为 `FICTION_BENCHMARK`，通过 `benchmarkUnitScale` 报告归一化单位的映射。无行星场景的 `planetEnvironment` 为 null。

49 个节点及区间中点的光方向对几何位置最大差 4.52e-15°，辐照与独立平方反比公式的最大相对差 6.67e-16。加载前后对 5 个真实天体和 5 个历元取 DE440/PCK 状态和朝向，2,000 字节逐字节一致。这个验证覆盖数据读取和采样。Claude 接入页面后在浏览器复验隔离与三光源角度。复跑 `scripts/generate-x1-demo.mts` 和 `scripts/validate-x1-fixture.mts`，机器可读结果为 `x1-fixture-validation.json`。

本轮定向回归 29 文件、260 项通过，严格 TypeScript、Kerr GPU 和 A7 96/96 通过。Kerr 极端配置分类一致率 99.975586%，一条光线达到现有步数上限。

## 第三阶段的决定与入口

2026-11-19，用户确认采用 55 AU 层级三星、旱海的大卫星及独立无行星近遇演示。初值、真实积分、气候模型、Lyapunov 诊断和接入函数见 [X1 沙漏系交接](x1-hourglass.md)。第四阶段顺序见 [Codex 续接入口](codex-next.md#x1-与-x2-的交接)。

生产静态资源与最新星链目录分别在部署和数据刷新时处理。
