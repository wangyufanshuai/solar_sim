import type { Metadata } from "next";
import SignalsShell from "../../components/fiction/SignalsShell";

export const metadata: Metadata = {
  title: "光速信号（虚构）| Orbit Atlas",
  description: "虚构站点之间光速信号的波前与送达回放（路线图 X2-v，接口假数据，反事实参数）。",
};

export default function SignalsPage() {
  return <SignalsShell />;
}
