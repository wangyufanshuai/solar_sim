# Codex 与 Claude 后续开发总计划

## 文档用途

这份文件服务于项目协调、阶段排序和交接检查。它记录完整路线、依赖关系和共同规则，执行工作采用当前阶段的短简报。

当前执行包是 [`f0-f2-brief.md`](./f0-f2-brief.md)。F3 及以后的简报在上一阶段通过后创建，并写明当时的输入提交、参考数据、验收门和文件范围。

项目的科学状态由 Codex 维护，画面状态由 Claude 维护。两边通过 `app/lib/astro/contract.ts` 和交接数据连接。物理状态、参考误差和数据来源由 Codex 生成。组件、相机、镜头、轨迹表现和像素回归由 Claude 生成。

## 当前基线

| 范围 | 当前状态 | 进入后续工作的条件 |
| --- | --- | --- |
| F0 契约 | 原始版本为 `a9f3bde3`，B1–B4/N7 修订已提交 `0a007c9e` | Claude 复核修订契约 |
| Artemis I 假数据 | 已改为 361 个 3,600 秒采样点，位置、速度和 Hermite 中点验证通过 | Claude 适配带 scale 的 TDB 和中心字段 |
| F1 时间与坐标 | `e974b42d` 已交付时间转换和固定惯性参考系，771 个 SOFA 样例通过 | Claude 接入时间函数，IAU 固连系朝向接续实现 |
| F2 DE440 | 解析器、服务、worker 已完成，精确实体目标最大误差 0.00131 km | 接入 `/flight`，外行星实体继续受 `de440s` 覆盖限制 |
| F3 航天器动力学 | 第一版内核和有限推力 fixture 已交付，后续接入第三体和参考弧 | 第三体轨迹和短弧误差报告通过 |
| F4 真实任务回放 | 待开始 | F3 `Trajectory` 样例通过 |
| F5 任务设计 | 待开始 | F3 轨迹和时间尺度稳定 |
| F6 相对论航天 | 待开始 | F1、F3、F4 的时间和轨迹数据稳定 |
| S3 数值相对论 | 暂停 | 用户重新安排，或资源条件满足后单独恢复 |
| S4 太阳系误差 | 已批准的默认 GM 修正提交为 `366a023e`，十年误差已更新 | Claude 重新拍摄受影响的画面基线 |
| S5 相对论实验室 | 已有只读页面和研究状态 | 后续按真实结果增量更新 |
| A9 天空层迁移 | 旧天球层迁移仍需收口 | Claude 继续使用独立视觉分支 |
| 部署旧账 | `public/textures/sky/sky-icrs-display-{1k,8k}.jpg` 已存在，内容包映射仍需复核 | 由部署线单独验证 |
| A11 交接 | 已写入 `docs/handoff/io-shadow-timing.md` | F0 分支合并后进入主线交接目录 |
| 存储 | 2026-11-16 实测 C 盘约 24.63 GiB、E 盘约 74.92 GiB、D 盘约 50.35 GiB | 当前空间可容纳 DE440 文件，下载和实验前按实际峰值占用复查 |

原始 F0 分支已通过契约 TypeScript 检查和假数据结构检查。Claude 审核发现 B1–B4/N7 需要修订，原始提交暂作为共同基线保留。主 checkout 的 `next-env.d.ts` 改动属于已有工作，未进入 F0 提交。

## 系统边界

```mermaid
flowchart LR
    R[参考数据] --> C[Codex 科学引擎]
    C --> K[astro 与 flight 契约]
    K --> U[Claude 画面层]
    C --> E[误差报告]
    U --> P[同机位像素报告]
    E --> G[联合验收]
    P --> G
    G --> D[阶段交付]
```

### Codex 维护范围

- `app/lib/astro/` 负责时间尺度、坐标系、星历读取和天体姿态。
- `app/lib/flight/` 负责受力模型、积分器、Lambert、SGP4、任务事件和任务设计数据。
- `app/lib/fiction/sim/` 负责确定性 agent、光锥传播、LLM 动作校验和决策日志。
- `app/workers/` 负责长计算和只读数据服务。
- `scripts/validate-*` 负责参考解比较、误差计算和结果输出。
- 后端 API、数据下载、数据打包和部署材料由 Codex 维护。

