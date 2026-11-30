import type { Metadata } from "next";
import MissionWorkbenchView from "../../components/flight/MissionWorkbenchView";

export const metadata: Metadata = {
  title: "任务工作台 | Orbit Atlas",
  description: "编辑任务序列、航天器与发动机参数、力模型，在 Web Worker 中重新积分；四个预设与 Node 参考逐位比对，三维轨迹、事件、高度/质量/Δv 曲线与 CCSDS OEM 导出（路线图 F10）。",
};

export default function MissionPage() {
  return <MissionWorkbenchView />;
}
