"use client";
/**
 * Roadmap S8: /flight/gr — general relativity visible in the solar system, one page with a tab per
 * effect: ① starlight bending at the 1919 and 2017 eclipses (EclipseDeflectionView) and the geocentric
 * limb reference field (SolarLimbDeflectionPanel), ② the Cassini 2002 conjunction Shapiro delay
 * (CassiniShapiroPanel), ③ Mercury's perihelion advance (MercuryPrecessionPanel) and the GPS clock
 * offset (GpsClockPanel). The tab is kept in the URL hash (#eclipse, #limb, #cassini, #mercury, #gps)
 * so a tab can be linked to. The page is its own scroll container: the atlas layout keeps <body> at
 * overflow: hidden, so a taller tab would otherwise be cut off at the bottom of the viewport.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import CassiniShapiroPanel from "./CassiniShapiroPanel";
import EclipseDeflectionView from "./EclipseDeflectionView";
import GpsClockPanel from "./GpsClockPanel";
import MercuryPrecessionPanel from "./MercuryPrecessionPanel";
import SolarLimbDeflectionPanel from "./SolarLimbDeflectionPanel";

const TABS = [
  { id: "eclipse", label: "日食星光偏折" },
  { id: "limb", label: "日缘偏折参考" },
  { id: "cassini", label: "卡西尼 Shapiro 延迟" },
  { id: "mercury", label: "水星近日点进动" },
  { id: "gps", label: "GPS 钟差" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function SolarSystemGrView() {
  const [tab, setTab] = useState<TabId>("eclipse");
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); if (TABS.some((t) => t.id === h)) setTab(h as TabId); };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const choose = (id: TabId) => { setTab(id); window.history.replaceState(null, "", `#${id}`); };
  return (
    <main className="h-[100dvh] overflow-y-auto bg-black p-5 text-[12px] max-lg:p-3" style={{ color: "#f0efec" }}>
      <div className="mb-3 flex items-baseline gap-4 max-lg:flex-wrap max-lg:gap-2">
        <h1 className="text-[15px]">太阳系里看得见的广义相对论（S8）</h1>
        <Link href="/flight" className="text-cyan-300 hover:underline max-lg:inline-flex max-lg:min-h-10 max-lg:items-center">← 返回飞行视图</Link>
      </div>
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-white/10" role="tablist" aria-label="效应">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => choose(t.id)} data-testid={`gr-tab-${t.id}`}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-1.5 text-[13px] max-lg:min-h-10 ${tab === t.id ? "border-cyan-300 text-white" : "border-transparent text-slate-400 hover:text-slate-200"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "eclipse" && <EclipseDeflectionView />}
      {tab === "limb" && <SolarLimbDeflectionPanel />}
      {tab === "cassini" && <CassiniShapiroPanel />}
      {tab === "mercury" && <MercuryPrecessionPanel />}
      {tab === "gps" && <GpsClockPanel />}
    </main>
  );
}
