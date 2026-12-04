# Codex 续接入口

本批八项任务的提交与验收记录见下方 X4-a 至美 4 的小节。

2026-11-19 更新。F6 数值目标已完成；本轮先落实 R6 共享类型和 ISS 质量标注，随后按 `codex-next-stage-plan.md` 完成进出影、按格点精化和归档 GP 目录。工作目录 `D:\CodexWorktrees\solar-f0-f2-contract\next-web`，分支 `codex/f1-time-scales`，Codex 开发端口 3002。Claude 使用独立工作区和 3001 端口。Codex 维护物理、数据、worker、后端与误差报告，Claude 维护组件、相机、浮点原点、模型和画面。

## 当前已完成

- F1 `e974b42d` 时间尺度与固定惯性帧，771 个原版 SOFA C 样本，UTC 往返最大 0.477 µs。
- IAU 太阳 GM 默认修正 `366a023e`，报告 `docs/s4/solar-gm-validation.md`。
- F2 DE440 SPK Type 2、系数窗口 worker、PCK00011 朝向、Horizons/CSPICE/真实 Edge worker 验收，入口 `f2-de440.md`。
- F3 DOP853、有限推力、质量流量、干质量、分级与精确事件，Kepler/SciPy/GMAT/Horizons 报告，入口 `f3-spacecraft-dynamics.md`、`f3-external-validation.md`。
- P0 +X 推力轴 `6fd47d2b`、P1 CDN manifest/hash loader `bffddb77`、P2 PCK metadata `cdde708f` 已提交。Claude 的 C0/C1/C2 也已提交，C2 为 `fe78bbac`。
- F4 和 F5 已在收口审计后完成。F6 页面已在 Claude 的 4406d4a2 切换到正式校验器。

## F4 已闭合（`e4e734ec`、`dce55616`）

已实现统一 TLE/SGP4、OEM KVN/XML、Horizons API/CSV 入口，显式 TEME/EME2000 → ICRF 转换，以及现有 Trajectory 契约适配。共享 contract.ts 和 Claude 视觉目录未修改。详见 `f4-real-mission-import.md`。

5,403 行 NASA ISS OEM 文本/XML 对照、31 行 Horizons 对照、603 行 Vallado 正常向量和 28 个 SOFA 坐标参考通过，边界案例另列。OEM 8 分钟抽稀的三次 Hermite 最大差 1.5305 km，边界保护七阶 Hermite 降到 0.001816 km。已生成 ISS、Starlink、Juno 三份真实回放夹具，近拱点推导事件保留来源标记。定向回归、严格类型检查、Kerr GPU 和 A7 96/96 继续保持通过。报告见 `f4-mission-import-validation.json`、`f4-regression.json`。

F4 的出口条件已满足。三类输入的目标/中心、TDB 时标、来源帧、误差报告和回放辅助状态均有证据，真实夹具已可供 Claude 的 `/flight` provider 接入。源任务机动事件清单和更大规模星座覆盖属于后续增强，不改变本次 F4 出口。

## F5 已闭合

1. 实现 Lambert 转移求解和发射窗口边界检查，先交纯数值接口和解析/外部参考对照。
2. 计算地火窗口 C3 网格，保留日期、单位、参考中心和求解失败原因。
3. 再加入全星历精化和引力辅助候选，交给 Claude 做热力图和可拖动预览。

Lambert 和窗口网格第一里程碑已提交为 `2236c130`，独立端点报告为 `5dccb94a`。DE440 地火初筛当前最小点是 2028-11-30 出发、320 天、日心初筛 C3 9.018890 km²/s²。全星历日心段精化报告为 `f5-de440-refinement.json`，近行星段使用显式影响球排除近似。引力辅助候选报告为 `f5-gravity-assist-validation.json`，地球/木星行星相对 v∞ 守恒验证通过。

## 数据和复跑

- DE440 已批准下载，`D:\SolarSimData\ephemeris\de440s.bsp`，32,726,016 字节，SHA-256 `c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2`。实体中心仅太阳、水星、金星、地球、月球，其余用明确质心 ID。
- NASA ISS OEM 与 CelesTrak TLE 放在 `D:\SolarSimData\missions`，可用 `SOLAR_SIM_MISSION_DIR` 覆盖。`scripts/fetch-mission-sources.py` 默认保留已有快照。
- `scripts/validate-mission-imports.mts`、`scripts/import-mission.mts`、`scripts/generate-mission-frame-reference.py` 为 F4 入口。
- `scripts/validate-lambert.mts`、`scripts/validate-de440-launch-windows.mts` 为 F5 数值入口，报告为 `f5-lambert-validation.json`、`f5-earth-mars-grid.json`。
- `scripts/validate-de440-refinement.mts` 为全星历射击入口，报告为 `f5-de440-refinement.json`。
- `scripts/validate-earth-mars-hohmann.mts` 和 `scripts/validate-gravity-assist.mts` 为公开基线与引力辅助验证入口，报告为 `f5-earth-mars-hohmann.json`、`f5-gravity-assist-validation.json`。
- Kerr 常规相机一致率 100%，极端自旋 99.975586%，一条光线耗尽既有 4,000 步预算，不能写成所有像素完全一致。

## F6 Codex 交付

F6 已提交第一里程碑 `9ec1c0f4` 和光行差/契约提案 `95c7ebb7`。本轮补齐 GPS 大地水准面参考、1g 稳定求值、迟滞光行时、原版 CSPICE 和 Decimal 参考、三维带固有时数据。完整入口是 `f6-relativistic-flight.md`。

- GPS 大地水准面平均钟差 +38.575293 µs/day，频率预置反号；静止球面参考模型单独保留。
- 24 个 CSPICE CN 对照的最大时间差 3.64 ps、位置差 0.533 mm。绝对事件时间的 float64 量化另列。
- 1g 世界线对独立 RK4 和 80 位 Decimal，通过四阶收敛和误差验收。
- `app/lib/flight/fixtures/hypothetical-1g-to-09c.json` 已生成，4,097 个三维样本，局部惯性系与 SI 单位，包含固有时/坐标时。Hermite 逐区间中点位置差最大 6 m。
- 数值报告 `f6-relativistic-validation.json`，定向回归 `f6-regression.json`。24 文件、201 测试及新增模块/脚本严格类型检查通过；A7 96/96；Kerr 保持既有极端配置基线。
- R6 已审核同意（Claude 96b2b422）。2026-11-18 已把类型和可选 sampling 合入 `contract.ts`，并提供 `validateLocalRelativisticTrajectory`；详见 `f6-contract-response.md`。Claude 的 F6-v f66308bb 已由 C6 的 4406d4a2 接上正式校验，页面使用 requireSampling: true。C6 报告 β = 0.9 光行差最大 0.040°，详见 Claude 分支的 f6-v-relativistic-hud-camera.md。

## 下一批顺序

当前详细简报在 `codex-next-stage-plan.md`。P0 的 R6 校验器和 ISS 质量标注已交付。P1 已在三个实际回放窗口逐事件核对 CSPICE，28 个进出影事件的最大时差 0.908 ms。P2 已通过 Edge 的三个格点、失败、取消和 Node 对照。日心网格初筛最优 C3 为 9.018890 km²/s²，最高到达残差 2.072 m。P3 用已归档 TLE 验证 GP/OMM 读取和 10,605 星浏览器传播。接入和数值报告见 `f4-eclipse-events.md`、`f5-refinement-worker.md` 和 `f4-gp-catalog.md`。

