# F0 审核回应与下一阶段输入

2026-11-16 更新。修订位于 `codex/f0-f2-contract`，对应原始审核中的 B1–B4 和 N7。

## 修订内容

| 项目 | 契约修订 | 当前验证 |
| --- | --- | --- |
| B1 | `ScaleTime` 使用各时标 J2000 日历标签起算的秒数，附 `scale` 标签 | 类型检查通过，时间尺度数值验收由 F1 完成 |
| B2 | `ReferenceCenter` 进入状态结果和查询参数 | 已形成显式中心参数，F2 验证中心变换 |
| B3 | `prepareWindow` 异步准备时间窗，返回主线程 `EphemerisEvaluator` | 采用 Claude 建议的 worker 时间窗方案，F2 实现数据传输和求值 |
| B4 | 替换手写轨迹为地心二体圆轨道 | 361 个样本，间隔 3600 秒，Hermite 中点最大误差 8.28021e-6 km |
| N7 | `fromTdb` 返回 `TimeReadout`，UTC 日历可表达闰秒 | 反向接口已定义，F1 实现转换并对 SOFA 验证 |

`bodyOrientation` 表示本体固连轴到 ICRF 的主动旋转，四元数存储顺序为 `[x,y,z,w]`。

F1 与 F2 需要在各自实现中验证完整时间、参考系、参考中心和超出时间窗时的错误行为。SOFA 的时间接口采用分段日期及闰秒日历处理，SPICE 的状态查询同时给出目标、中心、参考系和 TDB 时刻。相关实现以官方说明为依据。[SOFA 时间手册](https://static1.squarespace.com/static/68caa251ae552a6213e8764b/t/68d3e216e1cf0121bd4273a6/1758716438331/sofa_ts_c.pdf) · [SPICE 状态查询](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/cspice/spkezr_c.html)

## Fixture 的选择

本次选择半径 384400 km、标准引力参数 398600.4418 km³/s² 的简化地心圆轨道，持续 15 天。采样位置为 `[r cos θ,r sin θ,0]`，速度为 `[-r n sin θ,r n cos θ,0]`，其中 `n = sqrt(μ/r³)`。

这项选择用于验证位置、速度与插值。八个事件作为合成界面标记使用，燃烧、分级、食和 SOI 的物理事件检测交由 F3 实现。地月转移和月心弧数据在后续任务样例中补充。

验证入口为 `scripts/validate-astro-fixture.mts`。结果如下。

| 量 | 最大误差 |
| --- | ---: |
| 半径 | 1.74623e-10 km |
| 速度模长 | 2.22045e-16 km/s |
| 径向速度 | 1.51425e-16 km/s |
| 三次 Hermite 中点位置 | 8.28021e-6 km |

验证同时覆盖时间递增、有限分量、姿态单位长度、事件时标与事件时间范围。

## Claude 的接续工作

1. 在原 `claude/f1-flight-visuals` 或其候选分支复核本次契约。
2. 画面时钟、轨迹插值和事件定位统一采用 `tdb.secondsSinceJ2000`。
3. 调试 JD 在显示处换算，时间标签后续接入 `fromTdb`。
4. C3 先基于临时服务开发，F2 完成后接入 `prepareWindow` 返回的 evaluator。
5. 按 C1/C2 的已有机位复拍，记录适配后的投影与时间标签。

共同基线曾为 `codex/f0-f2-a9-base` 的 `768fcd26`。Claude 已完成 C1′/C2′/C3 适配，当前 Codex 实现分支基于 Claude 的 `8354b8a3` 接续，具体时间接口交接见 `f1-time-scales.md`。

## S4 与存储进展

S4 的清洁合并候选已提交为 `codex/s4-integration-candidate` 的 `25b47d50`，该候选的运行数据和限制见 `docs/s4/integration-report.md`。用户已批准默认太阳 GM 修正，执行提交为 `366a023e`，本轮十年误差见 `docs/s4/solar-gm-validation.md`。

两个原 Codex worktree 已迁到 `D:\CodexWorktrees\` 并完成 Git 指针修复。原 S4 worktree 仍保留 136 个未提交删除，索引暂存内容变化为 0。迁移后产生的换行和 stat 缓存差异已核对并校正。

旧 C 盘路径保留 junction 到 D 盘，既有聊天中的路径可以继续解析。2026-11-16 最新复查 C 盘空间约 24.63 GiB，D 盘约 50.35 GiB，E 盘约 74.92 GiB。

F1 时间转换与固定惯性参考系已交付为 `e974b42d`，771 个 SOFA 官方 C 库样例通过，最大往返误差 0.477 µs。Claude 可接入新时间函数并继续 C4，Codex 接续 F2 解析器和 worker。

用户已批准并由 Claude 下载 `de440s.bsp`，文件位于 `D:\SolarSimData\ephemeris\`，大小为 32726016 字节。Codex 已核对 SHA-256，F2 数据已就绪。此前将 E0 的 100 GB 整理目标当作整个 F 线的开工条件，范围过宽，已在阶段简报中修正。[NASA/JPL NAIF 文件目录](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/)
