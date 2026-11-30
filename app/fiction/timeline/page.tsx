import type { Metadata } from "next";
import TimelineView from "../../components/fiction/TimelineView";

export const metadata: Metadata = {
  title: "统一时间线（虚构）| Orbit Atlas",
  description: "旱海纪元第 0–32 年：沙漏系轨道、光速信号波前、文明提议与裁决、两种星际探测器航次在同一时刻显示（路线图 X5/X6，反事实参数）。",
};

export default function TimelinePage() {
  return <TimelineView />;
}
