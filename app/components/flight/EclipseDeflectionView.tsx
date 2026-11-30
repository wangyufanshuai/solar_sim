"use client";
/**
 * Roadmap S8 ①: the eclipse tab of /flight/gr (SolarSystemGrView.tsx) — the stars around the totally eclipsed Sun, each drawn at its catalogue
 * position and at its light-bent position with the displacement magnified (slider), for 2017 Casper
 * and the two 1919 sites. Data: scripts/flight/build-eclipse-gr.mts (DE440 Sun and Moon seen from the
 * site at mid-eclipse, HYG stars moved by proper motion to the date). Physics: lightDeflection.ts
 * (first-order PPN, observer at rest at the Sun distance of the preset; tested against an exact
 * Schwarzschild ray integration).
 *
 * Projection: gnomonic (tangent plane) about the Sun's centre, north up and east left as on the sky,
 * with ICRF north as "north" (the field is a few degrees across, so this is the frame of a star chart
 * of the date, not of a plate rotated to the horizon).
 * The corona is a radial gradient labelled as schematic; nothing else is decorative.
 */
import { useMemo, useState } from "react";
import type { Vec3 } from "../../lib/skyFrame";
import data from "./data/eclipse-gr.json";
import { AU_M, deflectionRad, deflectStar, RAD_TO_ARCSEC, SOLAR_RADIUS_M } from "./lightDeflection";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** the displacement line and the catalogue ring: categorical slot 2 of the reference palette, and muted ink */
const SHIFT = "#d95926";
const SIZE = 560, HALF = SIZE / 2;
const R = Math.PI / 180;

type Preset = (typeof data.presets)[number];
type StarRow = Preset["stars"][number];

const fromRaDec = (raDeg: number, decDeg: number): Vec3 =>
  [Math.cos(decDeg * R) * Math.cos(raDeg * R), Math.cos(decDeg * R) * Math.sin(raDeg * R), Math.sin(decDeg * R)];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** tangent-plane axes at the Sun: east (increasing RA) and north */
function frame(sun: Vec3) {
  const east = norm([-sun[1], sun[0], 0]);
  const north: Vec3 = [sun[1] * east[2] - sun[2] * east[1], sun[2] * east[0] - sun[0] * east[2], sun[0] * east[1] - sun[1] * east[0]];
  return { east, north };
}

const fmt = (x: number, digits: number) => x.toFixed(digits);
const starRadius = (V: number) => Math.max(1.1, 4.6 - 0.48 * V);

