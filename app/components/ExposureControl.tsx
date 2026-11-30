"use client";

import { EV_MAX, EV_MIN, exposureToEv } from "../lib/exposure";

type Patch = { exposureAuto?: boolean; exposureEv100?: number | null; exposureCompensation?: number };

/** A8: one exposure for every scene, in EV100 (model in app/lib/exposure.ts). */
export default function ExposureControl({
  auto,
  ev100,
  compensation,
  onChange,
}: {
  auto: boolean;
  ev100: number | null;
  compensation: number;
  onChange: (next: Patch) => void;
}) {
  // the overview's default exposure (0.96 before tone mapping) expressed in EV100
  const shownEv = ev100 ?? exposureToEv(0.96);
  return (
    <div className="border-b border-white/5 py-2 text-[12px] text-[rgba(215,215,215,0.82)]" data-testid="exposure-control">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span>自动曝光（测光）</span>
        <input
          type="checkbox"
          checked={auto}
          aria-label="自动曝光"
          onChange={(e) => onChange({ exposureAuto: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-white/20 bg-transparent"
        />
      </label>
      {auto ? (
        <>
          <div className="mt-1 flex items-center justify-between gap-3">
            <span>曝光补偿</span>
            <span className="tabular-nums text-slate-300">{compensation > 0 ? "+" : ""}{compensation.toFixed(1)} EV</span>
          </div>
          <input
            type="range" min={-4} max={8} step={0.5} value={compensation} aria-label="曝光补偿 EV"
            onChange={(e) => onChange({ exposureCompensation: Number(e.target.value) })}
            className="mt-1 w-full accent-amber-300"
          />
        </>
      ) : (
        <>
          <div className="mt-1 flex items-center justify-between gap-3">
            <span>曝光 EV100{ev100 === null ? "（场景默认）" : ""}</span>
            <span className="tabular-nums text-slate-300">{shownEv.toFixed(1)}</span>
          </div>
          <input
            type="range" min={EV_MIN} max={EV_MAX} step={0.1} value={shownEv} aria-label="曝光 EV100"
            onChange={(e) => onChange({ exposureEv100: Number(e.target.value) })}
            className="mt-1 w-full accent-amber-300"
          />
          {ev100 !== null ? (
            <button type="button" className="mt-1 text-[11px] text-sky-300 underline" onClick={() => onChange({ exposureEv100: null })}>
              恢复场景默认
            </button>
          ) : null}
        </>
      )}
      <div className="mt-1 text-[11px] leading-snug text-slate-400">
        EV100 越大画面越暗；约 15 相当于日光下的“晴天 16 法则”，此时星空按物理亮度应为全黑；约 −6 至 −10 才能看到银河。自动曝光按受光天体、太阳等亮于 0.05 场景单位的像素的对数平均亮度测光（K = 12.5）；画面里几乎没有这类像素时改按星空本身测光。
      </div>
    </div>
  );
}