### Claude 维护范围

- `app/components/flight/` 负责航天器、轨迹带、尾焰、任务时间轴和事件标注。
- `app/components/fiction/` 负责文明、光锥、势力图和叙事界面。
- `app/effects/` 负责显示效果和可开关的画面增强。
- 相机、镜头、浮点原点和物理状态到渲染坐标的转换由 Claude 维护。
- `public/models/` 负责航天器模型和画面资源。
- A7 负责同机位截图、像素测量和视觉回归。

### 共用范围

| 项目 | 维护方式 |
| --- | --- |
| `app/lib/astro/contract.ts` | Codex 起草，Claude 审核，双方同意后修改 |
| `docs/ROADMAP.md` | 两边分别维护所属小节，提交时记录涉及的验收项 |
| `package.json` | 修改前在阶段简报中记录原因和新增命令 |
| `kerrReference.test.ts` | 两边每个里程碑都执行 |
| `scripts/kerr-v4/validate.mts` | 两边每个里程碑都执行 |
| `docs/handoff/` | 记录阶段输入、交付物、误差、截图和已知限制 |

## 总体路线

F 线是当前科研主线。X 线采用后置顺序，X0 世界观文档可以在空闲时间准备，X1–X4 的实现从 F3 之后进入。

| 阶段 | 预计有效工作量 | Codex 交付 | Claude 交付 | 阶段出口 |
| --- | ---: | --- | --- | --- |
| F0 | 1 天 | 契约、假数据、交接文档 | 契约字段审核 | 契约可驱动画面读取 |
| F1 | 3–5 天 | UTC、TAI、TT、TDB、坐标和姿态 | 时间轴、单位显示、契约适配 | SOFA 时间误差小于 1 µs |
| F2 | 3–5 天 | DE440 读取、Chebyshev 插值、worker 服务 | 行星星历驱动画面 | Horizons 位置误差小于 1 km |
| F3 | 1–2 周 | 受力模型、DOP853、有限推力、事件检测 | 航天器模型、姿态、尾焰、轨迹带 | ISS、Juno 参考误差报告通过 |
| F4 | 1 周 | TLE/SGP4、OEM、Horizons 导入 | 发射、分离、地月转移回放 | 轨迹逐点和事件时刻对齐 |
| F5 | 1–2 周 | Lambert、porkchop、引力辅助、全星历精化 | 发射窗口热力图和转移预览 | 地火窗口 C3 与公开值相符 |
| F6 | 1 周 | GPS 钟差、Shapiro、光行时、1g 双曲运动 | A10 相机、双钟 HUD、假想航行标识 | 闭式解和光行差验收通过 |
| X0 | 0.5 天 | 原创世界观和机制边界 | 视觉语汇和界面边界 | 用户审阅设定范围 |
| X1 | 1–2 周 | 正则化三体积分、光照时间序列 | 多光源和气候可视化 | Burrau、8 字解和能量报告通过 |
| X2 | 1–2 周 | 确定性 agent、光锥信息传播、种子回放 | 信息波前和文明势力图 | 同一种子逐帧一致 |
| X3 | 2–3 周 | LLM 网关、动作校验、决策日志 | 叙事界面和决策时间线 | 违规动作全数拒绝，日志可重放 |
| X4 | 1 周 | 集合运行和统计结果 | 分布带和预测图 | 统计收敛报告通过 |

工作量是计划值。阶段出口以验证结果为准，按周数推进不构成完成判定。

## F0 交接与启动顺序

F0 的代码交付已经完成，下一步按以下顺序推进。

1. Codex 的审核修订通过 `f0-contract-response.md` 交给 Claude。
2. Claude 复核带 scale 的 TDB、参考中心、时间窗与反向时间接口。
3. Claude 使用修订 fixture 适配 C1/C2，Codex 开发 F1 时间转换与误差报告。
4. 两边从已记录的 A9+F0 共同基线继续，分别使用 3001 和 3002。
5. F1 联调时核对同一个 TDB 秒数对应的状态、UTC 和截图。