function Field({ preset, magnify, gamma, fieldDeg, hover, setHover }: {
  preset: Preset; magnify: number; gamma: number; fieldDeg: number; hover: StarRow | null; setHover: (s: StarRow | null) => void;
}) {
  const sun = useMemo(() => fromRaDec(preset.sun.ra, preset.sun.dec), [preset]);
  const { east, north } = useMemo(() => frame(sun), [sun]);
  const d = preset.sun.distanceKm * 1000;
  const scale = (HALF - 14) / Math.tan(fieldDeg * R); // px per unit tangent-plane coordinate
  // rounded to 0.01 px so the server and client renders agree (their trig differs in the last digits)
  const px = (v: number) => Math.round(v * 100) / 100;
  const project = (p: Vec3) => { const z = dot(p, sun); return { x: px(HALF - (dot(p, east) / z) * scale), y: px(HALF - (dot(p, north) / z) * scale) }; };
  const stars = useMemo(() => preset.stars.map((s) => {
    const dir = fromRaDec(s.ra, s.dec);
    const def = deflectStar(dir, sun, d, magnify, gamma);
    return { s, at: project(dir), shown: project(def.shownDir), def };
  }).filter(({ at, shown }) => [at.x, at.y, shown.x, shown.y].some((v) => v > -20 && v < SIZE + 20)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [preset, sun, d, magnify, gamma, fieldDeg]);
  const moon = project(fromRaDec(preset.moon.ra, preset.moon.dec));
  const arcsecPx = (a: number) => Math.tan((a / 3600) * R) * scale;
  const sunR = px(arcsecPx(preset.sun.radiusArcsec)), moonR = px(arcsecPx(preset.moon.radiusArcsec));
  const hovered = hover ? stars.find((t) => t.s === hover) : undefined;
  return (
    <div className="relative">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="max-lg:h-auto max-lg:w-full" role="img" data-testid="gr-field"
        aria-label={`日全食时太阳周围的恒星，光线偏折放大 ${Math.round(magnify)} 倍`} style={{ background: SURFACE, borderRadius: 4 }}>
        <defs>
          <radialGradient id="gr-corona" cx={HALF} cy={HALF} r={sunR * 4} gradientUnits="userSpaceOnUse">
            <stop offset={0.25} stopColor="#e8e4d8" stopOpacity={0.55} />
            <stop offset={0.45} stopColor="#e8e4d8" stopOpacity={0.12} />
            <stop offset={1} stopColor="#e8e4d8" stopOpacity={0} />
          </radialGradient>
          <clipPath id="gr-clip"><rect width={SIZE} height={SIZE} /></clipPath>
        </defs>
        <g clipPath="url(#gr-clip)">
          <circle cx={HALF} cy={HALF} r={sunR * 4} fill="url(#gr-corona)" />
          <circle cx={moon.x} cy={moon.y} r={moonR} fill="#000" />
          <circle cx={HALF} cy={HALF} r={sunR} fill="none" stroke={TEXT.muted} strokeDasharray="2 3" strokeWidth={1} />
          {stars.map(({ s, at, shown }) => (
            <g key={`${s.name}-${s.ra}`} onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)}>
              <circle cx={at.x} cy={at.y} r={starRadius(s.V) + 2} fill="none" stroke={TEXT.muted} strokeWidth={1} />
              <line x1={at.x} y1={at.y} x2={shown.x} y2={shown.y} stroke={SHIFT} strokeWidth={2} strokeLinecap="round" />
              <circle cx={shown.x} cy={shown.y} r={starRadius(s.V)} fill={TEXT.primary} />
              <circle cx={shown.x} cy={shown.y} r={9} fill="transparent" />
            </g>
          ))}
          {stars.filter(({ s }) => s.V <= 5.6).map(({ s, shown }) => (
            <text key={`l-${s.name}`} x={shown.x > SIZE - 90 ? shown.x - 7 : shown.x + 7} y={shown.y - 6} textAnchor={shown.x > SIZE - 90 ? "end" : "start"}
              fontSize={11} fill={TEXT.secondary}>{s.name}</text>
          ))}
        </g>
        <text x={HALF} y={13} textAnchor="middle" fontSize={11} fill={TEXT.muted}>北</text>
        <text x={8} y={HALF + 4} fontSize={11} fill={TEXT.muted}>东</text>
        <text x={SIZE - 8} y={SIZE - 8} textAnchor="end" fontSize={11} fill={TEXT.muted}>视场半径 {fieldDeg}° · 日冕为示意</text>
      </svg>
      {hovered && (
        <div className="pointer-events-none absolute rounded border border-white/15 px-2 py-1 text-[11px] leading-4" data-testid="gr-tooltip"
          style={{ left: Math.min(hovered.shown.x + 12, SIZE - 190), top: hovered.shown.y + 12, background: "#262624", color: TEXT.primary }}>
          <div>{hovered.s.name} · V {hovered.s.V}</div>
          <div style={{ color: TEXT.secondary }}>离日心 {fmt(hovered.def.trueElongation / R, 3)}°</div>
          <div style={{ color: TEXT.secondary }}>偏折 δ = {fmt(hovered.def.deflection * RAD_TO_ARCSEC, 4)}″（背离太阳）</div>
        </div>
      )}
    </div>
  );
}