Claude 的 F4-c′（1f2bc3a5）和独立 /flight/windows 页面（75ccd67a）已核对交接，页面接入留在 Claude 工作树。当前 10,605 条记录来自旧 TLE 快照。原生 GP JSON 入口支持六位编号，当前目录发布还需新的源快照。新增数据下载、推送或部署未在本轮进行。

## X1 与 X2 的交接

X1-d 和 X2-b 的 Codex 交付已完成。Claude 的 C9 已合并为 `c65de9df`。

- 用户决定把游瞳外移到至少 64 AU。X1-d 采用 64 AU，16 组初值在两档同步 DOP853 中都到 20 万年无逃逸。旱海大卫星和无行星近遇演示按 X0 保留。
- `116bc715` 核验 Burrau 和八字轨道，`d115d0fa` 交只读接口草案与 25 点假数据。主回放、旱海卫星、纬向气候和两组标准演示见 `3360c032`。五体 10 万年守恒见 `dee73a6b`。55 AU 的 X1-c 历史中位数为 242.46 / 232.59 年，20 万年逃逸 12/16、15/16。64 AU 的两档中位数约 1728.948 年。见 [X1 集合和参考交接](x1-hourglass.md)。
- Claude 可用 `loadHourglassReplay()` 接主回放，用 `loadFictionBenchmark("burrau")` 接无行星近遇。验收包括虚构标识、同机位截图、光向误差 <0.1° 和浏览器侧真实星历隔离。数据单位、数值证据与 Lyapunov 诊断见 [X1 沙漏系交接](x1-hourglass.md)。
- Claude 的 C8 和 F4-e 已交付，F5-w 在 `0487b1e2`。P3-v 的 500 / 2,000 / 10,605 三档帧耗时和 X1-v 的渲染验收在 Claude 工作树执行。X2-a 事件流在 `a04832e6`，X1 回放节点能量诊断在 `87620f2d`。

- Claude 接下来可合并数据，用同机位对比 55 AU 和 64 AU，重跑三光源拟合及浏览器星历隔离。X0 设定由 Claude 按新收据修订。
- X2-b 已发布种子夹具和只读文明观测。Claude 从 `loadFictionCivilizationDemo()` 接状态快照，用 `rerunFictionCivilizationReplay()` 验证种子控件。见 [X2-b 交接](x2-civilization-replay.md)。

### X2 首批交付顺序

| 顺序 | Codex 交付 | Claude 接入与验收 |
| --- | --- | --- |
| X2 接口 | 事件流类型草案和短夹具。发布信号 ID、发出位置、发出时刻和逐接收方到达时刻。位置用光年，时刻用相对纪元的儒略年。 | 用夹具做固定视角的信号波前和接收事件标记，按接收时刻显示文明何时知情。 |
| X2 因果与规则 | 用 X0 的静止系测试 11.3 光年的信号在 11.3 儒略年后进入接收方观测。相同到达时刻按事件 ID 固定排序。规则读取自己的资源和已到达观测，先接研究、广播和静默。 | 读事件流和文明状态快照做势力图。任意暂停或跳转时，波前和接收状态使用同一模拟时刻。 |
| X2 重放 | 固定种子、初值和规则版本。逐帧比较两次事件和状态，对同刻多事件及晚到信号做边界验收。 | 运行同一种子两次，对照快照索引和事件 ID，核验种子重放控件。 |

接入气候时，输入须覆盖所模拟的时间窗。X1 当前两年纬向温度可做短弧插值，长程资源试验需要相应时长的气候数据。X3 的 API、预算和部署决定留在 X3 阶段。S3 数值相对论暂停。

## X4-a 已交付（c1495b0c）

X4-a 的 64 AU 可预测地平线方向集合已完成。`hourglass-predictability.json` 提供 64 个同时扰动位置和速度的固定方向、四档初始误差、0.1 / 1 AU 首达时间和 P10 / 中位数 / P90。所有方向在 200,000 儒略年内越过两个阈值。fine 容差中位数分别为 31.651 / 251.052 年（`10^-2` AU）、251.067 / 1,904.013 年（`10^-3` AU）、16,841.761 / 20,879.921 年（`10^-5` AU）和 25,582.892 / 28,092.020 年（`10^-8` AU）。64→128 方向的 0.1 AU 中位数变化为 0.5304%、0.1479%、0.0066%、0.0047%，全部小于 10%。X1-e 交叉核对的最大相对差为 `1.0753e-5`。详见 `x4-predictability.md`。

## X2-d 已交付（04dc3130）

X2-d 已完成历史气候段和偏世年表。气候接口仍使用儒略年，按 X0 的 `1 旱海年 = 0.734 儒略年` 将历史窗口 `−5000…0` 旱海年换算为 `−3670…0` 儒略年。新夹具共 6,836 个两年节点，正向 `0…10000` 的 5,001 个节点与 X2-c 逐节点一致。偏世阈值为 `e > 0.04`，共 53 个离散区间，最大偏心率 `0.0468437556`，本地能量误差 `8.43 × 10⁻14`，独立 DOP853 抽查的最大偏心率差 `4.67 × 10⁻5`。X0 的“大偏世” `−1600…−1100` 旱海年对应 `−1174.4…−807.4` 儒略年，历史积分没有在该窗口达到阈值，最近的偏世节点为 `−672` 儒略年，约 `−915.531` 旱海年。详见 `x2-history-climate.md` 和 `x2-history-eccentricity.json`。本交付只提供数字，不修改 X0 历史。下一项是 X4-b。


## X4-b 已交付

文明集合完成 1,000 个固定种子、201 个 50 年节点。`loadFictionCivilizationEnsemble()` 提供各文明资源、累计动作次数、首接触时间与已接触样本数。两 worker 的峰值 RSS 为 560.8 MiB，墙钟 49.83 秒，CPU 89.83 秒。三条抽查重放各 5,001 帧一致。500→1,000 的 9,054 个分位数有两项未达严格 `<5%`，都是旱海静默次数且相差 1 次。结果在 [X4-b 集合交接](x4-civilization-ensemble.md)，完整收敛回执在 `x4-civilization-ensemble-report.json`。下一项是无密钥的 X3-a。


## X3-a 已交付

`loadFictionAgentGatewayDemo()` 提供 17 帧、48 条决策和飞船状态。正常脚本 15,000 条提议通过校验，5,001 帧与 X2 完整匹配。夹具的七类非法提议全部拒绝，序列化日志可逐帧复放。鉴权和物理约束使用本地可信状态。详见 [X3-a 网关交接](x3-agent-gateway.md)。下一项是美 9 光度参考。

## 美 9 光度参考已交付

[美 9 测光交接](m9-photometry-reference.md)提供 130 个 Johnson V 相位节点、26 个贴图纬度校准节点与 20 组首页固定机位测量。13 组在 0.85–1.15 内，地球五组均超出，金星 120° 超出，天王星 5° 轻微超出。两次浏览器测量的光度比最大绝对差 `2.73 × 10⁻⁷`。下一项是在 Codex 工作树合并 Claude 已提交分支后修复飞行窗口与相对论回放的窄屏布局。

## 两页窄屏已交付

