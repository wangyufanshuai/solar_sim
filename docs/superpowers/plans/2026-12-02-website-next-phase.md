# 网站下一阶段分工与实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在暂停 S3 后，先收口 X6 回放，再完成 JWST 日地 L2 晕轨道页面、美 12-b 显示补偿和旧候选清理，保持物理数据与画面实现完全分离。

**Architecture:** Codex 维护 `app/lib/astro`、`app/lib/flight`、`app/lib/fiction/sim`、`app/workers`、数据脚本和误差报告。Claude 审核交接字段并负责视觉验收。CC（Claude Code）在 Claude 的 E 盘工作树和 3001 端口实现 `app/components/flight`、`app/components/fiction`、`app/effects` 和镜头代码，页面只读取 Codex 交付的数据。

**Tech Stack:** TypeScript、Next.js App Router、React Three Fiber、DOP853、DE440、CSPICE/Horizons 对照、Vitest、Playwright。

**Spec:** `docs/handoff/claude-next-plan.md` 的“下一批分工（2026-11-30）”和“用户暂停 S3，转回网站开发”记录。

## Global Constraints

- S3 保持暂停，任何 S3 结果都标记为“部分结果、无结论”，不进入网站验收。
- Codex 使用 `D:\CodexWorktrees\solar-f0-f2-contract\next-web` 和 3002 端口。Claude/CC 使用 `E:\86137\myai\solar_sim\next-web` 和 3001 端口。
- 不修改对方工作树，不覆盖用户未提交文件。当前 Claude 工作树中的 `next-env.d.ts`、`tsconfig.json` 和未提交 `jwstHalo.ts` 不直接合并。
- 原始科学数据放在 `D:\SolarSimData`。每个文件在交接中记录实际文件名、来源 URL、字节数和 SHA-256。
- 不创建 `V###`、`v###` 或版本后缀文件。每个里程碑一个本地提交。
- 物理数据、轨迹、事件和误差由 Codex 产出。页面只能读取契约或冻结夹具，不能调用积分器、修改状态向量或改变事件时刻。
- 页面改动必须提供同机位截图和像素或反投影测量。物理改动必须提供独立参考误差。
- 本阶段以本地生产候选和本地源码快照为交付。

## Roles and Boundaries

### Codex

- X6 回放容差和确定性重放，目录为 `app/lib/fiction/sim` 与对应测试、脚本、交接文档。
- F9 JWST 数据和模型，目录为 `app/lib/flight`、数据夹具、`scripts/flight` 和 `docs/handoff`。
- 维护 `Mission`、`Trajectory`、`Ephemeris` 和 F9 数据接口。
- 运行 Node、CSPICE、Horizons 数据校验和物理误差报告。
- 不修改 `app/components/flight`、`app/components/fiction` 和视觉效果。

### Claude

- 审核 Codex 的 X6 和 F9 数据字段是否足够画面使用。
- 决定页面信息层级、标签、镜头和显示补偿的视觉规则。
- 执行最终同机位截图、像素测量和页面验收。
- 不直接改动积分器、轨迹夹具、星历解析或物理常数。

### CC（Claude Code）

- 在 Claude 工作树中实现页面和效果代码，使用 3001 端口。
- X6 只删除页面临时回退提示和跨引擎黄色提示，保留 Codex 的严格重放结果。
- F9 创建 `/flight/jwst` 页面，读取 Codex 的冻结数据接口，展示模型轨道、JWST 参考轨道和误差曲线。
- 美 12-b 只在火卫一或火卫二近景增加显示层曝光补偿，补偿必须有开关和“显示补偿”标签。
- 旧候选链只清理页面和视觉入口，清理前输出引用清单，保留 Kerr/A8 和当前正式页面。

## Handoff Interfaces

### X6

Codex 提供 `replayFictionAgentDecisionLog` 的确定性重放结果。比较规则如下。

