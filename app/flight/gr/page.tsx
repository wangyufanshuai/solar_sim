import type { Metadata } from "next";
import SolarSystemGrView from "../../components/flight/SolarSystemGrView";

export const metadata: Metadata = {
  title: "太阳系里的广义相对论 | Orbit Atlas",
  description: "日全食星光偏折（1919 / 2017）、水星近日点进动与 GPS 钟差，同一页面（路线图 S8）。",
};

export default function GrDeflectionPage() {
  return <SolarSystemGrView />;
}
