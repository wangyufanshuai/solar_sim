# F10-b 高阶引力与环境受力

## 交付

任务脚本现在可以选择 Earth、Moon、Mars 的 8×8 球谐场，配置有限太阳盘阴影、太阳辐压和指数大气阻力。运行结果携带系数模型名、截断阶次、系数散列和体固系版本。F10-b 的配置只在 Worker 运行时解析，页面仍只读取结果。

三个系数模型来自批准的 D 盘原档前 32,768 字节。仓库保存了截断后的 42 对二阶至八阶系数和来源收据。

| 天体 | 模型 | GM / m³ s⁻² | 参考半径 / m | 系数前缀 SHA-256 |
| --- | --- | ---: | ---: | --- |
| Earth | EGM2008 | 398600441500000 | 6378136.3 | \`63367934b3584dbd60368fccf764b305d3bec98be052410bc291ef4ae08a3507\` |
| Moon | GL0660B | 4902800305555.4 | 1738000 | \`5daa043b15f76f9a87d67a09d427c2fc4db462e88aa19256b03404d7549570c3\` |
| Mars | JGMRO120D | 42828375815756.1 | 3396000 | \`46415ab1321b060651b27c9d8f797010ac61ef30d23cd237c261437d79d1a4a7\` |

Moon 使用 \`MOON_PA_DE421\`。Earth 使用 ITRF93 的 CSPICE binary PCK 资产。Mars 使用 MRO120D 标签给出的 secular orientation，当前不加入其季节性自转和 nutation 项。MRO120D 的 tabulated GM 是 Mars system GM，MissionEnvironment 在中心为 \`mars\` 时使用标签里的 physical Mars GM。具体覆盖与姿态误差见 [f10-orientation.md](f10-orientation.md)。

## 交叉验证

独立 Python/SciPy 参考实现使用 CSPICE body-fixed rotation、球坐标偏导和同一 DOP853 参考传播。四个算例的最大误差如下。

| 算例 | 状态点 | 最大位置差 | 最大速度差 |
| --- | ---: | ---: | ---: |
| Artemis Earth coast | 721 | 0.00425 mm | 0.0000000155 m/s |
| Orion lunar-local arc | 61 | 0.00000877 mm | 0.00000000483 m/s |
| Earth low-orbit environment | 51 | 0.0592 mm | 0.0000000461 m/s |
| Mars captured arc | 201 | 0.126 mm | 0.0000000926 m/s |

Artemis 任务在同一档案弧上使用高阶 Earth 场后，6、12、24 小时位置差分别为 4.806、19.024、75.896 m。点质量基线分别为 5.102、20.146、80.007 m。误差下降约 5.8%，5.6% 和 5.1%。剩余误差来自档案拟合、未建模姿态与其他受力项。

Apollo 的长程 CR3BP 合成轨道在引入 Earth 8×8 场后与点质量结果出现约 602,459 km 的末端位移。这个数值是模型切换造成的设计轨道偏移，不能作为独立参考误差。Apollo 夹具仍用其明确标注的圆型 CR3BP 模型，F10-b 报告只把该偏移作为敏感性诊断。

太阳盘阴影在本影、半影和全照之间连续变化。合成近地轨道同时验证了 eclipse-in / eclipse-out 事件、共转大气阻力和辐压。零场、关闭辐压和关闭阻力仍退化到既有点质量结果。

## 复跑

\`\`\`powershell
python -B scripts/generate-f10-orientation.py --check
node node_modules/vitest/vitest.mjs run app/lib/astro/missionOrientation.test.ts app/lib/flight/harmonicGravity.test.ts app/lib/flight/spacecraftDynamics.test.ts --maxWorkers 1
node --import tsx scripts/validate-f10-force-model.mts --check
\`\`\`

报告数据和输入散列保存在 [f10-b-force-model-report.json](f10-b-force-model-report.json)。独立参考脚本是 [validate-f10-force-reference.py](../../scripts/validate-f10-force-reference.py)。

浏览器 Worker 另外用 EGM2008 8×8、ITRF93、有限盘阴影和共转指数阻力复算两版地心任务，各 263 个样本。相对 Node 的最大位置差为 1.98×10⁻¹¹ m，最大速度差为 8.90×10⁻¹³ m/s，姿态资产共请求一次。常规预设结束后，同一 Worker 连续重算六次 2028 地火。通过 Chromium DevTools 在垃圾回收后采样，Worker 的 V8 堆保留量增加 24,528 字节，低于本机测试的 2 MiB 上限。此指标只涵盖 Worker 的 JS 堆。复跑使用 `node --import tsx scripts/validate-f10-runtime.mts --check`。
