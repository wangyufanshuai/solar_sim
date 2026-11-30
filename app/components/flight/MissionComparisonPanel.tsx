import { useEffect, useState } from "react";
import {
  loadMissionReferenceComparisons, type CoastGravity, type MissionReferenceComparison, type PositionResidualKind, type PositionResidualSeries,
} from "../../lib/flight/missionReferenceComparison";

const forceNames: Record<CoastGravity, string> = { "point-mass": "点质量", j2: "J2", "8x8": "8×8" };
const labels: Record<PositionResidualKind, string> = {
  independent: "模型对独立传播",
  gmat: "模型对 GMAT R2026a",
  archive: "模型对档案",
  "gmat-archive": "GMAT 对档案",
  "point-mass": "点质量对档案",
  j2: "J2 对档案",
  "8x8": "8×8 对档案",
};
const colors: Record<PositionResidualKind, string> = {
  independent: "#7dd3fc", gmat: "#a5b4fc", archive: "#f0b871", "gmat-archive": "#c3c2b7",
  "point-mass": "#f0b871", j2: "#f0b871", "8x8": "#f0b871",
};
const left = 61, top = 13, width = 487, height = 116;
const format = (value: number) => Number(value.toPrecision(7)).toString();

function ResidualPlot({ title, startS, endS, series }: {
  title: string; startS: number; endS: number; series: readonly PositionResidualSeries[];
}) {
  const upperM = Math.max(1e-12, ...series.map(({ maxM }) => maxM));
  const duration = endS - startS;
  const secondsPerUnit = duration >= 172_800 ? 86_400 : 3_600;
  const unit = secondsPerUnit === 86_400 ? "天" : "h";
  const y = (value: number) => top + (1 - value / upperM) * height;
  return (
    <figure className="space-y-1" data-testid="mission-error-figure">
      <figcaption>{title}</figcaption>
      <svg className="block h-auto w-full max-w-[560px]" viewBox="0 0 560 163" role="img" aria-label={title}
        data-testid="mission-error-chart" data-start-s={startS} data-end-s={endS} data-max-m={upperM}>
        {[0, 0.5, 1].map(fraction => (
          <g key={fraction} fill="#c3c2b7" fontSize={9}>
            <line x1={left} x2={left + width} y1={y(upperM * fraction)} y2={y(upperM * fraction)} stroke="#fff" strokeOpacity={0.14} />
            <text textAnchor="end" x={left - 5} y={y(upperM * fraction) + 3}>{format(upperM * fraction)}</text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map(fraction => (
          <text key={fraction} x={left + fraction * width} y={147} textAnchor="middle" fontSize={9} fill="#c3c2b7">
            {Number((duration * fraction / secondsPerUnit).toPrecision(3))} {unit}
          </text>
        ))}
        {series.flatMap(({ kind, segments }) => segments.map(({ id, points }) => {
          const commands: string[] = [];
          let continuous = false;
          for (const [timeS, value] of points) {
            if (value === null) { continuous = false; continue; }
            const x = left + (timeS - startS) / duration * width;
            commands.push((continuous ? "L" : "M") + x.toFixed(3) + "," + y(value).toFixed(3));
            continuous = true;
          }
          return commands.length ? <path key={kind + "/" + id} data-residual={kind} data-segment={id} d={commands.join("")}
            fill="none" stroke={colors[kind]} strokeDasharray={kind === "gmat-archive" ? "4 3" : undefined} strokeWidth={1.4} /> : null;
        }))}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        {series.map(({ kind }) => <li key={kind} style={{ color: colors[kind] }}>{labels[kind]}</li>)}
      </ul>
    </figure>
  );
}

const caseNames: Record<MissionReferenceComparison["id"], string> = {
  preset: "工作台预设", "artemis-coast": "Artemis I 24 小时滑行", "earth-mars-optimum": "连续窗口最低 Δv",
};

export function MissionComparisonPanel({ missionId, scriptSha256, ephemerisSha256 }: {
  missionId: string; scriptSha256: string; ephemerisSha256: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<readonly MissionReferenceComparison[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<MissionReferenceComparison["id"]>("preset");
  const [gravity, setGravity] = useState<CoastGravity>("point-mass");
  useEffect(() => {
    if (!open || data) return;
    let active = true;
    setFailed(false);
    void loadMissionReferenceComparisons({ id: missionId, scriptSha256 }, ephemerisSha256)
      .then((result) => { if (active) setData(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [open, data, missionId, scriptSha256, ephemerisSha256]);

  const comparison = data?.find(item => item.id === selected);
  const coast = comparison?.id === "artemis-coast";
  const series = comparison?.series.filter(({ kind }) => !coast || kind === gravity || kind === "gmat-archive" ||
    (kind === "gmat" && gravity === "point-mass")) ?? [];
  const segments = series[0]?.segments;
  const startS = segments?.[0]?.points[0]?.[0] ?? 0;
  const endS = segments?.at(-1)?.points.at(-1)?.[0] ?? startS;
  const independent = series.filter(({ kind }) => kind === "independent" || kind === "gmat");
  const historical = series.filter((row) => !independent.includes(row));
  const design = comparison?.design;

  return (
    <details data-testid="mission-error-comparison" className="rounded border border-white/10 p-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-[13px]">轨迹误差曲线</summary>
      {open && !data ? <p role="status">{failed ? "参考曲线读取失败。" : "正在读取参考曲线…"}</p> : null}
      {open && data?.length === 0 ? <p role="status">当前脚本和星历没有对应的曲线存档。</p> : null}
      {open && comparison && endS > startS ? (
        <div className="mt-2 space-y-3">
          {data && data.length > 1 ? <label className="flex items-center gap-2">
            对照场景
            <select className="rounded border border-white/20 bg-black p-1" value={selected}
              onChange={(e) => setSelected(e.target.value as MissionReferenceComparison["id"])}>
              {data.map(({ id }) => <option key={id} value={id}>{caseNames[id]}</option>)}
            </select>
          </label> : null}
          {coast ? <label className="flex items-center gap-2">
            受力模型
            <select className="rounded border border-white/20 bg-black p-1" value={gravity} onChange={(e) => setGravity(e.target.value as CoastGravity)}>
              {Object.entries(forceNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <span className="text-slate-400">GMAT 采用点质量配置</span>
          </label> : null}
          {design ? <p data-testid="mission-optimum">
            航时 {design.flightDays.toFixed(3)} 天 · 总 Δv {design.deltaVKmPerSec.toFixed(6)} km/s · 剩余推进剂 {design.propellantKg.toFixed(2)} kg
          </p> : null}
          <table className="w-full text-left tabular-nums">
            <thead><tr><th scope="col">对照</th><th scope="col" className="text-right">最大位置差（m）</th></tr></thead>
            <tbody>
              {series.map(({ kind, maxM }) => <tr key={kind} className="border-t border-white/10">
                <td className="py-1">{labels[kind]}</td><td className="py-1 text-right" data-residual-max={kind} data-metres={maxM}>{format(maxM)}</td>
              </tr>)}
            </tbody>
          </table>
          {comparison.hours ? <table className="w-full text-left tabular-nums">
            <thead><tr><th scope="col">滑行时长</th><th scope="col" className="text-right">模型对档案（m）</th></tr></thead>
            <tbody>{comparison.hours.map(hour => {
              const point = series.find(({ kind }) => kind === gravity)?.segments[0]?.points.find(([epoch]) => epoch === startS + hour * 3600);
              return point?.[1] != null ? <tr key={hour} className="border-t border-white/10">
                <td>{hour} h</td><td className="text-right" data-hour={hour} data-metres={point[1]}>{format(point[1])}</td>
              </tr> : null;
            })}</tbody>
          </table> : null}
          {independent.length ? <ResidualPlot title="同配置位置差（m）" startS={startS} endS={endS} series={independent} /> : null}
          {historical.length ? <ResidualPlot title={missionId === "mars2020-tcm3" ? "与 OD138 档案的位置差（m）" : "与 Horizons 档案的位置差（m）"}
            startS={startS} endS={endS} series={historical} /> : null}
          {missionId === "mars2020-tcm3" ? <p className="text-slate-400">OD138 只覆盖曲线有值的时段。档案差值包含后续机动。</p> : null}
          {missionId === "artemis-opf" && !coast ? <p className="text-slate-400">Horizons 节点间按位置和速度做三次 Hermite 插值。</p> : null}
        </div>
      ) : null}
    </details>
  );
}
