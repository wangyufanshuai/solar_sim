# 深空任务数据与工作台接口实施计划

**目标**　交付旅行者 1/2、新视野号的可复算回放，以及工作台绘制第三体所需的 Worker 数据。

**分工**　Codex 负责数据、参考误差、Worker 和 OEM；CC 从约定的数据入口接线。依据 [12-02 分工](../../handoff/claude-next-plan.md#下一批分工2026-12-02网站阶段收口之后)和 [F9-b 接口草案](../../handoff/f9-voyager.md)。

## F9-b 旅行者 1/2

- [x] 复用 `importHorizons`、TDB 秒、DE440s 和 Hermite 插值，生成日心巡航、行星和行星中心近景表。保留数据覆盖、行星系统质心和拼接段边界的标识。
- [x] 用逐分钟状态求最近点，使用入站状态求 B 平面并由精确历元的日心状态计算速度差。与 NASA 公布的中心距和 UTC 比，另核对 SAT337 三个最近点。
- [x] 从最近点前 30 日的 Horizons 日心状态出发，使用 DE440s 点质量和 DOP853 到后 30 日。报告同历元差值并注明拼接轨迹与动力学模型的限制。
- [x] 通过 `loadVoyagerData()` 和 `sampleDeepSpaceTable` 交付数据，校验节点、边界、最近点、散列和逐字节复算。[旅行者验收](../../handoff/f9-voyager.md#codex-交付)

## F9-c 新视野号

- [x] 冻结 −98 日心与木星、冥王星、冥卫一、阿罗科斯近景数据。记录原始数据查询、字节数和 SHA-256。
- [x] 从 PLU058 采样冥卫一，对照同历元 Horizons PLU060，核对物理中心与来源差。
- [x] 通过 `loadNewHorizonsData()` 与旅行者共用的采样接口交付，验证事件和逐字节复算。[新视野号验收](../../handoff/f9-new-horizons.md)

## F10-v3 第三体和 OEM

- [x] Worker 的轨迹块提供同历元、同原点和同坐标轴的第三体位置，覆盖地月与火星段。逐块验收位置、顺序、中心切换和可选字段兼容。
- [x] 验证已有导出产生标准的 `MARS BARYCENTER`，兼容先前的连字符形式，中心和 2,198 个样本逐位往返。
- [x] 对照 DE440 和 CSPICE，完成实际 Edge Worker 及 OEM 回归。[CC 接口和验收](../../handoff/f10-third-body-tracks.md)

本地工作使用 Codex 的独立树。每项一个本地提交，S3 保持暂停。
