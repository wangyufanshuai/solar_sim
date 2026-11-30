"use client";

/**
 * 230 GHz theory images of Sgr A* and M87* (roadmap A12).
 *
 * Pipeline: the Kerr v4 GPU tracer (kerrShaderV4.ts, emission "thin230") integrates null
 * geodesics from a static camera at 10⁴ M and accumulates I = Σ g³ r^-p over every equatorial
 * crossing (optically thin thin-disk model, kerrThinDisk.ts). The float intensity is read back,
 * optionally blurred on the CPU with a 20 µas FWHM Gaussian (EHT nominal resolution), normalised
 * to its peak and mapped with an afmhot ramp. This is a false-colour theory image, not EHT data.
 *
 * The quoted ring diameters come from the float64 reference measurement
 * (scripts/a12/ring-diameter.mts → ring-diameter-results.json), not from this GPU image.
 */
import { useEffect, useRef, useState } from "react";
import { orbitCamera } from "../lib/kerr-v4/kerrCameraV4";
import { KERR_V4_SCIENCE, prepareKerrUniformsV4, type KerrRenderSettingsV4 } from "../lib/kerr-v4/kerrShaderV4";
import { KerrWebGLRendererV4 } from "../lib/kerr-v4/kerrWebGLRendererV4";
import { gaussianBlur } from "../lib/kerr-v4/kerrThinDisk";
import results from "../../scripts/a12/ring-diameter-results.json";

export type EhtSourceId = "sgra" | "m87";

type SourceInfo = {
  name: string;
  massText: string;
  distanceText: string;
  thetaG: number;
  eht: [number, number];
  ehtRef: string;
  inclinations: number[];
  /** sky position angle (deg, N through E) of the image "up" axis; null = unconstrained */
  upPaDeg: number | null;
  /** render the far side of the equator (spin pointing away from us) */
  retrograde: boolean;
};

const SOURCES: Record<EhtSourceId, SourceInfo> = {
  sgra: {
    name: "Sgr A*",
    massText: "4.297 × 10⁶ M☉ (GRAVITY 2022)",
    distanceText: "8.277 kpc",
    thetaG: results.summary[0].thetaGUas,
    eht: [51.8, 2.3],
    ehtRef: "EHT 2022",
    inclinations: [10, 30, 50],
    upPaDeg: null,
    retrograde: false,
  },
  m87: {
    name: "M87*",
    massText: "6.2 × 10⁹ M☉ (Gebhardt 2011, scaled to 16.8 Mpc)",
    distanceText: "16.8 Mpc",
    thetaG: results.summary[1].thetaGUas,
    eht: [42, 3],
    ehtRef: "EHT 2019",
    inclinations: [17],
    // the approaching jet (PA ≈ 288°, Walker et al. 2018) runs along −up for a far-side camera
    upPaDeg: 108,
    retrograde: true,
  },
};

const SPINS = [0, 0.5, 0.94];
const PROFILES = [2, 3, 4];
const N = 256;
const HALF_FOV = 12; // θ_g
const D_CAM = 1e4;
const BEAM_UAS = 20;

function afmhot(t: number): [number, number, number] {
  const c = (v: number) => Math.max(0, Math.min(1, v));
  return [c(2 * t), c(2 * t - 0.5), c(2 * t - 1)];
}


