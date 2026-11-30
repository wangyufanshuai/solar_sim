# S6 比邻星 1g 掉头世界线

比邻星的 Gaia 源编号为 `5853498713190525696`。Reylé 等人的表 1 公布了该 Gaia EDR3 源的视差 768.066539187357 ± 0.049872905 mas 及 Johnson V 11.13。ESA 说明 DR3 沿用 EDR3 的天体测量。直接反演视差得到 **1.30197053117 pc / 4.24645992340 光年**，不做视差零点修正。逐点误差衡量求解精度，视差测量的不确定度另计。[Reylé 等表 1](https://doi.org/10.1051/0004-6361/202140985) · [ESA DR3 说明](https://gea.esac.esa.int/archive/documentation/GDR3/index.html)

正式夹具从 Gaia 与 Hipparcos 整表读取比邻星，误差报告绑定整表 SHA-256。用 Claude 最初 HYG 临时表中的比邻星复算，距离 4.226193 光年，船钟 3.535382 儒略年、参考系 5.851206 儒略年、掉头 β 0.949312785。新旧比邻星方向相差 0.0525″，距离增加 0.006214 pc，绝对 V 增加 0.10999 等。[正式星表](s6-near-stars.md)

## 文件和数值

[世界线夹具](../../app/lib/flight/fixtures/hypothetical-1g-flip-to-proxima.json) · [逐字段误差和到达测光 JSON](s6-proxima-worldline.json) · [生成及复跑](../../scripts/validate-s6-worldline.mts)

| 验收 | 实测 |
| --- | --- |
| 样本与时钟 | 每段 4,097 点，共用第 4,096 号样本（从 0 数起）。全程 8,193 点。固有时 3.54208082809 儒略年，初始静止系坐标时 5.87255148394 儒略年。 |
| 第 4,096 号样本 | 位置 D/2，两钟都是各自的全程一半，前后两段在同一个向前速度接合。β = 0.949653277394，与闭式中点相符。 |
| 终点 | β 精确为 0，位置等于输入的 D。 |
| 逐样本最大相对误差 | 位置 1.006×10⁻¹⁵（样本 2,610），坐标时 9.481×10⁻¹⁶（4,134），β 5.059×10⁻¹⁶（766）。解析参考为 0 时检查绝对误差。 |
| 发布插值 | 坐标时三次 Hermite，中点位置最大误差 40 m，固有时最大误差 89.4 ns。误差来自 8,192 个区间的中点测量。 |

掉头后，位置取 `D − x+(τ_total − τ)`，坐标时取 `t_total − t+(τ_total − τ)`，速度仍然向前。局部加速度沿 +X，掉头后沿 −X。两段均为平直时空闭式解。

## Claude 接入

新 JSON 保持旧夹具的字段与 SI 单位。用 `validateLocalRelativisticTrajectory(data, { requireSampling: true, mode: "hypothetical-1g-flip" })` 加载。返回 `FlipRelativisticTrajectory`，两种模式都要播放的调用方可使用飞行模块的 `RelativisticTrajectory` 和 `RelativisticFlightMode`。旧模式的调用方式和共享穷尽类型照常适用。

航向从表中比邻星的 ICRS 位置计算。论文记录按切平面自行传播到 J2000 后为赤经 **217.42894222°**、赤纬 **−62.67949019°**。回放中视星体位置固定。第 4,096 号样本可以作为 HUD 的掉头分界。

比邻星 **M_V = 15.55699423**。验收到达镜头时，沿来路取距星心 **0.01 pc** 的静止对照机位。距离模数得到 **V = 0.55699423**，与按反平方通量独立计算相差约 **3.2×10⁻¹⁵ mag**。机位的 ICRS 笛卡尔坐标和通量在报告中。世界线停在星心，点源视星等在该点无有限值。画面验收由 Claude 在这个有限距离机位实测。

```powershell
node --import tsx scripts/validate-s6-worldline.mts --published-proxima
$env:SOLAR_SIM_S6_DATA_DIR = 'D:/SolarSimData/catalogs/s6'
node --import tsx scripts/validate-s6-worldline.mts
```

第一条复现公开单行参考，第二条读取已生成的全表。加 `--dry-run` 可只执行验收并打印报告。

正式源表更新后，飞行数值、页面加载与测光、光行时、Kerr 参考共 307 项定向测试通过，2 项跳过。
