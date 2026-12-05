# F7-d 自由返回 DE440 受力敏感性

本分析从现有自由返回夹具的同一 TLI 初态出发，分别用 DE440 月球与太阳第三体力传播，并用只含 DE440 月球的算例分离太阳摄动影响。传播中心为地球，地球使用球形点质量，采样表、初态、航天器质量和积分容差沿用夹具配置。

## 结果

| 模型 | 最大位置差 | 最大速度差 | 最低月面高度 | 地球再入界面 |
| --- | ---: | ---: | ---: | --- |
| DE440 月球 + 太阳 | 283,858.093 km | 10.452700 km/s | −851.064 km | 未到达 |
| DE440 月球 | 439,744.675 km | 9.503949 km/s | −864.661 km | 未到达 |

两种真实星历传播都在约 `271,200 s` 时穿过月球表面。月球与太阳模型的积分均完成 1,603 个输出节点。月球加太阳算例的 DOP853 接受步数为 18,471，拒步 11，最大步长 30 s。

CR3BP 设计解的事件为地球近地点 `495,464.846 s`，DE440 月球加太阳算例的地球近地点事件为 `449,642.303 s`。真实星历算例没有产生两个地球再入界面事件，因为月面穿越先于设计回程发生。

积分器使用点质量月球并继续输出月面穿越后的状态，因此穿越后的地球近地点只用于数值延拓诊断。任务有效性在月面穿越处结束。

## 物理解释

圆型 CR3BP 设计把月球固定在圆轨道上，并用射击方法把返回近地点调到 45 km。将同一初态放入 DE440 受力模型后，月球真实轨道相位和速度改变了近月段的几何条件，导致月面碰撞。这个结果衡量的是设计解对受力模型的敏感性，重新打靶是进入真实任务设计的下一步。

当前模型的高保真层包括地球点质量、DE440 月球和太阳第三体引力。地球高阶场、大气、推进执行误差和导航协方差留在后续工程建模中。

## 复跑

```powershell
node --import tsx scripts/validate-apollo-free-return-de440.mts
node --import tsx scripts/validate-apollo-free-return-de440.mts --check
node node_modules/vitest/vitest.mjs run app/lib/flight/apolloFreeReturnHighFidelity.test.ts app/lib/flight/apolloFreeReturn.test.ts
```

物理模块位于 `app/lib/flight/apolloFreeReturnHighFidelity.ts`，完整数字见 `f7-apollo-free-return-de440-report.json`。