export default function BlackHoleEhtView({ source, onClose }: Readonly<{ source: EhtSourceId; onClose: () => void }>) {
  const info = SOURCES[source];
  const [spin, setSpin] = useState(source === "m87" ? 0 : 0.5);
  const [p, setP] = useState(3);
  const [inc, setInc] = useState(info.inclinations[Math.min(1, info.inclinations.length - 1)]);
  const [blur, setBlur] = useState(true);
  const [raw, setRaw] = useState<Float64Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    setInc(SOURCES[source].inclinations[Math.min(1, SOURCES[source].inclinations.length - 1)]);
  }, [source]);

  // GPU trace → float intensity
  useEffect(() => {
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      try {
        const gl = document.createElement("canvas").getContext("webgl2");
        if (!gl) throw new Error("WebGL2 unavailable");
        const renderer = new KerrWebGLRendererV4(gl);
        const incRad = ((info.retrograde ? 180 - inc : inc) * Math.PI) / 180;
        const cam = orbitCamera(spin, D_CAM, incRad, 0, 2 * Math.atan(HALF_FOV / D_CAM), 1);
        const settings: KerrRenderSettingsV4 = { ...KERR_V4_SCIENCE, rOut: 50, stepScale: 0.02, maxSteps: 3000, emission: "thin230", thinProfileP: p };
        const px = renderer.diagnostics(prepareKerrUniformsV4(cam, settings), settings, N, N);
        const I = new Float64Array(N * N);
        for (let k = 0; k < N * N; k++) I[k] = px[4 * k + 1];
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        if (!cancelled) { setRaw(I); setError(null); }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    });
    return () => { cancelled = true; cancelAnimationFrame(id); };
  }, [spin, p, inc, info.retrograde]);

  // blur, colour map, sky rotation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!raw || !canvas) return;
    const pxUas = ((2 * HALF_FOV) / N) * info.thetaG;
    const img = blur ? gaussianBlur(raw, N, N, BEAM_UAS / pxUas / 2.3548) : raw;
    // normalise to the peak; unblurred: the 99.7th percentile so the thin photon ring does not set the scale
    const sorted = Float64Array.from(img).sort();
    const peak = sorted[Math.floor((blur ? 1 : 0.997) * (sorted.length - 1))] || 1;
    const off = document.createElement("canvas");
    off.width = N; off.height = N;
    const octx = off.getContext("2d")!;
    const data = octx.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const [r, g, b] = afmhot(img[j * N + i] / peak);
      const o = 4 * ((N - 1 - j) * N + i); // trace rows are bottom-first
      // afmhot is a display-referred colour map: values are written as is (no extra sRGB encoding)
      data.data[o] = Math.round(255 * r); data.data[o + 1] = Math.round(255 * g); data.data[o + 2] = Math.round(255 * b); data.data[o + 3] = 255;
    }
    octx.putImageData(data, 0, 0);
    const S = canvas.width;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, S, S);
    ctx.save();
    // circular field of view (radius 12 θ_g), so the sky rotation does not expose the square edge
    ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2, 0, 2 * Math.PI); ctx.clip();
    ctx.translate(S / 2, S / 2);
    // north up, east left: PA increases counter-clockwise on screen
    ctx.rotate((-(info.upPaDeg ?? 0) * Math.PI) / 180);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, -S / 2, -S / 2, S, S);
    ctx.restore();
    // EHT ring diameter ± 1σ
    const uasToPx = S / (2 * HALF_FOV * info.thetaG);
    const [d, sd] = info.eht;
    ctx.strokeStyle = "rgba(120,220,255,0.18)";
    ctx.lineWidth = sd * uasToPx;
    ctx.beginPath(); ctx.arc(S / 2, S / 2, (d / 2) * uasToPx, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(160,230,255,0.75)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(S / 2, S / 2, (d / 2) * uasToPx, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
    // 20 µas scale bar (= EHT beam FWHM)
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillRect(16, S - 22, BEAM_UAS * uasToPx, 2);
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`${BEAM_UAS} µas`, 16, S - 28);
  }, [raw, blur, info]);

  const row = results.rows.find((r) => r.source === source && r.spin === spin && r.p === p && r.inclinationDeg === inc);
  const chip = (active: boolean) => `min-h-7 border px-2 font-mono text-[9px] ${active ? "border-[#d9c18e]/40 text-[#f1ddb6]" : "border-white/10 text-white/45 hover:text-white/75"}`;

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/70" data-black-hole-eht-view={source} onClick={onClose}>
      <div className="flex max-h-[92vh] w-[min(760px,94vw)] flex-col gap-3 overflow-y-auto border border-white/12 bg-[#050608]/95 p-4 text-white/80 md:flex-row" onClick={(e) => e.stopPropagation()}>
        <div className="shrink-0">
          <canvas ref={canvasRef} width={420} height={420} className="block h-[min(420px,80vw)] w-[min(420px,80vw)] bg-black" data-black-hole-eht-canvas />
          <p className="mt-2 max-w-[420px] text-[10px] leading-snug text-amber-200/80">
            理论模型：RIAF 薄盘近似（光学薄赤道层，开普勒 + ISCO 内 Cunningham 下落，I = Σ g³ r⁻ᵖ），非 EHT 图像；230 GHz 伪彩色，按峰值线性归一化。
          </p>
        </div>
        <div className="min-w-0 flex-1 space-y-3 text-[11px]">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[13px] uppercase tracking-[.14em] text-[#f1ddb6]">{info.name} · 230 GHz</div>
              <div className="mt-1 font-mono text-[9px] text-white/40">Kerr v4 GPU tracer · {N}² · D_cam = 10⁴ M</div>
            </div>
            <button type="button" onClick={onClose} className="border border-white/12 px-2 text-white/55 hover:text-white">×</button>
          </div>
          <dl className="space-y-1 font-mono text-[10px]">
            <div className="flex justify-between gap-3"><dt className="text-white/40">质量</dt><dd className="text-right">{info.massText}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-white/40">距离</dt><dd>{info.distanceText}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-white/40">θ_g = GM/c²D</dt><dd>{info.thetaG.toFixed(3)} µas</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-white/40">{info.ehtRef} 环直径</dt><dd className="text-cyan-100/80">{info.eht[0]} ± {info.eht[1]} µas（虚线 ±1σ）</dd></div>
          </dl>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1"><span className="w-12 text-white/40">自旋 a</span>{SPINS.map((s) => <button key={s} type="button" className={chip(spin === s)} onClick={() => setSpin(s)}>{s}</button>)}</div>
            <div className="flex flex-wrap items-center gap-1"><span className="w-12 text-white/40">J ∝ r⁻ᵖ</span>{PROFILES.map((q) => <button key={q} type="button" className={chip(p === q)} onClick={() => setP(q)}>p={q}</button>)}</div>
            <div className="flex flex-wrap items-center gap-1"><span className="w-12 text-white/40">倾角</span>{info.inclinations.map((q) => <button key={q} type="button" className={chip(inc === q)} onClick={() => setInc(q)}>{q}°</button>)}</div>
            <div className="flex flex-wrap items-center gap-1"><span className="w-12 text-white/40">分辨率</span>
              <button type="button" className={chip(blur)} onClick={() => setBlur(true)}>20 µas 模糊</button>
              <button type="button" className={chip(!blur)} onClick={() => setBlur(false)}>未模糊</button>
            </div>
          </div>
          {row ? (
            <div className="border-t border-white/8 pt-2 font-mono text-[10px]" data-black-hole-eht-measurement>
              <div className="text-white/40">float64 参考测量（REx 式拟合，本模型）</div>
              <div className="mt-1">未模糊：{row.diameterThetaG} θ_g = {row.diameterUas} µas</div>
              <div>20 µas 模糊：{row.ring ? `${row.blurredDiameterUas} µas，f_C = ${row.fc}` : `无中心凹陷（f_C = ${row.fc}），不构成环`}</div>
              <div className={row.withinEht ? "text-emerald-200/85" : "text-amber-200/80"}>
                {row.withinEht ? `与 ${info.ehtRef} 一致（|Δ| ≤ ${row.sigmaUas} µas，含 θ_g 误差）` : `超出 ${info.ehtRef} 1σ（${row.sigmaUas} µas）`}
              </div>
            </div>
          ) : null}
          <p className="text-[9px] leading-snug text-white/38">
            环直径对 r⁻ᵖ 剖面敏感约 ±15%：此模型族与 EHT 相容，但不是预测。{info.upPaDeg === null ? "Sgr A* 的天空取向未受约束：图像上方 = 投影自旋轴。" : "图像北上东左；倾角 17° 以远侧（163°）渲染，喷流 PA 288°。"}
          </p>
          {error ? <p className="text-[10px] text-red-300/80">GPU 渲染失败：{error}</p> : null}
        </div>
      </div>
    </div>
  );
}
