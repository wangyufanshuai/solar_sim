# F3/F4 外部验证状态

2026-11-17。

## 独立积分和 Horizons

F3 的独立 SciPy Radau 对照、Kepler 解析解、采样误差、ISS/Juno/New Horizons Horizons 残差保存在 `f3-dynamics-validation.json`。其中低轨独立实现最大位置差约 0.000966 m，有限推力轨迹 30 秒 Hermite 中点差约 0.030 m，月球摄动轨迹 60 秒中点差约 0.383 m。真实任务残差按受力模型缺项单独报告。

## Vallado SGP4

`scripts/validate-sgp4-vallado.mts` 使用仓库内的官方 TLE fixture 和 CelesTrak AIAA-2006-6753 的 32 个官方 `.e` 状态文件，调用已安装的 satellite.js 7.0.0。报告为 `f4-sgp4-vallado-validation.json`。

- 640 个有效状态被计算。
- 603 个正常向量的最大位置差为 8.122e-9 km，最大速度差为 8.529e-10 km/s。
- `23599.e` 是官方明确标注的 Lyddane bug 边界案例，参考数据包含不连续点，37 行单独列出，最大位置差约 0.964 km。
- `33334@0s` 是预期无效的测试输入，单独记录为 invalid。

因此 SGP4 主体实现通过，已知边界案例没有被隐藏进通过率。标准来源为 CelesTrak 的 AIAA-2006-6753 测试包。

## GMAT

GMAT R2026a Windows 包已放在仓库外 `D:\SolarSimData\reference\gmat`。生成的低轨点质量脚本和运行证据也在那里。`GmatConsole` 在本机拒绝了重力场资源 `JGM2.cof`，NASA 官方自带的 `Ex_ForceModels.script` 也出现相同错误。PowerShell 可以读取该文件，因此当前是外部 GMAT 安装/资源解析问题。

结果记录在 `f3-gmat-validation.json`。纯点质量 GMAT 交叉检查已经通过，报告为 `f3-gmat-pointmass-validation.json`：121 个 60 秒状态，最大位置差 0.100 m，最大速度差 0.000119 m/s。它验证了积分器在相同点质量模型下的外部一致性。包含 `PrimaryBodies` 和 JGM2 谐波场的高保真 GMAT 对照仍待修复资源路径后单独运行。
