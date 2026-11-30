"use client";

/** A10: observer speed along the view direction; exact aberration + Doppler of the rendered scene. */
export default function RelativisticCameraControl({
  beta,
  doppler,
  onChange,
}: {
  beta: number;
  doppler: boolean;
  onChange: (next: { relativisticCameraBeta?: number; relativisticCameraDoppler?: boolean }) => void;
}) {
  const gamma = 1 / Math.sqrt(1 - beta * beta);
  const dFwd = Math.sqrt((1 + beta) / (1 - beta));
  return (
    <div className="border-b border-white/5 py-2 text-[12px] text-[rgba(215,215,215,0.82)]" data-testid="relativistic-camera-control">
      <div className="flex items-center justify-between gap-3">
        <span>相对论相机 β = v/c</span>
        <span className="tabular-nums text-slate-300">{beta.toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={0}
        max={0.99}
        step={0.01}
        value={beta}
        aria-label="相对论相机速度 β"
        onChange={(e) => onChange({ relativisticCameraBeta: Number(e.target.value) })}
        className="mt-1 w-full accent-amber-300"
      />
      {beta > 0 ? (
        <div className="mt-1 space-y-1 text-[11px] leading-snug text-slate-400">
          <div className="tabular-nums">γ = {gamma.toFixed(3)} · 正前方 D = {dFwd.toFixed(2)} · 正后方 D = {(1 / dFwd).toFixed(2)}</div>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>多普勒颜色与亮度</span>
            <input
              type="checkbox"
              checked={doppler}
              onChange={(e) => onChange({ relativisticCameraDoppler: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-white/20 bg-transparent"
            />
          </label>
          <div>
            沿视线方向以 β 运动的观察者：光行差与多普勒为狭义相对论精确公式；颜色按像素拟合色温，黑体分量移到 D·T（对黑体精确；偏离黑体的部分只改亮度，为近似）。未计入光行时间；文字标签不随光行差移动；分辨率受立方体贴图限制。
          </div>
        </div>
      ) : null}
    </div>
  );
}
