# C17：合并 Codex 的 E1 构建、F7-c 与 S8 ②

日期：2026-11-26。把 `codex/f1-time-scales` 的 5 个提交（到 `81e7a197`）合入 `claude/f1-flight-visuals-a9-candidate`，没有冲突。合并只新增 `app/lib/flight` 下的文件，加上脚本和文档；Kerr 和渲染代码都没有改动。

合入的内容：
- E1 C16 standalone 验收记录：十个页面 × 桌面/手机共 20 次导航，全部 200；构建产物中的密钥匹配数为 0。
- F7-c 地月 CR3BP：`cr3bp.ts`、513 点夹具和 5 点预览夹具。
- S8 ② 卡西尼 Shapiro 延迟：计算模块和验收脚本。正式曲线要等卡西尼星历获批下载后才能生成。
- `lightTime.ts`：`receiveGeometricLight` 的参数类型放宽为只要求 `bodyState`，算法不变。

## 合并后的检查

| 检查 | 结果 |
| --- | --- |
| `tsc --noEmit` | 受跟踪文件 0 错 |
| `vitest run app/lib/flight app/lib/astro app/lib/kerr-v4` | 30 个文件 273 项。第一遍有 2 项 A12 测试超时（Defender 扫描新文件，CPU 占满），单独重跑 `kerrReference` 23/23 通过 |
| `validate-cr3bp.mts --check` | L 点 2.22×10⁻¹⁶ DU；独立周期 6.56223625582 天，与夹具差 7.1 µs；ICRF 投影误差 2.4×10⁻¹⁰ km。与 Codex 报告一致 |
| `validate-cassini-shapiro.mts --check` | 无法运行：缺少 `cassini-shapiro-2002.json`。这是预期的，正式曲线要等下载。离线合成输入已由 `cassiniShapiro.test.ts` 覆盖，测试通过 |
| `scripts/kerr-v4/validate.mts`（真实 GPU） | 4 个热盘配置和 2 个薄盘配置的数值与以前一致。第一遍 GPU 页面执行失败一次，原因同样是机器负载；第二遍通过 |

没有跑 A7 视觉回归，因为合并没有改动任何渲染代码。

下一步（Claude 队列 3）：在 `/flight` 上做 F7-c 地月视图，包括 L 点标注、NRHO 轨迹带、旋转系和惯性系切换。
