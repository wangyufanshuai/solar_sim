# Claude C0/C1/C2 只读审查

2026-11-17，基于 Claude 分支当前 HEAD `b321edd5` 和其未提交工作树。Codex 没有修改 Claude 目录。

## 已观察

- `a60c1c29` 合入 Codex P0–P2。
- `8d873cd6` 已让 /flight 读取 `thrustAxisBody`，视觉占位模型保持 +X，点火样本轴向测试通过。
- C1 工作树实现 `NEXT_PUBLIC_EPHEMERIS_URL`、32.7 MB 流式下载进度、大小/SHA-256 校验、worker 解析、失败退回临时星历和 `?ephemeris=provisional`。
- Claude 工作树定向测试：22 个测试文件、144 个测试通过。
- API dev route `app/api/ephemeris/de440s/route.ts` 在 `SOLAR_SIM_EPHEMERIS_DIR` 未设置时返回可读的 404 原因。

## C2 当前状态

C2 的代码已经在未提交工作树中出现：`composeDe440Evaluator()` 在 DE440 window 发布 `orientationSource` 时直接使用同一个 evaluator 的 `bodyOrientation`，只有缺少来源 metadata 才退回 provisional。`FlightScene.tsx` 已经通过 `ephemeris.bodyOrientation()` 旋转贴图。

`subObserverPoint.test.ts` 的 Horizons 对照已通过：PCK00011 朝向下月球星下点最大误差 **0.0069°**，地球 **0.0763°**，均小于 1°；临时模型记录为月球 9.576°、地球 0.293°。C0/C1/C2 相关测试合计 23 个文件、147 项通过。

仍需 Claude 完成三件事：提交 C2 工作树，把 `FlightView.tsx` 调试文字从“朝向 临时近似”更新为 `PCK00011-text / PCK00011`，并清理 dev server 生成的 `tsconfig.json`、`next-env.d.ts` 改动。Codex 不在 Claude 目录代做这些提交。
