# 本地资源 404 普查（2026-12-05）

路线图：E1 前置（计划表“下一批分工（2026-12-05 晚）”第 1 项）。推进的验收：

- 普查表写进交接文档；
- 默认视图里没有原因不明的 404；
- 修了的项给同机位前后截图。

## 做法

脚本：`scripts/a5-asset-survey.mts`。用 Playwright（Chrome，D3D11 ANGLE）打开 dev 服务器（3002）上的每个页面，记录四类事件：

- 状态码 ≥ 400 的响应；
- 直接失败的请求（`ERR_ABORTED` 除外，那是导航或主动取消）；
- `console.error`；
- 未捕获的页面异常。

每页加载后等 12–15 秒。

页面共 19 个：

- 首页默认视图 `/`。
- 首页聚焦地球、月球、火星、木星、土星：`/?dev=1&opening=0` 后，在 `__atlasBodyScreenV1` 给出的屏幕位置双击，与 `a5-closeup-shots.mts` 相同。
- `/flight` 及其 8 个子页：deep-space、earth-moon、gr、jwst、mars、mission、relativistic、windows。
- `/fiction/` 下 4 个页面：agents、hourglass、signals、timeline。

KTX2 和图片解码失败也算在内：KTX2 转码器加载失败、three 的贴图加载错误都会走 `console.error`，所以也会被记录。

## 普查表

| 请求 | 状态 | 出现在 | 分类 | 处理 |
|---|---|---|---|---|
| `/api/atlas/content-packs/runtime-codecs/files/basis/basis_transcoder.js` | 404 | 首页全部 6 个视角 | 本地缺包：生成 `runtime-codecs` 包的 `scripts/build-runtime-codec-pack.mjs` 在这台机器上没跑过 | 已知、预期。这是 `useOptionalTexture.ts` 的转码器探测（`m7b-moon-blocky-texture.md`），随后改用 `/basis/` 并成功，每页只探测一次。生产若带了该包，第一次探测就命中 |
| `/api/atlas/content-packs/spacecraft/files/models/spacecraft/manifest.json` | 404 → **200** | `/flight` | 本地内容包文件与清单不一致（换行符，见下） | **已修** |

其余 17 个页面（`/flight` 的 8 个子页、`/fiction/*` 的 4 个页面，以及首页各视角在探测 404 之外）没有 4xx、没有失败请求，也没有控制台错误或页面异常。

没有发现“代码引用了已删路径”或“生产也缺”的情况。

## 修复：内容包里 33 个文件的换行符

### 原因

内容包接口（`app/api/atlas/content-packs/[pack]/files/[...path]/route.ts`）每次请求都会核对文件的字节数和 SHA-256 是否与包清单一致，不一致就返回 404 `Content pack file mismatch`。

`git ls-files --eol` 显示，`dist/` 和 `public/` 下有两类文件，仓库里存的是 LF，工作区却不是：

- 31 个工作区为 CRLF；
- 2 个为 CRLF 与 LF 混合，即 `catalog-healpix-v8/manifest.json` 的两份副本。

这台机器的 `core.autocrlf` 是 false，所以这些 CRLF 是早先某次检出或拷贝留下的。git 看不到内容差异（`git diff --ignore-cr-at-eol` 为空），所以 `git status` 一直是干净的，问题没被发现。

本地全部 801 个内容包文件逐个核对字节数和 SHA-256，有 13 个对不上，全部是 JSON：

| 包 | 文件 |
|---|---|
| core | `data/catalog-healpix-v8/manifest.json`、`data/catalog-healpix-v9/manifest.json`、`data/catalog-lite-v7/hr-statistics.json`、`data/gaia-dr3-kinematics-2000.json`、`data/openngc-v260/manifest.json` |
| science-fixtures | `data/horizons_reference.json`、`data/horizons-validation-j2000.json`、`data/horizons-validation-j2000-barycenter-candidate.json`、`data/horizons-validation-j2000-outer-system-barycenter-v84.json`、`data/kerr-independent-fixtures-v5.json`、`data/kerr-v2-reference-fixtures.json`、`data/observation-fixtures-v2.json` |
| spacecraft | `models/spacecraft/manifest.json` |

把这 13 个文件的 CRLF 换成 LF 后，字节数和 SHA-256 全部与清单一致。

这次普查的页面只请求到了 spacecraft 这一个；另外 12 个会在星表、验证面板等功能里被请求到。

### 修法

把这 33 个工作区文件删掉，再 `git checkout --` 按仓库原样重新检出：

- 31 个 CRLF：`dist/content-packs/files/` 下 13 个，`public/` 下 18 个；
- 2 个混合换行。

这样做不产生任何 git 改动，不改 Codex 的文件内容，也不重建内容包，只是让工作区和仓库一致。修后 `git ls-files --eol dist public` 里已没有 `w/crlf` 和 `w/mixed`。

### 验收

- 801 个内容包文件全部通过字节数和 SHA-256 核对。
- 4 个代表性请求（spacecraft manifest、gaia-dr3、horizons_reference、healpix-v8 manifest）都从 404 变为 200。
- 重跑普查：`/flight` 已没有 404 和控制台错误。

**同机位前后截图。** `/flight` 默认视图，1440×900：

- 修复前：临时把 dist 里那份 spacecraft manifest 改回 CRLF 再拍；
- 修复后：恢复后再拍。

两张图逐像素对比，最大差值为 4/255，只是 JPEG 噪声，画面相同，所以没有提交截图。

画面不变的原因：`atlasAssetResolver.ts` 的候选顺序是“内容包 → 远程 → public”。内容包 404 后，它退回 `public/models/spacecraft/manifest.json` 并读到了文件，所以修复前后左栏都显示“机组舱：NASA Orion 网格（SHA-256 已校验）”。

这次修复的效果是：

- 去掉一条控制台 404 和一次多余的回退请求；
- 让本地内容包和生产部署的包逐字节一致，部署前用本地包做验证才可信。

## 遗留

- `runtime-codecs` 包要靠 `scripts/build-runtime-codec-pack.mjs` 生成，会写进 `dist/content-packs/`，属于部署流程。这一步要等部署归属定了再做。在那之前，首页每次加载会有 1 条预期的探测 404。
- 以后在这台机器上检出 JSON，可以用 `git ls-files --eol dist public | grep -E "w/(crlf|mixed)"` 检查换行符。
