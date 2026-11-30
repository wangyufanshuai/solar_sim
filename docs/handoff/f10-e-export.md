# F10-e 任务 OEM 与 GMAT 导出

`exportMissionOem({ run, objectName?, objectId?, creationDateUtc })` 导出 CCSDS OEM 3.0 KVN。每个传播段保留独立的 `CENTER_NAME`、起止时刻和笛卡尔状态，TDB 时间用 J2000 后秒转换为历法标签，数值为 km、km/s。黄道惯性轴会先转换到 ICRF。火星系统质心使用 `MARS BARYCENTER`。相邻段允许共享交界时刻。

`parseMissionOem(text, expectedSourceHash?)` 返回状态段、任务事件和来源。`F10E-*` 注释记录脚本散列、星历版本、段类型和事件。只读标准 OEM 的工具仍可读取轨迹。`sourceHash` 是已运行脚本的散列，导出包的完整文件散列由独立报告提供。工作台可用 Worker 的 `done` 元数据和各段 `chunk` 重建 `run` 的导出字段。带打靶指令的程序使用 `done.program.resolvedScript` 确认来源。

## GMAT R2026a

`exportMissionGmatScript(script, { ephemerisSpkPath, outputFileName, clock })` 导出点质量传播、脉冲和定向有限燃烧，支持分段更换力中心。`--spk` 给出原任务使用的内核。脚本声明各天体 GM、NAIF 质心编号、报告轴、推进剂、质量与积分器设置。GMAT 采用 PrinceDormand78，Orbit Atlas 采用 DOP853。高阶场、非零辐压和大气阻力、分级、软化或排除半径、解析第三体及静态中心 1PN 会报告超出该导出模型的范围。OEM 仍可导出这类任务的已计算状态。

对短弧可沿用 GMAT 原生时钟和轴。地火长弧可生成独立 TDB 启动配置。它在临时配置中固定 DE440 的惯性轴，按请求的 TDB 时间间隔积分，再在力中心的坐标系里保持刚算出的状态并对齐时钟。日心段每个对齐间隔最多三小时，减少 A1/TDB 速率差引起的星历求值偏差。整个任务沿用同一航天器连续传播，坐标系切换携带上一段状态。原有 GMAT 安装不参与写入。

```powershell
node --import tsx scripts/export-mission-gmat.mts --input app/lib/flight/fixtures/f10-earth-mars-2028.json --output D:/SolarSimData/earth-mars-2028.script --spk D:/SolarSimData/ephemeris/de440s.bsp --tdb-profile D:/SolarSimData/earth-mars-2028-gmat
```

`--tdb-profile` 接受新目录。启动时在 GMAT 安装的 `bin` 目录以 `GmatConsole --startup_file <生成的 startup.txt> --run <生成的 .script>` 执行。`GMAT_CONSOLE_PATH` 可覆盖 CLI 使用的本机安装路径。TDB 模式当前为点质量数值对照配置，其他任务使用时同样需要以独立参考核验；误差容限无解时 GMAT 会停止并报告。

## 验证入口

```powershell
node --import tsx scripts/validate-f10-export.mts --check
node --import tsx scripts/validate-f10-export.mts --run-gmat
```

第一条验证 OEM 往返和脚本生成。第二条调用本机 GMAT，使用独立的启动目录、报告文件和退出状态。连续地火任务沿用原门槛 20 m、0.02 m/s、10⁻⁵ kg、1 ms，并逐行比较五段状态与点火关机时刻。

原生配置已实测通过 16 个混合机动样本和 Artemis OPF 的 305 个样本，最大位置差分别为 0.0082 m 和 0.0924 m。2028 预设的原生配置在完整连续运行中最大偏差为 508.58 km。独立诊断定位到 GMAT 的历元相关 ICRF 旋转以及 GMAT 的 A1 积分时钟与任务 TDB 间隔之间的偏差。固定轴、按时段重对齐时钟的早期试验降至 20.21 m。验收以当前脚本完整运行的退出码和误差报告为准。

三小时对齐配置通过完整五段验收。2,198 个状态最大位置差为 12.7416 m，最大速度差为 9.3251 mm/s，质量差为 6.73×10⁻¹¹ kg。四个点火及关机时刻最大相差 0.2384 µs。七个运行时事件均通过 OEM 往返，GMAT 的时刻对照覆盖四个指令事件。[逐段验收和散列](f10-e-export-report.json)
