# Voyager 飞越事件独立诊断

本项对冻结的 Voyager 数据通道做独立事件复算。输入为仓库中的 NASA/JPL Horizons 派生夹具，时间尺度为 TDB，坐标为 ICRF。每个飞越使用行星中心逐分钟表，通过三次 Hermite 插值重新求解 `r·v = 0` 的最近点。

## 诊断项目

- 最近点历元与夹具的 `closestApproachTdb` 对照。
- 最近点距离与夹具的 `closestApproachKm` 对照。
- 最近点径向速度残差。
- 相对速度与夹具的 `relativeSpeedKmPerSec` 对照。
- B 平面 `thetaDeg` 与 `atan2(BR, BT)` 对照。
- 61 个 N 体比较节点的数量、最大位置差和最近点索引。

## 结果

| 指标 | 最大绝对差 |
| --- | ---: |
| 最近点时刻 | 3.5763×10⁻⁷ s |
| 最近点距离 | 1.4552×10⁻⁸ m |
| 径向速度残差 | 2.6865×10⁻⁹ km/s |
| B 平面角度 | 0° |

7 次飞越全部通过。N 体差值沿用数据通道的物理解释。Horizons 飞越段是拼接圆锥曲线，因此这些差值衡量简化 DE440 点质量传播与该档案的差异，不能作为重建星历精度。

完整逐飞越数字和输入散列见 [f9-voyager-flyby-diagnostics-report.json](f9-voyager-flyby-diagnostics-report.json)。

## 复跑

```powershell
node --import tsx scripts/validate-voyager-flyby-diagnostics.mts --check
```

该检查只读取仓库冻结夹具，没有下载或修改外部数据。
