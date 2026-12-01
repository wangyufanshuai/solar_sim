/**
 * Roadmap F3 / C4: the contract trajectories /flight can show, each with the provenance sentence
 * shown in the page banner. Selected with the page's trajectory menu or `?traj=<id>`.
 *
 * Start instant: t0 + min(0.3 day, 0.25 · (t1 − t0)), so multi-day paths open 0.3 day in (as
 * before) and the 2-hour F3 arcs open a quarter of the way in. Playback speed is chosen per path.
 *
 * Loading (C1): the default demonstration path is bundled with the page; the F3 fixtures are
 * separate chunks fetched when chosen (the lunar arc is 1.36 MB of JSON). `loadTrajectory` caches
 * each one for the page's lifetime.
 *
 * F4: real-data replays (missionReplays.ts) — the ISS from the NASA OEM and from the CelesTrak TLE
 * over the same interval. Entries with the same `target` are the same object from different
 * sources; the page offers them as a source switch. They carry the import layer's description
 * (`mission`) and draw no spacecraft model (`craftModel: false`): the Orion mesh is not the ISS.
 */
import type { Trajectory } from "../../lib/astro/contract";
import artemisDemo from "../../lib/astro/fixtures/artemis-i-demo.json";
import { prepareSlsLaunch } from "./slsReplayDisplay";
import { tdbSeconds } from "./trajectoryMath";
import { loadIssOem, loadIssTle, loadStarlinkGp, loadStarlinkTle, type LoadedMissionReplay } from "./missionReplays";

/** The trajectory and any additional display data supplied by its source. */
export type LoadedFlightTrajectory = { traj: Trajectory; mission?: LoadedMissionReplay; launch?: ReturnType<typeof prepareSlsLaunch> };

export type FlightTrajectoryEntry = {
  id: string;
  /** menu label */
  title: string;
  /** the contract trajectory; the bundled one resolves at once, the others fetch their chunk */
  load: () => Promise<LoadedFlightTrajectory>;
  /** banner sentence: what the path is and is not */
  description: string;
  /** default playback speed, simulated seconds per real second */
  speed: number;
  /** the object shown; entries sharing it are alternative sources (F4 source switch) */
  target?: string;
  /** short source name for the switch button */
  sourceLabel?: string;
  /** draw the Orion placeholder model (false: position marker only; "sls": the SLS launch stack) */
  craftModel?: boolean | "sls";
};

const trajectoryOnly = (traj: Trajectory): LoadedFlightTrajectory => ({ traj });

