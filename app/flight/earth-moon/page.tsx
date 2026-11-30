import type { Metadata } from "next";
import EarthMoonView from "../../components/flight/EarthMoonView";

export const metadata: Metadata = {
  title: "地月 CR3BP 与 NRHO | Orbit Atlas",
  description: "地月圆型限制性三体模型：L1–L5、零速度曲线与 L2 南族 9:2 近直线晕轨道，共转系与惯性系切换（路线图 F7-c）。",
};

export default function EarthMoonPage() {
  return <EarthMoonView />;
}
