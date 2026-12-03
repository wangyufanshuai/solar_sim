# F10-v3 遗留：工作台三维视图画出第三体（CC 部分）

路线图 F10（F10-v3），计划表“下一批分工（2026-12-02）”第 5 项的 CC 部分。Claude/CC，2026-12-03。数据来自 Codex `ea29c97c`：任务 Worker 每个 `chunk` 附带的 `thirdBodyPositions`（月球 301、火星系统质心 4 的 DE440 位置，相对该段中心，见 `f10-third-body-tracks.md`）。页面不另求星历，也不改 Worker。

## 做了什么

- **组装**（`app/components/flight/missionWorkbench.ts`）：
  - `assembleThirdBodies` 按 `sampleOffset` 把同一段各块的位置拼成整段轨迹，每行对应一个航天器样本。
  - 某个天体只有在该段每一块都带、且各块合起来覆盖全部样本时才保留。Worker 在内核缺区间时会从某块里省略该天体，部分填充的数组会把 0 当成位置画出来。
  - 结果挂在 `WorkbenchLeg.thirdBodies`，只用于显示，不进入 `values`，所以页面 SHA-256 与 Node 参考的逐位一致性不受影响。
  - `circularThirdBodyIds` 列出脚本里用圆轨道模型积分的天体。
- **三维视图**（`MissionWorkbenchView.tsx` 的 `TrajectoryScene`）：
  - **轨迹**：第三体轨迹画成点线，用天体颜色。它们不参与取景，只在落进画面附近时画出。
  - **标记**：光标落在本组时，标记取光标所在的航天器样本行（与光标点同一行）；否则取本组最后一个样本行。
  - **圆盘**：天体画成平均半径的圆盘（月球 1,737.4 km，火星 3,389.5 km，最小 4 px），放在轨迹下层。火星圆盘画在系统质心位置上。
  - **边缘标记**：圆盘与画面相交就画圆盘；整个圆盘都在画面外时，改画边缘三角，并注明方向和投影距离，画法与中心天体的边缘标记相同。
  - **圆轨道模型的天体不画**：阿波罗预设的月球是圆轨道模型，轨迹感受到的月球不在 DE440 位置上。阿波罗预设本身也不载入星历，所以没有第三体数据。
  - **图下说明**：写明列出的天体是 DE440 位置，只作显示，不改变积分，并写明圆点所在的时刻。
  - **SVG 属性**：`data-cx`、`data-cy`、`data-scale`、`data-az`、`data-el` 记录取景和机位，供脚本反投影。

## 验收

脚本 `scripts/flight/mission-third-body-check.mts`，结果见 `docs/screenshots/f10-third-body/check.json`，`pass: true`，一次约 2 分钟。

| 项 | 标准 | 结果 |
| --- | --- | --- |
| 标记反投影 | < 0.5 px | 最大 8.7×10⁻¹⁴ px，共 14 个画面、28 个标记 |
| 圆轨道模型天体 | 阿波罗不画 DE440 月球 | 无月球轨迹、无月球标记 |
| 390 px 横向溢出 | 无 | 0 px（2028 地火，日心组） |
| 页面错误和控制台错误 | 无 | 0 |

**反投影的算法**：
- 每个标记带有所属样本行的 TDB 时刻。脚本自己读 `de440s.bsp`，求该天体相对本组中心的位置（`evaluateBodyRelative`）。
- 脚本用自己的一份视图旋转投影这个位置：先按 IAU 2006 黄赤交角从 ICRF 转到黄道，再绕黄极转方位角，最后按仰角倾斜。
- 再经画面的取景参数换到屏幕坐标，与标记比较：
  - 圆盘标记比较圆心距离；
  - 边缘标记比较方向角，乘以 196 px 的标记半径换成像素。
