# C1：/flight 接生产星历（2026-11-17）

路线图：F2 / C1，承接 Codex P1（`p1-de440-production.md`）。验收条款：

- /flight 从 `NEXT_PUBLIC_EPHEMERIS_URL` 取 de440s，经清单校验（字节数、SHA-256）后交给后台线程解析。
- 横幅分别显示下载中（已收 MB）、校验中、就绪、失败；失败时退回临时星历并写明原因。
- `?ephemeris=provisional` 保留。
- 月球摄动短弧 fixture（1.36 MB）改为按需加载。

## 改动

| 文件 | 内容 |
| --- | --- |
| `app/components/flight/flightEphemeris.ts` | 见下方“加载流程”。 |
| `FlightView.tsx` | 见下方“页面与横幅”。 |
| `flightTrajectories.ts` | 见下方“轨迹按需加载”。 |
| `scripts/flight/ephemeris-load-states.mts` | 五种加载情况的同机位截图与时间线，见下方“截图”。 |

### 加载流程（`flightEphemeris.ts`）

- 改用 Codex 的 `loadDe440Asset(de440Manifest(url))` 和 `createDe440WorkerService`：
  - 地址：`EPHEMERIS_URL = NEXT_PUBLIC_EPHEMERIS_URL`，没设时用开发路由 `/api/ephemeris/de440s`。原来的 `NEXT_PUBLIC_FLIGHT_DE440_URL` 已取消。
  - 内核在 worker 里解析，主线程只收窗口数据、逐帧同步求值。原来主线程的 `parseDe440Kernel` 已去掉。
- 加载状态做成共享 store（`subscribeDe440Load` / `getDe440LoadState`），依次为 `downloading` → `verifying` → `starting` → `ready`，失败时为 `failed`。
  - 下载进度来自包在 `loadDe440Asset` 外面的计数 fetch：响应流每到一块就累加字节数，流结束即切到“校验中”。
  - 出错时，开发路由 JSON 里的 `error` 文本被放进 statusText（仅限可打印 ASCII），这样原因能显示到横幅上。
- 一次页面加载只取一次内核，各条轨迹共用同一个 worker；加载失败后会忘掉这次结果，下一次请求重试。
- 测试可以注入 `fetcher`、`subtle` 和 `createService`。Node 里没有 Worker，测试用进程内服务代替。
- 失败原因的中文摘要在 `de440FailureText`：HTTP 状态、SHA-256 不符、大小不符、网络失败、worker 出错、窗口不覆盖。原始英文放在横幅的 tooltip 里。
- 天体朝向仍用临时模型，C2 再接 PCK00011。

### 页面与横幅（`FlightView.tsx`）

- 先用临时星历把场景画出来，不再等 32.7 MB 下载完。DE440 窗口准备好之后，同一个 Canvas 直接换成 DE440 位置，相机不变。
- 横幅（`data-testid="flight-de440-state"`，`data-phase` 为当前阶段）按阶段显示：
  - 下载中：`DE440 下载中 9.0 / 32.7 MB，完成后自动切换`
  - 校验中：`DE440 校验中（字节数与 SHA-256）`
  - 启动：`DE440 启动后台线程`
  - 就绪：`DE440 已校验，后台线程解析内核并准备本轨迹的星历窗口`
  - 失败：红字 `DE440 未加载：<中文原因>；继续使用临时星历`
  - 参数跳过：`页面参数 ?ephemeris=provisional，不加载 DE440`
- “就绪”只表示文件已经校验并交给了 worker；SPK 解析发生在准备第一个窗口时。来源一栏变成 `DE440 · de440s-2020-12-21`，才说明这条轨迹的窗口已经在用。

### 轨迹按需加载（`flightTrajectories.ts`）

- 每个条目改为 `load()`。默认的演示轨迹仍随页面打包；两条 F3 fixture 改用动态 import，单独成块。
- `loadTrajectory` 按条目缓存，加载失败会忘掉，下次重试。
- 默认页面不再请求月球短弧那一块。从菜单选中后才取，开发服务器上压缩后传输 183 KB，2881 个采样都在。

## 截图（同一机位、同一时刻）

- 默认轨迹、默认相机、起始时刻，1440×900，无头 Edge。每种情况用一个新的浏览器上下文，HTTP 缓存为空。
- 内核请求用 Playwright 拦截改写，没有从外部下载任何东西。
- PNG 被 `*.png` 规则忽略，没有入库，用脚本即可重拍。`before-` / `after-ephemeris-states.json` 记录了截图时的横幅文字和阶段时间线。

