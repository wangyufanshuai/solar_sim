import type { Metadata } from "next";
import LaunchWindowView from "../../components/flight/LaunchWindowView";

export const metadata: Metadata = {
  title: "地火发射窗口 | Orbit Atlas",
  description: "DE440 地火 Lambert C3 网格热力图与最优格点的全星历精化转移（路线图 F5）。",
};

export default function LaunchWindowsPage() {
  return <LaunchWindowView />;
}
