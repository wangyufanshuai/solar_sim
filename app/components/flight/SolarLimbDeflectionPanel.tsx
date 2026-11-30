"use client";
/**
 * Roadmap S8 ①: the "limb reference" tab of /flight/gr. Draws Codex's solar-deflection reference
 * fixture (app/lib/astro/fixtures/solar-deflection-reference.json, loaded with
 * loadSolarDeflectionReference): from the geocentre at 2017-08-21 18:26:00 UTC, the ten S6 catalogue
 * stars within 8° of the Sun and the two solar-limb rays (γ = 1 and γ = 0 at the same apparent impact
 * parameter b = R☉). Every position drawn is a fixture vector projected, nothing is recomputed here:
 * the ring is `trueDirectionIcrf` (where the star is without the Sun), the dot is
 * `magnifiedDirectionIcrf` (the deflection multiplied by `displayMagnification`, 1000).
 *
 * Projection: gnomonic about the fixture's Sun direction, north up and east left (grS8Charts.gnomonic).
 * At the ±8.5° overview scale ×1000 moves a star by only 0.5–1.5 px, so each star (and the limb ray)
 * also gets a small zoomed cell: the same projection centred between the true and the γ = 1
 * magnified direction with a larger pixel scale. The cells zoom the camera; the displacement drawn is
 * still the fixture's ×1000 one.
 */
import { useEffect, useMemo, useState } from "react";
import type { SolarDeflectionReference, SolarDeflectionRay } from "../../lib/astro/solarDeflectionReference";
import { loadSolarDeflectionReference } from "../../lib/astro/solarDeflectionReference";
import { gnomonic, midDirection, px, type Vec3 } from "./grS8Charts";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slots 1–2 (dark steps) of the reference palette, as on the Cassini tab */
const SERIES = { g1: "#3987e5", g0: "#d95926" };
const SUN = "#f2d27a";
const SIZE = 560, HALF = SIZE / 2;
const FIELD_DEG = 8.5;
const RINGS_DEG = [2, 4, 6, 8];
const DEG = Math.PI / 180, ARCSEC = DEG / 3600;
const CELL = 128, CELL_HALF = CELL / 2;
/** star cells: ±100″ across the cell; the limb cell: ±0.9° (it has to hold the solar disc) */
const STAR_CELL_HALF_ARCSEC = 100;
const LIMB_CELL_HALF_DEG = 0.9;

type Star = SolarDeflectionReference["stars"][number];
const shortName = (n: string) => (n.startsWith("Gaia DR3 ") ? `Gaia …${n.slice(-4)}` : n);

type Box = { x0: number; x1: number; y0: number; y1: number };
/** Greedy label placement on the overview: right of the ring, else left, else below; the width is
 * estimated from the character count (10 px font), boxes are compared with `reserved` and with the
 * labels already placed. */
function placeLabels(items: { key: number; x: number; y: number; text: string }[], reserved: Box[]) {
  const placed: Box[] = [...reserved];
  const out = new Map<number, { x: number; y: number; anchor: "start" | "end" | "middle" }>();
  for (const it of items) {
    const w = it.text.length * 5.6 + 2;
    const options = [
      { x: it.x + 9, y: it.y + 4, anchor: "start" as const, x0: it.x + 9, x1: it.x + 9 + w },
      { x: it.x - 9, y: it.y + 4, anchor: "end" as const, x0: it.x - 9 - w, x1: it.x - 9 },
      { x: it.x, y: it.y + 19, anchor: "middle" as const, x0: it.x - w / 2, x1: it.x + w / 2 },
    ];
    const fits = (o: (typeof options)[number]) => o.x0 >= 4 && o.x1 <= SIZE - 4
      && !placed.some((b) => o.x0 < b.x1 && o.x1 > b.x0 && o.y - 10 < b.y1 && o.y + 2 > b.y0);
    const o = options.find(fits) ?? options[0]!;
    placed.push({ x0: o.x0, x1: o.x1, y0: o.y - 10, y1: o.y + 2 });
    out.set(it.key, { x: o.x, y: o.y, anchor: o.anchor });
  }
  return out;
}