| 情况 | 改动前 | 改动后 |
| --- | --- | --- |
| 正常（开发路由） | `DE440 · de440s-local`，没有中间状态 | `DE440 · de440s-2020-12-21`，修订号来自清单 |
| 下载中（CDP 限速 3 MB/s） | 改动前没有这一状态 | 场景已用临时星历画出，横幅为 `DE440 下载中 9.0 / 32.7 MB，完成后自动切换` |
| HTTP 404（JSON 原因） | `DE440 未加载：HTTP 404 SOLAR_SIM_EPHEMERIS_DIR is not set` | 红字 `DE440 未加载：服务器返回 HTTP 404（SOLAR_SIM_EPHEMERIS_DIR is not set）；继续使用临时星历` |
| 长度对、内容错（32,726,016 个零字节） | `DE440 未加载：Expected DAF/SPK, received`，靠解析器偶然报错 | 红字 `DE440 未加载：文件内容与清单不符（SHA-256 校验失败）……` |
| `?ephemeris=provisional` | 写作“DE440 未加载：页面参数……” | 写作“页面参数 ?ephemeris=provisional，不加载 DE440”，不发请求 |

改动前那一行说明：如果文件头完好、中间内容损坏，旧代码会照样接受。现在由清单里的 SHA-256 把关。

### 时间线

从导航开始计时，在 Node 侧每 50 ms 采样一次，短于 50 ms 的阶段可能漏记。数据来自本机开发服务器，没有限速。

| | 首次出现场景 | 换成 DE440 |
| --- | ---: | ---: |
| 改动前（等内核下载完，再在主线程解析） | 1975 ms | 1975 ms |
| 改动后（先显示临时星历） | 1505 ms | 2505 ms |

- 改动后的阶段：下载 1505–2225 ms，校验 2225–2377 ms，之后进入就绪，2505 ms 换成 DE440。
- 本机上，全文件 SHA-256 加上 worker 转交，让换成 DE440 的时间晚了约 0.5 s，但场景提前约 0.5 s 出现。走 CDN 时下载占大头，先显示临时星历的好处会更明显。
- 限速 3 MB/s 时，下载持续约 17 s，期间横幅一直显示进度。

## 测试

`flightEphemeris.test.ts` 共 9 项：

- 用真实内核走完整流程：
  - 阶段依次为 下载 → 校验 → 启动 → 就绪。
  - 下载字节数单调增加，最终等于 32,726,016。
  - 修订号为 `de440s-2020-12-21`。
  - J2000 时刻地木距离 4.62 AU。
- 长度对、内容错：退回临时星历，原因含 SHA-256。
- HTTP 404 带 JSON：原因文本原样带到横幅。
- 第一次 503，第二次成功：失败后能重试。
- `?ephemeris=provisional`：不触发加载。
- 中文原因摘要。

`flightTrajectories.test.ts`：三条轨迹都能加载，第二次返回同一个对象；月球短弧 2881 个采样。

**顺带修正**：C0 写过“J2000 地木距离 4.62 AU”的真实内核测试，默认路径写成了 `"D:\SolarSimData\ephemeris"`。JS 里 `\S` 会变成 `S`，路径不存在，测试一直被静默跳过。现在改为正斜杠，真实内核测试确实在跑，而且通过。

全量：`npx vitest run kerrReference app/components/flight app/lib/astro app/lib/flight app/workers/de440`，28 个文件、168 个测试全部通过。`tsc` 对改动文件无新错误，eslint `app/components/flight` 无报错。

## 部署要求（用户操作）

1. 选定 CDN，上传 `de440s.bsp`（32,726,016 字节，SHA-256 `c1c7feea…a49f2`）。
2. 构建时设 `NEXT_PUBLIC_EPHEMERIS_URL=<CDN 上的完整地址>`。这个变量在构建时写进代码，改地址要重新构建。
3. CDN 要求：
   - 允许站点域名跨域 GET。
   - 返回准确的 `Content-Length`；如果做了 gzip 压缩，校验按解压后的字节数算。
   - 建议加长期缓存头。页面请求用 `cache: "force-cache"`。

## 复现

```bash
PW_CHANNEL=msedge npx tsx scripts/flight/ephemeris-load-states.mts docs/handoff/screenshots/c1 after
```

- 需要开发服务器 `next-dev-3002` 已启动。
- 拍改动前的那一组时，先把 `app/components/flight` 换回上一个提交，再把 label 换成 `before`，并在 cases 参数里去掉 `downloading`。

## 留给后续

- C2：DE440 窗口已经带 PCK00011 朝向，`withOrientationsFrom` 可以去掉，贴图改按 `bodyOrientation` 旋转。
- 生产构建还没有实际跑过：没有 CDN 地址，开发路由在生产默认返回 404。
