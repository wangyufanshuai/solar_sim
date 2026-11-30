# F7-b SLS 有限推力与分级

[轨迹夹具](../../app/lib/flight/fixtures/sls-ascent-demonstrator.json)包含 914 个地心 ICRF 样本，从 2022-11-16 06:47:44 UTC 发射推演到 Orion/ICPS 分离。芯级分离前每 2 秒采样，之后每 10 秒采样。阶段边界另有精确节点。画面可读 `trajectory.samples` 中的质量、推力和姿态，按 `missionEvents` 标时间轴。入轨标记用 `orbit-insertion`，对应状态位于 `trajectory.samples[insertion.sampleIndex]`。

助推器与芯级前 126 秒同时工作，到 132 秒抛掉助推器干质量。整流罩与逃逸塔分别在 191、196 秒丢弃。芯级在 483 秒关机并采集入轨状态，495 秒分离。ICPS 在 3,176–3,198 秒抬高近地点，在 5,367–6,447 秒执行模型的地月转移注入，7,056 秒与 Orion 分离。点火和分离时刻采用 NASA 任务规划表，助推器 126 秒关机和 ICPS 18 分钟 TLI 时长为参考值。关机前的芯级启动发生在零点之前。 [任务规划](https://www.nasa.gov/artemis-i-press-kit/) · [SLS 参数](https://www.nasa.gov/wp-content/uploads/2023/05/artemis-i-reference-guide-inter.pdf) · [发射时标](https://ntrs.nasa.gov/citations/20230010480)

## 入轨参数对照

| 量 | 积分结果 | NASA 飞后报告 | 模型 − 公开值 |
|---|---:|---:|---:|
| 惯性速度 | 7.795860 km/s | 7.796740 km/s | −0.880 m/s |
| 瞬时密切远地点高度 | 1,561.984 km | 1,564.443 km | −2.459 km |
| 瞬时密切近地点高度 | 24.417 km | 25.750 km | −1.333 km |

NASA 给出 972.1 × 16 英里，按报告同时列出的公里数确认使用法定英里。两体密切参数取含 J₂ 积分在芯级关机处的瞬时状态。制导节点评估过入轨目标，差值衡量该模型的终点拟合。 [NASA 飞后报告 §III](https://ntrs.nasa.gov/citations/20230017105)

动力学采用地球点质量加 J₂、固定点火时间、与推力一致的质量流率以及理想共速分离。助推器用线性质量流率，芯级用平均流率。俯仰曲线、有效比冲和分离质量采用近似值，模型省略大气、下落残骸、真实制导与节流遥测，以及 TLI 后的月球摄动。这份轨迹适合阶段演示，执飞数据从 F7-a Orion 轨迹覆盖范围开始。

将 DOP853 最大步长由 2 s 减到 1 s，全部节点位置差最大 0.385 m，速度差最大 0.000391 m/s，质量差最大 0.631 g。[报告 JSON](f7-sls-finite-thrust-report.json)

```powershell
node --import tsx scripts/validate-sls-ascent.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/slsMission.test.ts
```
