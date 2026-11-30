# X2-a 虚构信号事件流

X2-a 的接口草案和 12 儒略年夹具可供 X2-v 接线。场景为 `fiction:scenario/signal-demo`，纪元为旱海纪年零年。位置和时间分别以光年及相对纪元的儒略年给出。静止参考系内的光行时取欧氏距离除以光速，按这组单位距离与光行时数值相同。

```ts
import { deliveredSignalsAt, loadFictionSignalDemo } from "./fictionSignalReplay";

const replay = await loadFictionSignalDemo();
const visible = deliveredSignalsAt(replay, "fiction:civ/receiver", 11.3);
```

- `sites` 描述静止位置。 `emissions` 给出信号 ID、发送方、时刻及位置；`deliveries` 按到达时刻和送达 ID 排序，包含窗口之后的完整传播计划。
- 画面用 `signalId` 对接发出位置和接收方。波前在发出后从该位置开始，半径（光年）用当前时刻减去发出时刻（儒略年）。接收者界面通过 `deliveredSignalsAt` 读取截至当前时刻的已送达事件，包含刚好在该时刻到达的事件。
- 假数据 A 跨越 11.3 光年，0 年发出、11.3 年到达。信号 B 跨越 3 光年，8.3 年发出，和 A 同刻到达。C 在 2 年发出，13.3 年才到达。回放区间为闭区间 [0, 12]，C 在窗口内保持待送达。

`fictionSignalReplay.test.ts` 的四项测试核对几何求值、输入顺序变化、同刻送达、窗外送达和多接收者。严格 TypeScript 检查通过。X2-v 的波前与时间轴由 Claude 接入，下一批引擎工作是规则文明、只向当事人公开已到达信息和种子重放。
