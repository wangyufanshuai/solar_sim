# F4 真实任务导入

2026-11-17。当前目标从 F2/F3 和 P0–P2 接续，Codex 工作树为 `D:\CodexWorktrees\solar-f0-f2-contract\next-web`，分支 `codex/f1-time-scales`。本阶段推进“源数据逐点一致、事件时刻对齐”的验收。

## 第一里程碑

`app/lib/flight/missionReplay.ts` 提供统一 `importMission` 入口，支持严格 TLE/SGP4、CCSDS OEM 2/3 KVN/XML、Horizons 几何 TDB CSV/API JSON。内部保留输入帧、中心、时标、分段、可用区间、注释和来源。`createMissionReplay` 每次输出一个源分段，`trajectory` 直接符合现有共享契约，`importInfo` 保存辅助说明。OEM 默认使用带源段边界保护的四点七阶 Hermite，TLE/Horizons 默认使用三次 Hermite；调用方可以显式选择。

共享 `contract.ts` 未修改。TLE 原始 TEME 和 OEM 的 EME2000 均经过显式转换后才输出 ICRF。TEME 使用完整 106 项 IAU 1980 章动、IAU 1976 岁差、Eqeq94 和 IAU 2000 框架偏置，速度包含 Rdot·r。这是已命名的经典近似，不能解释为现代 IAU 2006/2000A 或高精度地面站变换。ITRF、UT1、协方差和未知参考系会明确拒绝。

真实位置文件通常不含质量、推力和姿态。适配器要求提供明确的辅助数据模型，输出 `importInfo.ancillary` 的 measured/modeled/unavailable 状态。画面应隐藏 unavailable 读数，标明 modeled 值。没有事件源时事件数组为空。数值占位姿态和零推力不能被当作真实遥测。后续需要把这类状态加入共享契约时，先由双方审核。

## 已取得的数据与验收

- NASA/JSC/FOD/TOPO 的完整 ISS OEM 文本和 XML 保存在仓库外 `D:\SolarSimData\missions\iss`。5,403 个状态逐行比较，最大位置差 5.0093e-13 km，速度与时刻一致。便携测试夹具只保留前 31 个状态，明确记录裁剪后的 STOP_TIME，未改变源向量。8 分钟抽稀对照中，默认七阶 Hermite 最大位置差 0.001816 km，三次 Hermite 为 1.5305 km。
- Juno 的 31 个 Horizons 原始 CSV 状态与已有独立解析结果逐点一致。输入必须明确为 geometric、body center、TDB、ICRF 或 ECLIPJ2000，支持 KM-S/KM-D/AU-D 单位转换。
- SGP4 经完整解析与时钟路径后，603 个正常 Vallado 状态最大位置差 1.6353e-8 km，速度差 8.5287e-10 km/s。23599 的 37 个 Lyddane 边界状态单独记录，最大位置差约 0.964 km。33334 按预期失败。
- 官方人工测试编号 33333/33334/33335 没有重算校验位，生产解析器照常拒绝。数值验证仅重算校验位，原始元素字段保持不变，并记录前后文本。20413 的多年压力向量仅在验证脚本中放宽到 2,000 天；生产默认限制为 7 天。
- TEME 与 EME2000 的 28 个跨年代 SOFA C 参考，最大矩阵差 1.1102e-16，矩阵时间导数差 5.5511e-17/s。

## 第二里程碑

`sourceHermite.ts` 增加四点七阶 Hermite。OEM 重放默认使用这个方法，并且不会跨过显式边界；TLE 和 Horizons 默认仍使用三次 Hermite。独立 ISS 抽稀报告显示七阶方法相对三次方法改善约 843 倍。

`app/lib/astro/fixtures/real-iss-oem-replay.json`、`real-starlink-sgp4-replay.json` 和 `real-juno-horizons-replay.json` 是三份可直接交给 `/flight` 的真实状态回放。ISS 31 点、Starlink 361 点、Juno 31 点，均输出 ICRF 状态并保留原始帧和来源。ISS、Starlink 的近拱点是由径向速度根推导的事件，Juno 没有足够的近拱点符号变化，因此事件数组为空。所有事件的来源和“推导”标签都在 `importInfo.eventReferences` 中。

逐行报告为 `f4-mission-import-validation.json`。这些误差分别测量格式解析、SGP4 实现和指定坐标模型的一致性，不是原始轨道拟合或未来预报精度。

## 后续增强

1. 对 OEM 的机动注释、遮影和任务事件建立外部事件清单，输出事件时刻误差和容差。近拱点推导已经有入口，不能替代源任务事件。
2. 继续补充深空任务和星座快照，按数据源保持分段和时间窗口。
3. Claude 可直接接入三份真实夹具继续 C4 模型、姿态展示、尾焰、轨迹带、浮点原点和任务镜头，Codex 不修改视觉组件。

F4 的既定出口已经完成。以上项目是后续数据覆盖增强，不是本里程碑的未交付项。

## 复跑入口

```powershell
node node_modules/tsx/dist/cli.mjs scripts/validate-mission-imports.mts
node node_modules/vitest/vitest.mjs run app/lib/astro app/lib/flight app/workers/de440Ephemeris.worker.test.ts app/lib/kerr-v4/kerrReference.test.ts
python scripts/generate-mission-frame-reference.py
node node_modules/tsx/dist/cli.mjs scripts/import-mission.mts --help
```

`SOLAR_SIM_MISSION_DIR` 可覆盖外部源目录。SOFA 参考使用仓库外的原版 C 动态库。数值章动表来自 ERFA，许可证随表保留。

格式与物理模型依据为 [CCSDS OEM](https://ccsds.org/Pubs/502x0b3e1.pdf)、[NASA ISS OEM 发布说明](https://www.nasa.gov/general/spaceflight-nasa-gov-has-been-retired/)、[Horizons](https://ssd.jpl.nasa.gov/horizons/manual.html)、[CelesTrak TLE 格式](https://celestrak.org/columns/v04n03/) 和 [Vallado 验证包](https://celestrak.org/publications/AIAA/2006-6753/)。
