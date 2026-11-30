# F1 时间转换与固定惯性参考系交付

2026-11-16，分支 `codex/f1-time-scales`，worktree 为 `D:\CodexWorktrees\solar-f0-f2-contract\next-web`，开发端口 3002。输入基线为 Claude 的 `8354b8a3`，包含 C1′、C2′、C3、美4和用户决策记录。本次推进 F1 的 SOFA 时间误差小于 1 µs，以及固定参考系旋转验收。

`app/lib/astro/timeScales.ts` 导出 `timeScales`、`fromTdb` 和 `astroTime`，签名直接对应 `EphemerisService` 的两个时间方法。运行时代码为 TypeScript。校验脚本通过独立编译的原版 SOFA C 库产生参考值。

```ts
import { astroTime } from "../../lib/astro/timeScales";

const scales = astroTime.timeScales(new Date("2026-11-16T00:00:00Z"));
const readout = astroTime.fromTdb(scales.tdb);
```

Claude 可在组件内把临时时间函数接到这两个导出，临时星历的位置和朝向继续通过既有 evaluator 读取。组件的改动由 Claude 提交。

时间约定如下。

- TAI、TT、TDB 按契约使用各自 J2000 日历标签起算的连续秒数。
- UTC 支持 1960 年起的历史频率漂移和 1972 年起的闰秒。插入秒以 `UtcCalendar.second >= 60` 保留。
- TT−TAI 使用 32.184 秒。TDB−TT 采用完整 787 项 Fairhead–Bretagnon 地心模型和 JPL 质量修正，代码源自 ERFA，版权与许可保存在 `tdbModel.ts`。
- 内部反向转换使用整日加日内秒，UTC 日界在同一套 TDB 表示上判定，解决闰秒午夜的舍入问题。
- 当前闰秒表最后一项为 2017-01-01 的 TAI−UTC=37 秒，已核对 IERS Bulletin 72。未来日期按这张已发布表延用末项，未来闰秒公告需要更新表。[IERS 闰秒表](https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat)

`f1-time-validation.json` 记录 771 个 SOFA 官方 C 库参考样例，覆盖 1960–2100、所有已知正闰秒的插入秒与日界、历史 UTC 频率调整，以及 J2000。实测最大误差如下。

| 项目 | 秒 |
| --- | ---: |
| UTC→TAI、UTC→TT | 0（当前样本的 binary64 结果一致） |
| UTC→TDB | 7.27596e-12 |
| TDB→TAI、TDB→TT | 7.27596e-12 |
| TDB→UTC 对参考的连续时刻误差 | 2.38419e-7 |
| UTC→TDB→UTC 往返 | 4.76837e-7 |

UTC 的误差通过连续 TAI 轴度量，包含日界处的插入秒。未来年份的验证衡量相同闰秒表下的计算误差。

参考库来自 SOFA 官方 2023-10-11 ANSI C 压缩包，源码在仓库外 `D:\SolarSimData\reference\sofa\`，构建产物为 `sofa_time.dll`。验证所需例程包括 `cal2jd`、`jd2cal`、`dat`、`dtdb`、`dtf2d`、`d2dtf`、`d2tf`、`utctai`、`taiutc`、`taitt`、`tttai`、`tdbtt`、`tttdb`，使用 `gcc -shared -O2 -o sofa_time.dll <上述 .c 文件> -lm` 编译原版源码。[SOFA 官方发布页](https://www.iausofa.org/2023-10-11c)

复跑命令如下。

```powershell
$env:SOFA_REFERENCE_LIBRARY = 'D:\SolarSimData\reference\sofa\sofa_time.dll'
node node_modules/tsx/dist/cli.mjs scripts/validate-astro-time.mts
node node_modules/vitest/vitest.mjs run app/lib/astro/timeScales.test.ts app/lib/astro/frames.test.ts
```

`frames.ts` 提供 ICRF↔ECLIPJ2000 的位置、速度和主动四元数旋转，黄赤交角采用 SPICE 的固定值 84381.448″，矩阵运算复用 `skyFrame.ts`。往返误差、北极方向和与天空坐标的对齐已进入测试。

第二轮审核 R1、R2 的窗口范围、可用中心、固定惯性参考系与 `RangeError` 行为已补入契约注释，`EphemerisWindow.source` 增加 Claude 建议的 `provisional`。R3 的天体与 NAIF 编号表位于 `bodyCatalog.ts`。

回归结果为 10 个文件共 84 项通过，修改模块的严格 TypeScript 检查通过，A7 为 96/96。Kerr 项目验证脚本在 128²、STEP=0.04、4000 步下完成，三个常规相机分类一致率 100%，极端自旋相机 99.975586%，该相机有一条光线耗尽步数。两个薄盘总流量相对误差为 2.88481e-6 和 1.92052e-6，数值与此前基线相符。

F2 接续时实现 `prepareWindow`、SPK 段读取、参考中心组合、worker 传输和 Horizons 对照。IAU 固连系朝向及相应旋转状态变换仍待实现，固连系速度变换需包含旋转矩阵时间导数的贡献。

已读取 `de440s.bsp` 的 14 条段摘要并核实用户登记的 SHA-256。文件提供太阳、水星、金星、地球、月球，以及行星系统质心。火星至冥王星的实体中心需要补充相应星历，已加载的目标 ID 可用于判断覆盖。F2 对照报告必须记录实际使用的 NAIF 目标和中心。

R4 的轨迹名称和燃烧演示在 C4/F3 交接中处理。现有 `artemis-i-demo.json` 继续作为已标注的合成圆轨道，尾焰试验需要具有一致质量、推力和速度的有限推力样例。
