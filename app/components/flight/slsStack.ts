/**
 * Roadmap 美 10-a: the SLS Block 1 stack drawn in the /flight SLS ascent replay. This file covers:
 * - its dimensions;
 * - which parts are still attached at a given time;
 * - how the archived thrust is split between the engines that make the plumes.
 *
 * Dimensions are rounded public values (NASA SLS and Orion reference guides):
 * - stack 98.1 m (322 ft) from the booster nozzle exits to the escape-tower tip;
 * - core stage 64.6 m × Ø 8.4 m;
 * - boosters 54 m × Ø 3.71 m;
 * - ICPS 13.7 m × Ø 5.0 m;
 * - LVSA 9.1 m, tapering 8.4 → 5.0 m;
 * - RS-25 nozzle exit Ø 2.30 m, five-segment booster nozzle exit Ø 3.87 m, RL10B-2 nozzle exit Ø 2.15 m.
 *
 * The stations (heights of the part boundaries) are an approximation that fits these lengths into
 * the 98.1 m stack. The shapes are cylinders and cones, a schematic and not a model of the hardware.
 *
 * Staging: a part is drawn while t < its separation event (`booster-separation`,
 * `fairing-separation`, `abort-tower-separation`, `core-separation`, `modeled-payload-separation`).
 * Separated parts are removed, not flown, because there is no trajectory for them.
 *
 * Anchor: the trajectory point (one point mass) is drawn at the bottom of the attached stack, the
 * nozzle exit plane of its lowest engine:
 * - y = 0 with the core stage, so the stack stands on the pad at liftoff;
 * - the RL10 exit after core separation;
 * - Orion's engine exit after it leaves the ICPS.
 * A display convention, not the vehicle's centre of mass.
 *
 * Thrust split. Codex's ascent model (app/lib/flight/slsMission.ts) burns the core propellant at a
 * constant rate m_core / t_coreCutoff with the core effective Isp. Core thrust is therefore the
 * constant F_core = g₀ · Isp_core · m_core / t_coreCutoff. Before booster cutoff the two boosters
 * share the rest of the archived total equally. After core separation the archived thrust is the
 * ICPS's.
 *
 * Plumes (a display mapping, like plumeDisplay in spacecraftDisplay.ts):
 * - intensity = engine thrust ÷ that engine's reference thrust:
 *   - boosters: their mean thrust over the burn;
 *   - RS-25: F_core / 4;
 *   - RL10: the ICPS rated thrust;
 * - cone length = PLUME_REF_LENGTH_M · (nozzle exit radius ÷ Orion's 0.6 m) · Isp ÷ 316 s.
 *   Longer for larger nozzles and for faster exhaust; not a gas-dynamic plume length.
 */
import { DEMO_ENGINE, G0_M_S2, PLUME_REF_LENGTH_M } from "./spacecraftDisplay";

/** Orion main-engine nozzle exit radius in Spacecraft.tsx, the plume mapping's reference */
export const ORION_NOZZLE_EXIT_RADIUS_M = 0.6;

/** stack heights (m) above the booster nozzle exit plane, model +Y. See the header. */
export const SLS = {
  heightM: 98.1,
  core: { bottom: 3.0, top: 67.6, radius: 4.2 },
  rs25: { exitRadius: 1.15, length: 3.0, offset: 1.65 },
  booster: { nozzleExitRadius: 1.935, nozzleTop: 3.0, skirtTop: 6.0, skirtRadius: 2.2, caseTop: 48.5, tip: 54.0, radius: 1.855, axisOffset: 6.4 },
  lvsa: { bottom: 67.6, top: 76.7, topRadius: 2.5 },
  icps: { nozzleBottom: 68.3, bottom: 70.4, top: 82.0, radius: 2.5, nozzleExitRadius: 1.075 },
  osa: { bottom: 82.0, top: 83.5, topRadius: 2.65 },
  /** spacecraft adapter fairing panels around the service module */
  fairing: { bottom: 83.5, top: 88.0, radius: 2.65 },
  /** Orion's service module bottom: the Spacecraft.tsx crew/service module group sits at this + 4.0 m */
  orionServiceModuleBottom: 83.5,
  las: { fairingBottom: 88.0, fairingTop: 92.8, motorRadius: 0.55, motorTop: 96.4, tip: 98.1 },
} as const;

/** Orion main-engine bell length in Spacecraft.tsx: its exit sits this far below the service module */
const ORION_NOZZLE_LENGTH_M = 1.2;

/** height (model +Y, m) drawn at the trajectory point: the attached stack's lowest nozzle exit */
export const slsAnchorM = (attached: SlsAttached) =>
  attached.core ? 0 : attached.icps ? SLS.icps.nozzleBottom : SLS.orionServiceModuleBottom - ORION_NOZZLE_LENGTH_M;