F0 的假数据是画面开发输入。它的 `provenance.source` 为 `fixture`，参考误差字段保持空缺。画面验收可以从它开始，物理验收需要等待 F1 和 F2 的真实结果。

## F0 审核修订

Claude 已在 `claude/f1-flight-visuals` 提交 C1/C2 画面工作，并写入 [`f0-contract-review-claude.md`](./f0-contract-review-claude.md)。审核结论把 B1–B4 和 N7 列为 F1 开工前的修订项。

### 修订后的共享语义

| 项目 | 采用方案 |
| --- | --- |
| 时间内部表示 | `ScaleTime` 使用 TAI、TT、TDB 各自的 J2000 秒数，秒数带 `scale` 标签 |
| UTC 表示 | 普通日期可以使用 `Date`，闰秒使用 `UtcCalendar.second >= 60` |
| 状态中心 | `ReferenceCenter` 为 `SSB` 或 `{ bodyId }`，进入 `StateVector` 和状态请求 |
| worker 边界 | `EphemerisService.prepareWindow` 返回 Promise，主线程使用 `EphemerisEvaluator` 同步读取时间窗内状态 |
| 反向时间 | `EphemerisService.fromTdb` 返回 UTC、TAI、TT、TDB 和差值字段 |
| fixture | 地心圆轨道，3,600 秒间隔，361 个样本，来源保持 `fixture` |

### F0 修订验收

- `contract.ts` 的独立 TypeScript 检查通过。
- `validate-astro-fixture.mts` 通过。
- 位置半径最大误差小于 `1e-6 km`。
- 速度最大误差小于 `1e-12 km/s`。
- Hermite 中点最大误差小于 `1 km`。
- Claude 重新适配 `TdbTime`、`ReferenceCenter` 和 `prepareWindow` 后，再进入 F1。

S4 的清洁集成流程记录在 [`s4-clean-integration-plan.md`](./s4-clean-integration-plan.md)。S4 作为独立科研整合线推进，F1/F2 不等待 S4 合并。

## F1 阶段计划

### Codex 交付

1. 建立 UTC、TAI、TT、TDB 的明确表示和转换路径。
2. 使用闰秒数据覆盖闰秒前后、普通日期和历史日期。
3. 实现 ICRF、ECLIPJ2000 和 `IAU_<body>` 的转换。
4. 实现姿态方向和坐标变换的往返检查。
5. 将长计算接口设计成可交给 worker 的只读服务。
6. 添加 SOFA 参考样例和误差报告脚本。

### Claude 交付

1. 读取 `Trajectory` 和 `StateVector`，显示 UTC、TT、TDB 的当前值。
2. 为时间轴提供 UTC 与 TDB 的切换显示。
3. 在同一机位保存 F0 fixture 的前后截图，记录单位和时间标签。
4. 将坐标系名称和轨迹原点放入调试信息，方便联调时核对。

### F1 出口

- SOFA 样例绝对时间误差小于 1 µs。
- 四元数单位长度、旋转矩阵正交性和往返变换误差进入报告。
- F0 fixture 在 3001 端口可读取。
- Claude 组件只 import 契约和 fixture 类型。
- `kerrReference.test.ts`、`scripts/kerr-v4/validate.mts` 保持通过。

### F1 交接文件

- `docs/handoff/f1-brief.md`
- `docs/handoff/f1-validation.md`
- `scripts/validate-astro-time.mts`

## F2 阶段计划

### 数据门

DE440 下载已获批准，Claude 已下载 `de440s.bsp`，Codex 已核对其 32726016 字节大小、SHA-256 和 14 条段摘要。数据路径为 `D:\SolarSimData\ephemeris\de440s.bsp`，登记见 `user-decisions.md`。[NASA/JPL NAIF 文件目录](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/)

