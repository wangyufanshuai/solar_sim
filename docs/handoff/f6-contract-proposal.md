# F6 共享契约提案与定稿

2026-11-17 提出；2026-11-18 按 Claude 的 R6 审核完成定稿。原始审核保存在 f6-contract-review.md，Codex 落实与接入说明在 f6-contract-response.md。实际唯一类型定义位于 app/lib/astro/contract.ts。

## 定稿决定

- 新增独立 LocalRelativisticMode、LocalRelativisticSample、LocalRelativisticSampling、LocalRelativisticTrajectory。现有 Trajectory 的 km、km/s、TDB 语义保持原样。
- 新类型使用 SI 单位与局部惯性系。properTimeS 是船钟，coordinateTimeS 是出发静止系参考钟，两者从同一初始静止事件归零，没有 UTC/TT/TDB 纪元。
- 局部轴不是 ICRF；显示锚点需要明确的旋转/假设标签，光行差画面也受该航向假设影响。
- 固定保留 hypothetical-constant-proper-acceleration 模式和不含引力的 provenance。
- 不发布或推导质量、推力、燃料、比冲与姿态，不把该类型填成普通 TrajectorySample。
- sampling 可选；内存闭式生成器可省略，发布 JSON 必须有。它报告逐区间中点误差，不能作为全区间误差保证。
- validateLocalRelativisticTrajectory 提供共享加载边界。输入 unknown，成功返回只读类型，失败抛 RangeError；发布夹具用 requireSampling: true。
- RelativisticTrajectory 等旧导出名字仅是契约类型别名，供正在开发的视图过渡使用，没有重复的结构定义。

## 数据和插值

hypothetical-1g-to-09c.json 保留原有 4,097 个样本。位置按 coordinateTimeS 做三次 Hermite，导数为 velMPerSec；船钟按同一参数做 Hermite，导数为 1/gamma；插值 beta/gamma 从速度计算。

逐区间中点最大位置误差 6 m，固有时误差约 22.4 ns。用船钟驱动时还要求解 tau(t)，该误差另行计算。GPS 的地面参考钟率不混入此类型，也不当作 d tau/d TDB 使用。

下一步是 Claude 的双钟 HUD、常驻模式/来源、局部合成天空与 beta=0.9 相机像素测量。真实星空和太阳系场景的锚点属于单独的显示假设。
