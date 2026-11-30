# F10-v4 任务对照曲线

## Artemis I 滑行

同一初态、地心 ICRF、TDB 时间轴，覆盖 Orion 连续滑行的 24 小时。曲线包含档案每 120 s 的 721 个节点。GMAT R2026a 使用与点质量基线相同的地球、月球、太阳 GM 和 DE440s 星历。J2 只取 EGM2008 的 2 阶 0 次项，8×8 使用同一重力场和 ITRF93 轴。曲线值是各状态对照的三维位置差，单位 m。

| 滑行 | 点质量对档案 | J2 对档案 | 8×8 对档案 | GMAT 对档案 | 点质量对 GMAT |
| --- | ---: | ---: | ---: | ---: | ---: |
| 6 h | 5.1023 | 4.8073 | 4.8058 | 5.1050 | 0.0468 |
| 12 h | 20.1459 | 19.0237 | 19.0242 | 20.1515 | 0.1159 |
| 24 h | 80.0069 | 75.8954 | 75.8960 | 80.0228 | 0.3119 |

这段轨迹上，J2 已解释从点质量切换到 8×8 时几乎全部的改善。24 小时处，J2 与 8×8 对档案的误差相差 0.61 mm。点质量对 GMAT 的最大差为 0.311907 m。档案来源为 JPL Horizons 的 Orion 重建状态。

## 页面数据

`artemis-coast-comparison.json` 的 `columns` 定义 `rows` 列顺序。横轴可用第一列减 `epochTdbS`。每行后五列依次对应上表的五条曲线。`summary` 的 `rowIndex` 指向 6、12、24 小时的原始节点。切换受力模型时，选择对应的档案差曲线。GMAT 曲线使用固定的点质量对照配置，图例请注明。该区间是滑行算例，独立于工作台默认的 OPF 动力飞越区间。[曲线数据](../../app/lib/flight/fixtures/artemis-coast-comparison.json) · [原 Artemis I 校验](f7-artemis-engineering.md)

本机用既有 Orion 档案、DE440s、GMAT 和姿态资产复算。校验每行的绝对 TDB、源散列和 721 个节点，`--write` 更新曲线数据。

```powershell
node --import tsx scripts/validate-f10-artemis-comparison.mts --check
```

## Apollo 自由返回与毅力号 TCM-3

`mission-reference-curves.json` 按段保存与任务工作台两个点质量预设的同历元差值。每段注明其 NAIF 原点，`scriptSha256` 可与 Worker 的 `done.scriptSha256` 对照。独立实现用 SciPy DOP853 从任务初态连续传播，火星来向和轨迹段原点转换使用 CSPICE。Apollo 算例以同参数的解析圆轨道生成月球状态。两者均独立应用脉冲和火箭方程。

| 预设 | 节点数 | 对独立传播最大位置差 | 对独立传播最大速度差 | PDS 节点数 |
| --- | ---: | ---: | ---: | ---: |
| Apollo 式自由返回 | 1,604 | 0.01797 m | 15.68 µm/s | — |
| 毅力号 TCM-3 | 152 | 0.02369 m | 0.416 µm/s | 79 |

数据列依次为 TDB 秒、独立传播的位置差、速度差、质量差、档案位置差和档案速度差。位置、速度和质量分别为 m、m/s、kg。档案列在覆盖区间之外为 `null`。Apollo 是设计轨道，档案列为空。毅力号读取 NAIF PDS 的 OD138 轨道解，79 个节点内与贯穿两个月的单次 TCM-3 模型位置差最大 21.427 km。档案差值包含后续机动等轨道历史。这一项和同配置传播误差分别绘制。[数值及来源散列](../../app/lib/flight/fixtures/mission-reference-curves.json) · [毅力号 PDS 区间](mars2020-navigation.md#naif-pds-正式对照)

```powershell
node --import tsx scripts/validate-f10-reference-curves.mts --check
```

本机校验使用已安装的 SciPy 和 SpiceyPy。本轮按夹具历元直接访问已有 SPK。复算锁定 DE440s、OD138 和任务脚本散列。

## 2028 地火航程

`earth-mars-reference-curves.json` 提供两套设计的五段误差曲线。独立参考从地球停泊初态连续计算，用 CSPICE 读取 DE440s，并用 SciPy 积分有限推力、中心变换和滑行。段内列顺序与 JSON 的 `columns` 一致，位置单位 m、速度单位 m/s、质量单位 kg。段交界两侧分别保留各自原点。

| 设计 | 节点数 | 独立传播最大位置差 | 独立传播最大速度差 |
| --- | ---: | ---: | ---: |
| 工作台原 2028 预设 | 2,198 | 5.393 m | 3.937 mm/s |
| F10-c 连续搜索最低 Δv | 2,211 | 5.674 m | 3.844 mm/s |

两条曲线分别绑定对应设计的源文件散列。原预设的设计目标为 250 × 10,000 km。F10-c 为 400 × 12,000 km，最优出发点和推力预算随数据交付。GMAT R2026a 对原预设的 2,198 节点验收见导出报告。[曲线数据](../../app/lib/flight/fixtures/earth-mars-reference-curves.json) · [GMAT 导出及误差](f10-e-export.md)

```powershell
node --import tsx scripts/validate-f10-mars-comparison.mts --check
```

## 工作台验收

`/flight/mission` 的“轨迹误差曲线”按完成脚本和星历散列读取数据。编辑任务后隐藏存档曲线。Artemis I 24 小时滑行可切换点质量、J2 和 8×8，使用上表的 6、12、24 小时节点。2028 地火的连续窗口方案单独显示 310.001 天的到捕获航时、4.988483 km/s 的总 Δv 和 213.25 kg 的推进剂余量。历史任务档案差值与同配置传播差值各用一张图。设计任务仅显示已有的独立传播对照。

`gmat-reference-curves.json` 保存 GMAT R2026a 重跑的逐历元差值，字段含任务脚本散列、GMAT 脚本及输出散列。Artemis OPF 的 305 点对 GMAT 最大差 0.092419 m，对 Horizons 最大差 875.753 m。OPF 快速机动段的档案差值包含 120 秒源采样的插值误差。2028 地火的五段 2,198 点对 GMAT 最大差 12.741591 m，与 F10-e 的最大值一致。毅力号与 Apollo 曲线沿用上文的 CSPICE/SciPy 对照。[GMAT 曲线夹具](../../app/lib/flight/fixtures/gmat-reference-curves.json)

Edge 从源 JSON 按列读取并检查 8 个场景或受力配置的 14,404 个 SVG 顶点，最大反投影误差 0.000707 px。程序也逐项检查表格最大值、24 小时基准节点、OD138 覆盖外的断线，以及把 Artemis 推力提高 5% 后清除存档曲线。390 px 视口横向溢出 0 px。[点质量与 8×8 对照截图](../screenshots/f10-comparison/artemis-gravity-before-after.jpg)

```powershell
node --import tsx scripts/validate-f10-export.mts --run-gmat --write-curves app/lib/flight/fixtures/gmat-reference-curves.json
node --import tsx scripts/flight/f10-curve-check.mts http://127.0.0.1:3002 docs/screenshots/f10-comparison
```
