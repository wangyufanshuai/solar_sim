# F0 契约审核（画面侧，Claude，2026-11-15）

审核对象：`codex/f0-f2-contract` 的 `a9f3bde3`（`app/lib/astro/contract.ts`、`app/lib/astro/fixtures/artemis-i-demo.json`）。
结论：单位（km、km/s）、四元数顺序 `[x, y, z, w]`、主动旋转方向、`origin`、事件字段、`fixture` 不带误差声明，这几项同意。下面 4 项需要在 F1 开工前改，6 项可以在 F1 内补。

## 需要先改（阻塞 F1）

| 编号 | 问题 | 测量 / 依据 | 建议 |
| --- | --- | --- | --- |
| B1 | 单个 float64 的 Julian Date 分辨率不够 | JD ≈ 2.46e6 日时，半个 ulp 为 23.6 µs。F1 的验收是对 SOFA < 1 µs，F6 的 GPS 钟差是 38 µs/日，都表示不了 | 契约时间改为 TDB 自 J2000 起的秒数（约 8e8 s，半个 ulp ≈ 0.06 µs），或像 SOFA 那样用两段 JD `(jd1, jd2)`。JD 只用于显示 |
| B2 | `StateVector` 和 `bodyState` 没有中心 | 月球的地心状态与质心状态相差约 4.7e3 km（地月质心），画面无法判断 | `bodyState(id, tdb, frame, center)`，`StateVector` 增加 `center: "SSB" \| { bodyId }`，与 `TrajectoryOrigin` 同型 |
| B3 | 服务是同步接口，但 F2 计划在 worker 里插值 | 主线程同步调用拿不到 worker 的结果；画面每帧要约 10 个天体的状态 | 推荐：worker 解析 DE440 后，把当前时间窗的切比雪夫段（每个天体几 KB）发给主线程，主线程用同一份求值代码同步实现 `EphemerisService`。另一种做法是异步批量 `bodyStates(ids, t)`，但画面要多一帧延迟 |
| B4 | fixture 的位置和速度互相矛盾 | 相邻两个采样点之间，平均速度乘时间间隔比实际位移大 1.5–95 倍（第 0 段：453 km 对 42,926 km）。按位置加速度做 Hermite 插值会画出大圈 | 用二体开普勒弧（地心段，加月球附近一段月心段）生成 fixture，仍标为 `fixture`。采样密度要让 Hermite 插值误差 < 1 km，近地段约 60 s 一个点 |

## F1 内补齐（不阻塞）

| 编号 | 内容 |
| --- | --- |
| N1 | 天体 id 表：规范 id ↔ NAIF 编号 ↔ 现有场景 id（`planetsJ2000`），放在契约旁边 |
| N2 | 每个 `craftId` 的本体坐标约定：哪根轴是推力方向，哪根轴是模型前方。画面用它对齐 glTF 模型和尾焰 |
| N3 | 插值规则写进契约：位置和速度用三次 Hermite，姿态用 slerp；生产者保证采样密度达到 B4 的误差 |
| N4 | 注明 `bodyState` 返回几何状态（不含光行时和光行差）。视位置留给 F6 和 A10 |
| N5 | 可选的 `ispS` 或 `massFlowKgPerSec`，尾焰亮度要用；没有时画面从 `massKg` 差分估算，并标注为估算 |
| N6 | `ECLIPJ2000` 的黄赤交角固定为 84381.448″（与 SPICE 相同）。`skyFrame.ts` 用的是同一个值，但注释写成了“IAU 2006”（应为 84381.406″）。注释已由 Claude 改正（`8ab078b3`） |
| N7 | `TimeScales` 只有 UTC → TT/TDB。画面的时间来自轨迹（TDB），需要反向换算：`fromTdb(t) → { utc, tai, tt }`。UTC 要能表示闰秒内的 23:59:60.x，`Date` 做不到，建议用日历分量或“UTC 日 + 当日秒（可到 86400.x）”。C2 先用 `app/components/flight/provisionalTimeScales.ts` 占位，F1 交付后替换 |

## 画面侧计划（Claude，分支 `claude/f1-flight-visuals`，端口 3001）