- 提议文本、结论、拒绝原因、事件顺序、键集合、数组长度和布尔值严格相等。
- 由 `Math.exp`、对数或双曲函数产生的派生有限数值允许最多 4 ulp。
- 非有限值、缺失字段、结构变化和超过 4 ulp 的数值仍然失败。
- CC 只读取比较结果和重放时间线，不在页面中重新运行物理规则。

### F9 JWST

Codex 交付 `JwstHaloData` 冻结数据，至少包含以下字段。

- `schema`、`source`、`sourceSha256`、`timeSystem`、`frame`、`center` 和 `approximation`。
- `model`，包含 Sun–EMB CR3BP 质量参数、L2 位置、晕轨道周期、Jacobi 常数、采样节点和插值误差。
- `reference`，包含 JWST Horizons 节点、EMB 节点、历元和参考文件散列。
- `comparison`，包含逐历元模型位置、参考位置、误差、RMS、最大误差和拟合相位。
- 页面只能读取这个结构或其页面适配器。页面不导入 `correctHalo`、`propagate`、`dop853Step` 或 DE440 求值器。

### 美 12-b

CC 使用已有 `marsMoons` 位置和 `MarsArrivalCloseUp` 相机。显示补偿只作用于近景渲染的曝光或显示层材质，不写回卫星位置、轨迹、光照输入或物理亮度字段。关闭补偿时必须保持当前画面。

## Execution Order

### Task 1: X6 deterministic replay

**Owner:** Codex，随后 Claude/CC 删除页面回退提示。

**Files:**

- Modify: `app/lib/fiction/sim/fictionAgentGateway.ts`
- Test: `app/lib/fiction/sim/fictionAgentGateway.test.ts`、`app/lib/fiction/sim/fictionProbe.test.ts`
- Modify: `scripts/fiction/x5x6-timeline-check.mts`
- Modify: `app/components/fiction/TimelineView.tsx` only after Codex contract is accepted

- [x] 写失败测试，固定结构严格比较和派生数字 4 ulp 容差。
- [x] 对照既有浏览器失败回执。定向回归另外复现草稿错误接受输入漂移。
- [x] 在 replay 层实现容差比较，页面可直接调用共享加载器。
- [x] Claude 审核通过。CC 删除页面临时回退和黄色提示，统一使用共享加载器；三个数据集复测通过。
- [x] 运行 X5/X6 浏览器检查。三个数据集共 571 个时刻，非数值字段 0 差异，最大 1 ULP，旧回退调用 0。
- [x] 提交 `fix(X6): make fiction decision replay cross-engine deterministic`。

### Task 2: F9 JWST Codex data channel

**Owner:** Codex。

**Files:**

- Modify or move: `app/lib/flight/jwstHalo.ts`
- Create: `app/lib/flight/jwstHalo.test.ts`
- Create: `app/lib/flight/fixtures/jwst-l2-reference.json`
- Create: `scripts/flight/jwst-l2-assets.mts`
- Create: `scripts/validate-jwst-l2.mts`
- Create: `docs/handoff/f9-jwst-l2.md`

- [x] 从 `D:\SolarSimData\missions\jwst-20261201` 读取 EMB 和 JWST Horizons 文件。
- [x] 校验文件来源、字节数、SHA-256、TDB、ICRF、日心坐标和目标 ID。
- [x] 用 Sun–EMB CR3BP 求 L2 根和晕轨道，复用 DOP853。
- [x] 生成冻结夹具，经 `loadJwstHaloData()` 惰性读取。
- [x] 验收 Jacobi 漂移、半周期闭合、2,048 节点插值、SciPy 独立传播和 1,749 个 Horizons 逐日误差，见 [F9 交接](../../handoff/f9-jwst-l2.md)。
- [x] 提交 `feat(F9): deliver JWST halo orbit data channel`。

### Task 3: CC F9 page

**Owner:** CC，Claude 审核和验收。

**Files:**

- Create: `app/flight/jwst/page.tsx`
- Create: `app/components/flight/JwstHaloView.tsx`
- Modify: route proxy allowlist and route screenshot table
- Create: `scripts/flight/jwst-halo-check.mts`

