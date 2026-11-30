import type { FictionOrbitSample, FictionReplay } from "./fictionReplayContract";
import { HOURGLASS_G } from "./hourglassSystem";

export const X1_PLAYBACK_VALIDATION_REPORT = "x1-hourglass-playback-validation.json";

export function withReplayKnotDiagnostics(replay: FictionReplay): FictionReplay {
  const { samples, bodies, benchmarkUnitScale } = replay;
  const gravity = benchmarkUnitScale
    ? benchmarkUnitScale.auPerLengthUnit ** 3 / benchmarkUnitScale.julianYearsPerTimeUnit ** 2
    : HOURGLASS_G;

  function energy(sample: FictionOrbitSample): number {
    let kinetic = 0;
    let potential = 0;
    for (const [i, state] of sample.states.entries()) {
      const mass = bodies[i]!.massSolar;
      const [vx, vy, vz] = state.velAuPerJulianYear;
      kinetic += mass * (vx * vx + vy * vy + vz * vz) / 2;
      const [x, y, z] = state.posAu;
      for (let j = i + 1; j < sample.states.length; j++) {
        const [otherX, otherY, otherZ] = sample.states[j]!.posAu;
        potential -= gravity * mass * bodies[j]!.massSolar / Math.hypot(x - otherX, y - otherY, z - otherZ);
      }
    }
    return kinetic + potential;
  }

  const initialEnergy = energy(samples[0]!);
  if (!Number.isFinite(initialEnergy) || initialEnergy === 0) throw new RangeError("Invalid initial replay energy");
  let maxRelativeEnergyError = 0;
  for (const sample of samples) {
    maxRelativeEnergyError = Math.max(maxRelativeEnergyError, Math.abs((energy(sample) - initialEnergy) / initialEnergy));
  }
  if (!Number.isFinite(maxRelativeEnergyError)) throw new RangeError("Invalid replay energy drift");
  return {
    ...replay,
    diagnostics: { maxRelativeEnergyError, energySampleScope: "replay-knots", reportFile: X1_PLAYBACK_VALIDATION_REPORT },
  };
}
