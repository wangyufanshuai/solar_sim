# P2 月球与 IAU 天体朝向

2026-11-17。

## 决策

DE440 evaluator 的 bodyOrientation 统一使用 NAIF PCK00011 text model。它覆盖太阳、行星、地球和月球，时间输入为 TDB 秒，输出是 body-fixed 到 ICRF 的主动四元数 [x, y, z, w]。当前模型适合 /flight 的天体姿态和纹理旋转，不能被表述为包含高精度地球 UT1/EOP 或月球物理天平动。

PCK00011 的常数来源、版本和 hash 已固化在 `iauOrientationData.json`。状态速度变换同时使用旋转矩阵时间导数，不能只旋转位置和速度。

## 交付

- DE440 window metadata 发布 `orientationSource: PCK00011-text` 和 `orientationRevision: PCK00011`。
- Moon 可以在包含 moon 的 DE440 window 中调用 bodyOrientation。
- 33 组 CSPICE 旋转矩阵和导数对照继续作为 P2 回归。
- `/flight` 后续接线读取 window metadata，在横幅中区分 DE440 位置和 PCK 朝向来源。

## 后续精度边界

月球近景如果需要物理天平动、地面站级地球姿态或 EOP 修正，后续单独接二进制 PCK/高精度姿态数据并重新验收。它不改变当前 P2 的坐标和四元数语义。
