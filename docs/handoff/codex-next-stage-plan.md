# Codex / Claude 下一批开发简报

2026-11-18。Codex 工作树为 D:\CodexWorktrees\solar-f0-f2-contract\next-web，分支 codex/f1-time-scales；Claude 为 E:\86137\myai\solar_sim\next-web，分支 claude/f1-flight-visuals-a9-candidate。保持 Codex 3002、Claude 3001 的分工，不重启或覆盖对方正在使用的服务。

本轮目标是收口 F6-v 接口，并逐批补足 F4/F5 数据能力。每个批次独立提交和验收。下表的工作量是开发估算，完成由验收决定，不是日历承诺。

| 顺序 | Codex 交付 | Claude 并行工作 | 出口 |
| --- | --- | --- | --- |
| P0，已联调 | R6 校验器已在 9bbd04ea 本地交付，ISS 质量标为 modeled | F6-v 与 C6 已提交，页面使用正式校验器 | 相同 4,097 点世界线通过正式校验，三种 R6 畸变被拒绝 |
| P1，Codex 已验收 | ISS OEM、ISS TLE、Starlink 回放窗口的有限圆盘进出影 | 事件列表按半影、本影标注推导来源 | 28 个进出事件的次序与方向全部一致，最大时差 0.908 ms |
| P2，Codex 已验收 | F5 精化 worker 的活动请求、硬取消、有界缓存与失败语义 | 在 /flight/windows 接选择和请求状态 | 真实浏览器中三个成功格点、失败、取消与 Node 对照 |
| P3，Codex 已验收 | GP/OMM JSON 解析、固定目录资产、SGP4 多星 worker | 接密度控制、实例化绘制、图例与选择 | 六位编号保真，固定输入可重放，500/2000/全快照性能实测 |

Codex 在独立工作树中推进 P1–P3。画面接入沿用现有分工。

## 0. 当前证据与允许复用的接口

- Claude 已提交 F4-c′ 1f2bc3a5 与 F5-v 75ccd67a；R6 审核为 96b2b422。F6-v 已提交 f66308bb，Claude 合入 9bbd04ea 后在 4406d4a2 换用正式校验器。
- EphemerisService.prepareWindow / EphemerisEvaluator.bodyState / PreparedDe440Window 与 evaluatorFromWindow：app/lib/astro/contract.ts、de440Ephemeris.ts。worker 传系数和普通数据，不能传类实例或函数。
- importMission / createMissionReplay / sampleMissionIcrf / derivePeriapsisEvents：app/lib/flight/missionReplay.ts。保留原生时标/坐标帧到 ICRF 的显式转换、段边界和来源说明。
- refineLambertTransfer / LambertRefinementRequest / LambertRefinementResult：app/lib/flight/lambertRefinement.ts。worker 包装和状态协议见 `f5-refinement-worker.md`；页面接入仍待 Claude。
- parseTleCatalog / importTle：app/lib/flight/tleImport.ts。只支持 TLE，不能把 OMM JSON 冒充 OEM 或 TLE 输入。
- eclipseClearance：app/lib/flight/spacecraftForces.ts。现有 F3 实现是球形遮挡体加点太阳，没有半影，不能直接称为新的有限太阳圆盘参考模型。
- F6 已有 4,097 点 JSON、CSPICE/Decimal/RK4 报告；R6 的新接口见 f6-contract-response.md。

## P0：解除 F6-v 接口阻塞

采用 R6 已审核的共享类型、可选 sampling 和统一校验器，保留 SI 单位、两个相对钟与局部轴。旧类型名字只做重导出别名，避免打断正在开发的视图。新的组件类型引用来自 contract.ts，加载 JSON 时用 requireSampling: true。

ISS OEM 的 COMMENT MASS 统一标为 modeled。它不证明是遥测质量。只更正来源标签，不修改质量数值或回放状态。详情和验证方法见 f6-contract-response.md。

F6-v 的双钟和 A10 像素验收见 Claude 的 f6-v-relativistic-hud-camera.md。C6 用 validateLocalRelativisticTrajectory(m.default, { requireSampling: true }) 的返回值更新状态，并移除了临时检查。Codex 侧已复跑 44 项定向测试并通过严格类型检查。

## P1：ISS / Starlink 进出影事件

### 交付与语义

先发布事件请求/结果草案和短时假事件给 Claude，再实现物理算法。优先覆盖现有 ISS OEM/TLE 与 6 小时 Starlink 回放，避免先铺全任务数据库。

输入包括受测回放段、TDB 搜索区间、遮挡体、太阳半径、形状模型、搜索步长/容差与星历版本。所有几何统一到同一 ICRF/TDB 事件时刻。

默认模型是有限太阳圆盘与球形地球。分别求半影外接触与本影边界，不能只靠每个回放样本的阴影布尔值。沿发布的回放 ICRF 节点做三次 Hermite 插值，逐段搜索。起止与 Claude 的三个回放一致。搜索窗口开始就在阴影里时，发布初始状态，不在窗口边缘伪造一次进入事件。

