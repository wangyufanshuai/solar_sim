# 手机端小项：名称可点区域 44 px，猎户座旅程 390 px 截图（2026-12-05）

路线图 A5（行星名称点击）和 A4（猎户座旅程）的遗留。计划表 `claude-next-plan.md`“下一批分工（2026-12-04 晚）”的空档项。验收标准：390 px 截图、点名称聚焦的交互检查、无横向溢出。

## 1. 名称可点区域（`a5-label-pick.md` 的遗留）

**改动**：`app/components/OrbitAtlasLabels.tsx` 的 `LABEL_HIT_CLASS`。
- 桌面不变：可点区域是 `::before` 伪元素，比文字左右各宽 6 px、上下各高 8 px。
- 宽度 < 640 px 时，每个内边距取 min(−6 px 或 −8 px, 50 % − 22 px)，所以区域至少 44 × 44 px，中心在文字上。百分比相对按钮自身的宽或高。
- 伪元素是绝对定位，文字框尺寸不变，所以标签避让（`AtlasLabelLayoutCoordinator`）的结果不变。

**检查**：`scripts/a5-label-pick-check.mts` 新增 `PHONE=1`。
- 视口 390 × 844，DPR 3，触屏。点击改用 tap。
- 每个名称的可点区域从 `getComputedStyle(el, "::before")` 读出。脚本还检查它是否压到别的名称，或盖住别的天体中心。
- 对照组：在一个新页面上点地球本体。这一页先给名称加 `pointer-events: none`，确保点到的是画布本身（`elementFromPoint` 的结果是 `canvas`），而不是放大后的名称区域。
- 目标改用地球。390 px 下木星在屏幕外（x = 401）。

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 可点区域（7 个名称） | 太阳 36.3 × 34.0，其他 33.2 × 31.8 | 全部 44.0 × 44.0 |
| 区域之间重叠 | 无 | 无 |
| 盖住其他天体中心 | 无 | 无（另一次运行中火星的区域盖到火卫一、火卫二的中心，它们离火星约 1 px） |
| 点名称和点本体的结果 | 相同：地球锁定，来源 `scene-pointer` | 相同 |
| 名称锚点反投影 | 1.2 × 10⁻⁵ px | 1.2 × 10⁻⁵ px |
| 横向溢出 | 0 | 0 |
| 页面错误 | 0 | 0 |

**截图**（`docs/screenshots/a5-label-pick/`，同机位 `?dev=1&opening=0`）：
- `phone-before-default.jpg`、`phone-after-default.jpg`：默认画面，名称外观不变。
- `phone-before-label-click.jpg`、`phone-after-label-click.jpg`：点“地球”后镜头到达地球近景。
- 数据在 `phone-before-check.json`、`phone-after-check.json`。

**已知情况**：区域以文字为中心，所以可能盖住本天体的中心（水星、火星、地球都有）。点在那里与点本体的效果相同，都是聚焦这个天体。

## 2. 猎户座旅程 390 px（`a4-journey-autoplay.md` 的遗留）

**脚本**：`scripts/a4-journey-autoplay-check.mts` 新增 `PHONE=1`，视口同上。
- 手机上天体护照默认是收起的底部面板，开始按钮没有尺寸。脚本先点面板的“查看摘要”展开，再点开始。
- 在第 0 站和第 1 站倒计时时，各记录一次：
  - 横向溢出（`scrollWidth − innerWidth`）；
  - 面板框；
  - 超出视口的按钮；
  - 高度低于 44 px 的按钮。
- 另外拍整页截图。
- 修了一个模板字符串错误：`${'${JOURNEY}'}` 改为 `${JOURNEY}`。

| 项 | 结果 |
| --- | --- |
| 横向溢出 | 第 0 站 0，倒计时 0 |
| 面板框 | x 8、y 82、宽 374、高 202 |
| 超出视口的按钮 | 无 |
| 低于 44 px 的按钮 | 无 |
| 停留时长（第 1–3 站） | 12.05–12.07 s，标准 12 s，超出部分在帧间隔之内 |
| 停在最后一站 | 是 |
| 页面错误 | 0 |
| `pass` | true |

**截图**（`docs/screenshots/a4-journey-autoplay/`）：
- `phone-sheet.jpg`：护照展开，开始按钮可见。
- `phone-stop-0.jpg`、`phone-panel-0.jpg`：第 0 站。
- `phone-stop-1-countdown.jpg`、`phone-panel-1-countdown.jpg`：第 1 站，显示“10 秒后前往下一站”。

**看到但没改**：
- 面板背景半透明，盖在“轨道图谱 GAIA DR3”标签上，标签文字在“结束”按钮后面隐约可见。
- 不影响点击，留给下一次手机端布局。

## 复现

```
PHONE=1 ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a5-label-pick-check.mts phone-after earth
PHONE=1 ATLAS_BASE_URL=http://127.0.0.1:3002/ PW_CHANNEL=msedge npx tsx scripts/a4-journey-autoplay-check.mts phone
```

两个脚本各约 2 分钟。改动的文件 eslint 和 `tsc --noEmit` 均无报错。

## 文件

- `app/components/OrbitAtlasLabels.tsx`
- `scripts/a5-label-pick-check.mts`
- `scripts/a4-journey-autoplay-check.mts`
- `docs/screenshots/a5-label-pick/phone-*`
- `docs/screenshots/a4-journey-autoplay/phone-*`
- `docs/handoff/phone-small-items.md`