运行时通过 `SOLAR_SIM_EPHEMERIS_DIR` 指向仓库外数据目录。Git 中保存解析器、样例、清单格式和验证脚本。

F1、F2 已交付。Claude 的 C1/C2 契约适配与 C3 临时星历画面可以替换为真实 provider。E0 的 100 GB 目标用于后续实验和资源整理规划，每次任务按实际文件与临时占用检查空间。IAU GM 默认切换已执行，DE440 状态可独立读取和验算。

### Codex 交付

1. 读取 DE440 Chebyshev 段。
2. 对段选择、归一化时间、多项式求值和边界时刻写单元测试。
3. 将结果转换为 `EphemerisEvaluator.bodyState` 的 `StateVector`。
4. 在 worker 中缓存只读星历段，发布契约对象。
5. 生成 Horizons 对照报告，包含目标、时刻、参考状态、插值状态和位置误差。

### Claude 交付

1. 让行星位置读取 `EphemerisService` 的契约结果。
2. 保留 F0 fixture 作为离线画面回归输入。
3. 时间轴同时显示 UTC 和 TDB。
4. 在相同时间、相同机位保存星历驱动前后的截图，并记录像素测量。

### F2 出口

- 选定行星和采样时刻对 Horizons 的位置误差小于 1 km。
- 同一 `id`、`tdb`、`frame` 重复调用得到逐分量一致的结果。
- 轨迹组件读取契约对象，星历解析和 Chebyshev 实现留在 Codex 范围。
- 误差报告包含数据版本、中心、参考系、时间尺度和最大误差。
- 画面截图与 F2 报告使用相同的时刻和机位。

### F2 交接文件

- `docs/handoff/f2-brief.md`
- `docs/handoff/f2-de440-validation.md`
- `scripts/validate-de440.mts`

## F3 阶段计划

F3 是从行星星历到真实航天器动力学的分界。行星位置由 F2 的 `EphemerisService` 提供，航天器状态由 F3 的受力模型和积分器产生。

### Codex 交付

- 中心引力、第三体、J2 到 Jn、太阳光压和大气阻力。
- 有限推力、Isp、质量流量和姿态相关的推力方向。
- DOP853 和步长控制。
- 近拱点、SOI、进出地影、燃烧起止和分级事件。
- `Trajectory` 样例、参考误差报告和事件时刻报告。

### Claude 交付

- 航天器 glTF 和姿态读取。
- 轨迹带、推力颜色、尾焰亮度和事件标注。
- 近距离视角的浮点原点转换。
- 轨迹的真实比例、显示放大开关和常驻说明。

### F3 出口

- ISS 通过 Vallado 标准 SGP4 测试向量对照。
- 低轨数值积分对 GMAT 参考。
- Juno 或新视野号完成 30 天 Horizons 对照。
- 质量、推力、事件和姿态字段与契约一致。
- 地球近旁镜头的浮点原点测量无明显抖动。

## F4 阶段计划

### Codex 交付

- TLE 和 SGP4 导入。
- CCSDS OEM 解析和单位转换。
- Horizons 航天器星历导入。
- ISS、星链、旅行者、新视野号、JWST、Artemis I Orion 和天问一号的输入适配。
- 真实轨迹、事件清单和逐点误差报告。

### Claude 交付

- 发射、分离、地月转移和返回段镜头。
- 事件时间轴和来源显示。
- ISS 与星链的轨迹密度控制。
- 多轨迹切换和数据源切换界面。

### F4 出口

- 轨迹点与源数据逐点比较。
- 事件时刻在规定容差内对齐。
- TLE、OEM、Horizons 的来源显示与契约一致。
- 任务回放可以使用 fixture 和真实数据两种输入。

## F5 阶段计划

### Codex 交付

- Lambert 求解和边界条件检查。
- 地火窗口的 C3 网格。
- 圆锥曲线初解与全星历精化。
- 引力辅助候选窗口和误差报告。

### Claude 交付

- 发射窗口热力图。
- 可拖动的转移轨道预览。
- C3、飞行时间、出发日期和到达日期显示。
- 参考值和当前计算值的同屏比较。

