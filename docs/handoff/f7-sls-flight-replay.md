# F7-b SLS 近地回放

`/flight?traj=sls-ascent` 通过 `loadSlsAscentPlayback()` 延迟加载原有的 914 个地心 ICRF 节点，从发射时刻开始。事件列表、场景标注和时间轴读取同一份显示事件。13 个任务事件按档案顺序展示，自动近地点留在原物理轨迹。芯级关机和初始入轨共享 T+483 s，列表分别显示。地球球面和高度读数统一使用入轨样本反推出的模型半径 6,378.137 km。

页面标明这是有限推力与校准制导演示，用位置标记表示飞行器。T+483 s 的模型高度为 473.147 km，速度 7.795860 km/s。速度比 NASA 飞后公开值低 0.880 m/s，密切远地点、近地点分别低 2.459 km、1.333 km。将积分最大步长减半后，最大位置差为 0.385 m。[受力模型与飞后参考](f7-sls-finite-thrust.md)

## 验收

Windows `standalone-full` 的 BUILD_ID 为 `L7BkKaEYYQ1VDlEBFdnil`。直接运行 Next 构建曾触发约 4 GiB 的 Node 堆上限。改用仓库的 profile 构建脚本，临时隔离 227 个历史路由，使用 1 个构建 CPU 和 8 GiB 的堆上限，编译、TypeScript 检查、22 个静态页面和 standalone 拓扑检查均通过。生产验证使用本机 3002 端口并挂载真实 DE440s。

Edge 在 1440×900 和 390×844 视口逐项点验 13 个事件。最大历元偏差 0 s，最大轨迹坐标差 0 km，两种视口均无横向溢出、页面错误、请求错误或 Orion 模型请求。旧 Artemis 演示在同一时刻、同机位和同一临时星历下比较，中央 519,200 像素全部一致。定向 Vitest 为 547 项通过、2 项跳过。冻结的物理夹具与报告复算结果逐字节一致。

[旧场景同机位对比](../screenshots/f7-sls-replay/artemis-before-after.jpg)。桌面、手机的发射和入轨截图及 JSON 在 `D:/SolarSimData/maintenance/sls-near-earth-20261130/standalone-replay/`，构建日志与收据在上一级目录。

```powershell
node --import tsx scripts/validate-sls-ascent.mts --check
node node_modules/vitest/vitest.mjs run app/components/flight app/lib/flight app/lib/astro app/workers/missionSimulation.worker.test.ts --maxWorkers 1 --cache=false --configLoader runner
$env:PW_CHANNEL = "msedge"
node --import tsx scripts/flight/sls-near-earth-check.mts D:/SolarSimData/maintenance/sls-near-earth-20261130/standalone-replay http://127.0.0.1:3002
```

## 推进读数和 Orion 执飞入口

近地回放以 TDB 秒显示 8 个推进或滑行阶段。飞行状态读取模型质量与总推力，时间轴显示 3 段总推力非零区间。助推器关机后芯级继续工作。分离前对质量插值时加回该次硬件抛离的干质量，段末采用档案的分离后值。点火和关机边界前保持最近节点的推力幅值，边界处读取档案节点。轨迹顶点和播放时钟沿用原有坐标与插值入口。

初始入轨可直接跳转到 T+483 s。在入轨对照中，速度和密切近、远地点的模型值与 NASA 飞后报告并列。推进状态和入轨字段直接读取档案。`Orion 执飞` 打开地月页的 Artemis I 档案，Orion 页可返回 SLS 发射时刻。两个页面分别显示有限推力模型和 Horizons 执飞档案。飞行视图从 Next 路由读取查询参数，修复了从 Orion 返回时地址已更新、页面却选中旧 Artemis 演示的问题。[Orion 档案覆盖与验收](f10-v1-data-channel.md)

### 工程读数验收

- 在 1440×900 与 390×844 两个视口分别验证 13 个事件及相应质量、推力读数。时刻和轨迹坐标最大差均为 0。两端已验证跳转到 Orion 和返回 SLS，入轨对照表的三行数值与档案一致。旧 Artemis 演示中央 519,200 像素差为 0。ISS 从 OEM 切换到 TLE 后保留同一历元，差为 0 s。
- 构建 `Y1-bzziN7MW3RKp2RLBIQ` 通过 TypeScript 和 22 个静态页面生成。14 个路由和 SLS 查询地址返回 200，DE440s（32,726,016 字节）、Orion 档案（1,022,336 字节）的响应 SHA-256 与源文件一致。本地上一槽为 `L7BkKaEYYQ1VDlEBFdnil`。
- 定向 Vitest 为 572 项通过、2 项跳过。A7 GPU 96/96 通过，Kerr GPU 验证退出码 0，四组状态一致率最低 99.9756%。SLS 动力学夹具复算逐字节一致，常规回放验证通过。
- [T+483 s 同机位对照](../screenshots/f7-sls-replay/sls-insertion-before-after.jpg)。左为近地入口首版，右为推进读数和对照表。桌面、手机及验证 JSON 在 `D:/SolarSimData/maintenance/sls-near-earth-20261130/standalone-engineering/`，独立参考和构建日志在上一级目录。