发射窗口与相对论回放在 375、390、412、768 px 均为 0 处重叠和裁切，100/100 个触控目标的短边至少 40 px。1440×900 同机位和同状态两页各 0 / 1,296,000 像素差。`/flight` 原有布局的 156/156 项功能操作通过。P3-v 星链专项在本机的改前和改后都为 6/11，回投、选星和天空资源检查保留原有缺口。报告、两张 JPG 和检查脚本见 [飞行详情页窄屏](flight-detail-narrow-layout.md)。下一项是 Codex 归属目录的类型清理。

## Codex 类型验收已交付

原项目配置下 `app/lib/astro`、`app/lib/flight`、`app/lib/fiction` 和 `app/workers` 初查和复验均为 0 项。全仓 44 项诊断，其中 `app/` 29 项，`scripts/` 13 项，本机 `.next/` 生成文件 2 项。定向回归 282/282。完整清单见 [Codex 类型验收](codex-typescript-audit.md)。下一项是美 4 死文件只读审计。

## 美 4 只读审计已交付

报告及三份逐文件 CSV 见 [美 4 死文件审计](m4-dead-file-audit.md)。377 个旧链残余中，247 个无版本号文件均有首页依赖，3 个未进入现有路由的文件仍供星云版权检查脚本和测试使用。41 个候选面板中，40 个仍由首页工作台导入。82 个旧脚本文本命中涉及 8 条 npm 命令，删除数为 0。

八项批次已交付。X4-b 的两项静默次数分位数尚未达到严格的 `<5%`，P3-v 星链专项在窄屏改动前后的本机复验均为 6/11。X2-d 的大偏世取舍可直接查当轮年表，最近段只有一个离散节点，位于 −672 儒略年，约 −915.531 旱海年。

## X3-b 网关与冒烟已交付

`POST /api/fiction/agent` 从服务端重算当前文明的局部观测，默认使用可配置的 `deepseek-flash`。SQLite 在请求前按官方上下文上界事务预留，对 UTC 自然月 5,000,000,000 tokens 和整次运行 2,000,000 tokens 硬停，按返回用量结算。记录含模型、提示词联合哈希和原始回复，重放不联网。本地 HTTP 缺密钥实测 503。2026-11-21 真实冒烟模型为 `deepseek-flash`，输入 274、输出 14，共 288 tokens。见 [X3-b DeepSeek 接入](x3-deepseek.md)。

## A11 大气参考已交付

四种模型共 161 个临边单次散射样本及 8 个地平线样本，采样加倍后最大变化 0.5566%。地球 44 个样本独立积分两次散射路径，二阶项最大变化 0.6448%，总辐亮度最大变化 0.3596%。日落地平线红蓝比 28.330 → 20.924。详见 [A11 大气参考](a11-atmosphere-reference.md)。

## X4-b 2,000 种子补跑已交付

X4-b 已补跑 2,000 个固定种子，使用两个 worker，默认保留原始 1,000 种子夹具，因为两档数据不足以确认 2,000 种子整体更稳。500→1,000、1,000→2,000、500→2,000 的连续量最大相对变化为 0.588%、4.545%、4.545%，均满足严格 `<5%`。计数类单独按绝对差 `≤1` 检查，三组分别有 286、6、306 个超差点，最大差为 4、2、5，因此计数收敛仍未通过。2,000 运行峰值 RSS 为 595.6 MiB，开始时可用内存 1,660.4 MiB。三档抽查的 5,001 帧 SHA-256 均与独立重放一致。报告保留 `continuousPassed` 与 `countPassed` 两个独立字段，不合并为单一通过状态。单次复跑的报告写入 `output/x4-civilization-ensemble/`。详见 [X4-b 文明集合](x4-civilization-ensemble.md) 和 [三档对照](x4-civilization-ensemble-report.json)。

## 美 7 伽利略卫星食参考已交付

用批准后保存的五体 Horizons 向量复算木星背日侧有限日盘本影和半影。Io、Europa、Ganymede 的本影进出次数为 34、16、8，半影进出次数也是 34、16、8，Callisto 在完整 30 天归档窗内没有本影或半影事件。Node 对 58 个本影和 58 个半影边界全部匹配，半影最大时差 17.202 s。见 [美 7 伽利略卫星食](m7-galilean-eclipses.md)。

## P3-v 诊断与内容包已交付

深空包补齐三张 A9 ICRS 天空图，HTTP 404 归零。正常场景专项 9/12，三项回投仍受 A8 衍射 PSF 影响。仅在测试浏览器绕过 PSF 时，三档最大像素偏差 0.336 / 0.349 / 0.312 px，专项 12/12。独立点击确认 NORAD 45746 和高度读数，`/flight` 原有功能回归 156/156。详见 [P3-v 诊断](p3v-gp-diagnosis.md)。下一项是美 4 失效脚本。

## 美 4 旧脚本清理已交付

在合入 Claude 本地快照后审核 82 个旧脚本，删除 23 个依赖已删源码的入口和计划里的 8 条 npm 命令。首页 1440×900 同机位原图差 0 个像素，定向测试 45/45，Kerr GPU 对照最低一致率 99.9756%。逐脚本证据及对照图见 [美 4 旧脚本收尾](m4-legacy-script-removal.md)。下一项是 `/fiction/hourglass` 的窄屏布局。

## 沙漏系窄屏已交付

`/fiction/hourglass` 的 375、390、412、768 px 四档重叠和裁切均为 0，204 个控件命中检查通过，最小触控短边 40 px。1440×900 同机位逐像素一致。现有 X1-v 检查的光向、事件和真实星历隔离通过。见 [沙漏系窄屏验收](hourglass-narrow-layout.md)。下一项是 Codex 所属脚本的类型诊断。

## Codex 脚本类型清理已交付

项目 `tsc` 的 `scripts/` 诊断 13 → 0。八个 Codex 脚本文件修正，`app/` 30 条诊断逐项一致。Node 和 Vitest 定向复验的失败集合与基线一致。见 [Codex 脚本类型验收](codex-scripts-typescript.md)。下一项是 X3-c 三文明的提议、录制与离线重放。

## X3-c 离线交付与 DeepSeek 预算复验

提供三文明提议器、独立记录和离线逐帧重放。窗口 0–32 儒略年、17 帧，脚本版 0/48 拒绝，模拟提供者 3/48 拒绝（6.25%），重放逐帧一致。X3-b 改为可信本地观测和 SQLite 事务式预留。定向测试 40/40，3002 无密钥 HTTP 503。交接见 [X3-b](x3-deepseek.md) 与 [X3-c](x3-narrative-agents.md)。

## X3 录制续跑复验

复用原输出路径和 SQLite 账本时，已结算回合从本地读回，只有尚未发出的回合需要联网。模拟传输在第 8 回合结算后中断，续跑调用余下 40 回合，共 48 条账目和 5,760 个模拟 tokens。成品离线重放 17 帧一致，已有输出重跑时发出 0 次请求。定向类型检查通过，全仓原有 29 条 `app/` 诊断逐项一致。复跑命令见 [X3-c 交接](x3-narrative-agents.md)。

单回合接口和回放现在共用 X3-a 的 65,536 个 UTF-16 码元上限。边界测试确认达到上限的合法提议可通过，超出 1 个码元返回 `invalid-json-or-schema`，决策日志离线重放一致。定向测试 41/41，三文明夹具的 17 帧离线重放发出 0 次网络请求。

## X3-c DeepSeek 实录已交付