### F5 出口

- 地火窗口 C3 与公开参考值比较。
- 网格边界和单位进入数据清单。
- 拖动预览读取计算结果，画面层保存显示状态。
- 轨迹的显示夸张保持开关状态和文字标记。

## F6 阶段计划

### Codex 交付

- GPS 钟差模型和单位报告。
- Shapiro 延迟和光行时计算。
- 1g 恒定固有加速度的双曲运动解析解。
- 固有时和坐标时轨迹字段。
- 真实任务和假想航行的来源标记。

### Claude 交付

- A10 相对论相机接入航天器视角。
- 固有时与坐标时双钟 HUD。
- 假想航行模式的常驻标识。
- β = 0.9 场景的光行差和色移可视化。

### F6 出口

- GPS 钟差与目标参考值比较。
- Shapiro 延迟与解析计算比较。
- 双曲运动与闭式解比较。
- β = 0.9 的光行差测量误差小于 0.1°。

## X 线计划

### X0 世界观文档

X0 可以提前准备，内容包括原创文明、天体和技术机制，参数的物理含义，反事实参数的显式标记，以及公开站点的名称和素材边界。X0 的交付由用户审阅后进入 X1–X4。

### X1 混沌三星系统

Codex 负责正则化积分、Burrau 问题、8 字解、能量误差和 Lyapunov 时间。Claude 负责多光源阴影、行星昼夜和气候表现。两边通过轨道和光照时间序列连接。

### X2 文明 agent

Codex 负责确定性规则、随机种子、探测半径、信号传播和事件流。Claude 负责光锥、信息波前和文明势力图。验证重点是同一种子逐帧一致，以及信息到达时刻满足距离除以光速。

### X3 LLM 叙事 agent

进入 X3 前先由用户确定 API 提供方、模型、单次和月度费用上限、限流策略与密钥存储方式。Codex 负责网关、结构化动作、合法性校验和重放日志。Claude 负责提议、接受、拒绝和物理原因的界面呈现。

### X4 集合统计

Codex 负责上千种子运行、分布摘要和收敛报告。Claude 负责分布带、扇形预测图和可追溯的种子筛选。

## 两边的开发协议

### 阶段开始

阶段开始时生成一份短简报，包含以下内容。

1. 当前基线提交和 worktree 路径。
2. 本阶段的一个主要目标。
3. Codex 和 Claude 的文件范围。
4. 交接物的字段和文件路径。
5. 物理验收和画面验收的具体阈值。
6. 依赖的外部数据和用户决策。
7. 阶段结束时的停止条件。

执行中的 Codex 或 Claude 只接收当前简报、契约和必要的历史交接文件。

### 分支与 worktree

| 角色 | 分支命名 | worktree | 开发端口 |
| --- | --- | --- | ---: |
| Codex | `codex/<stage>-<topic>` | `D:\CodexWorktrees\<stage>\next-web` | 3002 |
| Claude | `claude/<stage>-<topic>` | Claude 自己的独立 checkout | 3001 |
| 联调 | `codex/<stage>-integration` | 从 Codex 阶段分支创建 | 3002 |

每个阶段以一个明确基线开始。现有未提交改动记录在阶段简报里，阶段提交只包含本阶段文件。

### 并行开发

Codex 先提交契约和 fixture。Claude 先用 fixture 做画面。Codex 继续写真实引擎和报告。契约经过审核后进入冻结状态，字段变化通过短记录提出，双方确认后进入新的提交。

Claude 的组件读取 `contract.ts`、fixture 和已经发布的 JSON。积分器内部数组、Chebyshev 段、SPK 解析器和受力模型私有类型由 Codex 内部使用，组件接口保持契约化。Codex 的验证脚本读取科学数据和参考数据，画面截图作为联合验收输入。

### 联调日

联调采用四步。

