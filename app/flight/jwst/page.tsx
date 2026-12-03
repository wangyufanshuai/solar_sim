import type { Metadata } from "next";
import JwstHaloView from "../../components/flight/JwstHaloView";
import { loadJwstHaloData } from "../../lib/flight/jwstHaloData";

export const metadata: Metadata = {
  title: "JWST 日地 L2 晕轨道 | Orbit Atlas",
  description: "JWST 的 NASA/JPL Horizons 历史重建轨迹与圆型 CR3BP 近似：共转系等比例投影、逐日位置及全历元残差（路线图 F9）。",
};

export default async function JwstHaloPage() {
  const { model, reference, comparison } = await loadJwstHaloData();
  return <JwstHaloView data={{
    model: {
      l2PositionKm: model.l2PositionKm,
      periodS: model.periodS,
      jacobiConstant: model.jacobiConstant,
    },
    reference: { startTdb: reference.startTdb, stepS: reference.stepS },
    comparison,
  }} />;
}
