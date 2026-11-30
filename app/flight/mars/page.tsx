import type { Metadata } from "next";
import MarsMissionView from "../../components/flight/MarsMissionView";

export const metadata: Metadata = {
  title: "火星任务 | Orbit Atlas",
  description: "假想的 2028 地火五段任务回放、火星 B 平面与捕获点火，毅力号 TCM-3 B 平面散布，毅力号与天问一号巡航模型对实测档案（路线图 F10）。",
};

export default function MarsMissionPage() {
  return <MarsMissionView />;
}
