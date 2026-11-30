import type { Metadata } from "next";
import RelativisticFlightView from "../../components/flight/RelativisticFlightView";

export const metadata: Metadata = {
  title: "近光速假想航行 | Orbit Atlas",
  description: "1g 恒定固有加速度到 0.9c 的假想世界线：船钟与参考钟双钟读数，相对论相机看到的星空（路线图 F6 / A10）。",
};

export default function RelativisticFlightPage() {
  return <RelativisticFlightView />;
}