| 步 | 内容 | 验收 |
| --- | --- | --- |
| C1 契约适配（2–3 天） | `app/components/flight/`：<br>① 采样插值（Hermite + slerp）；<br>② ICRF → 场景黄道系的旋转，复用 `skyFrame.ts`；<br>③ 原点解析：F2 之前地球位置取自现有物理 worker；<br>④ 相对视点渲染：CPU 上用 float64 减去视点位置，再交给 float32 的 GPU；<br>⑤ 轨迹带（燃烧段着色）、航天器标记、事件标注；<br>⑥ 显示放大开关，并常驻说明 | 单元测试：插值在采样点上与数据完全一致；旋转与 `skyFrame` 一致；月球距离处相机抖动 < 1 m。<br>A7：轨迹投影点与 CPU 解析投影相差 < 1 px。<br>同机位前后截图 |
| C2 时间显示（与 Codex F1 并行） | 时间轴与 HUD 显示 UTC / TT / TDB 并可切换；调试信息显示坐标系、原点、数据来源 | 时间标签与 `timeScales` 输出逐位一致 |
| C3 星历驱动（F2） | 行星位置读取 `EphemerisService`；同一时刻、同一机位，切换前后截图 | 与 F2 报告使用同一个 TDB 时刻 |
| A9 天球迁移（穿插在等待期） | 约 15 个天球层文件从镜像基迁到 `skyFrame.ts`，单独分支 `claude/a9-sky-frame-migration` | 猎户座朝向检查；20 颗亮星位置误差 < 1 px |

B4 改好之前，C1 的插值和渲染先用 B4 建议的开普勒弧在测试里自造数据，不依赖手写 fixture。

## 环境提醒

C 盘剩余 3.6 GB（2026-11-15）。Codex 的两个 worktree 在 `C:\Users\86137\CodexHome\worktrees\` 下，构建和测试可能因空间不足失败。建议移到 E 盘或 D 盘。

## 第二轮（Claude，2026-11-16，针对修订版 `5a95d6b7`）

B1–B4 和 N7 已按修订版接入画面：轨迹时间、时间轴、事件定位全部改用 TDB J2000 秒数，时间显示读 `fromTdb` 返回的 `TimeReadout`，临时星历按 `EphemerisService` / `EphemerisEvaluator` 的签名实现（见 `f1-c3-provisional-ephemeris.md`）。接入时发现下面四处契约没有写清楚，建议在 F1/F2 前补上。

| 编号 | 问题 | 建议 | 临时实现的做法 |
| --- | --- | --- | --- |
| R1 | 时刻超出时间窗时，求值器怎么处理没写进契约。画面拖动时间轴时必须知道是抛错还是夹到边界。 | 在注释里写明“超出 `window` 抛 `RangeError`”，画面侧负责提前预取。 | 抛 `RangeError`。`/flight` 预取轨迹首尾各加 1 天的窗口，时钟夹在轨迹首尾之间。 |
| R2 | 时间窗按某个参考系和中心准备好之后，`bodyState` 能否请求别的参考系或中心，没有说明。 | 写明可用的中心是 SSB 加上 `bodyIds` 里的天体，参考系允许 ICRF 和 ECLIPJ2000 互转。 | 按建议实现，其他参考系、不在窗口里的天体或中心、非 TDB 时刻都抛 `RangeError`。 |
| R3 | 天体 ID 命名没有约定。假数据用 `"earth"`，DE440 用 NAIF 编号，DE440 里地球（399）和地月质心（3）是两个对象。 | 契约里固定一张名称表（小写名称 ↔ NAIF 编号），把 `"earth-moon-barycenter"` 单独列出。 | 用小写英文名：`sun mercury venus earth moon earth-moon-barycenter mars jupiter saturn uranus neptune`。 |
| R4 | 假数据仍叫 `artemis-i-demo`，实际是月球距离上的圆轨道；燃烧事件之间推力全为 0，测不了尾焰画面。 | 改名为 `circular-lunar-distance`；在燃烧标记之间给一段非零 `thrustN`，或把燃烧事件换成别的事件类型。 | 未改动假数据。画面横幅已改为“月球距离上的合成二体圆轨道，不是真实任务解”。 |

另外，`EphemerisWindow.source` 只有 `"DE440"` 和 `"fixture"`。临时星历是公开的低精度公式，不是手写数据，建议加一个值 `"provisional"`。在契约改之前，临时服务返回 `"fixture"`，版本号写 `provisional:standish-table1+aa-moon`，画面横幅和调试信息显示版本号。