export type SlsVehicleParams = {
  boosterPropellantKg: number;
  boosterEffectiveIspS: number;
  corePropellantKg: number;
  coreEffectiveIspS: number;
  icpsThrustN: number;
  icpsIspS: number;
};

export type SlsEventId =
  | "booster-cutoff" | "booster-separation" | "fairing-separation" | "abort-tower-separation"
  | "core-cutoff" | "core-separation" | "icps-ignition" | "icps-cutoff" | "tli-ignition" | "tli-cutoff"
  | "modeled-payload-separation" | "liftoff";

export type SlsTimes = Record<SlsEventId, number>;

export type SlsAttached = { boosters: boolean; fairing: boolean; las: boolean; core: boolean; icps: boolean };
export type SlsPlume = { intensity: number; lengthM: number };
export type SlsStackState = {
  attached: SlsAttached;
  /** per-engine thrust, N */
  boosterThrustN: number;
  rs25ThrustN: number;
  rl10ThrustN: number;
  booster: SlsPlume;
  rs25: SlsPlume;
  rl10: SlsPlume;
};

export const coreThrustN = (v: SlsVehicleParams, t: SlsTimes) =>
  G0_M_S2 * v.coreEffectiveIspS * v.corePropellantKg / (t["core-cutoff"] - t.liftoff);

/** mean thrust of one booster over its burn, N */
export const boosterMeanThrustN = (v: SlsVehicleParams, t: SlsTimes) =>
  G0_M_S2 * v.boosterEffectiveIspS * v.boosterPropellantKg / (t["booster-cutoff"] - t.liftoff) / 2;

export function plumeFor(thrustN: number, refThrustN: number, ispS: number, exitRadiusM: number): SlsPlume {
  const intensity = thrustN > 0 ? Math.min(2, thrustN / refThrustN) : 0;
  return { intensity, lengthM: PLUME_REF_LENGTH_M * (exitRadiusM / ORION_NOZZLE_EXIT_RADIUS_M) * ispS / DEMO_ENGINE.ispS };
}

/**
 * Stack state at `tdbS` given the archived total thrust there (`totalThrustN`, the page's
 * telemetry readout, so the plumes and the readout agree).
 */
export function slsStackState(tdbS: number, totalThrustN: number, v: SlsVehicleParams, t: SlsTimes): SlsStackState {
  const attached: SlsAttached = {
    boosters: tdbS < t["booster-separation"],
    fairing: tdbS < t["fairing-separation"],
    las: tdbS < t["abort-tower-separation"],
    core: tdbS < t["core-separation"],
    icps: tdbS < t["modeled-payload-separation"],
  };
  const fCore = coreThrustN(v, t);
  const coreBurning = tdbS >= t.liftoff && tdbS < t["core-cutoff"];
  const boostersBurning = tdbS >= t.liftoff && tdbS < t["booster-cutoff"];
  const rs25ThrustN = coreBurning ? fCore / 4 : 0;
  const boosterThrustN = boostersBurning ? Math.max(0, totalThrustN - fCore) / 2 : 0;
  const rl10ThrustN = tdbS >= t["core-separation"] ? totalThrustN : 0;
  return {
    attached,
    boosterThrustN,
    rs25ThrustN,
    rl10ThrustN,
    booster: plumeFor(boosterThrustN, boosterMeanThrustN(v, t), v.boosterEffectiveIspS, SLS.booster.nozzleExitRadius),
    rs25: plumeFor(rs25ThrustN, fCore / 4, v.coreEffectiveIspS, SLS.rs25.exitRadius),
    rl10: plumeFor(rl10ThrustN, v.icpsThrustN, v.icpsIspS, SLS.icps.nozzleExitRadius),
  };
}

/** what slsStackSource needs from prepareSlsLaunch (slsReplayDisplay.ts) */
export type SlsLaunchLike = {
  timeOf: (id: SlsEventId) => number;
  vehicle: SlsVehicleParams;
  telemetryAt: (tdbS: number) => { thrustN: number };
};

const SLS_EVENT_IDS: readonly SlsEventId[] = [
  "liftoff", "booster-cutoff", "booster-separation", "fairing-separation", "abort-tower-separation", "core-cutoff",
  "core-separation", "icps-ignition", "icps-cutoff", "tli-ignition", "tli-cutoff", "modeled-payload-separation",
];

/** stack state as a function of TDB seconds, from the replay's events and thrust telemetry */
export function slsStackSource(launch: SlsLaunchLike) {
  const times = Object.fromEntries(SLS_EVENT_IDS.map((id) => [id, launch.timeOf(id)])) as SlsTimes;
  return {
    times,
    stateAt: (tdbS: number) => slsStackState(tdbS, launch.telemetryAt(tdbS).thrustN, launch.vehicle, times),
  };
}
export type SlsStackSource = ReturnType<typeof slsStackSource>;