export default function EclipseDeflectionView() {
  const [presetId, setPresetId] = useState(data.presets[0]!.id);
  const [logMag, setLogMag] = useState(3);
  const [gamma, setGamma] = useState(1);
  const [fieldDeg, setFieldDeg] = useState(1.5);
  const [hover, setHover] = useState<StarRow | null>(null);
  const preset = data.presets.find((p) => p.id === presetId)!;
  const magnify = 10 ** logMag;
  const d = preset.sun.distanceKm * 1000;
  const limbTheta = Math.asin(SOLAR_RADIUS_M / d);
  const limb = deflectionRad(limbTheta, d) * RAD_TO_ARCSEC;
  const rows = useMemo(() => {
    const sun = fromRaDec(preset.sun.ra, preset.sun.dec);
    return preset.stars.filter((s) => s.V <= 6.5 || s.elongationDeg < 0.6).slice(0, 16).map((s) => {
      const def = deflectStar(fromRaDec(s.ra, s.dec), sun, d);
      return { s, th: def.trueElongation, gr: def.deflection, newton: deflectStar(fromRaDec(s.ra, s.dec), sun, d, 1, 0).deflection };
    }).sort((a, b) => a.th - b.th);
  }, [preset, d]);

  const button = (active: boolean) => `rounded border px-2 py-0.5 max-lg:min-h-10 ${active ? "border-cyan-300/70 bg-cyan-300/10" : "border-white/20 hover:bg-white/10"}`;
  return (
    <section data-testid="gr-eclipse">
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="日食">
        {data.presets.map((p) => (
          <button key={p.id} type="button" className={button(p.id === presetId)} onClick={() => setPresetId(p.id)} data-testid={`gr-preset-${p.id}`}>{p.title}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-6 max-lg:block">
        <div className="max-lg:mb-4">
          <Field preset={preset} magnify={magnify} gamma={gamma} fieldDeg={fieldDeg} hover={hover} setHover={setHover} />
          <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px]" style={{ color: TEXT.secondary }}>
            <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={4} fill="none" stroke={TEXT.muted} /></svg>星表位置（无太阳时）</span>
            <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={3} fill={TEXT.primary} /></svg>看到的位置（位移已放大）</span>
            <span className="flex items-center gap-1"><svg width={16} height={12}><line x1={1} y1={6} x2={15} y2={6} stroke={SHIFT} strokeWidth={2} /></svg>偏折位移 × {Math.round(magnify)}</span>
          </div>
          <label className="mt-2 flex items-center gap-2 text-[11px]" style={{ color: TEXT.secondary }}>
            <span className="w-28 font-mono" data-testid="gr-magnify">放大 × {Math.round(magnify)}</span>
            <input type="range" min={0} max={3.7} step={0.05} value={logMag} onChange={(e) => setLogMag(Number(e.target.value))} aria-label="位移放大倍数（对数）" className="flex-1 max-lg:h-10" />
          </label>
          <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
            <button type="button" className={button(gamma === 1)} onClick={() => setGamma(1)} data-testid="gr-gamma-1">广义相对论 γ = 1</button>
            <button type="button" className={button(gamma === 0)} onClick={() => setGamma(0)} data-testid="gr-gamma-0">牛顿微粒 γ = 0（一半）</button>
            <span className="mx-2" />
            {[0.6, 1.5, 3.5].map((f) => (
              <button key={f} type="button" className={button(fieldDeg === f)} onClick={() => setFieldDeg(f)}>视场 {f}°</button>
            ))}
          </div>
        </div>
        <div className="max-w-[560px] text-[12px] leading-5" style={{ color: TEXT.secondary }}>
          <div className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="gr-readout">
            <span>食甚（UT1）</span><span className="font-mono" style={{ color: TEXT.primary }}>{preset.ut1.replace("T", " ").replace("Z", "")}</span>
            <span>全食时长</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmt(preset.totalitySeconds, 1)} s</span>
            <span>日 / 月视半径</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmt(preset.sun.radiusArcsec, 1)}″ / {fmt(preset.moon.radiusArcsec, 1)}″</span>
            <span>日地距离 d</span><span className="font-mono" style={{ color: TEXT.primary }}>{fmt(d / AU_M, 6)} AU</span>
            <span>日面边缘掠射</span><span className="font-mono" style={{ color: TEXT.primary }} data-testid="gr-limb">{fmt(limb, 4)}″（γ = 1）</span>
          </div>
          <p className="mb-2">{preset.site}：{preset.note}。</p>
          <table className="w-full border-collapse font-mono text-[11px]" data-testid="gr-table">
            <thead>
              <tr style={{ color: TEXT.muted }} className="text-left">
                <th className="pr-2 font-normal">恒星</th><th className="pr-2 text-right font-normal">V</th>
                <th className="pr-2 text-right font-normal">离日心</th><th className="pr-2 text-right font-normal">δ 广义相对论</th><th className="text-right font-normal">δ 牛顿</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, th, gr, newton }) => (
                <tr key={`${s.name}-${s.ra}`} className="border-t border-white/5" style={{ color: hover === s ? TEXT.primary : undefined }}>
                  <td className="pr-2">{s.name}</td><td className="pr-2 text-right">{s.V.toFixed(2)}</td>
                  <td className="pr-2 text-right">{fmt(th / R, 3)}°</td>
                  <td className="pr-2 text-right" style={{ color: TEXT.primary }}>{fmt(gr * RAD_TO_ARCSEC, 4)}″</td>
                  <td className="text-right">{fmt(newton * RAD_TO_ARCSEC, 4)}″</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 space-y-1 text-[11px]" style={{ color: TEXT.muted }}>
            <p>δ = (1 + γ)·GM☉/(c²d)·cot(θ/2)，θ 为看到的离日心角，星被沿大圆推离太阳。一阶 PPN，与精确 Schwarzschild 光线积分相比相对误差 ≤ 6.2×10⁻⁶（日面边缘处，lightDeflection.test.ts）。</p>
            <p>未计入：二阶项（≤ 3.5×10⁻⁶″）、周年光行差（太阳与恒星一起移动，跨 3.5° 视场的差异 &lt; 0.4″，不属于偏折）、月球与地球的偏折、日冕折射。</p>
            <p>太阳、月球：DE440，由观测地点看去，含光行时；地球自转用 IAU 模型配合表列 ΔT（{preset.deltaT} s），近似。恒星：HYG v4.1（CC BY-SA 4.0），自行线性推到观测日期。</p>
          </div>
        </div>
      </div>
    </section>
  );
}
