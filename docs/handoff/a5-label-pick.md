# A5 余项：点击行星名称聚焦

路线图 A5（`docs/ROADMAP.md`，原记“未做：点击行星名称不能聚焦（标签不是可点击元素）”），计划表“下一批分工（2026-12-02）”空档项。Claude，2026-12-02。

## 做了什么

- `app/components/OrbitAtlasLabels.tsx`：Orbit Atlas 默认视图里的天体名称（太阳、八大行星、冥王星等）由 `<span>` 改为 `<button>`，`aria-label` 为“聚焦木星”这类文字。
  - **单击名称**：调用 `simulation.onBodyCanvasPick`，在 Atlas 模式下就是 `requestBodyFocus(i, "inspect", "scene-pointer")`，与单击天体本身相同。
  - **双击名称**：调用 `simulation.onSelectBody`，与双击天体本身相同，打开近景。
- `app/components/AtlasUniverseSceneRuntime.tsx`：把这两个回调传给标签。和天体点击一样，回调前先递增 `selectionEpochRef`。
- 可点区域：用绝对定位的 `::before` 伪元素，向文字四周各扩 6 px（水平）和 8 px（垂直）。好处是 `getBoundingClientRect` 不变：
  - 文字位置和以前相同；
  - `AtlasLabelLayoutCoordinator` 的碰撞布局输入也和以前相同。

### 实现中碰到的两个问题

1. **点击被“清空”。** drei `Html` 的根节点在 R3F 事件源（画布的父元素）之内。名称上的点击会冒泡到 R3F：它对空白处做射线检测，判定“未命中”，把刚选中的天体又清掉。办法是在按钮的 pointerdown、pointerup、click、dblclick 上 `stopPropagation`。
2. **按钮仍不可点。** 标签布局协调器每 0.12 s 会把可见标签的内联 `pointer-events` 清成空值，于是按钮继承了外层的 `none`。办法是改用 `pointer-events-auto` 类：
   - 可见标签上，协调器清掉的只是内联值，类仍然生效；
   - 隐藏标签上，协调器写的内联 `none` 优先于类，所以看不见的名称点不到。

## 验收

脚本 `scripts/a5-label-pick-check.mts`：默认 Atlas（`?dev=1&opening=0`），1440×900，DPR 1，暂停后等 12 s，与 `a5-closeup-shots.mts` 同机位。结果在 `docs/screenshots/a5-label-pick/`。

| 项 | 改动前（`before-*`） | 改动后（`after-*`） |
| --- | --- | --- |
| 可见名称 | 10 个，`<span>` | 10 个，`<button>` |
| 反投影：标签锚点对 `__atlasBodyScreenV1` 天体投影中心 | 最大 3.6×10⁻⁵ px | 最大 3.1×10⁻⁵ px（< 0.5 px） |
| 文字框尺寸和相对锚点的偏移 | 例：木星 21.22×15.75 px，(+14, −14) | 10 个逐一相同 |
| 单击“木星”名称 | 不可点 | 与单击木星本体相同（见下） |
| 页面错误 | 0 | 0 |

**单击结果对比**：单击“木星”名称后，应用外壳的选中/聚焦属性与在新页面上单击木星本体后逐项相同：
- `selected-body-visual-id = jupiter`；
- `camera-focus-state = locked`；
- `focus-command-source = scene-pointer`；
- 其余选中属性一致。

逐时变化的读数不参与比较：脉冲相位、命令耗时、缓动进度。

截图：
- `after-label-click.jpg`：点名称后，镜头到达木星近景。
- `before-default.jpg` 与 `after-default.jpg`：两次运行的天体位置相差 0.04–5 px。原因是两次运行停下的时刻略有不同，水星最多 5.0 px，海王星 0.04 px，与轨道速度一致。所以逐像素对比中，内行星名称处有差异，太阳名称处为 0 像素差。文字框尺寸和偏移相同，说明标签渲染本身没有变化。

eslint 和 `tsc --noEmit` 对改动文件无报错。

### 复现

```
ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/a5-label-pick-check.mts after jupiter
```

一次约 1.5 分钟。

## 未做

- 手机端（< 640 px 只显示 7 个名称）没有单独截图验证点击。
- 名称的可点区域高约 32 px，低于 44 px 的触屏建议值。再扩大会盖住相邻天体，留待手机端界面一起调。（2026-12-05 已补：< 640 px 时 44 × 44 px，手机点击也已验证，见 `phone-small-items.md`）
- 其他标签层（深空、Gaia 恒星、星座）不在本项范围内。