沿用 eclipse-in/out 时必须注明它表示半影外接触或本影边界。模型、阶段、来源和容差先写入独立结果类型供双方审核，禁止在同一种事件中混用边界。保持“推导”标注，与近地点推导和源文件事件分开。

### 参考与验收

使用相同的回放 Hermite 节点、球半径和几何光行时设置，逐事件对照 CSPICE `gfoclt_c` ANY/FULL。另运行 PCK 三轴椭球并报告形状造成的时刻变化。实际数据与复跑入口见 `f4-eclipse-events.md`。

验收包括：进入/离开根方向、临界相切/无食、半影和本影顺序、窗口起始在影中、数据段边界；同模型参考时刻差 <0.1 s。交付事件 JSON、初始照明状态、测试与逐事件误差表。F3 旧点太阳受力模型保持明确标签，其修改另走物理验收。

文档依据：[NAIF gfoclt_c](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/cspice/gfoclt_c.html)。

## P2：选中哪个格点就精化哪个格点

认可 /flight/windows 独立页面。地心近景与日心 AU 图分开符合坐标尺度需求，无须把页面搬回 /flight。代理白名单变更随 Claude 已提交的路由测试一起联调，不复制修改其正在开发的文件。

真实 Edge worker 已验证 310/320/330 天三个选择，最大到达残差 2.072 m，Node 同请求逐点最大位置差 0.059 m。已实测缓存、失败分支、选择替换和 AbortSignal 硬取消。接口和复跑命令见 `f5-refinement-worker.md`。

同一日心参考中心用于 Lambert 初筛和精化起算。4,323 格已重算，最低仍为 2028-11-30 / 320 天，C3 为 9.018890 km²/s²。Claude 更新静态网格数据时从该资产生成。

热力图仍表示 Lambert 初筛的 C3，精化 C3 单独显示，不悄悄改写网格最低值。原始样本一致性与 SVG 显示量化分开验收：Claude 当前约 8100 km 的反投影差来自 0.01 px 的显示量化，不能算作积分误差，也不能把 SVG 反读值宣称为公里级逐点一致。

## P3：卫星目录交付

现有 D:\SolarSimData\missions\tle\starlink.tle 为 2026-11-17 下载快照，1,781,640 字节，SHA-256 c2f7606a9ff90303184c4cda370a9a7547d0e621f56f47282c221501a7a4d886。保留它做重复回放和 TLE 对照，不将其称为涵盖最新全部对象的目录。

CelesTrak 官方说明新增六位编号不再能用 TLE 完整表达，因此长期入口采用 OMM 字段的 GP JSON（FORMAT=JSON），catalogId 保留为字符串。现有 OEM 导入器处理的是状态向量，不能复用成 OMM 根数导入器。

采用受控版本快照和静态资产 manifest：来源 URL、下载时间、根数历元范围、对象数、字节数、SHA-256、格式与 revision。生产可与 DE440 使用同一静态资产/CDN 机制，浏览器加载一个版本目录；不让每个浏览器逐星请求 CelesTrak。更新为手动受控刷新，未刷新时明确显示快照与根数历元，不能标成遥测实时位置。下载新 OMM 前先给出文件、来源、大小；本轮不下载或发布新数据。

归档目录已打包为 10,605 条 GP/OMM 格式记录，生产可把同一版本目录放在静态资产源。开发入口、校验协议和误差见 `f4-gp-catalog.md`。浏览器实测 500 / 2,000 / 全快照的 worker 往返中位数分别约 1.10 / 1.95 / 6.90 ms。代码也通过六位编号的合成记录和 Vallado 标准向量验证。CelesTrak 当前原生 GP JSON 快照的取得与刷新为下一次数据发布。

## 后续：真实火箭与科幻模拟

Artemis/SLS 真实发射回放单独做来源清单，报告文件/覆盖范围/许可/大小后再下载。只有轨迹或 Horizons 位置不能提供真实发动机推力、分级质量和燃料；这些需要各自来源。已有合成有限推力演示保持合成标签。真实大气内火箭动力学需要另行明确大气、地球自转和推进模型，不能靠补一个分级标签宣称完成。

F6-v 联调和 P1/P2 数值交付后，可以把下一份 Codex 简报转到 X1 的 Burrau/8 字解与能量误差，再做 X2 的确定性规则 agent、光速因果和种子回放。无需等待 SLS 资料才开始 X1。Claude 的 5e89195e 已记录用户批准 X0 世界观参数；X3 付费 API、预算、密钥和部署到该阶段再决定。本轮没有创建这些新目标。

## 每批共同的交接与回归

每批先交类型/假数据，再交真实实现与参考误差，最后合入 Claude 已提交的 UI 做同机位验收。保持独立工作树；不打包未提交的美术修改、不更改质量/状态来改善画面、不推送或部署。新增 package.json 依赖改动先说明；本轮没有依赖改动。

本轮收口复验为 28 个测试文件、256 项，通过严格 TypeScript 检查、Kerr GPU 和 A7 96/96。Kerr 极端配置仍与既有基线一致，分类一致率 99.975586%，一条光线耗尽步数。F4、F5 和 GP 的参考及浏览器结果分别链接于 `codex-next.md`。Claude 的页面接入与同机位像素测量随各自画面提交验收。
