# E1 release-candidate acceptance (Claude side), 2026-11-24

Roadmap item **E1 发布**. Acceptance criteria: `next build` passes; no keys in the build output; after deployment `?bench=atmosphere` runs on a real device.

This note covers what can be checked on the local trunk (`claude/f1-flight-visuals-a9-candidate`, which includes Codex up to `c55167f4`).

**Not covered here:**
- The production build and its key scan. Moved to Codex on D:, because E: has 3.6 GB free.
- The real-device benchmark, which needs a deployment.
- Pushing and deploying, which are the user's call.

## Checks

| Check | Result |
|---|---|
| `tsc --noEmit` (tracked files) | 0 errors |
| Vitest (scoped release suite) | 463 / 463 |
| Kerr v4: `kerrReference.test.ts` + `scripts/kerr-v4/validate.mts` | pass; same numbers as Codex's run |
| A7 visual-physics GPU (`visual-physics-gpu.json`) | 96 / 96 |
| x1v, x2v, s6-near, F6 flight checks | pass |
| Route screenshots, dev server, content packs served (`scripts/flight/rc-route-shots.mts`) | 18 / 18: HTTP 200, 0 console errors, 0 page errors, 0 horizontal overflow. 5 pack files return 404 (see below) |

A full `vitest run` across the whole repo also picks up older test files. Those read artifacts under `dist/science/` that are not on this disk, for example `kerr-allocation-regret-v530/atlas.json`, so they fail at load time. This is unrelated to E1.

## Route screenshots

Setup:
- 9 routes on two viewports: desktop 1440×900 and phone 390×844.
- Dev server on port 3002, with `ATLAS_LOCAL_ASSET_PACK_ROOT=dist/content-packs`.
- Each page waits for the `load` event, then up to 30 s for network idle (recorded, not required), then 8 s to settle.
- Output is in `docs/screenshots/e1-rc/`, with the per-page record in `rc-route-shots.json`.

Results:
- **All 18 pages:** HTTP 200, with no console or page errors and no horizontal overflow.
- **`/`:** does not reach network idle on either viewport, because the home page keeps requests running.
  - Before the script change, that wait (180 s timeout) failed `/`.
  - The page itself renders fully on both viewports: planets, orbits, top bar and bottom bar.
- **Phone `/` bottom bar:** crowded at 390 px. The date is cut to "200…", and the time rate "1.2 天/秒" runs into the launch icon. This is a cosmetic fix, not done here.
- **Pack files missing locally (404).** Codex owns the pack data.
  - `runtime-codecs`: `basis/basis_transcoder.js` and `.wasm` are missing (requested by `/`). The pack is not built locally; it comes from `scripts/build-runtime-codec-pack.mjs`.
  - `planet-hd`: `textures/planets/v49/earth-clouds.jpg` and `earth-cloud-alpha.jpg` are missing (requested by `/`).
  - `spacecraft`: `models/spacecraft/manifest.json` is missing (requested by `/flight`). The page still renders.
- **First run, without `ATLAS_LOCAL_ASSET_PACK_ROOT`:** every content-pack request returned 404. The packs are only served when this variable points to the pack root. The standalone launcher already sets it to `dist/content-packs`, but the dev server does not.

## Open items for E1

1. **Codex:**
   - production `next build`;
   - key scan of the build output;
   - a rerun of the route screenshots against the production server: `npx tsx scripts/flight/rc-route-shots.mts <outDir> <baseUrl>`.
2. **Codex:** build or restore the five missing pack files above, or drop the references to them.
3. **Claude:** fix the crowded phone bottom bar on `/`.
4. **User:** decide on push and deploy. Revoke the DeepSeek key before pushing.

## 生产包复验（2026-11-27）

在 `da764347`（含 F7-c 地月页和手机底栏修正）上本机构建 `standalone-full`：`npm run build:atlas:standalone:current`，退出码 0，Build ID `oDo4uUfG4UzhXQJBSVpjb`，槽 `.next-atlas-standalone-current` 2.1 GB。构建期间暂移的 260 个历史路由目录和其他 `.next*` 目录都已还原。`dist/release/atlas-build-resource-v562.json` 被构建脚本改写，已用 `git checkout` 恢复为 Codex 的版本。

**密钥扫描。** `.env.local` 里已经没有 `DEEPSEEK_API_KEY`，shell 环境里也没有，所以没法按密钥原文逐字节比对，改为按形状扫描。4,908 个文件、2.17 GB：
- 环境文件 0 个；
- `sk-` 加 32 位十六进制的字符串 0 个；
- `DEEPSEEK_API_KEY=` 字面赋值 0 个。

**路由截图。** standalone 服务跑在 3016 端口，内容包指向 Codex 工作树的 `dist/content-packs`（E 盘的那份已不在）。用同一脚本 `rc-route-shots.mts` 拍 11 个路由 × 桌面/手机，结果在 `docs/screenshots/e1-prod/`：
- 22/22 返回 200，控制台错误 0，页面错误 0，横向溢出 0。
- 首页这次两种视口都等到了网络空闲。
- `/flight` 唯一的 404 是 `/api/ephemeris/de440s`。这是有意为之：生产包只在 `SOLAR_SIM_SERVE_EPHEMERIS=1` 时提供 DE440 内核，否则页面用临时星历。是否在部署时提供，归用户和 Codex 决定。
- `phone-home.jpg`：底栏显示完整日期和时间，没有开发服务器的 “N” 标记。

**手机底栏**（`da764347`，`docs/screenshots/e1-phone-dock/`）：
- 修改前：390 px 时搜索按钮超出右边缘 12 px，360 px 时完全看不见。日期只剩 25 px，显示成 “200…”。
- 修改后：390 和 360 px 下按钮都在屏幕内，触控目标仍为 40×40；日期和速率都没有截断；轨道俯视图、重置视图两个按钮移到图层菜单顶部（只在手机上）。
- 桌面 1440×900 的 8 个图标按钮位置在修改前后完全相同。

**已有的失败测试。** `OrbitAtlasHudNavigationM5.test.tsx` 有 1 项不过：期望图层菜单有 7 个复选框，实际有 8 个，因为后来加了自动曝光。不改这次的代码也同样失败。