`loadFictionNarrativeDemo("deepseek")` 读取真实录制。三个文明各 16 次提议，合计 48 次。脚本和模型均为 0/48 拒绝，各文明拒绝原因分布均为空。DeepSeek 账本逐回合与夹具一致，输入 14,602、输出 1,310，共 15,912 tokens。17 帧可完全离线重放。X3-v 可读取实录时间线，并用原模拟夹具验证拒绝状态。定向回归 65/65。见 [X3-c 交接](x3-narrative-agents.md)


## X3-v 文明决策页已交付

`/fiction/agents` 使用同一时刻对比确定性脚本和 DeepSeek 录制。真实实录 48 条提议，拒绝数为 0，模拟可浏览三条拒绝。Edge 对照 34 个帧状态、192 条决策和 96 条原始回复，API 请求 0。375 / 390 / 412 / 768 px 无横向溢出和控件裁切，虚构标识常驻。定向回归 88/88。[X3-v 画面验收](x3-v-agents.md)

## X4-v 文明集合分布带已交付

`/fiction/signals` 的旱海万年数据集已接入 1,000 种子集合夹具，按单一回放时刻显示 P10–P90 和中位数。150 个读数、75 个中位数像素和 15 个分布带像素通过。四档窄屏无横向溢出，X2-c 5,001 帧重跑和 X1-v 隔离检查继续通过。[X4-v 交接](x4-v-ensemble.md)

## A8 深度叠加层已交付

轨道和飞行目录点改到曝光与衍射后合成，复用天体深度。EV100 −8 的同机位取样区中，近白像素由 158,608 降到 17,497，Kerr 盘面只有 28 个像素变化，各差 1 个色阶。A7 96/96，定向 Vitest 25/25，Kerr GPU 参考一致率保持原结果。[A8 合成验收](a8-display-overlays.md)

## A8 标记球已修正

9 个轨道标记球改用无光照的 MeshBasicMaterial，并与其他显示叠加层一起在曝光和衍射之后绘制。EV100 −8、0、+4 的同机位对照没有出现随曝光扩散的白团。[A8 标记球](a8-marker-balls.md)

## A8 深度前提已加保护

叠加层现在检查曝光和 PSF 之前的交换次数。偶数次使用后合成深度路径，奇数次回到主 RenderPass 并在开发模式警告。实际关闭 PSF 通道的同机位对照保持行星遮挡，A7 仍为 96/96。[A8 深度保护](a8-display-overlays.md)

## P3-v 已在 A8 后重跑

Codex 工作树的 Starlink GP 专项在 PSF 开启状态直接重跑，12/12 通过。500、2,000、10,605 三档回投最大误差为 0.3355、0.3493、0.3116 px，天空 404、控制台错误和意外 HTTP 错误均为 0。[P3-v A8 后重跑](p3v-after-a8.md)

## 美 9 金星全分辨率耗时已补测

1920×1080、DPR 1 的首页金星近景中，A11 壳层开启时帧间隔 p50/p95 为 5.56/5.745 ms，关闭时为 5.555/5.725 ms。开关 p95 差值为 0.020 ms。[金星 1920×1080 测量](m9-venus-1920-bench.md)

## A11 大气渲染已交付

火星、金星和土卫六近景使用 A11 壳层参数。四种模型 169/169 条 GPU 光线通过。地球 2° 归一化壳层亮度从 0.04107 修正为 0.05618，CPU 参考为 0.05589。A7 96/96。已保存首页、临边、地平线、日落对照和桌面帧时间。[A11 渲染验收](a11-atmosphere-render.md)

## C14 集成已验收

Claude 近景云层、雾霾与 Codex 飞行及后处理改动已在独立工作树合入。A8 正常 PSF 画面 0 像素差，实际禁用 PSF 后 154 个隐藏点仍被遮挡。P3-v 正常 PSF 12/12，最大回投误差 0.3493 px。飞行五视口 156/156，ISS 时间轴覆盖和桌面布局相叠与基线一致。下一项为 E1 类型修复和构建。[集成验收](c14-integration.md)

## E1 应用类型修复已验收

全仓 `tsc` 退出码 0，`app/` 诊断 29 → 0。定向测试 261 条通过，两条历史 Kerr v560 清单用例因原始清单缺失保留失败。下一项是无密钥的生产构建与数据降级实测。[类型验收](c14-app-typescript.md)

## E1 本地 standalone 已实测

八个核心路由两档 HTTP 全过，生产 agent POST 404，离线回放 0 次模型请求。DE440、10,605 颗星链和七个内容包在配置后就绪，缺失时显示实际降级状态。三组构建目录扫描均无密钥字节匹配。下一项为 A11 和美 9。[构建、缓存和回滚](c14-production.md)

## C14 大气与美 9 已复测

金星云层在 1920×1080 的 599 个帧间隔 p50/p95 为 5.56 / 5.72 ms。A11 独立 GPU 单散射 169/169，与 CPU 二阶参考的适用范围已说明。美 9 测光 20/20，地球 90°／120° 的壳层、城市灯光和纬度增益均已拆分。土卫六的灰色近似等待 DISR 波段表。下一项是 X4-b 显示容差与科幻窄屏。[测量及波段资料准备](c14-atmosphere-photometry.md)

## X4-b 候选显示容差已记录

