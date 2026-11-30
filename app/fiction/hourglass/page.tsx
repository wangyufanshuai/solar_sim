import type { Metadata } from "next";
import HourglassShell from "../../components/fiction/HourglassShell";

export const metadata: Metadata = {
  title: "沙漏系（虚构）| Orbit Atlas",
  description: "虚构的层级三星系统沙漏系与 Burrau、8 字三体算例的回放（路线图 X1-v，反事实参数）。",
};

export default function HourglassPage() {
  return <HourglassShell />;
}