- [x] 只读取 `JwstHaloData` 的显示字段。
- [x] 显示“圆型 CR3BP 近似”和 Horizons 参考来源。
- [x] 提供模型轨道、JWST 参考轨道、误差曲线、周期和 Jacobi 读数。
- [x] 页面采用以 EMB 为原点的日地共转系。
- [x] 同机位截图，最大标记反投影差 0.000037 CSS px，390 px 横向溢出为 0。[F9 页面回执](../../handoff/f9-jwst-l2.md#页面接线与验收)
- [x] 提交 `feat(F9): add JWST halo orbit view`。

### Task 4: 美 12-b display compensation

**Owner:** CC，Claude 视觉验收。

- [x] 先记录三个机位的基线，关闭与开关复位均逐像素一致。
- [x] 增加火卫一／火卫二近景的 +2 EV 显示补偿开关和常驻标签。
- [x] 同机位的物理光照输入、相机与全局曝光逐项相同。
- [x] `mars-limb-check.mts` 与 [12-b 同机位截图](../../handoff/m12b-mars-moons.md#近景显示补偿2026-12-02)通过。
- [x] 提交 `fix(美12): add labelled close-up display compensation`。

### Task 5: V590 candidate audit and cleanup

**Owner:** CC 执行页面清理，Codex 做只读引用审计。

- [x] 复核 [V590–V593 文件、路由、测试和脚本引用清单](../../handoff/m4-dead-file-audit.md#v590v593-退役复核2026-12-02)。
- [x] 复用 `f33d64ab` 的 112 个文件删除记录，四个旧页面与链独占测试均未恢复。
- [x] A8/Kerr、正式页面和其余候选及其依赖在本次审计中均保留。
- [x] 运行 TypeScript、flight/fiction/Kerr 定向测试、A7 和路由检查。Vitest 715 项通过、2 项跳过，A7 为 96/96，四条旧入口在本地生产候选上均返回 307 到首页。
- [x] 提交 `docs(美4): verify retired candidate routes`。

### Task 6: publish preparation

**Owner:** Codex，Claude/CC 做最终页面回归。

- [x] 扫描发布源码及生产产物，核对环境文件、令牌格式与私钥标记。
- [x] 生成本地源码快照 `4490be55` 和排除清单，核对 `Source-Commit` 与归档散列。
- [x] 保留旧快照和旧槽，实测旧槽可启动。回执记录 DeepSeek 密钥的作废状态待服务商后台核实。
- [x] 本地生产候选路由验收 32/32，JWST、X6、DE440 与火卫同机位像素检查通过。[生产回执](../../handoff/website-next-release.md)

## Review Focus

- F9 坐标中心是否明确为 Sun–EMB，页面是否误把日心轨迹当成地心轨迹。
- JWST 近似模型和 Horizons 参考是否在页面中明确区分。
- X6 容差是否只放宽派生浮点，避免掩盖事件或决策差异。
- 美 12-b 显示补偿是否影响物理数据或误差报告。
- V590 清理是否删除了仍被 A8/Kerr 或正式页面引用的文件。

## 开工基线

- S3 已暂停，NR 仓库提交 `603139b` 只代表“暂停、无结论”。
- F7/F10 和美 10–12 已有本地交付。Codex 物理工作树为 `a7ed0fb3`，Claude 计划分支已到 `3716f49a`。
- JWST Horizons 数据已在 `D:\SolarSimData\missions\jwst-20261201`，文件为 EMB 346,287 字节、JWST 348,775 字节。
- Claude 工作树中已有未提交 `app/components/flight/jwstHalo.ts`，只能作为算法参考，不能直接合入。
- 开工时公网版本记录为 `f10-591d0040bd0d`。

## 本地收口

集成源码 `f81aef32` 已通过本地生产验收。E 盘候选使用 3002 端口，BUILD_ID 为 `Mn26nn-mjpC7ZvzmDLvoj`。[验收、源码快照与回滚记录](../../handoff/website-next-release.md)
