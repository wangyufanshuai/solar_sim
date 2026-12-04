# C21 深空页面与工程工作台联调收口计划

> For agentic workers: use the repository execution-plan workflow. Steps use checkbox syntax for tracking.

目标　在不改变物理数据和 CC 页面实现的前提下，合入 CC 的 F9/F10 页面接线，修复受跟踪脚本的类型错误，完成深空页面、第三体画面和生产候选的联调验收。

当前基线　CC 分支 claude/f9-voyager 已到 1b3ea299，其中包含 Codex 数据提交 ea29c97c，以及 4c10c780、286e54d6、1b3ea299 三个页面接线提交。Codex 工作树仍在 ea29c97c。

架构　Codex 只维护数据、Worker、脚本、误差报告和交接文档。CC 页面读取 VoyagerData、NewHorizonsData 和 thirdBodyPositions。页面不调用积分器或修改状态向量。

## 全局约束

- 使用 D:\CodexWorktrees\solar-f0-f2-contract\next-web。开发检查使用 3002，生产候选与旧槽回滚使用 3022、3023。
- 合并 CC 前检查祖先关系和工作区改动。保留 next-env.d.ts、.tmp/ 和既有未跟踪材料。
- 每个里程碑一个本地提交，不推送、不部署，不创建版本后缀文件。
- 不修改 app/components/flight/、app/components/fiction/，除非验收暴露接口错误且先记录原因。
- F9/F10 的物理数据以已冻结夹具和 DE440 对照为准。
- 生产候选只在本地构建，部署另行授权。

## Review Focus

- CC 分支必须包含 ea29c97c，避免重复合并或丢失 Worker 契约。
- 深空页面的三种任务选择不能改变原始夹具节点、事件时刻和近景投影。
- 第三体轨迹必须按 segmentId、sampleOffset 和样本 TDB 对齐，不能用页面重新求星历。
- MARS BARYCENTER 与旧连字符形式必须解析为同一个中心。
- F10 长任务验收必须在空闲机器或生产候选上重新测量，不能沿用开发机失败结果直接宣称通过。

## Task 1：集成 CC 页面提交

文件范围

- Git ref codex/f1-time-scales
- CC 分支 claude/f9-voyager，提交 1b3ea299

- [x] 确认 `ea29c97c` 是 CC 分支祖先，并核对新增页面、脚本、测试和交接文件。
- [x] 在 Codex 工作树接入 `1b3ea299`。计划提交后两端历史分叉，预演无冲突，使用保留两个父提交的合并 `0b1edb7d`。
- [x] 保留已有未提交材料，按文件提交 C21。
- [x] 核对候选源码的 `app/` 和 `public/` 与 CC 分支尖端一致，并记录提交关系。[集成回执](../../handoff/c21-integrated-acceptance.md#集成)

## Task 2：修复 F10 诊断脚本类型错误

文件范围

- scripts/flight/f10-diagnostics-check.mts
- TypeScript 受跟踪文件检查

- [x] 定位 `missionDiagnostics.ts` 的默认导入类型错误。
- [x] 在 `1cdba65d` 改用 `createRequire` 读取具名导出，脚本类型诊断 0。
- [x] 复跑 `mixedPointMass`、`artemisOpf`、`earthMars2028`，三项通过。[诊断回执](../../handoff/c21-integrated-acceptance.md#f10-诊断脚本)

## Task 3：F9 深空页面验收

输入

- D:\SolarSimData\ephemeris\de440s.bsp
- app/lib/flight/fixtures/voyager-flybys.json
- app/lib/flight/fixtures/new-horizons-flybys.json

- [x] 在 1440×1000 和 390×844 两种视口运行 `scripts/flight/deep-space-check.mts`，旅行者 1、旅行者 2 和新视野号六轮通过。
- [x] 54 次事件或最近点跳转 TDB 逐值相等，最大反投影误差 0.0001058926 px，页面错误、控制台错误和横向溢出为 0。
- [x] 核对黄道面外距离读数及新视野号的 PLU058 来源说明。
- [x] 复验路由与 `/flight` 入口。F9 联调回执提交为 `882f8fe1`。[F9 验收](../../handoff/c21-integrated-acceptance.md#f9-深空任务回放)

## Task 4：F10 第三体画面与 OEM 验收

- [x] 生产候选的第三体画面 15/15，最大标记误差 8.70415×10⁻¹⁴ px。
- [x] Artemis 和 2028 地火显示对应第三体，Apollo 圆轨道模型的 DE440 月球标记为 0，390 px 的横向溢出为 0。
- [x] 跑通 `scripts/validate-f10-runtime.mts` 的第三体位置、取消、打靶、OEM 和内存增长检查。
- [x] 在生产候选的 Edge 上运行 `scripts/flight/f10-mission-check.mts`，八次重算逐位匹配 Node，主线程超过 50 ms 的任务为 0。
- [x] F10 联调回执提交为 `0fbf5ca4`。[任务工作台与长任务](../../handoff/c21-integrated-acceptance.md#f10-任务工作台与长任务)

## Task 5：合并后的生产候选

- [x] 生产复验沿用 D 盘 Codex 独立工作树的 `standalone-full` 构建，ID 为 `KdtVpzpKm4K8ubNhLCdEx`。
- [x] 17 个入口、两个视口的 34 次导航通过，三条带 `mission` 参数的深空入口由 F9 六轮覆盖。
- [x] 完成 DE440 手机模拟加载与回退、F9、F10、X5/X6 和 A7/Kerr 定向检查。
- [x] 两槽普通文件扫描完成，凭据文件名、令牌格式、私钥标记的命中均为 0。
- [x] 保留旧槽位，验证 7 个既有入口及 24 个静态资源，并记录新旧 BUILD_ID 和散列。
- [x] 生产验收回执提交为 `830210fc`。[E1 本地生产候选](../../handoff/c21-integrated-acceptance.md#e1-本地-standalone-候选)

## Task 6：交接与阶段出口

文件范围

- docs/handoff/c21-integrated-acceptance.md
- docs/handoff/codex-next.md
- docs/superpowers/plans/2026-12-03-c21-integrated-acceptance.md

- [x] 交接记录包含 CC 与 Codex 提交、F9/F10 读数、生产候选身份和原始证据路径。
- [x] 生产候选长任务检查通过，记录浏览器环境、观察窗口和 Worker 重算耗时。
- [x] 更新 ROADMAP 的 F9/F10 结果和 codex-next 的交接入口。
- [x] 将执行计划与交接索引作为 C21 最后一个本地里程碑提交。

## 后续顺序

C21 收口后，CC 可以继续做深空页面的播放控制、B 平面显示和更细的任务镜头。Codex 只在出现物理接口缺口、生产回归或新的数据任务时继续开工。F7-a、F8-a、火卫正式 SPK 和新的大文件下载沿用各自的来源与批准记录。
