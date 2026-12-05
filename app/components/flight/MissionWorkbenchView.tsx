"use client";
/**
 * Roadmap F10-v3: /flight/mission — the mission workbench.
 *
 * Load one of Codex's four F10-a mission scripts (missionPresets.ts), edit it (masses, coast and burn
 * durations, thrust, Isp, impulse, third bodies, radiation pressure, segments, or the raw JSON), and
 * recompute it in app/workers/missionSimulation.worker.ts. The Worker runs the same runMissionScript
 * as Node; the page assembles its Float64 chunks and hashes them (SHA-256 over the little-endian rows),
 * so an unedited preset is checked bit for bit against the Node digest in data/f10-mission-reference.json
 * (scripts/flight/f10-mission-assets.mts), which also carries Codex's comparisons against each reference.
 *
 * Results: an orthographic 3D view per integration centre (ICRF → J2000 ecliptic, drag to turn), the
 * event table, altitude / mass / cumulative-Δv curves on a shared time axis, and CCSDS OEM export
 * with provenance from the Worker. Targeting directives are accepted in the JSON editor.
 *
 * Dev hook: window.__missionDebug (loadPreset, setScript, run, cancel, script, result, status).
 */
import Link from "next/link";
import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { de440Manifest, loadDe440Asset, sha256Hex } from "../../lib/astro/de440Asset";
import { matchingMissionExportEvidence, summarizeMissionTargeting, type MissionExportEvidence, type MissionTargetingSummary } from "../../lib/flight/missionDiagnostics";
import type { MissionProgram } from "../../lib/flight/missionProgram";
import { loadMissionPreset, missionPresetIds, type MissionPresetId } from "../../lib/flight/missionPresets";
import { missionEphemerisBodyIds, validateMissionScript, type MissionScript, type MissionSegment } from "../../lib/flight/missionScript";
import type { MissionSimulationWorkerRequest, MissionSimulationWorkerResponse } from "../../workers/missionSimulation.worker";
import { EPHEMERIS_URL } from "./flightEphemeris";
import { MissionComparisonPanel } from "./MissionComparisonPanel";
import {
  BODY_LABEL, EVENT_LABEL, STRIDE, THIRD_BODY_RADIUS_KM, appendCoast, assembleThirdBodies, circularThirdBodyIds, appendImpulse, concatLegValues, formatElapsed, legAt, legCentralRadiusM,
  missionSeries, originGroups, originId, radiationPressureActive, radiationPressureAvailable, removeSegment,
  rowAtOrBefore, rowCount, rowPos, rowThrust, rowTime, sceneRuns, segmentSpans, setBurnDuration, setBurnThrust, setImpulse, setIsp, setMasses,
  setRadiationPressure, setSegmentDuration, setThirdBody, tdbLabel, thirdBodyActive, thirdBodyIds, thirdBodyPos, timeAxis, viewProjector,
  type SeriesPoint, type ThirdBodyChunk, type ViewSphere, type WorkbenchLeg, type WorkbenchRun,
} from "./missionWorkbench";
import reference from "./data/f10-mission-reference.json";

const SURFACE = "#1a1a19";
const TEXT = { primary: "#f0efec", secondary: "#c3c2b7", muted: "#8f8e86" };
const CRAFT = "#d95926";
const BODY_COLOR: Record<string, string> = { earth: "#3987e5", "mars-barycenter": "#199e70", sun: "#e8c46a", moon: TEXT.muted };
const GRID = "rgba(240,239,236,0.10)";

const PRESET_LABEL: Record<MissionPresetId, string> = {
  "apollo-free-return": "阿波罗式自由返回",
  "artemis-opf": "Artemis I 外向动力飞掠",
  "earth-mars-2028": "2028 地火（假想）",
  "mars2020-tcm3": "毅力号 TCM-3",
};
const KIND_LABEL: Record<MissionSegment["kind"], string> = { propagate: "滑行", "finite-burn": "有限推力", "impulsive-burn": "脉冲" };

type Reference = {
  presets: Record<string, {
    revision: number; scriptSha256: string; valuesSha256: string; samples: number;
    comparisons: { label: string; value: number; unit: string; reference: string }[];
  }>;
};
const REF = reference as unknown as Reference;

// ---------------------------------------------------------------- Worker client

type Done = Extract<MissionSimulationWorkerResponse, { type: "done" }>;
type TargetingFailed = Extract<MissionSimulationWorkerResponse, { type: "targeting-failed" }>;
type JobResult = { run: WorkbenchRun; program: Done["program"]; oem: Done["oem"] } | TargetingFailed | "cancelled";
type Job = { readonly id: number; readonly promise: Promise<JobResult> };

class MissionWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly handlers = new Map<number, (r: MissionSimulationWorkerResponse) => void>();
  private ephemeris: Promise<string> | null = null;

  constructor() {
    this.worker = new Worker(new URL("../../workers/missionSimulation.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<MissionSimulationWorkerResponse>) => this.handlers.get(e.data.requestId)?.(e.data);
  }

  private post(request: MissionSimulationWorkerRequest, transfer: Transferable[] = []) { this.worker.postMessage(request, transfer); }

  /** Fetch and SHA-check DE440s once, then hand the bytes to the Worker (transferred, not copied). */
  loadEphemeris(): Promise<string> {
    const manifest = de440Manifest(EPHEMERIS_URL);
    this.ephemeris ??= loadDe440Asset(manifest).then((bytes) => new Promise<string>((resolve, reject) => {
      const requestId = this.nextId++;
      this.handlers.set(requestId, (r) => {
        this.handlers.delete(requestId);
        if (r.type === "loaded") resolve(manifest.sha256); else reject(new Error(r.type === "error" ? r.message : r.type));
      });
      this.post({ type: "load", requestId, bytes, revision: manifest.revision }, [bytes]);
    })).catch((e) => { this.ephemeris = null; throw e; });
    return this.ephemeris;
  }

  run(script: MissionScript, program: MissionProgram | null, onProgress: (finished: number, total: number) => void): Job {
    const id = this.nextId++;
    const chunks = new Map<string, { offset: number; values: Float64Array; tracks?: ThirdBodyChunk["tracks"] }[]>();
    const promise = new Promise<JobResult>((resolve, reject) => {
      this.handlers.set(id, (r) => {
        if (r.type === "progress") onProgress(r.finishedSegments, r.totalSegments);
        else if (r.type === "chunk") chunks.set(r.segmentId, [...(chunks.get(r.segmentId) ?? []), { offset: r.sampleOffset, values: r.values, tracks: r.thirdBodyPositions }]);
        else {
          this.handlers.delete(id);
          if (r.type === "done") resolve({ run: assemble(r, chunks), program: r.program, oem: r.oem });
          else if (r.type === "targeting-failed") resolve(r);
          else if (r.type === "cancelled") resolve("cancelled");
          else reject(new Error(r.type === "error" ? r.message : r.type));
        }
      });
    });
    const oem = { creationDateUtc: new Date().toISOString() };
    this.post(program ? { type: "run-program", requestId: id, program, oem } : { type: "run", requestId: id, script, oem });
    return { id, promise };
  }

  cancel(id: number) { this.post({ type: "cancel", requestId: id }); }
  dispose() { this.worker.terminate(); }
}

function assemble(done: Done, chunks: Map<string, { offset: number; values: Float64Array; tracks?: ThirdBodyChunk["tracks"] }[]>): WorkbenchRun {
  const legs: WorkbenchLeg[] = done.segments.map((g) => {
    const values = new Float64Array(g.sampleCount * STRIDE);
    for (const c of chunks.get(g.id) ?? []) values.set(c.values, c.offset * STRIDE);
    const thirdBodies = assembleThirdBodies(g.sampleCount, (chunks.get(g.id) ?? []).map((c) => ({ offset: c.offset, rows: c.values.length / STRIDE, tracks: c.tracks })));
    return { id: g.id, kind: g.kind, origin: g.origin, diagnostics: g.diagnostics, propellantUsedKg: g.propellantUsedKg, deltaVMPerSec: g.deltaVMPerSec, values,
      ...(thirdBodies.length ? { thirdBodies } : {}) };
  });
  return {
    id: done.id, revision: done.revision, scriptSha256: done.scriptSha256, ephemerisRevision: done.ephemerisRevision,
    events: done.events, propellant: done.propellant, deltaVMPerSec: done.deltaVMPerSec, legs,
  };
}

// ---------------------------------------------------------------- small controls

const fmt = (v: number, digits = 6) => (Number.isFinite(v) ? Number(v.toPrecision(digits)).toLocaleString("en-US", { maximumFractionDigits: 12 }) : "—");

/** Shows the value to 10 significant digits; only text the user typed is committed (a rounded display never edits the script). */
function NumberField({ value, onCommit, unit, label, testId, hint, width = "w-28" }: {
  value: number; onCommit: (v: number) => void; unit?: string; label: string; testId?: string; hint?: string; width?: string;
}) {
  const shown = String(Number(value.toPrecision(10)));
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const v = Number(text);
    if (text !== shown && Number.isFinite(v)) onCommit(v); else setText(shown);
  };
  return (
    <label className="inline-flex items-center gap-1">
      <span className="sr-only">{label}</span>
      <input type="text" inputMode="decimal" value={text} aria-label={label} data-testid={testId}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
        className={`${width} rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-right tabular-nums text-[12px] outline-none focus:border-cyan-300/70`} style={{ color: TEXT.primary }} />
      {unit ? <span style={{ color: TEXT.muted }}>{unit}</span> : null}
      {hint ? <span className="whitespace-nowrap" style={{ color: TEXT.muted }}>（{hint}）</span> : null}
    </label>
  );
}