1. 用 fixture 在 3001 与 3002 分别运行，检查字段、单位、事件和时间轴。
2. 将 fixture 替换为真实服务输出，保存替换前后的契约样本。
3. 运行 Codex 误差报告和 Claude 同机位截图，记录同一个 TDB 时刻。
4. 从 Codex 阶段分支建立 integration 分支，合并 Claude 的画面提交，运行共同检查。

物理误差异常进入 Codex 任务。像素误差异常进入 Claude 任务。两类结果都写入当前阶段的交接文件。

### 里程碑提交

每个阶段至少产生以下三类提交。

- 契约或科学引擎提交。
- 画面提交。
- 联调和报告提交。

提交消息使用 Conventional Commits。每个提交的正文记录它推进的路线图编号和验收项。阶段结束后保留 integration 分支，方便回退和继续开发。

## 契约变更协议

`contract.ts` 是共享边界。字段变更采用以下顺序。

1. 提出字段、单位、生产者和消费者。
2. 在当前阶段简报中写出一个 JSON 样例。
3. Codex 添加类型和生产端检查。
4. Claude 用组件读取样例并记录显示需求。
5. 双方确认字段语义后提交。
6. 联调使用旧样例和新样例各运行一次。

字段的删除、单位变化、坐标系变化和四元数方向变化都需要新交接说明。显示层的放大、加粗、尾焰增强和轨迹线增强通过显示选项表达，并带有 UI 标记。

## 验证清单

### Codex 每阶段检查

- 参考数据来源、版本、单位和时间尺度有记录。
- 误差报告包含最大值、均方值或适用的误差指标。
- 输入边界、采样间隔、积分步长和失败原因有记录。
- 生成的状态向量保持 float64。
- fixture、真实数据和失败数据的来源标记可区分。
- `kerrReference.test.ts` 通过。
- `scripts/kerr-v4/validate.mts` 通过。
- 阶段 worktree 只包含本阶段变更。

### Claude 每阶段检查

- 画面读取契约字段和来源标记。
- 同机位截图包含时刻、坐标系和数据源信息。
- 像素测量方法、阈值和原始图像路径有记录。
- 显示增强可以切换，并在界面中说明。
- 近距离镜头使用浮点原点转换。
- 画面组件没有导入积分器和星历解析器内部模块。
- 3001 端口可以独立运行 fixture。

### 联合检查

- 3001 和 3002 对同一个 fixture 给出一致的时间、位置和事件顺序。
- 真实服务替换 fixture 后，组件 API 无需改动。
- 科学误差报告和像素报告的时刻一致。
- 合并后的 integration 分支可以构建并启动。
- 共享测试保持通过。

## 当前执行队列

### 现在

1. Codex 提交 B1–B4/N7 契约修订和 fixture 验证。
2. Claude 复核 `TdbTime`、`ReferenceCenter`、`prepareWindow` 和 `fromTdb`。
3. Claude 的 F1 画面线创建基于 A9 主线的 candidate，保留 C1/C2 工作。
4. IAU GM 默认切换已按用户批准完成，Claude 接续受影响画面基线。
5. 按实际占用复查 F2 数据空间，登记下载信息。

### 当前可并行推进

1. Codex 开始 F1 时间与坐标实现，并可同步开发 F2 解析器和 worker。
2. Claude 复核修订契约并适配 F1 时间轴和状态显示，C3 使用临时星历服务推进。
3. 两边保持修订后的 F0 fixture 作为稳定联调输入。

Claude 的重放候选和待适配字段记录在 [`f1-rebase-candidate.md`](./f1-rebase-candidate.md)。候选分支已完成 Git 重放，画面侧仍需把旧 JD number 读取改为新的 `TdbTime`。

### F1 通过后

1. Codex 提交 F1 误差报告和 F2 数据门记录。
2. 使用已批准并核验的 DE440 文件信息。
3. Codex 用获确认的 DE440 数据完成读取、插值和 Horizons 对照验收。
4. Claude 让行星位置读取 `EphemerisService`。

### F2 通过后

1. 双方冻结 F1–F2 契约。
2. Codex 生成 F3 短简报和第一条 ISS/Juno 轨迹 fixture。
3. Claude 开始航天器模型和轨迹带。
4. F4 与 F5 等 F3 轨迹出口通过后再拆分并行。

