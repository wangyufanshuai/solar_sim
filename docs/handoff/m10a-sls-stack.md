# 美 10-a SLS 整箭与分级（2026-11-30，Claude）

路线图：美 10（航天器近景），计划表“下一批分工（2026-11-30）”Claude 队列第 2 行。

## 做了什么

`/flight?traj=sls-ascent` 原来只画一个位置标记，现在画程序化建模的 SLS Block 1 整箭。没有下载模型，也没有用图片。

- `app/components/flight/slsStack.ts`：尺寸站位、分级状态、推力分配和尾焰映射。纯函数，有单元测试 `slsStack.test.ts`。
- `app/components/flight/SlsVehicle.tsx`：用圆柱和圆锥搭整箭，按状态隐藏已分离的部件，开关各发动机尾焰。
- `Spacecraft.tsx`：把 Orion 本体抽成 `OrionBody`，把尾焰抽成 `createPlumeShells(喷口半径, 配色)`，供整箭复用。默认航天器画面逐像素不变（`defaultSceneChangedPixels 0`）。
- `FlightScene.tsx` / `FlightView.tsx`：`craftModel: "sls"` 的条目画整箭，近景机位距离 250 m（跟拍航天器，浮点原点不变），页面注明“程序化整箭（公开尺寸取整，示意形状）”。SLS 不显示“演示推力”开关，尾焰只跟档案推力走。
- `slsReplayDisplay.ts`：`prepareSlsLaunch` 多返回 `timeOf` 和 `vehicle`。

## 尺寸（对公开值）

NASA SLS、Orion 参考手册的取整值，站位从助推器喷口出口平面往上量：

| 部件 | 公开值 | 模型 |
|---|---|---|
| 全箭高 | 98.1 m（322 ft） | 0 → 98.1 m |
| 芯级 | 64.6 m × Ø 8.4 m | 3.0 → 67.6 m，r 4.2 |
| 五段式助推器 | 54 m × Ø 3.71 m | 0 → 54 m，r 1.855，轴距 ±6.4 m |
| ICPS | 13.7 m × Ø 5.0 m | 68.3（RL10 喷口）→ 82.0 m，r 2.5 |
| LVSA | 9.1 m，8.4 → 5.0 m | 67.6 → 76.7 m |
| RS-25 喷口 | Ø 2.30 m | r 1.15 |
| 助推器喷口 | Ø 3.87 m | r 1.935 |
| RL10B-2 喷口 | Ø 2.15 m | r 1.075 |

各部件边界的站位是把这些长度塞进 98.1 m 的近似；形状是示意，不是硬件模型。

## 分级与尾焰（与事件表逐项对照）

部件在 `t <` 自己的分离事件时画出。尾焰由档案的总推力拆分：芯级推力在 Codex 模型里是常数 F_core = g₀·Isp_core·m_core/t_cutoff ≈ 9 078 kN（每台 RS-25 2 269.5 kN），助推器关机前两枚助推器平分其余部分，芯级分离后推力全归 ICPS。

10 个事件处页面实际画出的状态（`__flightDebug.sls()`）：

| 事件 | 在箭上的部件 | 助推器尾焰 | RS-25 尾焰 | RL10 尾焰 |
|---|---|---|---|---|
| 发射 | 全部 | 1.140（14 791 kN/枚） | 1.000 | 关 |
| 助推器关机 | 全部 | 关 | 1.000 | 关 |
| 助推器分离 | 整流罩、逃逸塔、芯级、ICPS | 关 | 1.000 | 关 |
| 服务舱整流罩抛离 | 逃逸塔、芯级、ICPS | 关 | 1.000 | 关 |
| 逃逸塔抛离 | 芯级、ICPS | 关 | 1.000 | 关 |
| 芯级关机 | 芯级、ICPS | 关 | 关 | 关 |
| 芯级分离 | ICPS | 关 | 关 | 关 |
| ICPS 点火（抬升近地点） | ICPS | 关 | 关 | 1.000（110 kN） |
| ICPS 点火（地月转移） | ICPS | 关 | 关 | 1.000 |
| Orion 与 ICPS 分离 | 只剩 Orion | 关 | 关 | 关 |

发射时各发动机推力之和 2×14 791 + 4×2 269.5 = 38 659.9 kN，等于页面遥测读数。