1,000→2,000 的连续量最大变化 4.545%。计数原判据 ≤1 仍有 6 个超差点，单独应用 ≤2 显示容差时全部在内。其余两个档位对照仍超出显示容差。1,000 种子夹具的 SHA-256 与原报告相同。下一项为科幻窄屏。[统计与显示容差](x4-civilization-ensemble.md#本地候选的显示容差)

## C14 科幻窄屏已修正

决策页四档窄屏的统计标题和常驻虚构标识均可见，信号页的窄屏面板遮住地图标签。1440×900 决策页 0 像素差，信号和沙漏分别 4、3 像素差，最多相差 1 色阶。下一步在同一候选代码上复跑综合回归与本地生产验收。[窄屏回执](c14-fiction-layout.md)

## E1 内容包已补齐字节校验

七个包 801 个负载全部与清单的 SHA-256 和字节数相符。定位 14 个陈旧的 JSON 清单项并根据仓库源修正。Orion 原件从包内读取，浏览器资产入口 200，模型定向测试 6/6。[内容包回执](c14-content-packs.json)

## E1 当前槽和旧槽均已实测

当前构建 `OOmIvga247lSxIwn8DiT7` 在缺数据和配置数据两档均通过八个页面检查，离线回放发出 0 次模型请求。轮转旧构建 `w95OpmRw0TGTlu1j94er3` 的 8 个静态文件已从 404 恢复。两槽各 8 个 CSS 和 JS 逐个匹配各自的 SHA-256。[启动和回滚](c14-production.md#最终候选和旧槽回滚)

## C14 本地发布候选已交付

应用源提交为 `26a30ce3`，轮转槽启动修复为 `b097fd05`。P3-v 12/12，五视口飞行功能 156/156，A7 96/96，三个科幻页的回放和隔离通过。TypeScript 退出 0。桌面移动模拟已测地球对焦和发射场景，真实手机耗时和土卫六 DISR 波段校准仍待验。S6、F7 与上线各属后续工作。[提交顺序、回归和待验项](c14-release-candidate.md)

## S6 比邻星世界线

公开 Gaia 单条参考记录已生成 8,193 点两段 1g 夹具。位置、坐标时和 β 的最大逐样本相对误差均低于 1.1×10⁻¹⁵，终点 β = 0。在距星心 0.01 pc 的静止测光机位，参考 Johnson V = 0.55699423。Claude 可先接入轨迹和双钟。全表通过验收后再以表中比邻星行复跑并绑定整表散列。[接口、数值和测光机位](s6-proxima-worldline.md)

## S6 近邻星表下载准备

生成器用 Gaia 的 20 pc TAP 结果和两个 Hipparcos 文件构建与 Claude 同列的近邻星表，并逐项对照 HYG。正式交付见本文件末尾。[文件与来源](s6-near-stars.md)

## C16 E1 standalone 收口已交付

在 `b39806e3` 的 C16 合并结果上，当前槽 `Fy6E0cQN9MQlN6FJnG2ly` 与旧槽 `OOmIvga247lSxIwn8DiT7` 均可启动。十个公开页面在桌面和手机共 20 次导航中全部返回 200，页面错误、控制台错误和横向溢出均为 0。standalone、server、static 的环境文件数和本机 DeepSeek 密钥匹配数均为 0。`/flight/relativistic` 与 `/flight/gr` 已纳入同一检查。详见 [E1 C16 standalone](e1-c16-standalone.md)。下一项是无需下载的 F7-c 地月 CR3BP。

## F7-c 地月 CR3BP 已交付

提供旋转系和 ICRF 的 5 点预览及 513 点正式夹具。L 点对照最大偏差 2.22×10⁻¹⁶ DU。固定 3,249 km 近月半径得到 L2 南族 9:2 NRHO 周期 6.562236256 天，与 NASA 表列值相差 −14.15 秒。样本 Jacobi 峰峰漂移 1.53×10⁻¹³。下一项为 S8 ② 卡西尼合日延迟。外部星历需等用户批准后读取。[F7-c 交接](f7-cr3bp.md)

## S8 ② 卡西尼合日延迟已交付

正式曲线 5,306 点。8,785 个接收时刻的双程几何光行时与 CSPICE `CN` 最大差 0.25830 ns，206 条链路独立积分最大相对误差 3.76066×10⁻¹²。最小碰撞参数 1.6666367 R☉，发生在 2002-06-21 15:29:11.792 TDB，γ = 1 的双程延迟峰值 258.4494 μs。Claude 可直接用曲线为 `/flight/gr#cassini` 分别绘制延迟和频移。[正式曲线与复跑](s8-cassini-shapiro.md) · [误差报告](s8-cassini-shapiro-report.json)

## S6 正式近邻星表已交付

正式表位于 `D:/SolarSimData/catalogs/s6/near-stars.json`，含 2,590 行。39/39 个 HYG 亮星锚点通过，最大角距 0.00003741°，最大视 V 差 0.000513 等。已用整表复算 8,193 点比邻星世界线，最大逐样本相对误差 1.006×10⁻¹⁵。0.01 pc 静止参考机位的 Johnson V 为 0.55699423。Claude 可使用正式表重跑 S6 星位与亮度检查。下一项为 F7-a Orion 轨迹，其 Horizons 数据请按下载清单取得批准后使用。[S6 交接](s6-near-stars.md) · [世界线报告](s6-proxima-worldline.json)

## F7-a Orion 执飞轨迹已交付

18,256 个 2 分钟节点的回放位于 `D:/SolarSimData/missions/artemis-i/artemis-i-replay.json`，源矢量逐点位置与速度差均为 0。15 项来源事件中 10 项在轨迹内。两次近月点比 NASA 整分钟记录晚 37.07 s 和 55.53 s。4 分钟留出最大偏差 12.031 km，报告给出了附近源节点的速度变化和位移一致性。下一项进入 F8-a 巡航档案比对。[F7-a 轨迹与验收](f7-artemis-i.md)

## F8-a 2020 年地火对照已交付

正式导入毅力号 4,880 点和天问一号 4,801 点。毅力号首节点地心密切 C3 为 14.478094 km²/s²，比公开计划值低 0.011906 km²/s²。F5 模型偏早 5,483.666 s 穿过近火 100,000 km 球面，相对公开入大气时刻的近似入大气球面时差为 −1,369.607 s。逐时误差曲线、天问一号修订日前后统计、档案散列和叠画数据入口见交接。[F8-a 验收](f8-mars2020-transfer.md)

## E2 旧路由已退役

退役 33 个旧页面和 65 个随页面失效的发布脚本，30 个测试文件继续覆盖仍保留的组件和 API。首页、飞行和三个科幻页的 1440×900 对照均为 0 像素差，33 个旧地址的公开重定向一致，六组 Kerr GPU 数值一致。重新生成当前路由类型后，全仓 TypeScript 通过。[E2 交接与证据](e2-retired-local-shadow.md)

## F8-b 2028 年地火完整任务已交付

从 300 km 地球圆轨道出发，交付有限推力注入、DE440s 巡航、火星 B 平面、有限推力捕获和一个设计周期的环火轨迹。五段共 2,198 点。捕获后的 250 × 10,000 km 近远点偏差为 −4.29 cm、+1.78 cm。从地球连续传播的独立 CSPICE/SciPy 位置差最大 5.393 m。此项使用已取得的 DE440s，F7-a Orion 和 F8-a 毅力号正式轨迹仍各自待批。[接入与误差表](f8-earth-mars-2028.md) · [误差报告 JSON](f8-earth-mars-2028-report.json)

## F7-b SLS 有限推力与分级已交付

新版 914 节点覆盖双助推器与芯级并行点火、分级及两次 ICPS 点火。483 s 关机处同时输出入轨事件和状态。相对 NASA 飞后公开值，速度差 −0.880 m/s，远、近地点各差 −2.459、−1.333 km。步长减半后整段最大位置差 0.385 m。制导与质量是用于回放的校准模型。 [F7-b 交接](f7-sls-finite-thrust.md)

## F7-d 自由返回已交付

1,155 点覆盖一次 TLI、250 km 近月点及 45 km 地球真空近地点。通过 121.92 km 界面时，速度 11.010245 km/s，飞行路径角 −6.209°。全轨相对 F3 地心惯性传播的最大位置差 7.206 cm，Jacobi 峰峰漂移 3.071×10⁻¹¹。 [F7-d 回放和误差](f7-apollo-free-return.md)

## S8 ① 太阳边缘偏折参考已交付

DE440s 地心几何及正式 S6 星表提供日缘和 10 颗近邻星的真实及 ×1000 显示方向。日缘 γ = 1 为 1.751181073″，γ = 0 为 0.875590536″。22 条射线对独立一阶直线积分最大相对差 3.153×10⁻¹⁴。 [S8 ① 参考夹具和误差](s8-solar-deflection.md)

## X5 科幻统一时间线数据已交付

按旱海纪元第 0 至 32 儒略年同步轨道、光锥波前及文明裁决。原两年 1,025 节点逐项一致，轨道续段对 512 节点/年的最大偏差为 13.481 km，纬带温度最大差 0.00938 K。可读脚本规则或原种子的离线模型记录。[X5 接口和回执](x5-fiction-timeline.md)

## X6 星际探测器数据已交付

以同一裁决器接收发射提议，按相对论推进预算和 S6 世界线核算。11.3 光年核脉冲和 3 光年光帆示范航时分别为 13.094882 年、4.541429 年，最大到达时差 59.61 ns。13 个违规样本全部拒绝，273 帧从离线日志复算一致。两种航次的状态和事件可在 X5 时间轴读取。[X6 接入和误差报告](x6-fiction-probes.md)

X6 共享回放已通过 Node 与 Edge 对照。571 个时刻，非数值差异 0，最大 1 ULP，旧页面回退调用 0。CC 可以直接接共享加载器并删除回退和提示。[X6 跨引擎验收](x6-fiction-probes.md#跨引擎重放2026-12-02)

## F9 JWST 日地 L2 数据已交付

冻结夹具含 2,048 个模型节点和 1,749 个逐日 Horizons 对照。模型周期 179.7696 天，SciPy 最大位置差 0.0441 m，对真实参考全覆盖 RMS 72,451 km。CC 连接 `loadJwstHaloData()`、模型与参考轨道和误差曲线。[接口、来源与验收](f9-jwst-l2.md)

## X5/X6 时间线查询已优化

送达事件按接收文明建立有序索引，时间线的波前和探测器查询先按发射时刻二分定位活动对象。旧夹具逐帧结果不变，100,000 条送达记录和 50,000 次查询的全表路径与索引路径返回数相同。[优化说明和基准](fiction-timeline-optimization.md)

规则文明的 5,001 帧模拟也改用单调送达游标。动态广播触发游标重建，14 项定向测试、时间线回放和探测器重放均保持一致。[优化说明和基准](fiction-timeline-optimization.md)

`observationsFor()` 也加入文明事件索引和二分查询，重复观测不会重新扫描完整事件流。[优化说明和基准](fiction-timeline-optimization.md)

X5/X6 加载改用按需解码的轨道和 17 节点叙事气候窗口。本机 Node 冷加载中位数减少 31.5%，保留堆减少 40.9%，每次随机跳转平均增加 1.60 µs。17,413 次轨道查询和 273 帧探测器回放逐项一致。[数据入口、验证和基准](fiction-timeline-optimization.md#x5x6-冷加载与跳转)

## P3-v 星链 worker 首帧加载已优化

延后初始化未请求的 SGP4 对象。五轮 Edge 默认 500 颗首帧中位数 332.9 → 305.6 ms，Node 传播前保留堆增量 23.28 → 7.22 MiB。首次切到全量的往返由 16.3 → 36.2 ms。按乱序时刻重放的全量状态字节一致，10,605 颗均通过原 TLE 对照。[首帧复验与取舍](f4-gp-catalog.md#p3-v-首帧加载复验)

## F2 DE440 内核读取已优化

同字节序的对齐系数段成块复制，其他输入沿用逐值解码。Node 解析中位数 51.16 → 26.51 ms，Edge 收到首两个窗口 60.3 → 40.6 ms。112 条 Horizons、70 条 CSPICE 状态和 33 条朝向记录的误差逐项一致。[解析基准和复跑](f2-de440.md#type-2-系数读取优化)

本机 `/flight` 开启 PSF 的星链检查 12/12，三档回投最大误差 0.3493 px。P3-v 脚本会在写入失败报告后返回状态码 1。科幻回放、DE440 和飞行定向 Vitest 共 313 项通过，Kerr 定向 23 项通过，GPU 对照最低一致率 99.9756%。[星链集成复验](f4-gp-catalog.md#p3-v-首帧加载复验)

## C18 地月稠密表预计算已交付

用发布夹具读取 8,193 个原 DOP853 节点，保留五次 Hermite 插值。73,737 个 float64 值逐位一致。Node 首次状态查询中位数 30.61 → 3.65 ms，十对同机位截图差 0 像素。[数据入口、基准与截图](f7-cr3bp.md#c18-地月回放首帧)

## E1 生产星历方案已验收

首发 standalone 用同源路由读取仓库外 DE440s。实际生产槽开启时内核 200、页面使用 DE440。关掉开关或不挂目录时内核 404、页面带原因退回临时星历。三档的手动临时模式均发出 0 个内核请求。[启动配置和六次页面复验](p1-de440-production.md#standalone-首发配置)

## F7/F8 按时刻回放接口已交付

读取器覆盖自由返回、SLS、Orion、2028 地火设计和两条真实巡航对照。41,943 个原始状态、45 个事件、9,681 个地火误差行逐项与夹具一致，覆盖外返回空值。2028 地火按各段原点返回状态，公用端点可取任一侧。[接入示例、时钟和复跑](flight-playback.md)

## Artemis I 地月工程基准已交付

Orion 连续滑行 6／12／24 小时外推位置差 5.102／20.146／80.007 m。公开 OPF 时刻及标量 Δv 驱动重建，最近月点比执飞档案早 0.654 s、高 223.718 m。用同配置实际运行 GMAT R2026a，滑行和 OPF 最大位置差 0.312／0.0794 m。两段 OEM 1,024 点回读逐值一致。[工程算例、数据入口和复跑](f7-artemis-engineering.md)

## F8-a 毅力号导航基准已用既有档案复算

七天留出段末位置误差 0.358 km。比较三次修正前后的 B 平面、近点与入口预测，TCM-2 档案接缝约 3.626 km。末节点外推的入口时刻偏差 +0.715 s。固定种子下 256 条样本的入口时差 P05–P95 为 −3.92 至 +3.70 s，假设推进剂余量 65.227 kg。PDS 高密星历的补充对照见本文件末尾。[交接与复跑](mars2020-navigation.md)

三次档案机动又按后态速度约束重建了区间内等效脉冲。TCM-2 的最小位置残差 3.457 km，对 B 平面 T / R 额外贡献 −1.411 / −2.135 km。`--pds` 可从相同机动历元复算，并独立核对 EDL 入口球面。[脉冲与档案残差](mars2020-navigation.md#从前后态重建等效脉冲)

## F8-b 2028 地火参数化窗口已交付

六个改参格点均可达 400 × 12,000 km 捕获轨道。650 kg 新载荷、140 kN 地球上限、28 kN 火星推力下，最低 Δv 格点为 2028-11-23 UTC／310 天，4.988 km/s，余量 213.25 kg。CSPICE／SciPy 全程最大位置差 5.674 m。另验证 500 km 圆轨道，偏心率 2.81×10⁻⁹。[接入与复跑](f8-earth-mars-windows.md)

## F8-b 捕获推进剂边界已复算

2028-12-07 UTC／320 天，700 kg 载荷的捕获余量为 8.739 kg，725 kg 载荷的同族方案短缺 8.770 kg，已由同湿质量换装算例交叉验证。只有捕获目标闭合后才判定这类推进剂约束，未闭合的格点保留求解状态。[边界输入与回执](f8-earth-mars-windows.md#捕获推进剂边界)

## F8-a TCM-3 误差从机动前态传播

每个样本从档案前态传播到重建的等效脉冲时刻，再独立传播到档案后态。零扰动的位置和速度回读残差均为 0。固定种子 256 条均穿过入口，入口时差 P05–P95 为 −3.918 至 +3.703 s，火星固定系入口角误差为 −0.147° 至 +0.137°，模型推进剂余量 P05–P95 为 65.2249 至 65.2281 kg。[分布、时刻与复跑](mars2020-navigation.md#tcm-3-固定种子蒙特卡洛)

## F8-a 毅力号正式 PDS 对照已交付

OD138 在 09-30 19:55–20:55 TDB 给出 TCM-2 等效 Δv 0.188893 m/s，原 Horizons 时段在 OD138 上已是滑行。EDL 的 DIMU-A 入口根较公开时刻晚 0.0775 s，末节点外推较该根晚 0.6375 s。两份原始 SPK 保存在批准的 D 盘数据目录。[对照、来源与复验](mars2020-navigation.md#naif-pds-正式对照)

## F10-v1 地月回放数据已交付

Orion 浏览器入口读取同源静态资产，全部 18,256 个两分钟节点和 15 个事件与本机档案一致。自由返回近地加密至 30 s，11,214 个插值探针的最大 Jacobi 误差为 1.944×10⁻⁷。[入口、精度和复跑](f10-v1-data-channel.md)

## F10-a 任务工作台的四个预设已可复算

Apollo、Artemis OPF、2028 地火、毅力号 TCM‑3 均由 `loadMissionPreset` 提供编辑副本。实际 Edge Worker 六次完成运行与 Node 的 72,405 个 Float64 值逐位一致，取消产生 0 个轨迹块。独立验收页观测到 0 个超过 50 ms 的主线程长任务。[Worker 协议、迁移误差和复跑](f10-a-mission-runtime.md)

## F10-b 高阶受力模型已交付

Earth、Moon、Mars 的 8×8 球谐场、太阳有限盘阴影、辐压和指数大气阻力已接入任务脚本。CSPICE/SciPy 独立传播的四个算例最大位置差为 0.126 mm，Artemis 6/12/24 小时误差由 5.102/20.146/80.007 m 降为 4.806/19.024/75.896 m。姿态资产、系数散列和未建模项见 [F10-b 交接](f10-b-force-model.md)。

## F10-c 打靶与连续窗口已交付

通用有界微分修正支持有限差分、可选 STM 雅可比与约束状态。2028 地火连续搜索在原六格边界内增加 9 个粗采样和 24 个局部试算，最低值为 2028-11-23 UTC / 310 天的 4.988483431 km/s，与原格点一致。独立 CSPICE/SciPy 连续传播最大位置差 5.674 m。[接口、搜索结果和复跑](f10-c-targeting.md)

## F10-d 轨迹协方差已交付

毅力号 TCM‑3 的 STM 与 256 条非线性样本按中心 90% 区间对照。B 平面两轴差为 2.78% 和 0.62%，五个入口量的最大差为 3.22%。90% B 平面椭圆覆盖 230/256 条样本。报告包含名义轴、协方差和有符号扰动复验。[复算与页面字段](f10-d-dispersion.md)

## F10-a 段事件与 F10-c 打靶已接入 Worker

任务段可声明近点、SOI、入口、食、点火、关机及分级。球面穿越和日盘外接触对闭式几何偏差小于 5 µs。分级的干质量丢弃单独入账。Edge 中分级和燃烧的三个事件、105 个 Float64 值与 Node 一致。打靶实跑将 150 s 滑行初值修正到 209.999999984 s，位置残差为 0 m。[事件声明](f10-a-mission-runtime.md#段事件) · [打靶请求](f10-c-targeting.md#任务脚本与-worker)

## F10-v4 Artemis I 误差曲线可接线

721 个同历元节点提供点质量、J2、8×8 与 Orion 档案的差值，以及点质量与实际 GMAT R2026a 输出的对照。24 小时处三种受力模型对档案的位置差分别为 80.0069、75.8954、75.8960 m，点质量对 GMAT 的最大差为 0.311907 m。[数据列、曲线和复跑](f10-v4-comparison.md)

Apollo 自由返回、毅力号 TCM‑3 也已补齐同历元曲线，与独立 SciPy 和 CSPICE 传播的最大位置差分别为 0.01797、0.02369 m。毅力号的 79 个同历元 OD138 节点另提供档案残差，覆盖外为空。[节点和字段](f10-v4-comparison.md#apollo-自由返回与毅力号-tcm-3)

2028 地火原预设和 F10-c 最低 Δv 设计各有一套独立传播曲线，覆盖五段及中心切换。2,198／2,211 节点的最大位置差分别为 5.393／5.674 m。[设计差异、数据和复跑](f10-v4-comparison.md#2028-地火航程)

## F10 生产候选已完成本地收口

合并后的 `standalone-full` 构建包含 12 条公开路由、F10-v3 任务工作台和 F10-v4 对照数据。候选 BUILD_ID 为 `9-YZOVMguq3cUba_Elk6O`。DE440 和 Starlink GP 快照继续从 `D:\SolarSimData` 只读挂载，桌面与 390×844 触屏星历检查、E1 路由检查、F10 Worker 检查和 P3-v 12/12 均通过。[本地生产候选、资源散列和回滚](f10-production-release.md)

## F10 数据诊断接口已收口

`app/lib/flight/missionDiagnostics.ts` 导出 `summarizeMissionProgram(result)`、`missionDiagnostics(result, options)` 和 `readMissionExportEvidence(raw, caseId)`。前两个接口保留 `MissionProgram` 的 `status`、可用时的 `resolvedScript` 与 `MissionRun`，并把每个 targeting directive 的 `stopReason`、残差、容差、边界命中、迭代次数和求值次数整理成页面可读数据。`readMissionExportEvidence` 校验 F10-e 的 OEM 哈希、GMAT 脚本哈希、GMAT 最大误差、误差门槛和分段误差，缺字段或非有限数值直接失败。验证入口为 `node --import tsx scripts/flight/f10-diagnostics-check.mts`，覆盖 `mixedPointMass`、`artemisOpf`、`earthMars2028` 三个案例。核心接口只依赖任务类型、求解结果与冻结的验收数据。页面消费路径见下文。

### F10 工作台数据协议

| 场景 | 数据与验收 |
| --- | --- |
| 打靶成功 | 发送 `run-program` 和 `program: MissionProgram`。从同一 requestId 的 `chunk` 按段和 sampleOffset 组装轨迹。终包 `done.program` 提供 `status: "feasible"`、`resolvedScript` 和 `targeting`。绘制与导出使用求解后的脚本。 |
| 打靶未完成 | `targeting-failed` 区分 `constraint-violation` 和 `unresolved`。这两种情况下没有 `resolvedScript`、轨迹块或 OEM。用 `summarizeMissionTargeting(targeting)` 读取控制量、上下界命中、物理残差与容差。数组按指令内的控制量或目标顺序排列。取消另走 `cancelled`。 |
| CCSDS OEM | `run` 和 `run-program` 都可传 `oem: { creationDateUtc }`。`done.oem.status === "ready"` 时直接下载 `text` 并展示 `provenance`，其中 `sourceHash` 等于完成脚本 SHA-256。`status === "error"` 时保留轨迹并展示导出失败原因。未请求导出时字段省略。 |
| GMAT 对照 | `matchingMissionExportEvidence(run, verifiedEphemerisSha256)` 只在任务 ID、完成脚本散列和实际校验过的 DE440s 散列都匹配时返回冻结报告。Artemis OPF、2028 地火最大位置差分别为 0.092419 m、12.741591 m。返回 `null` 时清除旧对照。Apollo 和毅力号的独立传播误差见 F10-v4 曲线。 |

`node --import tsx scripts/validate-f10-runtime.mts` 在 Edge 验证了可达求解的出口时刻 209.999999984 s、0 m 残差、120 个与 Node 逐位一致的状态量，以及 OEM 重新导入后的来源散列与样本数。将控制量上界收紧到 180 s 时收到 `constraint-violation` 和上界命中，轨迹块与 OEM 均未生成。该检查用实际 Worker 响应匹配两个原始预设的 GMAT 报告，修改推力后的 Artemis 不匹配。冻结的 GMAT 报告源于此前的 R2026a 实跑。

### F10 工作台页面接线

| 路由 | 当前数据与交互 |
| --- | --- |
| `/flight/mission` | 原有预设和参数表仍走同一个 Worker。JSON 支持 `target-vary-achieve`，含打靶指令的程序在 JSON 内编辑。求解成功后，轨迹、曲线和下载基于 `resolvedScript`。不可达或未求出结果时显示求解原因、限位和残差，清除上次轨迹。 |
| `/flight/earth-moon` | NRHO、Apollo 式自由返回和 Orion 执飞共用播放控件与镜头。Orion 使用 Horizons 两分钟档案和 DE440 月球位置，15 个事件的时刻和数据覆盖已逐项核对。 |
| `/flight/mars` | 2028 五段回放、B 平面、捕获事件、毅力号 TCM-3 散布以及两个巡航档案由各自的输入夹具驱动。逐历元误差曲线在任务工作台。 |

工作台在计算成功后展示 OEM 来源散列，导出后可由 `parseMissionOem` 校验。参数编辑后，重新计算前隐藏已经失效的 GMAT 对照与 OEM 下载。原始 Artemis OPF 和 2028 地火预设可显示匹配的 GMAT R2026a 对照。Apollo 和毅力号关联各自的独立传播对照。

复验入口为 `scripts/flight/f10-mission-check.mts`、`scripts/flight/f10-earth-moon-check.mts` 和 `scripts/flight/f10-mars-check.mts`。第一项从实际页面测试 JSON 打靶、可达轨迹和下载重读、不可达时清除轨迹、预设和改参的逐位一致性。地月与地火验收继续检查事件、轨迹标记和相机投影。

生产模式本地复验使用 BUILD_ID `1nH7MbXn3HXhXv8rgpvxh` 和 Edge。四个预设与四组改参逐位匹配 Node，工作台错误数为 0，重算阶段未观测到超过 50 ms 的主线程长任务。打靶算例将 300 s 初值修正到 400 s，下载重读 41 个样本并核对脚本散列。把上界改为 320 s 后，页面显示上界及 −160 m 残差，无轨迹和下载入口。地月 24 个标记最大偏差为 0.259 px，5 个事件一致。地火 17 个标记最大偏差为 0.112 px，7 个事件、5 个 B 平面读数与 256 个散布点通过。地月侧栏从当前自由返回夹具和同源报告读取首个 30 s 节点间隔、0.0745 m 最大插值位置差、1.94×10⁻⁷ 最大雅可比常数误差。截图与测试 JSON 在 `D:/CodexWorktrees/solar-f10-integration-evidence/f10-workbench-review`。

Orion 在共转与惯性两种视图的 6 个近月标记中最大反投影误差为 0.246 px。工作台增加原预设与独立传播的误差曲线、Artemis 滑行受力切换和连续地火窗口的误差曲线。14,404 个曲线顶点最大反投影误差为 0.000707 px。[地月回放](f10-v1-data-channel.md) · [对照数据与页面验证](f10-v4-comparison.md#工作台验收)

## F10 正式站交付

`f10-591d0040bd0d` 已于 2026-11-30 03:19 UTC 部署。14 条路由在两种视口共 28/28 通过，生产启用 DE440s，Orion 档案已按 SHA-256 核对。Claude 复验可直接用公网工作台、地月回放和地火页。SLS 上升的后续入口沿用近地回放安排，数据由 `loadSlsAscentPlayback()` 提供。[发布回执、回滚与验收范围](f10-production-release.md#orion-回放与逐历元对照生产版)

## F7-b SLS 近地回放已接线

`/flight?traj=sls-ascent` 读取 914 个有限推力模型节点，页面从发射时刻开始。13 个任务事件在桌面和手机视口全部逐点核对，芯级关机与初始入轨各自可跳转，历元与位置逐值一致。本地 standalone 构建和 DE440s 读取均已验收。[回放交接与复跑](f7-sls-flight-replay.md)

## F7-b SLS 推进读数与 Orion 跳转

SLS 近地回放显示 8 个阶段、分级质量和点火关机边界，并列出入轨模型与 NASA 参考值。两端的事件、质量、推力和 Orion 双向跳转在本地 standalone 上通过，ISS 换源保持时刻。[数据限制、同机位截图和验收](f7-sls-flight-replay.md#推进读数和-orion-执飞入口)

## 网站阶段本地生产候选

X6 共享回放、F9 JWST、火卫近景补偿及 V590–V593 退役复核已集成。源码 `f81aef32` 构建为本地 `standalone-full` 候选，BUILD_ID `Mn26nn-mjpC7ZvzmDLvoj`。路由矩阵 32/32，X6、JWST 与火卫在同一候选上通过浏览器复验，旧槽启动检查通过。源码快照 `4490be55` 和阶段验收均在本机。[回执、原始截图位置与回滚记录](website-next-release.md)

## F9-b 旅行者数据可接线

`loadVoyagerData()` 提供旅行者 1/2 的 5,672 个逐日巡航节点、七个 flyby、DE440s 全景节点及 B 平面。NASA 公布值、三次 SAT337 最近点和七段 ±30 日 N 体外推分别对照。CC 可用 `sampleDeepSpaceTable` 读全景和近景，土卫六在土星坐标中的节点也已冻结。[数据契约、误差与复跑](f9-voyager.md#codex-交付)

## F9-c 新视野号数据可接线

`loadNewHorizonsData()` 提供 4,790 个巡航节点，木星、冥王星、冥卫一和阿罗科斯四次最近点。时刻对公开值最大差 0.612 s。PLU058 冥卫一相对冥王星的 241 个节点，与 Horizons 的 PLU060 同历元最大差 16.875 km，两个 Horizons 相对航天器轨迹与同源天体位置闭合至 1.643×10⁻⁹ km。[数据契约、来源与复跑](f9-new-horizons.md)

## F10-v3 工作台第三体数据可接线

Worker 的 `chunk.thirdBodyPositions` 附带与航天器同历元、同坐标的月球和火星质心位置。Edge 实测的 5,631 个样本月球位置和 4,978 个样本火星质心位置均与 DE440 直算逐值一致。2028 地火 OEM 的五段 2,198 个状态逐位往返，标准和旧的火星质心标签均通过。[字段、覆盖和复跑](f10-third-body-tracks.md)

## C21 F9/F10 本地联调已验收

CC 源码 `1b3ea299` 经 `0b1edb7d` 集成，候选构建源码为 `1cdba65d`。三条深空任务六轮通过，54 次跳转的 TDB 逐值一致。工作台第三体画面 15/15，Worker/OEM 对照通过。四个预设和四组改参均与 Node 逐位相同，生产候选的八次重算中主线程长任务为 0。[F9/F10 联调](c21-integrated-acceptance.md)

`standalone-full` 当前槽为 `KdtVpzpKm4K8ubNhLCdEx`。桌面与触屏模拟的 34 次导航通过，DE440 手机模拟加载和关闭回退通过，旧槽能启动并提供其原有入口，凭据扫描命中均为 0。C21 全部留在本机。CC 后续使用同一冻结夹具接续深空播放控制和 B 平面展示。[构建、回滚与复跑](c21-integrated-acceptance.md#e1-本地-standalone-候选)
