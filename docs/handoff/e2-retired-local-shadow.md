# E2 旧路由清理

对应 ROADMAP 的 E2。删前源代码为 `85e2f2f6`。退役 `app/local-shadow-v442` 至 `app/local-shadow-v474` 的 33 个页面，以及专用于这些页面的 33 个旧候选发布构建器和 32 个旧核验脚本。

候选构建器必须读取对应页面以生成源文件散列。核验脚本通过直接读取或按发布清单重新散列来核对页面。已对 65 个脚本做源路径审计，`app`、`scripts` 和 `package.json` 中的调用方均落在同一退役链。30 个现有测试文件清掉 41 条已退役页面断言，其中 5 个测试只有页面断言。组件和 API 的剩余断言继续运行。

历史 V442 核验脚本检查科学产物自身的清单，仍可用于历史归档。V475 科研链仍读取 V472 的配置产物，因此保留生成器。页面路径是历史输出元数据。既有产物测试在本机缺少 `dist/science/atlas-science-cinematic-v8-v472/profile-audit.json`，因此其中 1 项报缺文件。该产物在删前提交树中也未跟踪，测试与生成器在本次差异中均为零。

## 实测

使用同一个本机 Next 服务的 `standalone-full` 公开 profile、Edge 和 RTX 4060。Playwright 在 1440×900、设备像素比 1 下固定首页时刻与相机，再等待每个画面的连续四次截图一致后取图。五组原图的前后 SHA-256 分别相同。

| 页面 | HTTP | 删前删后不同像素 |
| --- | ---: | ---: |
| 首页 | 200 | 0 |
| `/flight` | 200 | 0 |
| `/fiction/hourglass` | 200 | 0 |
| `/fiction/signals` | 200 | 0 |
| `/fiction/agents` | 200 | 0 |

- 33 个退役地址在删前和删后的公开 profile 均返回 307 到首页。重新生成的当前开发和生产路由表中这些页面为 0。
- 按受影响测试和 Kerr 参考测试一起跑，删前 83/83，删后 78/78。另跑代理契约和 Kerr 参考为 47/47。六组 Kerr GPU 输出在去掉生成时间和用时后完全一致，光线状态最低一致率 99.9755859375%。
- 根 TypeScript 配置读取当前默认的 `.next/types` 和 `.next/dev/types`。历史构建的路由验证器曾形成 99 条已退役路径诊断。当前类型重新生成以后，全仓 `tsc --noEmit --incremental false` 通过。各生产 profile 仍使用自己的现有构建配置与当期路由类型。

本机图像和像素收据在 `output/playwright/e2-default-views/`，脚本依赖清单、路由状态和 Kerr 回执在 `tmp/e2-delete-set.json`、`tmp/e2-routes-before.json`、`tmp/e2-routes-after.json`、`tmp/e2-kerr-before.json`、`tmp/e2-kerr-after.json`。