### F3 以后

F4 和 F5 可以在 F3 通过后并行。F6 使用 F1 的时间尺度和 F3/F4 的轨迹。X0 可以准备文档，X1–X4 等 F 线主线稳定后进入。

### S4 独立整合

S4 已在独立 worktree 形成合并候选 `25b47d50`，包含三个冲突文件的合并和新运行误差报告。原 S4 worktree 保留 136 个未提交删除。迁移后出现的 3,186 个换行与 stat 差异已校正，暂存内容变化为 0。候选的定向测试、A11 和 Kerr 结果见 `docs/s4/integration-report.md`。

## 决策登记

| 决策 | 当前状态 | 负责人 | 影响 |
| --- | --- | --- | --- |
| IAU GM 修正 | 已批准，执行提交 `366a023e` | Codex | 十年误差已交付，Claude 接续画面对照基线 |
| DE440 下载 | 已批准并下载，SHA-256 已核对 | Claude 下载，Codex 使用 | 接续 F2 插值与 Horizons 验收 |
| E 盘清理 | 后续资源整理目标 | 用户 | 大型实验和内容资源按实际峰值占用安排 |
| A9 镜像迁移 | A9 提交已在 `5659bb82` 进入本地主线 | Claude | 继续完成天空层收口和联合验收 |
| 天空图缺失 | 待资源或部署线处理 | Codex/部署线 | 影响线上天空层回退 |
| S3 NR | 暂停 | 用户重新安排 | F 线保持当前执行窗口 |
| X3 付费 API | 待决定 | 用户 | 影响后端、费用和密钥设计 |
| S4 默认太阳 GM | 本轮采用已批准的 IAU 名义参数 | Codex | 完整报告见 `docs/s4/solar-gm-validation.md` |
| C3 临时星历 | 可以使用 Claude 的 provisionalEphemeris | Claude | F2 通过后替换为真实服务 |

## 阶段简报模板

后续每一阶段复制下面的结构，填写实际基线和验收值。

```markdown
# <阶段> 阶段短简报

## 当前输入

- 基线提交
- 契约文件
- fixture 或真实数据
- 参考数据和来源

## Codex 交付

- 文件范围
- 引擎功能
- 误差报告

## Claude 交付

- 文件范围
- 画面功能
- 同机位截图和像素报告

## 交接物

- 数据文件
- 类型或 schema
- handoff 文件

## 验收门

- 物理阈值
- 画面阈值
- 共同测试

## 保护范围

- 当前阶段维护的目录
- 共享文件变更方式
- 需要用户决定的外部条件

## 停止条件

- 验收通过时提交
- 验收失败时保留报告并暂停下一阶段
```

## 依据文件

- [`AGENTS.md`](../../AGENTS.md) 规定 Next.js 指南读取、目录归属、物理与画面验收、磁盘检查和 Kerr 验证。
- [`docs/ROADMAP.md`](../ROADMAP.md) 的下一阶段规划定义 F/X 阶段、交接物、端口和协作节奏。
- [`f0-f2-brief.md`](./f0-f2-brief.md) 定义当前 F0–F2 执行包。
- [`f0-contract-review-claude.md`](./f0-contract-review-claude.md) 记录 B1–B4、N7 和 C1/C2 的审核结果。
- [`s4-clean-integration-plan.md`](./s4-clean-integration-plan.md) 记录 S4 的清洁集成和冲突处理。
- [`contract.ts`](../../app/lib/astro/contract.ts) 定义当前共享类型。
- [`validate-astro-fixture.mts`](../../scripts/validate-astro-fixture.mts) 验证 F0 fixture 的时间、轨道和 Hermite 插值一致性。
- [`f1-rebase-candidate.md`](./f1-rebase-candidate.md) 记录 Claude C1/C2 的 A9+F0 重放状态和适配项。
- [`f0-contract-response.md`](./f0-contract-response.md) 汇总本次审核修订、fixture 数值结果与 Claude 接续步骤。
