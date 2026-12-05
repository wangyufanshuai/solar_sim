# A4 余项：猎户座旅程停留后自动前往下一站

路线图 A4（`docs/ROADMAP.md` 记录的“未做：停留时长自动播放”），计划表“下一批分工（2026-12-02）”空档项。Claude，2026-12-02。

## 做了什么

- 旅程面板状态行右侧加了“自动下一站”开关（`aria-pressed`，默认关）。关着时行为和以前完全一样。
- 打开后，每站进入“ready”（镜头已锁定目标）就开始计时，12 秒后执行和“下一站”按钮相同的 `controller.move(1)`。状态行显示“N 秒后前往下一站。”
- 计时只在“ready”时走：
  - “travelling”“returning”时不计；
  - “paused”（访客拖动镜头或聚焦别的天体，控制器自动暂停）时不计；
  - “继续旅程”后镜头回到本站、再次“ready”时，重新从 12 秒计；
  - 页面被遮挡（`blocked`）时不计；
  - 到第 5 站停止，不会越过终站。
- 结束旅程后开关复位为关。

文件：
- `app/lib/observationJourneyAutoplay.ts`：判定是否计时（`journeyAutoAdvanceArmed`）和整秒倒数（`journeyDwellSecondsLeft`），停留时长常量 `OBSERVATION_JOURNEY_DWELL_S = 12`。
- `app/lib/observationJourneyAutoplay.test.ts`：各状态、开关、遮挡、终站和倒数取值。
- `app/components/MainlineAObservationJourneyM4.tsx` 和 `.module.css`：开关、倒数文字和计时器。前进用一个 12 s 的 `setTimeout`；另有 250 ms 的 `setInterval`，只负责刷新倒数文字。
- `scripts/a4-journey-autoplay-check.mts`：截图和计时检查脚本。

## 验收

### 同机位截图

截图脚本与 `a4-journey-shots.mts` 的镜头相同：搜索 → 标准星座 → 猎户座 → 开始旅程，第 1 站。截图在 `docs/screenshots/a4-journey-autoplay/`。

| 文件 | 内容 |
| --- | --- |
| `before-stop-0.jpg`、`before-panel-0.jpg` | 改动前的画面和面板 |
| `after-stop-0.jpg`、`after-panel-0.jpg` | 改动后的画面和面板 |
| `after-headed-panel-1-countdown.jpg` | 开关打开后，第 2 站显示“10 秒后前往下一站。” |

天空画面不变。面板多了一行：状态文字和开关，按钮高 44 px。

### 计时：对 12 s 的误差

脚本在页面里用 MutationObserver 记录面板属性的每次变化，停留时间 = 某站变为“ready”到离开该站。第 1 站从开关按下之前开始计，只报告不判定。

| 运行方式 | 第 2 站 | 第 3 站 | 第 4 站 | 停在终站 | 页面错误 |
| --- | ---: | ---: | ---: | --- | --- |
| 有窗口（`PW_HEADED=1`，`after-headed-check.json`） | 12.022 s | 12.028 s | 12.024 s | 是 | 0 |
| 无头（`after-check.json`） | 12.564 s | 14.411 s | 14.026 s | 是 | 0 |

- 有窗口时，对 12 s 的误差不超过 +28 ms，没有提前前进的情况。
- 无头时，本机的 WebGL 主线程会卡顿 2.5–5 s，帧率低于 10 fps，计时器在卡顿期间无法触发。所以脚本的判定是：不早于 12 s；超出的时间不超过与该站重叠的掉帧时间（单帧 > 100 ms）加 0.3 s。无头这一行按这个判定通过，但它只能说明“没提前”。准确的计时以有窗口那一行为准。

### 单元测试和类型

- `npx vitest run app/lib/observationJourneyAutoplay.test.ts app/lib/mainlineAObservationJourneyM4.test.ts`：12 项通过。
- `tsc --noEmit` 对改动文件无报错；eslint 无报错。

### 复现

```
ATLAS_BASE_URL=http://127.0.0.1:3002/ PW_HEADED=1 PW_CHANNEL=msedge npx tsx scripts/a4-journey-autoplay-check.mts after-headed
```

一次约 2 分钟。这次用的是 `.claude/launch.json` 里的 `next-dev-3002`，因为另一个会话占用了 3001。

## 未做

- 停留时长固定为 12 s，没有做成可调。
- 390 px 窄屏只靠 CSS 推断：面板宽 `calc(100vw - 16px)`，状态行可以折行。没有截图验证。（2026-12-05 已补 390 px 截图和溢出检查，见 `phone-small-items.md`）