- 误差在 1e-13 px 量级，因为 Worker 的数值就是同一内核的 DE440，Codex 已对 CSPICE 验过 1.457×10⁻⁸ km。所以这项检查实际验证的是两件事：分块拼接没有错行，投影和取景没有偏差。
- 覆盖的画面：
  - Artemis I OPF（地心组）：无光标 1 次，2 个事件光标；
  - 2028 地火：地心、日心、火星质心三组无光标各 1 次，7 个事件光标；
  - 阿波罗：确认不画月球。

**单元测试**：`app/components/flight/missionWorkbench.test.ts` 新增 3 项：
- 按偏移拼接，只保留每块都带的天体；
- 覆盖不全时整段丢弃；
- 圆轨道天体列表。

全文件 10 项通过。`tsc --noEmit` 对 `app/`、`scripts/` 0 错。

### 同机位截图

默认机位（方位 300°，黄道仰角 35°），同一预设、同一积分中心组，改动前后各一张：

| 前 | 后 | 内容 |
| --- | --- | --- |
| `before-artemis-opf-earth.jpg` | `after-artemis-opf-earth.jpg` | Artemis OPF 近月段：月球圆盘从右侧进入画面，点线为月球在这一组时间内的移动；火星为边缘标记 |
| — | `after-artemis-opf-earth-cursor.jpg` | 光标在第 1 个事件：月球圆盘（半径 1,737.4 km）几乎占满 1,000 km 量级的画面，轨迹在其上层 |
| `before-earth-mars-2028-sun.jpg` | `after-earth-mars-2028-sun.jpg` | 日心巡航：月球点线基本就是地球的公转路径，火星点线和到达点 |
| — | `after-earth-mars-2028-sun-cursor.jpg` | 光标在巡航段事件 |
| `before-earth-mars-2028-earth.jpg` | `after-earth-mars-2028-earth.jpg` | 地心出发段：月球及其轨迹，火星为边缘标记 |
| `before-earth-mars-2028-mars-barycenter.jpg` | `after-earth-mars-2028-mars-barycenter.jpg` | 火星质心组：月球为边缘标记（中心天体本身不由 Worker 给出） |
| — | `phone-earth-mars-2028-sun.jpg` | 390 px |

### 复现

```
ATLAS_BASE_URL=http://127.0.0.1:3002 PW_CHANNEL=msedge npx tsx scripts/flight/mission-third-body-check.mts
npx vitest run app/components/flight/missionWorkbench.test.ts
```

`--before` 只拍同机位截图，在改动前用过一次。

## 未做

- 正交投影没有遮挡关系：Artemis 近月时，背面的轨迹也画在月球圆盘之上。
- 只画 Worker 给出的月球和火星系统质心。地心组里看不到太阳，火星质心组里看不到地球。
- 第三体位置只取样本行，不在样本之间插值，与光标点的取法一致。

## 已有 F10 检查的复跑（`scripts/flight/f10-mission-check.mts`，截图输出到 D 盘临时目录）

结论：除最后一项“重算期间主线程无 > 50 ms 长任务”外全部通过，这一项失败。A/B 对照说明长任务来自环境，不是这次改动引入的。

- **通过的项**：
  - 4 个预设和 4 种修改，页面 SHA-256 都与 Node 逐位一致；
  - GMAT 读数、打靶和 OEM 各项通过；
  - 页面错误为 0。
- **失败的项**：长任务断言。记到的长任务为 50–242 ms。
- **A/B 对照**（每个预设各重算 4 次，记录长任务）：
  - 新代码：长任务最大 214 ms；
  - 把两个改动文件暂存回改动前（`git stash`）再测：最大 221 ms，次数不少于新代码；
  - 阿波罗没有第三体数据，同样出现长任务。
- **判断**：当时机器上有约 120 个 node 进程，页面跑在开发服务器（`next dev --webpack`）上，Worker 重算耗时也是 11-29 那次记录的 1–6 倍。11-29 那次记录的长任务为 0。这一项要等机器空闲，或者用生产构建再复测。