const button = "min-h-8 rounded border px-2.5 text-[12px] disabled:opacity-40";
const quiet = `${button} border-white/15 text-slate-300 hover:border-white/30`;
const primary = `${button} border-cyan-300/70 bg-cyan-300/15 text-cyan-100 hover:bg-cyan-300/25`;

// ---------------------------------------------------------------- editor

function SegmentTable({ script, onEdit }: { script: MissionScript; onEdit: (f: (s: MissionScript) => MissionScript) => void }) {
  const spans = segmentSpans(script);
  return (
    <table className="w-full border-collapse text-[12px]" data-testid="mission-segments">
      <thead style={{ color: TEXT.muted }}>
        <tr className="text-left"><th className="py-1 pr-2 font-normal">#</th><th className="pr-2 font-normal">段</th><th className="pr-2 font-normal">类型</th>
          <th className="whitespace-nowrap pr-2 font-normal">开始（任务时）</th><th className="pr-2 font-normal">参数</th><th /></tr>
      </thead>
      <tbody>
        {script.segments.map((g, k) => {
          const span = spans[k]!;
          const duration = span.endS - span.startS;
          return (
            <tr key={g.id} className="border-t border-white/10 align-middle" data-segment={g.id}>
              <td className="py-1 pr-2 tabular-nums" style={{ color: TEXT.muted }}>{k + 1}</td>
              <td className="whitespace-nowrap pr-2 font-mono text-[11px]">{g.id}</td>
              <td className="whitespace-nowrap pr-2" style={{ color: TEXT.secondary }}>{KIND_LABEL[g.kind]}</td>
              <td className="whitespace-nowrap pr-2 tabular-nums" style={{ color: TEXT.secondary }}>{formatElapsed(span.startS - script.epochTdbS)}</td>
              <td className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 pr-2">
                {g.kind === "propagate" ? (
                  <>时长 <NumberField label={`${g.id} 时长`} testId={`dur-${g.id}`} value={duration} unit="s" hint={formatElapsed(duration)} onCommit={(v) => onEdit((s) => setSegmentDuration(s, k, v))} /></>
                ) : null}
                {g.kind === "finite-burn" ? (
                  <>
                    推力 <NumberField label={`${g.id} 推力`} testId={`thrust-${g.id}`} value={Math.hypot(...g.thrustN)} unit="N" onCommit={(v) => onEdit((s) => setBurnThrust(s, k, v))} />
                    比冲 <NumberField label={`${g.id} 比冲`} width="w-20" value={g.ispS} unit="s" onCommit={(v) => onEdit((s) => setIsp(s, k, v))} />
                    点火时长 <NumberField label={`${g.id} 点火时长`} testId={`burn-${g.id}`} value={(g.cutoffS ?? g.endS) - (g.ignitionS ?? (k ? script.segments[k - 1]!.endS : 0))} unit="s"
                      onCommit={(v) => onEdit((s) => setBurnDuration(s, k, v))} />
                    {g.steering ? <span style={{ color: TEXT.muted }}>（{g.steering === "prograde" ? "顺速度" : "逆速度"}指向）</span> : null}
                  </>
                ) : null}
                {g.kind === "impulsive-burn" ? (
                  <>
                    Δv <NumberField label={`${g.id} Δv`} testId={`dv-${g.id}`} value={Math.hypot(...g.deltaVMPerSec)} unit="m/s" onCommit={(v) => onEdit((s) => setImpulse(s, k, v))} />
                    比冲 <NumberField label={`${g.id} 比冲`} width="w-20" value={g.ispS} unit="s" onCommit={(v) => onEdit((s) => setIsp(s, k, v))} />
                  </>
                ) : null}
                {g.kind !== "impulsive-burn" && g.origin ? <span style={{ color: TEXT.muted }}>中心 {BODY_LABEL[originId(g.origin)] ?? originId(g.origin)}</span> : null}
              </td>
              <td className="text-right">
                <button type="button" className="whitespace-nowrap text-[11px] text-slate-400 hover:text-red-300 disabled:opacity-30" disabled={script.segments.length <= 1}
                  onClick={() => onEdit((s) => removeSegment(s, k))} aria-label={`删除 ${g.id}`}>删除</button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const Editor = memo(function Editor({ script, program, preset, onEdit, onReplace }: {
  script: MissionScript; program: MissionProgram | null; preset: MissionScript;
  onEdit: (f: (s: MissionScript) => MissionScript) => void;
  onReplace: (s: MissionScript, program?: MissionProgram) => void;
}) {
  const [coastH, setCoastH] = useState(24);
  const [json, setJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const bodies = thirdBodyIds(preset);
  return (
    <section className="flex flex-col gap-3" data-testid="mission-editor">
      <fieldset disabled={program !== null} className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span style={{ color: TEXT.muted }}>航天器</span>
          <span>干质量 <NumberField label="干质量" testId="dry-mass" value={script.spacecraft.dryMassKg} unit="kg" onCommit={(v) => onEdit((s) => setMasses(s, v, s.initialState.massKg))} /></span>
          <span>初始质量 <NumberField label="初始质量" testId="initial-mass" value={script.initialState.massKg} unit="kg" onCommit={(v) => onEdit((s) => setMasses(s, s.spacecraft.dryMassKg, v))} /></span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="mission-forces">
          <span style={{ color: TEXT.muted }}>力模型</span>
          <span style={{ color: TEXT.secondary }}>中心体点质量（各段中心见下表）</span>
          {bodies.map((id) => (
            <label key={id} className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={thirdBodyActive(script, id)} data-testid={`third-${id}`}
                onChange={(e) => onEdit((s) => setThirdBody(s, preset, id, e.target.checked))} />
              {BODY_LABEL[id] ?? id}引力{preset.forceModel.circularThirdBody?.id === id ? "（圆轨道模型）" : "（DE440s）"}
            </label>
          ))}
          {radiationPressureAvailable(preset) ? (
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={radiationPressureActive(script)} data-testid="srp"
                onChange={(e) => onEdit((s) => setRadiationPressure(s, preset, e.target.checked))} />
              太阳光压（炮弹模型）
            </label>
          ) : null}
        </div>
        <SegmentTable script={script} onEdit={onEdit} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={quiet} onClick={() => onEdit((s) => appendCoast(s, coastH * 3600))}>追加滑行</button>
          <NumberField label="追加滑行时长" width="w-16" value={coastH} unit="h" onCommit={setCoastH} />
          <button type="button" className={quiet} onClick={() => onEdit((s) => appendImpulse(s, [0, 0, 0]))}>追加脉冲（Δv 为 0，方向在 JSON 中编辑）</button>
        </div>
      </fieldset>
      <details className="rounded border border-white/10 p-2" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setJson(JSON.stringify(program ?? script, null, 1)); }}>
        <summary className="cursor-pointer" style={{ color: TEXT.secondary }}>任务脚本 JSON（支持 target-vary-achieve）</summary>
        {program ? <p style={{ color: TEXT.muted }}>打靶程序的初值、控制量和约束在此编辑。</p> : null}
        <textarea value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} data-testid="mission-json"
          className="mt-2 h-64 w-full rounded border border-white/15 bg-black/50 p-2 font-mono text-[11px]" style={{ color: TEXT.primary }} />
        <div className="mt-1 flex items-center gap-3">
          <button type="button" className={quiet} onClick={async () => {
            try {
              const next = JSON.parse(json) as MissionProgram;
              if (next.segments?.some((segment) => segment?.kind === "target-vary-achieve")) {
                const { missionProgramScript } = await import("../../lib/flight/missionProgram");
                onReplace(missionProgramScript(next), next);
              } else {
                const physical = next as MissionScript;
                validateMissionScript(physical);
                onReplace(physical);
              }
              setJsonError(null);
            } catch (e) { setJsonError(e instanceof Error ? e.message : String(e)); }
          }}>应用 JSON</button>
          {jsonError ? <span className="text-red-300">{jsonError}</span> : null}
        </div>
      </details>
    </section>
  );
});

// ---------------------------------------------------------------- 3D view

const SCENE = 420;
function niceLength(target: number) {
  const p = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 5, 10].map((m) => m * p).reverse().find((v) => v <= target) ?? p;
}

type Ghost = { readonly run: WorkbenchRun; readonly script: MissionScript };

/**
 * The frame fits the trajectory (and the previous result's, when shown). The central body is inside
 * the fit when it lies within three half-widths of the trajectory's box; otherwise an edge marker gives
 * its direction and projected distance, so a flyby 400,000 km from Earth is not drawn as a dot.
 * Third bodies (the Worker's DE440 Moon and Mars-barycentre positions, relative to the group's origin) do not
 * enter the fit: their tracks are drawn dotted where they fall in the frame, and each body gets a marker at the
 * craft row under the cursor, or at the group's last row when the cursor is elsewhere. The body is a disc of its
 * mean radius (at least 4 px) under the trajectory; when the whole disc is outside the frame it gets an edge marker
 * with its direction and projected distance instead. Bodies integrated with the
 * circular-orbit model are skipped, because their DE440 position is not the one the trajectory felt.
 * Occlusion: every drawn disc (the central body when it is in the fit, each third body whose disc reaches the frame)
 * is treated as a sphere of its true radius (not the 4 px minimum) at its marker time; craft samples behind a sphere's
 * visible surface are drawn as a faint dashed run (`sceneRuns`). Disc positions are those of the marker row, so the
 * test moves with the cursor. The previous result's path and the third-body tracks are not tested.
 */
const TrajectoryScene = memo(function TrajectoryScene({ run, script, legs, cursorT, ghost, ghostLegs }: {
  run: WorkbenchRun; script: MissionScript; legs: readonly number[]; cursorT: number | null;
  ghost: Ghost | null; ghostLegs: readonly number[];
}) {
  const [view, setView] = useState({ az: -60, el: 35 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const project = useMemo(() => viewProjector(view.az, view.el, script.frame), [view, script.frame]);
  const groupLegs = useMemo(() => legs.map((k) => run.legs[k]!), [run, legs]);
  const radiusKm = legCentralRadiusM(script, legs[0]!) / 1000;
  const circular = useMemo(() => circularThirdBodyIds(script), [script]);
  // projection, fit and path strings change only with the result or the camera, not with the cursor
  const fit = useMemo(() => {
    const projectLeg = (leg: WorkbenchLeg) => Array.from({ length: rowCount(leg) }, (_, i) => project(rowPos(leg, i)));
    const projected = groupLegs.map(projectLeg);
    const ghostProjected = ghost ? ghostLegs.map((k) => projectLeg(ghost.run.legs[k]!)) : [];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const pts of [...projected, ...ghostProjected]) for (const [x, y] of pts) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.max((x1 - x0) / 2, (y1 - y0) / 2, 1e-3);
    const includeBody = Math.hypot(cx, cy) <= 3 * half;
    if (includeBody) {
      x0 = Math.min(x0, -radiusKm); x1 = Math.max(x1, radiusKm); y0 = Math.min(y0, -radiusKm); y1 = Math.max(y1, radiusKm);
      cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; half = Math.max((x1 - x0) / 2, (y1 - y0) / 2);
    }
    const scale = (SCENE / 2 - 24) / half;
    const toPx = ([x, y]: readonly number[]): [number, number] => [SCENE / 2 + (x! - cx) * scale, SCENE / 2 - (y! - cy) * scale];
    const d = (pts: [number, number, number][]) => pts.map((p, i) => { const [a, b] = toPx(p); return `${i ? "L" : "M"}${a.toFixed(2)},${b.toFixed(2)}`; }).join("");
    const visible = ([x, y]: readonly number[]) => Math.abs(x! - cx) <= 1.2 * half && Math.abs(y! - cy) <= 1.2 * half;
    const thirdPaths = groupLegs.flatMap((leg) => (leg.thirdBodies ?? []).filter((tb) => !circular.includes(tb.bodyId)).flatMap((tb) => {
      const pts = Array.from({ length: rowCount(leg) }, (_, i) => project(thirdBodyPos(tb, i)));
      return pts.length > 1 && pts.some(visible) ? [{ leg: leg.id, bodyId: tb.bodyId, d: d(pts) }] : [];
    }));
    return { cx, cy, half, scale, toPx, d, includeBody, projected, ghostPaths: ghostProjected.map(d), thirdPaths };
  }, [groupLegs, ghost, ghostLegs, project, radiusKm, circular]);
  const { scale, toPx } = fit;
  const body = originId(groupLegs[0]!.origin);
  const bar = niceLength(fit.half * 0.8);
  const cursorLeg = cursorT === null ? -1 : legAt(run, cursorT);
  const cursor = cursorLeg >= 0 && legs.includes(cursorLeg) ? toPx(project(rowPos(run.legs[cursorLeg]!, rowAtOrBefore(run.legs[cursorLeg]!, cursorT!)))) : null;
  const events = run.events.flatMap((e) => {
    const k = legAt(run, e.tdb.secondsSinceJ2000);
    if (!legs.includes(k)) return [];
    const leg = run.legs[k]!;
    return [{ e, xy: toPx(project(rowPos(leg, rowAtOrBefore(leg, e.tdb.secondsSinceJ2000)))) }];
  });
  // third-body markers: at the cursor row when the cursor is in this group, otherwise at the group's last row
  const markerLeg = cursor ? cursorLeg : [...legs].reverse().find((k) => rowCount(run.legs[k]!) > 0) ?? -1;
  const thirdMarkers = markerLeg < 0 ? [] : (() => {
    const leg = run.legs[markerLeg]!;
    const row = cursor ? rowAtOrBefore(leg, cursorT!) : rowCount(leg) - 1;
    return (leg.thirdBodies ?? []).filter((tb) => !circular.includes(tb.bodyId)).map((tb) => {
      const [x, y, z] = project(thirdBodyPos(tb, row));
      const [px, py] = toPx([x, y]);
      const r = Math.max(4, (THIRD_BODY_RADIUS_KM[tb.bodyId] ?? 0) * scale);
      // the disc is drawn when any of it reaches the frame: distance from its centre to the frame rectangle <= r
      const inside = Math.hypot(Math.max(0, -px, px - SCENE), Math.max(0, -py, py - SCENE)) <= r;
      const n = Math.hypot(px - SCENE / 2, py - SCENE / 2) || 1;
      return { bodyId: tb.bodyId, leg: leg.id, t: rowTime(leg, row), inside, px, py, r, xyz: [x, y, z] as const, ux: (px - SCENE / 2) / n, uy: (py - SCENE / 2) / n,
        distKm: Math.hypot(x - fit.cx, y - fit.cy) };
    });
  })();
  // occluding spheres: the drawn discs at their true radii; the key keeps the run split from recomputing on every render
  const spheres: ViewSphere[] = [
    ...(fit.includeBody ? [{ c: [0, 0, 0] as const, r: radiusKm }] : []),
    ...thirdMarkers.filter((m) => m.inside && THIRD_BODY_RADIUS_KM[m.bodyId]).map((m) => ({ c: m.xyz, r: THIRD_BODY_RADIUS_KM[m.bodyId]! })),
  ];
  const sphereKey = spheres.map((sp) => `${sp.c.join(",")},${sp.r}`).join(";");
  const paths = useMemo(() => fit.projected.map((pts, j) => {
    const leg = groupLegs[j]!;
    // a finite-burn leg is drawn thick only where its samples carry thrust (a cutoff can come before the leg ends)
    return sceneRuns(pts, (k) => leg.kind === "finite-burn" && rowThrust(leg, k) > 0, spheres).map((r) => ({ ...r, d: fit.d(r.pts as [number, number, number][]) }));
  }), [fit, groupLegs, sphereKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const bodyColor = BODY_COLOR[body] ?? TEXT.muted;
  const [bx, by] = toPx([0, 0]);
  const dist = Math.hypot(fit.cx, fit.cy), ux = -fit.cx / dist, uy = fit.cy / dist; // screen direction to the body
  return (
    <>
    <svg width={SCENE} height={SCENE} viewBox={`0 0 ${SCENE} ${SCENE}`} role="img" data-testid="mission-scene" data-origin={body}
      data-cx={fit.cx} data-cy={fit.cy} data-scale={scale} data-az={view.az} data-el={view.el} data-include-body={fit.includeBody}
      aria-label={`轨迹，以${BODY_LABEL[body] ?? body}为中心，正交投影`} className="touch-none select-none max-lg:h-auto max-lg:max-w-full"
      style={{ background: SURFACE, borderRadius: 4, cursor: "grab" }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
        drag.current = { x: e.clientX, y: e.clientY };
        setView((v) => ({ az: v.az - dx * 0.4, el: Math.max(-90, Math.min(90, v.el + dy * 0.4)) }));
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      {fit.includeBody ? (
        <>
          <circle cx={bx} cy={by} r={Math.max(3, radiusKm * scale)} fill={bodyColor} fillOpacity={0.4} stroke={bodyColor} strokeWidth={1} />
          <text x={bx + Math.max(3, radiusKm * scale) + 4} y={by + 4} fill={TEXT.secondary} fontSize={11}>{BODY_LABEL[body] ?? body}</text>
        </>
      ) : (
        <g data-testid="mission-body-marker">
          <path d={`M${SCENE / 2 + ux * 196},${SCENE / 2 + uy * 196}l${(-ux * 9 - uy * 5).toFixed(2)},${(-uy * 9 + ux * 5).toFixed(2)}l${(uy * 10).toFixed(2)},${(-ux * 10).toFixed(2)}z`} fill={bodyColor} />
          <text x={SCENE / 2 + ux * 170} y={SCENE / 2 + uy * 170 + 4} fill={TEXT.secondary} fontSize={11} textAnchor={ux > 0.3 ? "end" : ux < -0.3 ? "start" : "middle"}>
            {BODY_LABEL[body] ?? body}方向，投影距离 {fmt(dist, 3)} km
          </text>
        </g>
      )}
      {thirdMarkers.filter((m) => m.inside).map((m) => {
        const color = BODY_COLOR[m.bodyId] ?? TEXT.muted;
        // label beside the disc when its centre is in the frame, otherwise at the frame point nearest the centre
        const centred = m.px >= 0 && m.px <= SCENE && m.py >= 0 && m.py <= SCENE;
        const right = m.px + m.r + 4 < SCENE - 70;
        const lx = centred ? (right ? m.px + m.r + 4 : m.px - m.r - 4) : Math.min(SCENE - 40, Math.max(40, m.px));
        const ly = centred ? m.py + 4 : Math.min(SCENE - 30, Math.max(16, m.py));
        return (
          <g key={m.bodyId} data-testid="mission-third-body-marker" data-body={m.bodyId} data-leg={m.leg} data-t={m.t} data-edge="false" data-x={m.px} data-y={m.py}>
            <circle cx={m.px} cy={m.py} r={m.r} fill={color} fillOpacity={0.22} stroke={color} strokeWidth={1} />
            <text x={Math.max(4, lx)} y={ly} fill={TEXT.secondary} fontSize={11} textAnchor={centred ? (right ? "start" : "end") : "middle"}>{BODY_LABEL[m.bodyId] ?? m.bodyId}</text>
          </g>
        );
      })}
      {fit.thirdPaths.map((p) => <path key={`t-${p.leg}-${p.bodyId}`} d={p.d} fill="none" stroke={BODY_COLOR[p.bodyId] ?? TEXT.muted} strokeWidth={1}
        strokeDasharray="1.5 3" strokeLinecap="round" data-testid="mission-third-body-track" data-body={p.bodyId} data-leg={p.leg} />)}
      {fit.ghostPaths.map((d, j) => <path key={`g${j}`} d={d} fill="none" stroke={TEXT.muted} strokeWidth={1.5} strokeDasharray="4 3" data-ghost-leg={j} />)}
      {paths.map((runs, j) => {
        const leg = groupLegs[j]!;
        if (rowCount(leg) < 2) return null;
        // behind a disc: same colour and width, faint and dashed
        return runs.map((r, i) => <path key={`${leg.id}-${i}`} d={r.d} fill="none" stroke={r.burn ? TEXT.primary : CRAFT} strokeWidth={r.burn ? 3 : 1.5}
          strokeLinejoin="round" strokeOpacity={r.hidden ? 0.4 : undefined} strokeDasharray={r.hidden ? "3 3" : undefined}
          data-testid="mission-craft-run" data-leg={leg.id} data-burn={r.burn || undefined} data-hidden={r.hidden} data-row0={r.row0} data-row1={r.row1} />);
      })}
      {events.map(({ e, xy }, i) => <circle key={i} cx={xy[0]} cy={xy[1]} r={3} fill={SURFACE} stroke={TEXT.secondary} strokeWidth={1.5}><title>{EVENT_LABEL[e.kind]} {e.label ?? ""}</title></circle>)}
      {thirdMarkers.filter((m) => !m.inside).map((m) => {
        const color = BODY_COLOR[m.bodyId] ?? TEXT.muted;
        const ex = SCENE / 2 + m.ux * 196, ey = SCENE / 2 + m.uy * 196;
        return (
          <g key={m.bodyId} data-testid="mission-third-body-marker" data-body={m.bodyId} data-leg={m.leg} data-t={m.t} data-edge="true" data-x={ex} data-y={ey}>
            <path d={`M${ex},${ey}l${(-m.ux * 9 - m.uy * 5).toFixed(2)},${(-m.uy * 9 + m.ux * 5).toFixed(2)}l${(m.uy * 10).toFixed(2)},${(-m.ux * 10).toFixed(2)}z`} fill={color} />
            <text x={SCENE / 2 + m.ux * 150} y={SCENE / 2 + m.uy * 150 + 4} fill={TEXT.muted} fontSize={10} textAnchor={m.ux > 0.3 ? "end" : m.ux < -0.3 ? "start" : "middle"}>
              {BODY_LABEL[m.bodyId] ?? m.bodyId}方向，投影距离 {fmt(m.distKm, 3)} km
            </text>
          </g>
        );
      })}
      {cursor ? <circle cx={cursor[0]} cy={cursor[1]} r={5} fill={CRAFT} stroke={SURFACE} strokeWidth={2} data-testid="mission-cursor-dot" /> : null}
      <g transform={`translate(14 ${SCENE - 16})`}>
        <line x1={0} x2={bar * scale} y1={0} y2={0} stroke={TEXT.secondary} strokeWidth={1.5} />
        <text x={0} y={-5} fill={TEXT.muted} fontSize={10}>{fmt(bar, 3)} km</text>
      </g>
      <text x={SCENE - 10} y={SCENE - 12} fill={TEXT.muted} fontSize={10} textAnchor="end">方位 {fmt(((view.az % 360) + 360) % 360, 3)}° · 黄道仰角 {fmt(view.el, 3)}°（拖动旋转）</text>
    </svg>
    {thirdMarkers.length ? (
      <p className="max-w-[420px] text-[11px] leading-5" style={{ color: TEXT.muted }} data-testid="mission-third-body-note">
        点线和圆点：{thirdMarkers.map((m) => BODY_LABEL[m.bodyId] ?? m.bodyId).join("、")}的 DE440 位置（相对本组中心，只作显示，不改变积分），
        {cursor ? "圆点在光标时刻" : "圆点在本组最后一个样本时刻"}。
        {circular.length ? `${circular.map((id) => BODY_LABEL[id] ?? id).join("、")}用圆轨道模型积分，不画 DE440 位置。` : ""}
      </p>
    ) : null}
    </>
  );
});

function SceneLegend({ ghost }: { ghost: boolean }) {
  return (
    <div className="flex items-center gap-4 text-[11px]" style={{ color: TEXT.muted }}>
      <svg width={300} height={10} aria-hidden>
        <line x1={0} x2={14} y1={5} y2={5} stroke={CRAFT} strokeWidth={1.5} /><text x={18} y={9} fill={TEXT.muted} fontSize={11}>滑行</text>
        <line x1={54} x2={68} y1={5} y2={5} stroke={TEXT.primary} strokeWidth={3} /><text x={72} y={9} fill={TEXT.muted} fontSize={11}>有限推力</text>
        <circle cx={132} cy={5} r={3} fill={SURFACE} stroke={TEXT.secondary} strokeWidth={1.5} /><text x={139} y={9} fill={TEXT.muted} fontSize={11}>事件</text>
        {ghost ? <><line x1={176} x2={194} y1={5} y2={5} stroke={TEXT.muted} strokeWidth={1.5} strokeDasharray="4 3" /><text x={198} y={9} fill={TEXT.muted} fontSize={11}>上次结果</text></> : null}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- charts

const CW = 640, CH = 112, ML = 70, MR = 14, MT = 18, MB = 8;
type Axis = ReturnType<typeof timeAxis>;

function lastAtOrBefore(series: readonly SeriesPoint[], t: number) {
  let lo = 0, hi = series.length - 1;
  if (t <= series[0]!.t) return 0;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (series[mid]!.t <= t) lo = mid; else hi = mid - 1; }
  return lo;
}

type Field = "altitudeKm" | "massKg" | "deltaVMPerSec";
function Chart({ title, unit, series, ghost, field, log, axis, edges, cursorT, onCursor, testId }: {
  title: string; unit: string; series: readonly SeriesPoint[]; ghost: readonly SeriesPoint[] | null; field: Field; log?: boolean;
  axis: Axis; edges: readonly { startS: number; id: string }[]; cursorT: number | null; onCursor: (t: number | null) => void; testId: string;
}) {
  const value = (p: SeriesPoint) => p[field];
  const { lo, hi, y, ticks, paths, ghostPaths } = useMemo(() => {
    const tf = (v: number) => (log ? Math.log10(Math.max(v, 1)) : v);
    let lo = Infinity, hi = -Infinity;
    for (const p of [...series, ...(ghost ?? [])]) { const v = tf(p[field]); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (log) { lo = Math.floor(lo); hi = Math.ceil(hi); }
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const pad = log ? 0 : (hi - lo) * 0.06;
    const y = (v: number) => MT + (1 - (tf(v) - (lo - pad)) / (hi - lo + 2 * pad)) * (CH - MT - MB);
    const ticks = log
      ? Array.from({ length: hi - lo + 1 }, (_, i) => 10 ** (lo + i)).filter((_, i, a) => a.length <= 6 || i % Math.ceil(a.length / 6) === 0)
      : [lo, (lo + hi) / 2, hi];
    // one sub-path per leg for altitude (each leg has its own central body); one path for mass and Δv
    const draw = (points: readonly SeriesPoint[]) => {
      const out: string[] = [];
      let d = "", prevLeg = -1;
      for (const p of points) {
        if (log && p.leg !== prevLeg && d) { out.push(d); d = ""; }
        d += `${d ? "L" : "M"}${axis.toX(p.t).toFixed(2)},${y(p[field]).toFixed(2)}`;
        prevLeg = p.leg;
      }
      if (d) out.push(d);
      return out;
    };
    return { lo, hi, y, ticks, paths: draw(series), ghostPaths: ghost ? draw(ghost) : [] };
  }, [series, ghost, field, log, axis]);
  const at = cursorT === null ? null : series[lastAtOrBefore(series, cursorT)]!;
  const cx = at ? axis.toX(cursorT!) : 0;
  return (
    <svg width={CW} height={CH} viewBox={`0 0 ${CW} ${CH}`} data-testid={testId} className="block max-lg:h-auto max-lg:max-w-full"
      onPointerMove={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * CW;
        onCursor(x < ML || x > CW - MR ? null : axis.toT(x));
      }}>
      <text x={0} y={12} fill={TEXT.secondary} fontSize={11}>{title}<tspan fill={TEXT.muted}>（{unit}{log ? "，对数" : ""}）</tspan></text>
      {ticks.map((v) => {
        const ty = log ? MT + (1 - (Math.log10(v) - lo) / (hi - lo)) * (CH - MT - MB) : y(v);
        return (
          <g key={v}>
            <line x1={ML} x2={CW - MR} y1={ty} y2={ty} stroke={GRID} />
            <text x={ML - 6} y={ty + 3.5} fill={TEXT.muted} fontSize={10} textAnchor="end">{log ? fmt(v, 2) : fmt(v, 4)}</text>
          </g>
        );
      })}
      {edges.map((e) => <line key={e.id} x1={axis.toX(e.startS)} x2={axis.toX(e.startS)} y1={MT} y2={CH - MB} stroke={GRID} strokeDasharray="2 3" />)}
      {ghostPaths.map((p, i) => <path key={`g${i}`} d={p} fill="none" stroke={TEXT.muted} strokeWidth={1.5} strokeDasharray="4 3" />)}
      {paths.map((p, i) => <path key={i} d={p} fill="none" stroke={CRAFT} strokeWidth={2} strokeLinejoin="round" />)}
      {at ? (
        <g pointerEvents="none">
          <line x1={cx} x2={cx} y1={MT} y2={CH - MB} stroke={TEXT.secondary} strokeWidth={1} />
          <circle cx={cx} cy={y(value(at))} r={4} fill={CRAFT} stroke={SURFACE} strokeWidth={2} />
          <text x={cx > CW - 170 ? cx - 8 : cx + 8} y={MT + 12} fill={TEXT.primary} fontSize={11} textAnchor={cx > CW - 170 ? "end" : "start"}>{fmt(value(at), 7)} {unit}</text>
        </g>
      ) : null}
    </svg>
  );
}

const Charts = memo(function Charts({ script, run, ghost, cursorT, onCursor }: {
  script: MissionScript; run: WorkbenchRun; ghost: Ghost | null; cursorT: number | null; onCursor: (t: number | null) => void;
}) {
  const [mode, setMode] = useState<"segment" | "linear">("segment");
  const series = useMemo(() => missionSeries(script, run), [script, run]);
  const ghostSeries = useMemo(() => (ghost ? missionSeries(ghost.script, ghost.run) : null), [ghost]);
  const spans = useMemo(() => segmentSpans(script), [script]);
  const axis = useMemo(() => timeAxis(spans, mode, ML, CW - MR), [spans, mode]);
  const edges = useMemo(() => spans.filter((s, k) => k > 0 && s.endS > s.startS), [spans]);
  if (!series.length) return null;
  return (
    <section className="flex flex-col gap-1" data-testid="mission-charts" onPointerLeave={() => onCursor(null)}>
      <div className="flex items-center gap-3">
        <span style={{ color: TEXT.muted }}>时间轴</span>
        {(["segment", "linear"] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
            className={`rounded border px-2 py-0.5 text-[11px] ${mode === m ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300"}`}>
            {m === "segment" ? "按段等宽" : "按时间线性"}
          </button>
        ))}
        <span className="tabular-nums" style={{ color: TEXT.secondary }} data-testid="mission-cursor-time">
          {ghost ? <span className="mr-3"><svg width={18} height={8} className="mr-1 inline"><line x1={0} x2={18} y1={4} y2={4} stroke={TEXT.muted} strokeWidth={1.5} strokeDasharray="4 3" /></svg>上次结果</span> : null}
          {cursorT === null ? "悬停曲线查看数值" : `${tdbLabel(cursorT)} TDB · T+${formatElapsed(cursorT - script.epochTdbS)}`}
        </span>
      </div>
      <Chart title="高度（距该段中心天体表面）" unit="km" log series={series} ghost={ghostSeries} field="altitudeKm" axis={axis} edges={edges} cursorT={cursorT} onCursor={onCursor} testId="chart-altitude" />
      <Chart title="质量" unit="kg" series={series} ghost={ghostSeries} field="massKg" axis={axis} edges={edges} cursorT={cursorT} onCursor={onCursor} testId="chart-mass" />
      <Chart title="累计理想 Δv" unit="m/s" series={series} ghost={ghostSeries} field="deltaVMPerSec" axis={axis} edges={edges} cursorT={cursorT} onCursor={onCursor} testId="chart-dv" />
      <svg width={CW} height={20} viewBox={`0 0 ${CW} 20`} className="block max-lg:h-auto max-lg:max-w-full">
        {spans.filter((s) => s.endS > s.startS).map((s) => {
          const xa = axis.toX(s.startS), xb = axis.toX(s.endS);
          return <text key={s.id} x={(xa + xb) / 2} y={13} fill={TEXT.muted} fontSize={10} textAnchor="middle">{xb - xa > 60 ? s.id : ""}</text>;
        })}
      </svg>
    </section>
  );
});

// ---------------------------------------------------------------- page

type Status = "idle" | "ephemeris" | "running" | "done" | "targeting-failed" | "cancelled" | "error";
type Result = {
  run: WorkbenchRun; script: MissionScript; source: MissionProgram;
  valuesSha256: string; workerMs: number; previous: Ghost | null;
  ephemerisSha256: string | null;
  targeting: readonly MissionTargetingSummary[]; oem: Done["oem"]; evidence: MissionExportEvidence | null;
};
const targetStatus = { feasible: "已达到目标", "constraint-violation": "未满足目标约束", unresolved: "未求得可用解" } as const;
const boundLabel = { lower: "下界", upper: "上界", fixed: "固定" } as const;
const stopLabel: Record<MissionTargetingSummary["stopReason"], string> = {
  converged: "已收敛", "bound-limited": "触及边界", "rank-deficient": "约束方向不足", stalled: "迭代停滞",
  "max-iterations": "达到迭代上限", cancelled: "已取消", "evaluation-error": "试算出错",
};

function TargetingReadout({ source, targeting }: {
  source: MissionProgram | null; targeting: readonly MissionTargetingSummary[];
}) {
  if (!source || !targeting.length) return null;
  return (
    <section className="rounded border border-white/10 p-3 leading-6" data-testid="mission-targeting" aria-label="打靶结果">
      {targeting.map((row) => {
        const directive = source.segments.find((segment) => segment.id === row.id);
        if (directive?.kind !== "target-vary-achieve") return null;
        return (
          <div key={row.id} data-target-status={row.status}>
            <div>{row.id} · {targetStatus[row.status]}（{stopLabel[row.stopReason]}，{row.iterations} 次迭代，{row.evaluations} 次试算）</div>
            <div style={{ color: TEXT.muted }}>控制量 {row.controlValues.map((value, i) => {
              const kind = directive.controls[i]?.kind;
              const unit = kind === "impulse-component" ? "m/s" : kind === "departure-epoch" ? "s TDB" : "s";
              const hit = row.boundHits[i];
              return fmt(value) + " " + unit + (hit ? "（" + boundLabel[hit] + "）" : "");
            }).join("、")}</div>
            <div style={{ color: TEXT.muted }}>残差 / 容差 {row.residuals.map((value, i) => {
              const kind = directive.goals[i]?.kind;
              const unit = kind === "velocity" ? "m/s" : kind === "event-time" ? "s" : "m";
              return fmt(value) + " / " + fmt(row.tolerances[i]!) + " " + unit;
            }).join("，") || "—"}</div>
            {row.errorMessage ? <div>{row.errorMessage}</div> : null}
          </div>
        );
      })}
    </section>
  );
}
declare global { interface Window { __missionDebug?: unknown } }

export default function MissionWorkbenchView() {
  const [presetId, setPresetId] = useState<MissionPresetId>("apollo-free-return");
  const [preset, setPreset] = useState<MissionScript | null>(null);
  const [script, setScript] = useState<MissionScript | null>(null);
  const [program, setProgram] = useState<MissionProgram | null>(null);
  const [failedTarget, setFailedTarget] = useState<{
    source: MissionProgram; status: TargetingFailed["status"]; targeting: readonly MissionTargetingSummary[];
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [cursorT, setCursorT] = useState<number | null>(null);
  const [group, setGroup] = useState(0);
  const client = useRef<MissionWorkerClient | null>(null);
  const active = useRef<Job | null>(null);
  const state = useRef({ script, program, result, status });
  state.current = { script, program, result, status };

  useEffect(() => {
    client.current = new MissionWorkerClient();
    return () => { client.current?.dispose(); client.current = null; };
  }, []);

  // The Worker takes one job at a time: a newer call cancels the running job, and a call that was
  // overtaken while it waited (for DE440s, or for a cancellation) returns without posting.
  const seq = useRef(0);
  const run = useCallback(async (s: MissionScript, inputProgram: MissionProgram | null = null) => {
    const c = client.current;
    if (!c) return;
    const mine = ++seq.current;
    setRunError(null);
    setFailedTarget(null);
    setStatus("running");
    try {
      while (active.current && mine === seq.current) {
        const pending = active.current;
        c.cancel(pending.id);
        await pending.promise.catch(() => undefined);
        if (active.current === pending) active.current = null;
      }
      if (mine !== seq.current) return;
      let ephemerisSha256: string | null = null;
      if (missionEphemerisBodyIds(s).length) {
        setStatus("ephemeris");
        ephemerisSha256 = await c.loadEphemeris();
      }
      if (mine !== seq.current) return;
      setStatus("running"); setProgress([0, s.segments.length]);
      const t0 = performance.now();
      const job = c.run(s, inputProgram, (f, n) => { if (mine === seq.current) setProgress([f, n]); });
      active.current = job;
      const out = await job.promise;
      if (active.current === job) active.current = null;
      if (mine !== seq.current) return;
      if (out === "cancelled") { setStatus("cancelled"); return; }
      const source = inputProgram ?? s;
      if ("type" in out) {
        setFailedTarget({ source, status: out.status, targeting: summarizeMissionTargeting(out.targeting) });
        setResult(null); setStatus("targeting-failed");
        return;
      }
      const workerMs = performance.now() - t0;
      const resolved = out.program?.resolvedScript ?? s;
      const [valuesSha256, evidence] = await Promise.all([
        sha256Hex(concatLegValues(out.run).buffer as ArrayBuffer),
        matchingMissionExportEvidence(out.run, ephemerisSha256).catch(() => null),
      ]);
      if (mine !== seq.current) return;
      // a transition render yields to the browser, so drawing a few thousand vertices is not one long task
      startTransition(() => {
        // the previous result of the same mission stays as a dashed ghost, so an edit can be compared
        setResult((prev) => ({
          run: out.run, script: resolved, source, valuesSha256, workerMs, evidence, ephemerisSha256, oem: out.oem,
          targeting: summarizeMissionTargeting(out.program?.targeting ?? []),
          previous: prev && prev.script.id === resolved.id
            ? (prev.run.scriptSha256 !== out.run.scriptSha256 ? { run: prev.run, script: prev.script } : prev.previous)
            : null,
        }));
        setGroup(0); setCursorT(null); setStatus("done");
      });
    } catch (e) {
      if (mine !== seq.current) return;
      active.current = null;
      setRunError(e instanceof Error ? e.message : String(e)); setStatus("error");
    }
  }, []);

  const cancel = useCallback(() => {
    seq.current++;
    if (active.current) client.current?.cancel(active.current.id);
    setStatus("cancelled");
  }, []);

  const presetSeq = useRef(0);
  const loadPreset = useCallback(async (id: MissionPresetId) => {
    const mine = ++presetSeq.current;
    const s = await loadMissionPreset(id);
    if (mine !== presetSeq.current) return;
    setPresetId(id); setPreset(s); setScript(s); setProgram(null); setEditError(null);
    await run(s);
  }, [run]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("preset");
    void loadPreset((missionPresetIds as readonly string[]).includes(q ?? "") ? (q as MissionPresetId) : "apollo-free-return");
  }, [loadPreset]);

  const replace = useCallback((next: MissionScript, nextProgram?: MissionProgram) => {
    if (!preset) return;
    const revision = Math.max(next.revision, preset.revision + 1);
    setScript({ ...next, revision });
    setProgram(nextProgram ? { ...nextProgram, revision } : null);
  }, [preset]);
  const edit = useCallback((f: (s: MissionScript) => MissionScript) => {
    if (!script || program) return;
    try {
      const next = f(script);
      validateMissionScript(next);
      replace(next); setEditError(null);
    } catch (e) { setEditError(e instanceof Error ? e.message : String(e)); }
  }, [script, program, replace]);

  useEffect(() => {
    window.__missionDebug = {
      loadPreset, run: () => (state.current.script ? run(state.current.script, state.current.program) : undefined),
      setScript: (s: MissionScript) => { validateMissionScript(s); setScript(s); setProgram(null); },
      cancel,
      script: () => state.current.script,
      status: () => state.current.status,
      // craft positions (km, relative to each leg's origin) and the leg's central radius, for the occlusion check
      trajectory: () => {
        const r = state.current.result, sc = state.current.script;
        return r && sc && r.run.legs.map((l, k) => ({ id: l.id, centralRadiusKm: legCentralRadiusM(sc, k) / 1000,
          pos: Array.from({ length: rowCount(l) }, (_, i) => [...rowPos(l, i)]) }));
      },
      result: () => {
        const r = state.current.result;
        return r && { valuesSha256: r.valuesSha256, scriptSha256: r.run.scriptSha256, samples: r.run.legs.reduce((n, l) => n + rowCount(l), 0),
          events: r.run.events.length, deltaVMPerSec: r.run.deltaVMPerSec, propellant: r.run.propellant, workerMs: r.workerMs };
      },
    };
    return () => { delete window.__missionDebug; };
  }, [cancel, loadPreset, run]);

  const ref = REF.presets[presetId];
  const stale = !!result && result.source !== (program ?? script);
  const currentFailure = failedTarget?.source === (program ?? script) ? failedTarget : null;
  const identical = result && ref && result.run.scriptSha256 === ref.scriptSha256;
  const groups = useMemo(() => (result ? originGroups(result.run) : []), [result]);
  const [showGhost, setShowGhost] = useState(true);
  const ghost = showGhost ? result?.previous ?? null : null;
  const ghostGroups = useMemo(() => (ghost ? originGroups(ghost.run) : []), [ghost]);
  const ghostLegs = useMemo(() => ghostGroups.find((g) => g.id === groups[group]?.id)?.legs ?? [], [ghostGroups, groups, group]);
  const busy = status === "running" || status === "ephemeris";
  const finalMass = result ? (() => { const l = result.run.legs.at(-1)!; return l.values[(rowCount(l) - 1) * STRIDE + 7]!; })() : NaN;

  const downloadOem = () => {
    if (!result || stale || result.oem?.status !== "ready") return;
    const url = URL.createObjectURL(new Blob([result.oem.text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${result.script.id}-r${result.script.revision}.oem`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="min-h-[100dvh] bg-black p-5 text-[12px] max-lg:p-3" style={{ color: TEXT.primary }} data-testid="mission-view" data-status={status}>
      <div className="mb-2 flex items-baseline gap-4 max-lg:justify-between" data-testid="mission-header">
        <h1 className="text-[15px] leading-6">任务工作台（F10）</h1>
        <Link href="/flight" className="text-cyan-300 hover:underline">← 返回飞行视图</Link>
        <Link href="/flight/mars" className="text-cyan-300/80 hover:underline">火星任务 →</Link>
      </div>
      <p className="mb-3 max-w-5xl leading-5" style={{ color: TEXT.secondary }}>
        修改参数后在 Web Worker 里重算轨迹。任务 JSON 可加入打靶指令。预设的轨迹与 Node 参考逐位比对。2028 地火任务是假想设计。
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="mission-presets">
        {missionPresetIds.map((id) => (
          <button key={id} type="button" aria-pressed={presetId === id} data-preset={id} disabled={busy && presetId !== id}
            onClick={() => void loadPreset(id)}
            className={`${button} ${presetId === id ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300 hover:border-white/30"}`}>
            {PRESET_LABEL[id]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 max-xl:grid-cols-1">
        <div className="flex flex-col gap-3">
          {script && preset ? <Editor script={script} program={program} preset={preset} onEdit={edit} onReplace={replace} /> : <p style={{ color: TEXT.muted }}>载入预设…</p>}
          {editError ? <p className="text-red-300" data-testid="mission-edit-error">修改未应用：{editError}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={primary} disabled={!script || busy} onClick={() => script && void run(script, program)} data-testid="mission-run">重新计算</button>
            <button type="button" className={quiet} disabled={!busy} onClick={cancel}>取消</button>
            <button type="button" className={quiet} disabled={!preset || busy} onClick={() => void loadPreset(presetId)}>恢复预设</button>
            <span className="tabular-nums" style={{ color: status === "error" || currentFailure ? "#f0a0a0" : TEXT.secondary }} data-testid="mission-status">
              {status === "ephemeris" ? "载入 DE440s 星历（约 31 MB，校验 SHA-256）…"
                : status === "running" ? `Worker 积分中：${progress[0]} / ${progress[1]} 段`
                : status === "cancelled" ? "已取消" : status === "error" ? `出错：${runError}`
                : currentFailure ? targetStatus[currentFailure.status]
                : (status === "done" && stale) || status === "targeting-failed" ? "脚本已修改，点“重新计算”"
                : status === "done" ? "已完成" : ""}
            </span>
          </div>
          <TargetingReadout source={currentFailure?.source ?? result?.source ?? null}
            targeting={currentFailure?.targeting ?? (stale ? [] : result?.targeting ?? [])} />
          {result ? (
            <section className="rounded border border-white/10 p-3 leading-6" data-testid="mission-summary">
              <div className="grid grid-cols-[auto_1fr] gap-x-4">
                <span style={{ color: TEXT.muted }}>总 Δv</span><span className="tabular-nums">{fmt(result.run.deltaVMPerSec, 9)} m/s</span>
                <span style={{ color: TEXT.muted }}>推进剂</span><span className="tabular-nums">用去 {fmt(result.run.propellant.usedKg, 9)} kg，剩 {fmt(result.run.propellant.remainingKg, 9)} kg；末质量 {fmt(finalMass, 9)} kg</span>
                <span style={{ color: TEXT.muted }}>样本 / 事件</span><span className="tabular-nums">{result.run.legs.reduce((n, l) => n + rowCount(l), 0)} 个状态，{result.run.events.length} 个事件，Worker 用时 {fmt(result.workerMs, 3)} ms</span>
                <span style={{ color: TEXT.muted }}>星历</span><span>{result.run.ephemerisRevision ?? "不需要（只用解析力模型）"}</span>
                <span style={{ color: TEXT.muted }}>脚本 SHA-256</span><span className="font-mono text-[11px]">{result.run.scriptSha256.slice(0, 16)}… 版本 {result.run.revision}</span>
                <span style={{ color: TEXT.muted }}>结果 SHA-256</span>
                <span className="font-mono text-[11px]" data-testid="mission-values-sha">
                  {result.valuesSha256.slice(0, 16)}…{" "}
                  {identical ? (result.valuesSha256 === ref!.valuesSha256
                    ? <span className="font-sans text-[12px] text-emerald-300" data-testid="mission-parity">✓ 与 Node 参考逐位一致（{ref!.samples} 个样本）</span>
                    : <span className="font-sans text-[12px] text-red-300" data-testid="mission-parity">✗ 与 Node 参考 {ref!.valuesSha256.slice(0, 16)}… 不一致</span>)
                    : <span className="font-sans text-[12px]" style={{ color: TEXT.muted }}>已修改的脚本没有存档参考；scripts/flight/f10-mission-check.mts 逐位对照 Node</span>}
                </span>
              </div>
              {!stale && identical && ref ? (
                <table className="mt-2 w-full text-[12px]" data-testid="mission-comparisons">
                  <tbody>
                    {ref.comparisons.map((c) => (
                      <tr key={c.label} className="border-t border-white/10">
                        <td className="py-1 pr-3" style={{ color: TEXT.secondary }}>{c.label}</td>
                        <td className="whitespace-nowrap pr-3 text-right tabular-nums">{c.value === 0 ? "0" : c.value.toExponential(3)} {c.unit}</td>
                        <td className="text-[11px]" style={{ color: TEXT.muted }}>{c.reference}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {!stale && result.evidence ? (
                <div className="mt-2 border-t border-white/10 pt-1" data-testid="mission-gmat">
                  {result.evidence.gmat.tool ?? "GMAT"} 存档对照（{result.evidence.gmat.rows} 个同历元状态）
                  <div className="tabular-nums">
                    最大位置差 {fmt(result.evidence.gmat.max.positionM)} m · 速度差 {fmt(result.evidence.gmat.max.velocityMPerSec)} m/s
                  </div>
                </div>
              ) : null}
              <div className="mt-2">
                <button type="button" className={quiet} onClick={downloadOem} disabled={stale || result.oem?.status !== "ready"} data-testid="mission-oem">
                  导出 CCSDS OEM（ICRF / TDB）
                </button>
                {!stale && result.oem?.status === "ready" ? (
                  <div style={{ color: TEXT.muted }} data-testid="mission-oem-source">
                    积分轨迹 · {result.oem.provenance.ephemerisRevision ?? "解析力模型"} · SHA-256 {result.oem.provenance.sourceHash.slice(0, 16)}…
                  </div>
                ) : null}
                {!stale && result.oem?.status === "error" ? <div role="status">{result.oem.message}</div> : null}
              </div>
            </section>
          ) : null}
          {result ? (
            <section data-testid="mission-events">
              <h2 className="mb-1 text-[13px]">事件</h2>
              <table className="w-full text-[12px]">
                <thead style={{ color: TEXT.muted }}><tr className="text-left"><th className="py-1 pr-3 font-normal">时刻（TDB）</th><th className="pr-3 font-normal">任务时</th><th className="pr-3 font-normal">事件</th><th className="font-normal">说明</th></tr></thead>
                <tbody>
                  {result.run.events.map((e, i) => (
                    <tr key={i} className="cursor-pointer border-t border-white/10 hover:bg-white/5" onClick={() => {
                      const k = legAt(result.run, e.tdb.secondsSinceJ2000);
                      setCursorT(e.tdb.secondsSinceJ2000);
                      setGroup(Math.max(0, groups.findIndex((g) => g.legs.includes(k))));
                    }} data-event={e.kind}>
                      <td className="py-1 pr-3 tabular-nums">{tdbLabel(e.tdb.secondsSinceJ2000)}</td>
                      <td className="pr-3 tabular-nums" style={{ color: TEXT.secondary }}>T+{formatElapsed(e.tdb.secondsSinceJ2000 - result.script.epochTdbS)}</td>
                      <td className="pr-3">{EVENT_LABEL[e.kind]}{e.bodyId ? `（${BODY_LABEL[e.bodyId] ?? e.bodyId}）` : ""}</td>
                      <td style={{ color: TEXT.secondary }}>{e.label ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
        </div>
        <div className="flex flex-col gap-3">
          {result ? (
            <>
              <div className="flex flex-wrap items-center gap-2" data-testid="mission-groups">
                <span style={{ color: TEXT.muted }}>积分中心</span>
                {groups.map((g, k) => (
                  <button key={g.id} type="button" aria-pressed={group === k} onClick={() => setGroup(k)} data-group={g.id}
                    className={`rounded border px-2 py-0.5 text-[11px] ${group === k ? "border-cyan-300/70 bg-cyan-300/15 text-cyan-100" : "border-white/15 text-slate-300"}`}>
                    {BODY_LABEL[g.id] ?? g.id}（{g.legs.map((l) => result.run.legs[l]!.id).join("、")}）
                  </button>
                ))}
                {result.previous ? (
                  <label className="ml-2 inline-flex items-center gap-1.5" style={{ color: TEXT.secondary }}>
                    <input type="checkbox" checked={showGhost} onChange={(e) => setShowGhost(e.target.checked)} data-testid="mission-ghost" />
                    显示上次结果（虚线）
                  </label>
                ) : null}
              </div>
              <SceneLegend ghost={!!ghost} />
              {groups[group] ? <TrajectoryScene run={result.run} script={result.script} legs={groups[group]!.legs} cursorT={cursorT} ghost={ghost} ghostLegs={ghostLegs} /> : null}
              <Charts script={result.script} run={result.run} ghost={ghost} cursorT={cursorT} onCursor={setCursorT} />
              {!stale && identical && result.valuesSha256 === ref!.valuesSha256 ? (
                <MissionComparisonPanel key={result.run.scriptSha256} missionId={result.run.id}
                  scriptSha256={result.run.scriptSha256} ephemerisSha256={result.ephemerisSha256} />
              ) : null}
              <p className="max-w-[640px] leading-5" style={{ color: TEXT.muted }}>
                高度是到该段积分中心的距离减去中心天体半径，换中心处曲线断开。Δv 是推进剂消耗对应的理想速度增量：有限推力段 g₀·Isp·ln(m₀/m)，脉冲段按脚本给定值；滑行段不变。
                时刻是 TDB 按 J2000 起算的均匀日历（{rowTime(result.run.legs[0]!, 0).toFixed(3)} s 起）。
              </p>
            </>
          ) : status === "error" || status === "targeting-failed" || status === "cancelled" ? null : <p style={{ color: TEXT.muted }}>计算中…</p>}
        </div>
      </div>
    </main>
  );
}
