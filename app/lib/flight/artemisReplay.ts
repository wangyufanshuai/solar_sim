import type { TdbTime, TrajectoryEventKind } from "../astro/contract";
import { importEpoch } from "./importTime";
import { createMissionReplay, type MissionReplay } from "./missionReplay";
import type { ImportedEphemeris } from "./importedEphemeris";

type ArtemisReferenceEvent = {
  readonly id: string;
  readonly label: string;
  readonly utc: string;
  readonly precisionS: number;
  readonly sourceReference: string;
  readonly kind?: TrajectoryEventKind;
  readonly bodyId?: string;
  readonly durationS?: number;
};

const operations = "https://ntrs.nasa.gov/citations/20230010480"; // AAS 23-363, Figure 7, times of ignition in UTC.
const engineRecord = "https://ntrs.nasa.gov/citations/20240003648"; // Engine Usage Summary, Table 1.
const timeline = "https://www.nasa.gov/reference/artemis-i-mission-timeline/";
const outbound = "https://www.nasa.gov/blogs/missions/2022/11/21/artemis-i-flight-day-six-orion-performs-lunar-flyby-closest-outbound-approach/";
const inbound = "https://www.nasa.gov/blogs/artemis/2022/12/05/artemis-i-flight-day-20-orion-conducts-return-powered-flyby/";

const references: readonly ArtemisReferenceEvent[] = [
  { id: "launch", label: "发射", utc: "2022-11-16T06:47:44Z", precisionS: 1, sourceReference: operations },
  // NASA reports these events in mission elapsed time from launch, at 01:29:27 and 01:57:36.
  { id: "tli", label: "地月转移注入点火", utc: "2022-11-16T08:17:11Z", precisionS: 1, sourceReference: timeline, kind: "burn-start" },
  { id: "icps-separation", label: "Orion 与 ICPS 分离", utc: "2022-11-16T08:45:20Z", precisionS: 1, sourceReference: timeline, kind: "staging" },
  { id: "outbound-powered-flyby", label: "去程近月点火", utc: "2022-11-21T12:44:14Z", precisionS: 1, sourceReference: engineRecord, kind: "burn-start", bodyId: "moon", durationS: 149.6 },
  { id: "outbound-closest-approach", label: "去程最近月点（NASA 公布）", utc: "2022-11-21T12:57:00Z", precisionS: 60, sourceReference: outbound, kind: "periapsis", bodyId: "moon" },
  { id: "dro-insertion", label: "进入远距逆行轨道点火", utc: "2022-11-25T21:52:28Z", precisionS: 1, sourceReference: engineRecord, kind: "burn-start", bodyId: "moon", durationS: 87.9 },
  { id: "dro-departure", label: "离开远距逆行轨道点火", utc: "2022-12-01T21:53:57Z", precisionS: 1, sourceReference: engineRecord, kind: "burn-start", bodyId: "moon", durationS: 105.1 },
  { id: "return-closest-approach", label: "返程最近月点（NASA 公布）", utc: "2022-12-05T16:43:00Z", precisionS: 60, sourceReference: inbound, kind: "periapsis", bodyId: "moon" },
  { id: "return-powered-flyby", label: "返程近月点火", utc: "2022-12-05T16:43:20Z", precisionS: 1, sourceReference: engineRecord, kind: "burn-start", bodyId: "moon", durationS: 207.1 },
  { id: "entry-interface", label: "地球再入界面", utc: "2022-12-11T17:20:11Z", precisionS: 1, sourceReference: operations, bodyId: "earth" },
  { id: "splashdown", label: "太平洋溅落", utc: "2022-12-11T17:40:13Z", precisionS: 1, sourceReference: operations, bodyId: "earth" },
];

export interface ArtemisTimelineEvent extends ArtemisReferenceEvent {
  readonly tdb: TdbTime;
  readonly coverage: "before-ephemeris" | "covered" | "after-ephemeris";
}

export interface ArtemisReplay extends MissionReplay {
  readonly missionTimeline: readonly ArtemisTimelineEvent[];
}

/** The published Orion segment starts after TLI. The mission timeline includes events beyond its playable interval. */
export function createArtemisReplay(ephemeris: ImportedEphemeris): ArtemisReplay {
  const [segment] = ephemeris.segments;
  if (ephemeris.craftId !== "naif:-1023" || ephemeris.source !== "Horizons" || ephemeris.segments.length !== 1 ||
      !segment || segment.frame !== "ICRF" || segment.timeSystem !== "TDB" ||
      segment.center === "SSB" || segment.center.bodyId !== "earth") {
    throw new RangeError("Artemis I requires a single Earth-centred geometric ICRF/TDB Horizons segment for NAIF -1023");
  }
  const expandedReferences = references.flatMap((event) => {
    if (event.kind !== "burn-start" || event.durationS === undefined) return [event];
    const durationMs = Math.round(event.durationS * 1000);
    const endUtc = new Date(Date.parse(event.utc) + durationMs).toISOString();
    return [event, {
      ...event,
      id: event.id + "-end",
      label: event.label.replace("点火", "关机（据时长推算）"),
      utc: endUtc,
      kind: "burn-end" as const,
      durationS: undefined,
    }];
  });
  const missionTimeline: ArtemisTimelineEvent[] = expandedReferences.map((event) => {
    const tdb = importEpoch(event.utc, "UTC");
    const t = tdb.secondsSinceJ2000;
    const coverage = t < segment.usableStart.secondsSinceJ2000 ? "before-ephemeris" :
      t > segment.usableEnd.secondsSinceJ2000 ? "after-ephemeris" : "covered";
    return { ...event, tdb, coverage };
  });
  return {
    ...createMissionReplay(ephemeris, {
      segmentIndex: 0,
      ancillary: {
        status: { mass: "unavailable", thrust: "unavailable", attitude: "unavailable" },
        description: "Horizons supplies position and velocity. Mass, thrust and attitude are unavailable, so a 1 kg finite placeholder, zero thrust and identity attitude are hidden from the page.",
        sample: () => ({ massKg: 1, thrustN: [0, 0, 0], attitude: [0, 0, 0, 1] }),
      },
      events: missionTimeline.flatMap(({ coverage, kind, bodyId, label, tdb, sourceReference }) =>
        coverage === "covered" && kind ? [{ kind, bodyId, label, tdb, sourceReference }] : []),
    }),
    missionTimeline,
  };
}