**尾焰亮度与推力的比例**：亮度 = 该发动机推力 ÷ 参考推力，上限 2。参考推力分别是助推器整个燃烧期的平均推力、F_core/4、ICPS 额定推力。所以 RS-25 和 RL10 燃烧时恒为 1；助推器在发射时为 1.140，随推力线性下降，与 Codex 的流量律（1.14 − 0.28 t/126）一致。尾焰长度 = 8 m ×（喷口半径 ÷ 0.6 m）× Isp ÷ 316 s：助推器 21.7 m、RS-25 22.0 m、RL10 20.4 m。这是显示映射，不是气动计算出的羽流长度。颜色按推进剂区分：固体助推器为亮黄白，氢氧发动机为淡蓝。

**姿态**：夹具每个采样都有姿态四元数，其推力轴（机体 +X）与推力矢量方向一致：357 个点火采样中最大偏差 2.26e-6°。所以直接用了档案姿态，不需要用速度方向近似。计划表里 Codex 第 2 行（补 SLS 姿态数据）因此不用做。

## 同机位前后截图与反投影

`scripts/flight/sls-stack-check.mts` 在同一个机位拍两次：before 用只画位置标记的构建，after 用当前构建。机位对准航天器，按表中距离（0.3 / 0.12 / 0.06 km）放在向阳一侧并垂直于箭体轴；脚本断言前后两次的相机位置 12 位有效数字相同。两张图里不同的像素（任一通道差 > 8，且在场景区域内）就是模型。取这些像素沿投影箭轴的最远点，减去已知站位的投影位置：

| 量 | 结果 |
|---|---|
| 底部（轨迹点）反投影，芯级关机时（没有尾焰遮挡） | **0.04 px** |
| 底部，芯级分离后（锚点移到 RL10 喷口） | 0.03 px |
| 底部，Orion 分离后（锚点移到 Orion 喷口） | −0.92 px（暗色喷管对暗背景，边缘像素差低于阈值） |
| 逃逸塔尖反投影，发射时 | −3.85 px |

验收标准是“箭体中心的反投影 < 0.5 px”。轨迹点就画在整箭底部（锚点约定见下），所以按底部计，芯级关机时 0.04 px，满足。塔尖偏短 3.85 px，即 1.06 m（这个机位约 3.62 px/m）：塔尖最后一段收成 r 0.12 m，最后约 1 m 投影宽度不到 0.5 px，像素差检测不到，属于检测极限，不是几何偏差。逃逸塔抛离后，画出的最高点是 Orion 返回舱顶（91.8 m），与站位一致。

截图（左为前，右为后，同一机位）：

- `docs/screenshots/m10a-sls-stack/before-after-liftoff.jpg`
- `docs/screenshots/m10a-sls-stack/before-after-abort-tower-separation.jpg`
- `docs/screenshots/m10a-sls-stack/before-after-icps-ignition.jpg`

全部 10 组截图和 JSON 在 `D:\SolarSimData\maintenance\sls-stack-20261130\`。

## 锚点约定

轨迹是一个质点。画法是把质点放在当前箭体最下面一台发动机的喷口出口平面：有芯级时是 y = 0（发射时箭立在发射台上），芯级分离后是 RL10 喷口，Orion 分离后是 Orion 主发动机喷口。这是显示约定，不是质心。

## 其他检查

- `scripts/flight/sls-near-earth-check.mts` 在两个视口都通过：13 个事件，位置误差 0，无报错。脚本放过两类请求：资源解析器对内容包的 404 探测（之后会回退到 `/models/…`），以及浏览器对应的 “Failed to load resource” 控制台信息。
- `tsc`：`app/` 和新脚本 0 个错误。
- Vitest：87 个文件、696 个测试全部通过。

## 没做的、已知限制

- 已分离的部件直接删掉，不继续飞，因为没有它们的轨迹。
- 不画 Orion 太阳翼展开，因为事件表里没有这个事件。
- 没有发动机摆动：所有尾焰都沿档案的推力方向。
- 地球阴影没建模。这次发射在夜间，箭体仍按太阳方向照明。
- 地球表面网格在发射台附近最多下陷约 480 m，所以发射时近景看到的是箭立在“空中”，下方的地面要远一些。
- 站位是近似，形状是示意。

## 复现

```
npx vitest run app/components/flight/slsStack.test.ts
PW_CHANNEL=msedge npx tsx scripts/flight/sls-stack-check.mts <outDir> before   # 构建里把 sls-ascent 的 craftModel 临时改成 false
PW_CHANNEL=msedge npx tsx scripts/flight/sls-stack-check.mts <outDir> after
PW_CHANNEL=msedge npx tsx scripts/flight/sls-near-earth-check.mts <outDir> [baseUrl]
```

开发服务器默认 `http://127.0.0.1:3002`，可作为第三个参数传入。