/** a zoomed cell: true ring and the two magnified dots, plus a scale bar the check reads back */
function Cell({ id, title, rays, center, halfRad, barArcsec, barLabel, sun, active, onHover }: {
  id: string; title: string; rays: { gr: SolarDeflectionRay; newtonian: SolarDeflectionRay }; center: Vec3; halfRad: number;
  barArcsec: number; barLabel: string; sun?: { dir: Vec3; radiusRad: number }; active: boolean; onHover: (on: boolean) => void;
}) {
  const pxPerTan = (CELL_HALF - 6) / Math.tan(halfRad);
  const P = gnomonic(center, pxPerTan, CELL_HALF, CELL_HALF);
  // the γ = 0 limb ray's true direction is 0.88″ from the γ = 1 one (same apparent b): far below a pixel here, so one ring
  const t1 = P(rays.gr.trueDirectionIcrf);
  const m1 = P(rays.gr.magnifiedDirectionIcrf), m0 = P(rays.newtonian.magnifiedDirectionIcrf);
  const bar = px(pxPerTan * Math.tan(barArcsec * ARCSEC));
  const s = sun ? { at: P(sun.dir), r: px(pxPerTan * Math.tan(sun.radiusRad)) } : null;
  return (
    <figure className="m-0 min-w-0" onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <svg width={CELL} height={CELL} viewBox={`0 0 ${CELL} ${CELL}`} className="h-auto max-w-full" role="img" data-testid={`gr-limb-cell-${id}`}
        aria-label={`${title}：真方向与偏折 ×1000 后的方向`} style={{ background: SURFACE, borderRadius: 4, outline: active ? `1px solid ${TEXT.secondary}` : undefined }}>
        <defs><clipPath id={`limb-cell-clip-${id}`}><rect width={CELL} height={CELL} /></clipPath></defs>
        <g clipPath={`url(#limb-cell-clip-${id})`}>
          {s && <circle cx={s.at.x} cy={s.at.y} r={s.r} fill={SUN} fillOpacity={0.9} data-kind="sun" />}
          <line x1={t1.x} y1={t1.y} x2={m1.x} y2={m1.y} stroke={SERIES.g1} strokeWidth={2} strokeLinecap="round" />
          <circle cx={t1.x} cy={t1.y} r={5} fill="none" stroke={TEXT.primary} strokeWidth={1} data-kind="true" />
          <circle cx={m0.x} cy={m0.y} r={4} fill={SERIES.g0} stroke={SURFACE} strokeWidth={2} data-kind="magnified" data-gamma={0} />
          <circle cx={m1.x} cy={m1.y} r={4} fill={SERIES.g1} stroke={SURFACE} strokeWidth={2} data-kind="magnified" data-gamma={1} />
        </g>
        <line x1={CELL - 8 - bar} x2={CELL - 8} y1={CELL - 8} y2={CELL - 8} stroke={TEXT.muted} strokeWidth={1} data-scale-arcsec={barArcsec} />
        <text x={CELL - 8} y={CELL - 12} textAnchor="end" fontSize={9} fill={TEXT.muted}>{barLabel}</text>
      </svg>
      <figcaption className="mt-0.5 max-w-[128px] truncate text-[10px]" style={{ color: active ? TEXT.primary : TEXT.secondary }} title={title}>{title}</figcaption>
    </figure>
  );
}