export const FLIGHT_TRAJECTORIES: readonly FlightTrajectoryEntry[] = [
  {
    id: "artemis-demo",
    title: "Artemis I 演示（合成）",
    load: async () => trajectoryOnly(artemisDemo as unknown as Trajectory),
    description: "月球距离上的合成二体圆轨道，不是真实任务解。",
    speed: 3600,
  },
  {
    id: "f3-finite-thrust",
    title: "F3 有限推力（积分）",
    load: async () => trajectoryOnly((await import("../../lib/astro/fixtures/synthetic-finite-thrust.json")).default as unknown as Trajectory),
    description:
      "Codex F3 内核 DOP853 积分：地心 400 km 圆轨道起步，20 kN、Isp 450 s 燃烧 900 s。历元取 J2000，是画面联调输入，不是真实任务，未声明参考误差。",
    speed: 60,
  },
  {
    id: "f3-lunar-perturbation",
    title: "F3 月球摄动短弧（积分）",
    load: async () => trajectoryOnly((await import("../../lib/astro/fixtures/synthetic-lunar-perturbation.json")).default as unknown as Trajectory),
    description:
      "Codex F3 内核 DOP853 积分：48 h 地心轨道，月球摄动用 DE440s 月球位置，无推力。历元取 J2000，不是真实任务，未声明参考误差。",
    speed: 600,
  },
  {
    id: "sls-ascent",
    title: "Artemis I · SLS 上升（有限推力模型）",
    load: async () => {
      const { loadSlsAscentPlayback } = await import("../../lib/flight/flightPlayback");
      const playback = await loadSlsAscentPlayback();
      return { traj: playback.archive.trajectory, launch: prepareSlsLaunch(playback) };
    },
    description: "SLS Block 1 有限推力与分级模型。主发动机关机时的入轨状态由校准制导计算。时间轴依据 NASA 公开任务时间表与模型时标。",
    speed: 10,
    craftModel: "sls",
  },
  {
    id: "iss-oem",
    title: "ISS · OEM（NASA 真实数据）",
    load: async () => { const mission = await loadIssOem(); return { traj: mission.traj, mission }; },
    description: "NASA/JSC TOPO 发布的 ISS 星历（OEM，EME2000，4 分钟一个状态），节选 2 小时，逐点读入不做平滑。",
    speed: 60,
    target: "iss",
    sourceLabel: "OEM",
    craftModel: false,
  },
  {
    id: "iss-tle",
    title: "ISS · TLE（CelesTrak，SGP4）",
    load: async () => { const mission = await loadIssTle(); return { traj: mission.traj, mission }; },
    description: "CelesTrak 的 ISS 两行根数，用 SGP4 每 60 s 推算一次（TEME → ICRF），时间段与 OEM 相同。",
    speed: 60,
    target: "iss",
    sourceLabel: "TLE",
    craftModel: false,
  },
  {
    id: "starlink-tle",
    title: "星链 · TLE（CelesTrak，SGP4，多星同屏）",
    load: async () => { const mission = await loadStarlinkTle(); return { traj: mission.traj, mission }; },
    description: "CelesTrak 的星链两行根数（NORAD 44714），用 SGP4 每 60 s 推算 6 小时；目录节选里的其他卫星在同一时刻推算，作为同屏轨迹，数量可调。",
    speed: 60,
    target: "starlink",
    sourceLabel: "TLE",
    craftModel: false,
  },
  {
    id: "starlink-gp",
    title: "星链 · GP 目录（10,605 颗，SGP4 快照回放）",
    load: async () => { const mission = await loadStarlinkGp(); return { traj: mission.traj, mission }; },
    description: "CelesTrak 2026-11-17 星链 GP 快照（Codex 固定版本）全部卫星在页面时钟时刻用 SGP4 推算，按密度画成一个点集；主轨迹仍是 NORAD 44714 的 6 小时回放。是快照回放，不是实时位置。",
    speed: 60,
    target: "starlink",
    sourceLabel: "GP 目录",
    craftModel: false,
  },
];

export const DEFAULT_TRAJECTORY_ID = FLIGHT_TRAJECTORIES[0]!.id;

export function trajectoryById(id: string | null | undefined): FlightTrajectoryEntry {
  return FLIGHT_TRAJECTORIES.find((e) => e.id === id) ?? FLIGHT_TRAJECTORIES[0]!;
}

const loaded = new Map<string, Promise<LoadedFlightTrajectory>>();

/** the entry's trajectory, loaded once per page; a failed load is forgotten so a later call retries */
export function loadTrajectory(entry: FlightTrajectoryEntry): Promise<LoadedFlightTrajectory> {
  let p = loaded.get(entry.id);
  if (!p) {
    p = entry.load();
    loaded.set(entry.id, p);
    p.catch(() => loaded.delete(entry.id));
  }
  return p;
}

const DAY_S = 86400;

/** TDB seconds since J2000 of the first and last sample, and the instant the view opens at */
export function trajectorySpan(traj: Trajectory): { t0: number; t1: number; start: number } {
  const t0 = tdbSeconds(traj.samples[0]!.tdb), t1 = tdbSeconds(traj.samples[traj.samples.length - 1]!.tdb);
  return { t0, t1, start: t0 + Math.min(0.3 * DAY_S, 0.25 * (t1 - t0)) };
}
