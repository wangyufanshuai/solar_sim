import type { EphemerisEvaluator, ReferenceCenter, StateVector, TdbTime } from "../astro/contract";
import { timeScales } from "../astro/timeScales";
import { solveLambert, type LambertSolution } from "./lambert";

export interface LaunchWindowGridRequest {
  readonly evaluator: Pick<EphemerisEvaluator, "bodyState">;
  readonly departureBodyId: string;
  readonly arrivalBodyId: string;
  readonly referenceCenter: ReferenceCenter;
  readonly centralMuKm3PerSec2: number;
  readonly departureDatesUtc: readonly Date[];
  readonly timeOfFlightDays: readonly number[];
  readonly ephemerisSource: "DE440" | "provisional" | "fixture";
  readonly ephemerisRevision: string;
  readonly motion?: "prograde" | "retrograde";
  readonly longWay?: boolean;
}

export type LaunchWindowStatus = "ok" | "no-solution" | "invalid-input";
export interface LaunchWindowCell {
  readonly departureUtc: string;
  readonly arrivalUtc: string;
  readonly departureTdb: TdbTime;
  readonly arrivalTdb: TdbTime;
  readonly timeOfFlightDays: number;
  readonly status: LaunchWindowStatus;
  readonly c3Km2PerSec2?: number;
  readonly departureVInfKmPerSec?: number;
  readonly arrivalVInfKmPerSec?: number;
  readonly solution?: LambertSolution;
  readonly reason?: string;
}

export interface LaunchWindowGrid {
  readonly departureBodyId: string;
  readonly arrivalBodyId: string;
  readonly referenceCenter: ReferenceCenter;
  readonly centralMuKm3PerSec2: number;
  readonly frame: "ICRF";
  readonly ephemerisSource: LaunchWindowGridRequest["ephemerisSource"];
  readonly ephemerisRevision: string;
  readonly cells: readonly LaunchWindowCell[];
}

function finiteState(state: StateVector, label: string): StateVector {
  if (state.frame !== "ICRF" || state.center === undefined || state.tdb.scale !== "TDB" ||
      ![...state.posKm, ...state.velKmPerSec].every(Number.isFinite)) throw new RangeError(`${label} must be a finite ICRF state`);
  return state;
}
function dateOrThrow(date: Date): Date {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new RangeError("Departure dates must be valid Date values");
  return date;
}

/** Compute a deterministic porkchop grid. Every failed cell remains in the output with a reason. */
export function computeLambertWindowGrid(request: LaunchWindowGridRequest): LaunchWindowGrid {
  if (!request.departureBodyId || !request.arrivalBodyId || !request.ephemerisRevision || !(request.centralMuKm3PerSec2 > 0) || !Number.isFinite(request.centralMuKm3PerSec2)) throw new RangeError("Launch window identity and central mu are required");
  if (!request.departureDatesUtc.length || !request.timeOfFlightDays.length) throw new RangeError("Launch window axes cannot be empty");
  const cells: LaunchWindowCell[] = [];
  for (const departureInput of request.departureDatesUtc) {
    const departureDate = dateOrThrow(departureInput);
    const departureTdb = timeScales(departureDate).tdb;
    let departureState: StateVector;
    try {
      departureState = finiteState(request.evaluator.bodyState(request.departureBodyId, departureTdb, "ICRF", request.referenceCenter), "Departure state");
    } catch (error) {
      for (const tof of request.timeOfFlightDays) cells.push({ departureUtc: departureDate.toISOString(), arrivalUtc: "", departureTdb, arrivalTdb: departureTdb,
        timeOfFlightDays: tof, status: "invalid-input", reason: `departure-state: ${String(error)}` });
      continue;
    }
    for (const tof of request.timeOfFlightDays) {
      if (!(tof > 0) || !Number.isFinite(tof)) {
        cells.push({ departureUtc: departureDate.toISOString(), arrivalUtc: "", departureTdb, arrivalTdb: departureTdb, timeOfFlightDays: tof, status: "invalid-input", reason: "timeOfFlightDays must be positive" });
        continue;
      }
      const arrivalDate = new Date(departureDate.getTime() + tof*86400*1000);
      const arrivalTdb = timeScales(arrivalDate).tdb;
      try {
        const arrivalState = finiteState(request.evaluator.bodyState(request.arrivalBodyId, arrivalTdb, "ICRF", request.referenceCenter), "Arrival state");
        const solution = solveLambert({ r1Km: departureState.posKm, r2Km: arrivalState.posKm, tofS: arrivalTdb.secondsSinceJ2000-departureTdb.secondsSinceJ2000,
          muKm3PerSec2: request.centralMuKm3PerSec2, motion: request.motion, longWay: request.longWay });
        const departureVInf = Math.hypot(...solution.v1KmPerSec.map((value,index)=>value-departureState.velKmPerSec[index]!));
        const arrivalVInf = Math.hypot(...solution.v2KmPerSec.map((value,index)=>value-arrivalState.velKmPerSec[index]!));
        cells.push({ departureUtc: departureDate.toISOString(), arrivalUtc: arrivalDate.toISOString(), departureTdb, arrivalTdb, timeOfFlightDays: tof,
          status: "ok", c3Km2PerSec2: departureVInf*departureVInf, departureVInfKmPerSec: departureVInf, arrivalVInfKmPerSec: arrivalVInf, solution });
      } catch (error) {
        cells.push({ departureUtc: departureDate.toISOString(), arrivalUtc: arrivalDate.toISOString(), departureTdb, arrivalTdb, timeOfFlightDays: tof,
          status: "no-solution", reason: String(error) });
      }
    }
  }
  return { departureBodyId: request.departureBodyId, arrivalBodyId: request.arrivalBodyId, referenceCenter: request.referenceCenter, centralMuKm3PerSec2: request.centralMuKm3PerSec2, frame: "ICRF",
    ephemerisSource: request.ephemerisSource, ephemerisRevision: request.ephemerisRevision, cells };
}
