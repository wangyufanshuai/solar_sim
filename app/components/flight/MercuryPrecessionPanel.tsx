"use client";
/**
 * Roadmap S8 ③: the Mercury tab of /flight/gr. Mercury's osculating orbit at J2000 drawn face-on,
 * with the perihelion turned by the 1PN advance (the atlas value, grPanelValues.ts) times a
 * magnification shown on the slider. Five orbits are drawn, at 0, ¼, ½, ¾ and 1 of the chosen span.
 * The rotation drawn is magnify · (Δϖ per century) · centuries; nothing else about the orbit changes.
 */
import { useMemo, useState } from "react";
import { mercuryPanelValues } from "./grPanelValues";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
/** categorical slot 2 (dark step) of the reference palette, as on the eclipse tab */
const ORBIT = "#d95926";
const SIZE = 560;
const AU = 1.495978707e11;
const DEG = Math.PI / 180;
const px = (v: number) => Math.round(v * 100) / 100;

export default function MercuryPrecessionPanel() {
  const m = useMemo(() => mercuryPanelValues(), []);
  const [logMag, setLogMag] = useState(3);
  const [centuries, setCenturies] = useState(1);
  const magnify = 10 ** logMag;
  const realArcsec = m.arcsecPerCentury * centuries;
  const shownDeg = (magnify * realArcsec) / 3600;
  // focus at the Sun; scale so the aphelion fits with margin
  const scale = (SIZE / 2 - 40) / (m.aM * (1 + m.e));
  const sun = { x: SIZE / 2, y: SIZE / 2 };
  const orbits = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const w = (m.perihelionLongitudeDeg + f * shownDeg) * DEG;
    const p = m.aM * (1 - m.e * m.e);
    const pts: string[] = [];
    for (let i = 0; i <= 240; i++) {
      const nu = (i / 240) * 2 * Math.PI;
      const r = (p / (1 + m.e * Math.cos(nu))) * scale;
      pts.push(`${px(sun.x + r * Math.cos(nu + w))},${px(sun.y - r * Math.sin(nu + w))}`);
    }
    const q = m.aM * (1 - m.e) * scale;
    return { f, d: `M${pts.join("L")}Z`, peri: { x: px(sun.x + q * Math.cos(w)), y: px(sun.y - q * Math.sin(w)) }, w };
  });
  const first = orbits[0]!, last = orbits[4]!;
  const arcR = m.aM * (1 - m.e) * scale * 0.55;
  const arc = `M${px(sun.x + arcR * Math.cos(first.w))},${px(sun.y - arcR * Math.sin(first.w))} A${arcR},${arcR} 0 ${shownDeg % 360 > 180 ? 1 : 0} 0 ${px(sun.x + arcR * Math.cos(last.w))},${px(sun.y - arcR * Math.sin(last.w))}`;

  return (
    <section className="flex flex-wrap items-start gap-6 max-lg:block" data-testid="gr-mercury">
      <div className="max-lg:mb-4">
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="max-lg:h-auto max-lg:w-full" role="img"
          aria-label={`水星轨道近日点进动，放大 ${Math.round(magnify)} 倍`} style={{ background: SURFACE, borderRadius: 4 }}>
          {orbits.map((o) => (
            <path key={o.f} d={o.d} fill="none" stroke={ORBIT} strokeWidth={o.f === 1 ? 2 : 1} strokeOpacity={0.3 + 0.7 * o.f} />
          ))}
          {shownDeg > 0.5 && <path d={arc} fill="none" stroke={TEXT.secondary} strokeWidth={1} strokeDasharray="3 3" />}
          {[first, last].map((o, i) => (
            <g key={i}>
              <line x1={sun.x} y1={sun.y} x2={o.peri.x} y2={o.peri.y} stroke={i ? TEXT.primary : TEXT.muted} strokeWidth={1} />
              <circle cx={o.peri.x} cy={o.peri.y} r={4} fill={i ? TEXT.primary : "none"} stroke={i ? undefined : TEXT.muted} />
            </g>
          ))}
          <circle cx={sun.x} cy={sun.y} r={7} fill="#f2d27a" />
          <text x={sun.x + 10} y={sun.y + 18} fontSize={11} fill={TEXT.secondary}>太阳</text>
          <text x={last.peri.x + 8} y={last.peri.y - 8} fontSize={11} fill={TEXT.primary}>近日点（{centuries} 世纪后）</text>
          <text x={SIZE - 10} y={SIZE / 2 - 6} textAnchor="end" fontSize={11} fill={TEXT.muted}>春分点方向 →</text>
          <text x={SIZE - 8} y={SIZE - 8} textAnchor="end" fontSize={11} fill={TEXT.muted}>黄道面俯视（轨道面 7° 倾角未投影）</text>
        </svg>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px]" style={{ color: TEXT.secondary }}>
          <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={4} fill="none" stroke={TEXT.muted} /></svg>J2000 近日点</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><circle cx={8} cy={6} r={4} fill={TEXT.primary} /></svg>{centuries} 世纪后（转角已放大）</span>
          <span className="flex items-center gap-1"><svg width={16} height={12}><line x1={1} y1={6} x2={15} y2={6} stroke={ORBIT} strokeWidth={2} /></svg>轨道，每 ¼ 时段一条</span>
        </div>
        <label className="mt-2 flex items-center gap-2 text-[11px]" style={{ color: TEXT.secondary }}>
          <span className="w-28 font-mono" data-testid="gr-mercury-magnify">放大 × {Math.round(magnify)}</span>
          <input type="range" min={0} max={5} step={0.05} value={logMag} onChange={(e) => setLogMag(Number(e.target.value))} aria-label="进动放大倍数（对数）" className="flex-1 max-lg:h-10" />
        </label>
        <label className="mt-1 flex items-center gap-2 text-[11px]" style={{ color: TEXT.secondary }}>
          <span className="w-28 font-mono">经过 {centuries} 世纪</span>
          <input type="range" min={1} max={20} step={1} value={centuries} onChange={(e) => setCenturies(Number(e.target.value))} aria-label="经过的世纪数" className="flex-1 max-lg:h-10" />
        </label>
      </div>
      <div className="max-w-[560px] text-[12px] leading-5" style={{ color: TEXT.secondary }}>
        <div className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="gr-mercury-readout">
          <span>广义相对论进动</span><span className="font-mono" style={{ color: TEXT.primary }}>{m.arcsecPerCentury.toFixed(3)}″ / 世纪</span>
          <span>文献值</span><span className="font-mono" style={{ color: TEXT.primary }}>{m.targetArcsecPerCentury}″ / 世纪（误差 {m.errorPercent.toFixed(4)}%）</span>
          <span>每圈</span><span className="font-mono" style={{ color: TEXT.primary }}>{m.arcsecPerOrbit.toFixed(5)}″（每世纪 {m.orbitsPerCentury.toFixed(2)} 圈）</span>
          <span>{centuries} 世纪实际转角</span><span className="font-mono" style={{ color: TEXT.primary }}>{realArcsec.toFixed(2)}″ = {(realArcsec / 3600).toFixed(5)}°</span>
          <span>画面转角</span><span className="font-mono" style={{ color: TEXT.primary }}>{shownDeg.toFixed(2)}°（× {Math.round(magnify)}）</span>
          <span>轨道（J2000 密切）</span><span className="font-mono" style={{ color: TEXT.primary }}>a = {(m.aM / AU).toFixed(6)} AU，e = {m.e.toFixed(6)}，ϖ = {m.perihelionLongitudeDeg.toFixed(3)}°</span>
        </div>
        <div className="space-y-1 text-[11px]" style={{ color: TEXT.muted }}>
          <p>Δϖ = 6πGM☉ / (a(1 − e²)c²) 每圈（一阶后牛顿；PPN 形式乘以 (2 + 2γ − β)/3）。a、e 取图谱 J2000 初始状态的日心密切根数，与主图谱“相对论”面板显示的是同一个数（grPanelValues.test.ts 校验相等）。</p>
          <p>只画了广义相对论那一部分。实际观测到的近日点进动大得多：岁差（参考系本身转动）和其他行星的摄动（约 530″/世纪）占了绝大部分，扣除之后剩下的约 43″/世纪正是这里的值。</p>
        </div>
      </div>
    </section>
  );
}