export default function SolarLimbDeflectionPanel() {
  const [ref, setRef] = useState<SolarDeflectionReference | null>(null);
  const [gamma, setGamma] = useState<0 | 1>(1);
  const [hover, setHover] = useState<number | "limb" | null>(null);
  useEffect(() => {
    let live = true;
    loadSolarDeflectionReference().then((r) => { if (live) setRef(r); });
    return () => { live = false; };
  }, []);
  const map = useMemo(() => {
    if (!ref) return null;
    const pxPerTan = (HALF - 14) / Math.tan(FIELD_DEG * DEG);
    const P = gnomonic(ref.sunDirectionIcrf, pxPerTan, HALF, HALF);
    return { pxPerTan, P, sunR: px(pxPerTan * Math.tan(ref.solarAngularRadiusRad)) };
  }, [ref]);
  const button = (active: boolean) => `rounded border px-2 py-0.5 max-lg:min-h-10 ${active ? "border-cyan-300/70 bg-cyan-300/10" : "border-white/20 hover:bg-white/10"}`;
  if (!ref || !map) return <section data-testid="gr-limb" className="text-[12px]" style={{ color: TEXT.muted }}>载入偏折参考…</section>;

  const { P } = map;
  const key = gamma === 1 ? "gr" : "newtonian";
  const color = gamma === 1 ? SERIES.g1 : SERIES.g0;
  const stars = [...ref.stars].sort((a, b) => a.gr.trueElongationRad - b.gr.trueElongationRad);
  const limbShown = P(ref.limb[key].magnifiedDirectionIcrf);
  const mag = ref.displayMagnification;
  // the limb label sits centred under its dot (clear of the solar disc); star labels avoid it
  const limbLabel = `日缘光线 ×${mag}`;
  const limbBox = { x0: limbShown.x - 32, x1: limbShown.x + 32, y0: limbShown.y + 6, y1: limbShown.y + 18 };
  const labels = placeLabels(stars.map((s) => ({ key: s.catalogRow, ...P(s.gr.trueDirectionIcrf), text: shortName(s.name) })), [limbBox]);

  return (
    <section className="flex flex-wrap items-start gap-6 max-lg:block" data-testid="gr-limb">
      <div className="max-lg:mb-4">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
          <button type="button" className={button(gamma === 1)} onClick={() => setGamma(1)} data-testid="gr-limb-gamma-1">广义相对论 γ = 1</button>
          <button type="button" className={button(gamma === 0)} onClick={() => setGamma(0)} data-testid="gr-limb-gamma-0">γ = 0（一半）</button>
        </div>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="max-lg:h-auto max-lg:w-full" role="img" data-testid="gr-limb-field"
          aria-label={`地心看去太阳 ${FIELD_DEG}° 内的 S6 星表恒星，偏折放大 ${mag} 倍`} style={{ background: SURFACE, borderRadius: 4 }}>
          {RINGS_DEG.map((d) => {
            const r = px(map.pxPerTan * Math.tan(d * DEG));
            return (
              <g key={d}>
                <circle cx={HALF} cy={HALF} r={r} fill="none" stroke="#2c2c2a" strokeWidth={1} data-elongation-deg={d} />
                <text x={HALF + 3} y={HALF - r - 3} fontSize={10} fill={TEXT.muted}>{d}°</text>
              </g>
            );
          })}
          <circle cx={HALF} cy={HALF} r={map.sunR} fill={SUN} data-testid="gr-limb-sun" />
          <circle cx={limbShown.x} cy={limbShown.y} r={4} fill={color} stroke={SURFACE} strokeWidth={2} data-kind="limb-magnified" data-gamma={gamma} />
          <text x={limbShown.x} y={limbShown.y + 16} textAnchor="middle" fontSize={10} fill={TEXT.secondary}>{limbLabel}</text>
          {stars.map((s) => {
            const t = P(s.gr.trueDirectionIcrf), m = P(s[key].magnifiedDirectionIcrf);
            const lab = labels.get(s.catalogRow)!;
            const on = hover === s.catalogRow;
            return (
              <g key={s.catalogRow} onMouseEnter={() => setHover(s.catalogRow)} onMouseLeave={() => setHover(null)}>
                <circle cx={t.x} cy={t.y} r={6} fill="none" stroke={on ? TEXT.primary : TEXT.muted} strokeWidth={1} data-star-row={s.catalogRow} data-kind="true" />
                <circle cx={m.x} cy={m.y} r={3} fill={color} data-star-row={s.catalogRow} data-kind="magnified" data-gamma={gamma} />
                <circle cx={t.x} cy={t.y} r={11} fill="transparent" />
                <text x={lab.x} y={lab.y} textAnchor={lab.anchor} fontSize={10} fill={on ? TEXT.primary : TEXT.secondary}>{shortName(s.name)}</text>
              </g>
            );
          })}
          <text x={HALF} y={13} textAnchor="middle" fontSize={11} fill={TEXT.muted}>北</text>
          <text x={8} y={HALF + 4} fontSize={11} fill={TEXT.muted}>东</text>
          <text x={SIZE - 8} y={SIZE - 8} textAnchor="end" fontSize={11} fill={TEXT.muted}>地心 · 2017-08-21 18:26 UTC · 视场半径 {FIELD_DEG}°</text>
        </svg>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px]" style={{ color: TEXT.secondary }} data-testid="gr-limb-legend">
          <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={5} fill="none" stroke={TEXT.primary} /></svg>真方向（没有太阳时）</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={4} fill={SERIES.g1} /></svg>γ = 1，偏折 ×{mag}</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={4} fill={SERIES.g0} /></svg>γ = 0，偏折 ×{mag}</span>
        </div>
        <p className="mt-3 mb-1 text-[11px]" style={{ color: TEXT.muted }}>上图尺度下 ×{mag} 的位移只有 0.5–1.5 像素。下面每格把相机拉近（星格 ±{STAR_CELL_HALF_ARCSEC}″，日缘格 ±{LIMB_CELL_HALF_DEG}°），位移仍是 ×{mag}：</p>
        <div className="grid w-[560px] grid-cols-4 gap-x-2 gap-y-1 max-lg:w-full max-lg:grid-cols-3">
          <Cell id="limb" title={`日缘 b = R☉ · ${ref.limb.gr.deflectionArcsec.toFixed(4)}″`} rays={ref.limb} center={ref.sunDirectionIcrf}
            halfRad={LIMB_CELL_HALF_DEG * DEG} barArcsec={1800} barLabel="0.5°" sun={{ dir: ref.sunDirectionIcrf, radiusRad: ref.solarAngularRadiusRad }}
            active={hover === "limb"} onHover={(on) => setHover(on ? "limb" : null)} />
          {stars.map((s: Star) => (
            <Cell key={s.catalogRow} id={String(s.catalogRow)} title={`${shortName(s.name)} · ${(s.gr.trueElongationRad / DEG).toFixed(2)}°`} rays={s}
              center={midDirection(s.gr.trueDirectionIcrf, s.gr.magnifiedDirectionIcrf)} halfRad={STAR_CELL_HALF_ARCSEC * ARCSEC}
              barArcsec={60} barLabel="60″" active={hover === s.catalogRow} onHover={(on) => setHover(on ? s.catalogRow : null)} />
          ))}
        </div>
      </div>
      <div className="max-w-[560px] text-[12px] leading-5" style={{ color: TEXT.secondary }}>
        <div className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="gr-limb-readout">
          <span>日面边缘 γ = 1</span><span className="font-mono" style={{ color: TEXT.primary }} data-testid="gr-limb-ref-value">{ref.limb.gr.deflectionArcsec.toFixed(9)}″</span>
          <span>日面边缘 γ = 0</span><span className="font-mono" style={{ color: TEXT.primary }} data-testid="gr-limb-ref-value0">{ref.limb.newtonian.deflectionArcsec.toFixed(9)}″</span>
          <span>日地距离</span><span className="font-mono" style={{ color: TEXT.primary }}>{(ref.observerSunDistanceM / 1.495978707e11).toFixed(9)} AU</span>
          <span>太阳视半径</span><span className="font-mono" style={{ color: TEXT.primary }}>{(ref.solarAngularRadiusRad / ARCSEC).toFixed(3)}″</span>
          <span>时刻 / 观测者</span><span className="font-mono" style={{ color: TEXT.primary }}>{ref.epochUtc.replace("T", " ").replace("Z", "")} UTC · 地心</span>
        </div>
        <table className="w-full border-collapse font-mono text-[11px]" data-testid="gr-limb-table">
          <thead>
            <tr style={{ color: TEXT.muted }} className="text-left">
              <th className="pr-2 font-normal">恒星</th><th className="pr-2 text-right font-normal">V</th>
              <th className="pr-2 text-right font-normal">离日心</th><th className="pr-2 text-right font-normal">δ γ = 1</th><th className="text-right font-normal">δ γ = 0</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-white/5" style={{ color: hover === "limb" ? TEXT.primary : undefined }}>
              <td className="pr-2">日缘光线</td><td className="pr-2 text-right">—</td>
              <td className="pr-2 text-right">{(ref.limb.gr.apparentElongationRad / DEG).toFixed(3)}°</td>
              <td className="pr-2 text-right" style={{ color: TEXT.primary }}>{ref.limb.gr.deflectionArcsec.toFixed(6)}″</td>
              <td className="text-right">{ref.limb.newtonian.deflectionArcsec.toFixed(6)}″</td>
            </tr>
            {stars.map((s) => (
              <tr key={s.catalogRow} className="border-t border-white/5" style={{ color: hover === s.catalogRow ? TEXT.primary : undefined }}>
                <td className="pr-2" title={s.name}>{shortName(s.name)}</td><td className="pr-2 text-right">{s.visualMagnitude.toFixed(2)}</td>
                <td className="pr-2 text-right">{(s.gr.trueElongationRad / DEG).toFixed(3)}°</td>
                <td className="pr-2 text-right" style={{ color: TEXT.primary }}>{s.gr.deflectionArcsec.toFixed(6)}″</td>
                <td className="text-right">{s.newtonian.deflectionArcsec.toFixed(6)}″</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 space-y-1 text-[11px]" style={{ color: TEXT.muted }}>
          <p>一阶静态太阳单极：δ = (1 + γ)·GM☉/(c²d)·cot(θ/2)，星光来自无穷远、沿大圆被推离太阳。两条日缘光线取相同的视碰撞参数 b = R☉，所以 γ = 1 与 γ = 0 的真方向相差 {(Math.abs(ref.limb.gr.trueElongationRad - ref.limb.newtonian.trueElongationRad) / ARCSEC).toFixed(3)}″。与沿直线积分横向引力项的独立计算相比，22 条射线的最大相对差 3.2×10⁻¹⁴（validate-solar-deflection.mts）。</p>
          <p>近似：观测者在地心静止，太阳方向和距离取 DE440s 几何值，恒星为 S6 星表 J2000 位置加地心视差。未计入站心偏移、太阳光行时、观测者运动（光行差）、二阶偏折、其他天体和日冕等离子体。星等 V 为视星等；多数星肉眼不可见，这里只用来检查方向。</p>
        </div>
      </div>
    </section>
  );
}
