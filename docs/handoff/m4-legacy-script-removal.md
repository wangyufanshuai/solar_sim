# 美 4 旧脚本收尾

路线图美 4。审核本轮合入的 Claude 快照 `62db1fb2` 与 Codex 基线 `5b4bdb35`。在原 82 个候选中删除 23 个脚本，保留 59 个。移除计划中的 8 条 npm 命令。

## 删前证据

表内行号对应 `5b4bdb35`。缺失目标均由 `f33d64ab` 删除，工作树已逐项核对。对 82 个入口运行了本地只读探查，禁用写入、子进程与外部连接。运行先卡在产物或权限时，只依据下表中必经的源码读取或候选验收门槛。候选构建或封存也可能退出 0 并生成阻塞结果，表中按失败的验收门槛标记。

| scripts/ 内的入口 | 已删除的必需源码 | 证据 |
| --- | --- | --- |
| `build-v590-celestial-rendering-candidate.mjs` | `app/local-shadow-v590/page.tsx` | 308,345–353,478。源码缺失使生成结果进入 `blocked-missing-source`，候选无法通过构建门槛。 |
| `seal-v590-celestial-rendering-candidate.mjs` | `app/local-shadow-v590/page.tsx` | 226–231,292。归档源码清单包含此页，映射为 drift 并阻断封存。 |
| `verify-v590-celestial-rendering-candidate.mjs` | `app/local-shadow-v590/page.tsx` | 104–113。封存源码清单仍要求此页，断言 `v590-readonly-source-missing`。 |
| `build-v591-celestial-convergence-candidate.mjs` | `app/local-shadow-v591/page.tsx` | 1516,1827–1838。此页无匹配记录时产物为 `p2-blocked`。 |
| `seal-v591-celestial-convergence-candidate.mjs` | `app/local-shadow-v591/page.tsx` | 899–904,996。归档源码清单包含此页，SHA-256 无法匹配并阻断封存。 |
| `verify-v591-celestial-convergence-candidate.mjs` | `app/local-shadow-v591/page.tsx` | 572–576。按归档清单检查每个源文件并要求文件存在。 |
| `build-v591-ceres-assets.mjs` | `app/data/celestialConvergenceAssetsV591.generated.ts` | 21,134。生成器先读旧模块再追加常量。 |
| `build-v591-ice-giant-primary-overlay.mjs` | `app/lib/celestialRenderingV590.ts` | 65。限只读启动实际返回 ENOENT。 |
| `build-v591-tempel1-assets.mjs` | `app/data/celestialConvergenceAssetsV591.generated.ts` | 20,286。生成器先读旧模块再追加常量。 |
| `build-v591-venus-assets.mjs` | `app/data/celestialConvergenceAssetsV591.generated.ts` | 11,503。生成器先读旧模块再追加常量。 |
| `build-v591-venus-isis-assets.mjs` | `app/data/celestialConvergenceAssetsV591.generated.ts` | 14,293。生成器先读旧模块再追加常量。 |
| `build-v592-constellation-art-reference.mjs` | `app/lib/constellationArtV592.ts` | 7,17–20,100。限只读启动实际返回 ENOENT。 |
| `verify-v592-living-universe-candidate.mjs` | `app/local-shadow-v592/page.tsx` | 1940。读取页面源码验证绑定。 |
| `build-v593-closure-dossier.mjs` | `app/components/FinalArtCanvasHostV593.tsx` | 限只读启动实际返回 ENOENT。 |
| `build-v593-final-art-direction-candidate.mjs` | `app/local-shadow-v593/page.tsx` | 5,910–912。`V593_SOURCE_PATHS` 包含此页，存在性检查抛 `v593-source-missing`。 |
| `seal-v593-final-art-direction-candidate.mjs` | `app/local-shadow-v593/page.tsx` | 102,112,115。运行上述构建器并将非零退出转成封存错误。 |
| `verify-v593-final-art-direction-candidate.mjs` | `app/local-shadow-v593/page.tsx` | 802。直接读取退役页面。 |
| `build-v593-p1-browser-code-gate.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 161–162。计算桥接源码哈希时读取。 |
| `build-v593-p2-sun-browser-code-gate.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 11,237。读取桥接源码对比证据。 |
| `build-v593-p3-earth-browser-code-gate.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 11,363。读取桥接源码对比证据。 |
| `build-v593-p4-deep-sky-browser-code-gate.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 12,252。读取桥接源码对比证据。 |
| `build-v593-p5-saturn-corrective-browser-code-gate.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 12,317。读取桥接源码对比证据。 |
| `capture-v593-p5-current-browser-evidence.mjs` | `app/components/SignatureArtDirectionBridgeV593.tsx` | 10,43。浏览器捕获后要读取桥接源码并计算 SHA-256。 |

保留生成型脚本、归档校验脚本和公共源码清单。比如 `v593-source-paths.mjs` 和 `v594-source-paths.mjs` 仍能导出清单。仅缺本地截图、历史构建或未跟踪的采集器，也不足以证明脚本依赖这次删除的源码。V593 browser-gate 的独立脚本保留供归档复核，它读历史构建证据，当前工作树缺少可导入的 `tmp/v593-full-matrix-browser-collector.mjs`。V592 的候选收集器和重复封存脚本仍可用于生成或分析阻塞收据。

```text
build:atlas:celestial-v590
verify:atlas:celestial-v590
verify:atlas:celestial-v590:readonly
seal:atlas:celestial-v590
build:atlas:final-art-v593
build:atlas:final-art-v593:browser-gate
verify:atlas:final-art-v593
seal:atlas:final-art-v593
```

## 验收

- Edge 和同一本地服务的默认首页。1440×900、DPR 1，关闭入场动画。机位为 (−190, 330, 780)，TDB JD 2451545.0，太阳材质的墙钟相位在两个浏览器实例都固定为 0。相机、曝光和 101 个天体的位置逐项一致。连续稳定四帧后保存 PNG，**0 / 1,296,000 个像素变化**，两张 PNG 的 SHA-256 均为 `ce060eeecd28425b74f7e7acce74f6e1c55a5307c92fd89001d1720daa160212`。本机原图和 JSON 在 `output/playwright/m4-script-removal/`。[同机位对照 JPG](screenshots/m4-script-removal/home-before-after.jpg)
- 代理合同、光度和 Kerr 定向测试共 45/45。Kerr GPU 与 float64 的四档分类一致率为 100%、100%、99.9756%、100%，两档薄盘总通量相对误差为 2.88×10⁻⁶ 和 1.92×10⁻⁶。
- Stage diff 中没有 `app/` 或保护脚本。现有的 247 个无版本号候选和首页工作台面板仍有消费者，在[只读审计](m4-dead-file-audit.md)中可查到调用链。
