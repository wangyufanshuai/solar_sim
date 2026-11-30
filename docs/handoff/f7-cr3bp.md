# F7-c 地月 CR3BP

Codex 交付地月 L1–L5、Jacobi 常数与可达区判定，以及 L2 南族 9:2 近直线晕轨道。Claude 可在 `/flight` 读取同一时刻的两套坐标。正式夹具 513 点，预览取同一解的出发、四分之一圈、半圈、四分之三圈和一圈五个点。

- [类型和计算入口](../../app/lib/flight/cr3bp.ts) 定义 `EarthMoonCr3bpReplay`。用 `lagrangePoints` 放置五个平衡点，`primaryPositionsNormalized` 给出模型地球和月球的质心坐标。
- [预览夹具](../../app/lib/flight/fixtures/earth-moon-cr3bp-preview.json) · [正式轨迹](../../app/lib/flight/fixtures/earth-moon-cr3bp.json) · [误差报告](f7-cr3bp-report.json)
- `nrho.samples` 提供从参考历元算起的秒数、共转系 DU 和 DU/TU，以及 ICRF km 和 km/s。一个 DU 为 384,400 km。共转系 X 指向月球，Z 沿模型月轨角动量。惯性样本以 J2000 TDB 为定向历元，以地月模型质心为原点。它们在惯性系完整一圈后仍随地月绕转，循环播放时应按共转系相位处理。

模型把地球与月球视为沿圆轨道运动的点质量。DE440s 只提供参考历元的地月相对位置和轨道法向，之后按固定角速度绕转。因此夹具描述理想化的 CR3BP 轨道，实际月球偏心运动、太阳摄动、非球形引力和站位保持都在模型范围外。Jacobi 可达区由 `2Ω − C ≥ 0` 判定，位置取共转系规范化坐标。

## 数值对照

| 量 | 实测 |
| --- | --- |
| L1–L5 位置 | 对 SciPy 独立五次方程求根与三角解析解，最大偏差 2.22×10⁻¹⁶ DU |
| 周期 | 6.5622362557 天。比 NASA 表列 6.5624 天短 14.15 秒。与独立 SciPy 微分修正相差约 7.13 µs |
| 月心近月与远月距离 | 3,249.000 km 与 71,221.401 km。NASA 的远月距离为约 71,000 km |
| Jacobi | 初值 3.046495780159，513 个输出点峰峰漂移 1.53×10⁻¹³ |
| 周期末闭合 | 共转系位置和速度各相差约 0.125 mm 和 3.40×10⁻⁸ m/s |
| 独立传播 | 同初值的 SciPy DOP853 与 TypeScript 全轨最大位置差 0.179 mm，最大速度差 4.86×10⁻⁸ m/s |
| 惯性转换 | 以仓库的独立 CSPICE 地月状态重建 ICRF 基底，对同一组共转状态的惯性位置最大差 2.42×10⁻¹⁰ km |

修正固定 NASA 表 3 给出的月心近月半径，从表 1 的南族轨道缩放初猜，阻尼 Newton 调整近月角度、切向速度和半周期，使另一次 XZ 面交叉处的 `y`、`vx`、`vz` 收敛到零。周期是求解量。整圈直接积分并测量闭合，不在端点强制接缝。[NASA AAS 17-267，表 1–3](https://ntrs.nasa.gov/api/citations/20170001352/downloads/20170001352.pdf?attachment=true) · [NASA 的 9:2 轨道尺度](https://ntrs.nasa.gov/api/citations/20190000672/downloads/20190000672.pdf)

```powershell
$env:SOLAR_SIM_EPHEMERIS_DIR = 'D:/SolarSimData/ephemeris'
node --import tsx scripts/validate-cr3bp.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/cr3bp.test.ts
```

验证脚本使用本机 SciPy，`SOLAR_SIM_PYTHON` 可指定已装好科学依赖的 Python。加 `--write` 可重新生成夹具及报告。

## C18 地月回放首帧

地月页通过飞行库的 `nrhoRotatingState(replay, t)` 读取预计算表。8,193 个节点各保存共转系的位置、速度和加速度，沿用五次 Hermite 插值和周期取模。不同初值或采样栅格仍可按原算法生成表。

| 验收 | 实测 |
| --- | --- |
| 稠密表 | 与 C18 的 Node 基线相比，73,737 个 float64 值逐位一致 |
| 节点和中点 | 16,385 个查询逐分量一致，原画面插值测试 11/11 |
| 首次状态查询 | Node v24.22.1 七轮中位数 30.61 → 3.65 ms，已加载模块 |
| 加载模块 | 同组进程中位数 7.91 → 11.58 ms，包含本机 tsx 加载 |
| 同机位截图 | 桌面、手机模拟和反投影用画布共 10 对，差 0 像素 |
| 页面标记 | 20 个标记最大反投影差 0.259148 px |

夹具为 786,722 字节，独立 gzip 和 Brotli 压缩分别为 565,706 和 365,935 字节。解析时间来自本机 Node 基准。预计算表的 589,896 字节小端数据 SHA-256 为 `956073466fb277ae97e8719ca848da3d2b282b737432da9bdae80cdd7205a61c`。数值与独立 SciPy DOP853 对照的最大节点位置差仍为 0.179 mm。浏览器回执与原图在工作树 `output/playwright/c18-nrho/`。

```powershell
node --import tsx scripts/validate-nrho-table.mts --check
node --import tsx scripts/validate-cr3bp.mts --check
node node_modules/vitest/vitest.mjs run app/components/flight/earthMoonDisplay.test.ts app/lib/flight/cr3bp.test.ts
```
