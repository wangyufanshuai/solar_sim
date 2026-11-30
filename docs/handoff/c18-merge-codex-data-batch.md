# C18：合并 Codex 的数据批次（S8、S6、F7、F8、E2、X5/X6）

日期：2026-11-27。把 `codex/f1-time-scales` 上 `81e7a197` 之后的 22 个提交（到 `237ebf15`）合入 `claude/f1-flight-visuals-a9-candidate`。212 个文件，+52,088 / −13,446 行，没有冲突。

合入的内容：
- **数据与计算**（`app/lib`，新增 23 个文件、修改 13 个）：S8 ② 卡西尼合日延迟、S8 ① 太阳边缘偏折、S6 正式近邻星表、F7-a Orion 执飞、F7-b SLS 有限推力、F7-d 自由返回、F8-a 2020 年地火对照、F8-b 2028 年地火任务、X5 科幻统一时间线、X6 星际探测器。
- **性能**：X5/X6 时间线按需解码与索引、P3 星链 worker 按需初始化、F2 DE440 系数成块复制。
- **E2**：退役 33 个旧页面和 65 个脚本。`app/components` 下改动的 30 个文件全是测试，渲染代码没有改动。
- **`tsconfig.json`**：E2 删掉了旧构建目录的类型路径，合并提交里用的是 Codex 的版本。本机 Next 自动加上的改动仍然不提交。

## 合并后的检查

| 检查 | 结果 |
| --- | --- |
| `tsc --noEmit` | 0 错 |
| `vitest run app/components/flight app/components/fiction app/lib/flight app/lib/fiction app/lib/kerr-v4 app/lib/astro app/workers` | 72 个文件 511/511，含 `kerrReference.test.ts` |
| `scripts/kerr-v4/validate.mts`（Edge，真实 GPU） | 6 个配置与已记录数值一致，最低状态一致率 99.9756%，不一致的像素和以前相同；只有耗时字段变了。之后已恢复 `validation-128-step0.04-gpu.json` |
| `f7c-earth-moon-check.mts` | 20 个标记，最大 0.259 px；月球在共转系移动 1.5×10⁻¹¹ px，在惯性系移动 327 px；手机竖屏全部在屏幕内 |
| `e1-phone-dock-check.mts` | 390、360、1440 宽度都通过 |
| `rc-route-shots.mts`（开发服务器） | 11 个路由 × 桌面/手机，22/22 返回 200，控制台和页面错误 0，横向溢出 0 |

开发服务器上 `/` 和 `/flight` 请求不到 5 个内容包文件（basis 解码器、地球云图、航天器模型清单）。原因是开发配置指向 E 盘的 `dist/content-packs`，而那份现在缺这些文件。生产包复验时内容包指向 D 盘那份，同样两个路由就没有这些 404。

检查输出在 `tmp/c18/`，没有提交。

下一步（Claude 队列 2）：`/flight/gr` 的 S8 ② 卡西尼延迟和频移页、S8 ① 日缘偏折页。
