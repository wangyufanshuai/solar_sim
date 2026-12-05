# F7-d 自由返回 DE440 提示（2026-12-05）

路线图：F7-d（地月任务回放）。验收条款为“模型说明如实标出适用范围”。只改了文字，轨迹没有改。

## 做了什么

- 在 `app/components/flight/EarthMoonView.tsx` 自由返回面板的模型说明下面加了一句（`data-testid="apollo-de440-note"`）：这条轨迹只在 CR3BP 里成立；同一 TLI 初态放进 DE440 月球和太阳引力、不重新打靶时，最低月面高度 −851 km，即撞月，到不了地球再入界面。
- 数字直接从 Codex 的报告 `docs/handoff/f7-apollo-free-return-de440-report.json` 读取（`minLunarAltitudeKm.value` = −851.064，取整显示），不在代码里手写。这个 JSON 4.9 KB，静态导入，只进入 `/flight/earth-moon` 的包。

## 验收

- 数字一致：页面显示 −851 km；`f7-apollo-free-return-de440.md` 第 9 行为 −851.064 km。
- 390 px：`/flight/earth-moon?mission=free-return`，`scrollWidth` = 390 = `innerWidth`，右边超出视口的元素为 0 个。1440 px 也是 0 个。
- 截图：`docs/screenshots/f7d-apollo-de440-note/note-390px.jpg`、`note-1440px.jpg`。
- `npx tsc --noEmit`：仍是 55 个错误，这个文件里没有。

## 没做的

- 在 DE440 下重新打靶，得到真正的任务解。这一项归 Codex，见计划表“给 Codex 的建议”第 2 项。
