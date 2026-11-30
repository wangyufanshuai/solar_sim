# P0 推力轴与姿态契约

2026-11-17。

## 决策

F3 与 /flight 共享的名义主发动机轴采用机体坐标 +X = [1, 0, 0]。这是当前占位航天器和视觉侧既有约定，避免把同一飞船同时解释为 +X 和 +Z。

TrajectorySample.attitude 是从机体坐标到轨迹坐标的主动四元数，顺序为 [x, y, z, w]。TrajectorySample.thrustN 是轨迹坐标中的实际推力向量。无发动机云台偏转时应满足：

normalize(thrustN) = attitude.rotate(thrustAxisBody)

Trajectory.thrustAxisBody 是新生产者发布的名义轴。旧 fixture 可以暂时省略，视觉适配器按 +X 解释，迁移后的 Codex 合成轨迹已显式写入 [1, 0, 0]。云台偏转时，实际 thrustN 可以与名义轴不同，不能把这种差异误判成姿态错误。

## 交付

- attitudeForDirection() 改为把 +X 旋转到实际推力方向。
- 积分器输出 thrustAxisBody 并校验它是有限单位向量。
- 合成有限推力轨迹逐样本检查姿态轴和推力方向。
- 保持视觉侧现有 +X 占位模型兼容。

## 验收

- F3 fixture、DOP853 和动力学定向测试通过。
- 生成的 241 点有限推力轨迹全部通过轴向一致性检查。
- 旧轨迹兼容路径保留，直到 Claude 侧完成全部 fixture 迁移。
