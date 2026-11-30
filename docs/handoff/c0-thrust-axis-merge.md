# C0：合并 Codex P0–P2，/flight 改读契约推力轴（2026-11-17）

路线图：F3 / C4，对应 Codex 的 P0。用户定下推力轴为机体 +X（见 `p0-thrust-axis.md`）。验收条款：页面上的尾焰沿机体推力轴喷出，并有自动检查防止再出现 90° 偏差。

## 合并

`codex/f1-time-scales` 有 5 个提交，已经合并到本分支（a60c1c29），没有冲突。

| 提交 | 内容 |
| --- | --- |
| 8b5a2844 | DE440 只接受 de440s 实际覆盖的目标，删除了 `targetNaifIdForBody` |
| 320496d7 | F3 动力学加固 |
| 6fd47d2b | P0 推力轴 +X；fixture 改名为 `synthetic-*` |
| bffddb77 | P1 生产星历资产加载 |
| cdde708f | P2 PCK 朝向来源 |

## Claude 侧改动

1. **fixture 改名**：`/flight` 和测试改为引用 `synthetic-finite-thrust.json` 与 `synthetic-lunar-perturbation.json`。
   - 月球摄动短弧现在 60 s 一个采样点，共 2881 个点。原来横幅里“48/48 段不自洽”的提示没有了，Codex 已经处理了之前的加密采样请求。
2. **外行星改用系统质心**：DE440 服务现在对 de440s 没有的实体中心（如 `mars`、`jupiter`）直接抛 RangeError。如果不改，整页会退回临时星历。
   - `flightEphemeris.ts` 改为显式请求 `mars-barycenter` 到 `pluto-barycenter`（`de440sRequest`），再按场景 ID 读取（`withBarycenterProxies`）。
   - 标签照旧写“系统质心”。
3. **推力轴读契约**（`spacecraftDisplay.ts`）：
   - `trajectoryThrustAxisBody(traj)` 读取 `thrustAxisBody`，未发布时默认 +X。
   - 偏差角改为与这个名义轴比较。计算用 atan2，0° 附近也不丢精度。
   - `modelToBodyQuaternion(axis)` 是视觉适配层的固定旋转：把占位模型的 +X 转到名义轴上，不改物理姿态。
   - 尾焰方向先从机体坐标换到模型坐标，再画出来。
4. **横幅**：原来的提示是“姿态为占位值……相差 90°”，现在改为偏差大于 1° 时才显示“推力偏离名义轴”，并给出轴和角度，说明原因可能是发动机摆动，也可能是姿态有误。F3 轨迹不再出现这条提示。

## 自动检查

`spacecraftDisplay.test.ts`：

- F3 有限推力轨迹的 30 个点火样本，按姿态旋转后的名义轴与 thrustN 的夹角都小于 1e-6°。
- 月球短弧不点火，旧的演示轨迹没有轴也没有推力，两者都返回 null。
- 用 +Z 轴构造的轨迹：偏差按 +Z 计算为 0，按默认 +X 计算为 90°。
- 对五个方向的轴，`modelToBodyQuaternion` 都能把模型 +X 转到该轴上，误差小于 1e-12。

`flightEphemeris.test.ts`：用真实的 de440s 内核和场景天体列表准备窗口，按场景 ID 读状态。J2000 时刻地木距离 4.62 AU。

## 截图（同一机位、同一时刻）

F3 点火时刻（TDB 0 s），镜头对准航天器，距离 40 m，1440×900，无头 Edge。

| 改动前 | 改动后 |
| --- | --- |
| `screenshots/c0/before-f3-ignition-40m.png` | `screenshots/c0/after-f3-ignition-40m.png` |
| 横幅提示“机体 +X 与推力方向最多相差 90°”；尾焰从喷管斜着喷出 | 没有提示；尾焰沿模型轴从喷管正后方喷出；事件列表多了点火后 27 s 的近地点 |

`after-lunar-default.png` 是合并后的月球摄动短弧，横幅里没有不自洽提示。PNG 被忽略规则排除，没有入库；同名 JSON 记录了相机位姿和这一帧的 float64 状态。

## 验证

- `npx vitest run kerrReference app/components/flight app/lib/astro app/lib/flight app/workers/de440`：27 个文件、160 个测试全部通过。
- `npx tsc --noEmit`：改动的文件没有新错误。
- eslint `app/components/flight`：无报错。

## 留给后续

- 月球摄动 fixture 有 1.36 MB，目前随 `/flight` 打进 JS 包。可以改成选中这条轨迹时再加载，放到 C1 一起做。
- C1：生产环境从 `NEXT_PUBLIC_EPHEMERIS_URL` 读 manifest，横幅显示下载和校验状态。
- C2：Codex 的 DE440 窗口已经发布 PCK00011 朝向，`/flight` 的贴图朝向还没有接上。
