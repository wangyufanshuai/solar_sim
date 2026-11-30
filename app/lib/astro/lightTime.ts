import type { TdbTime, Vec3 } from "./contract";

const LIGHT_SPEED_KM_PER_SEC = 299_792.458;

export interface ReceptionLightTimeOptions {
  readonly toleranceSeconds?: number;
  readonly maxIterations?: number;
}

interface GeometricStateSource<Body extends string> {
  bodyState(id: Body, tdb: TdbTime, frame: "ICRF", center: "SSB"): { readonly posKm: Vec3 };
}

export interface ReceptionLightTime {
  readonly receptionTdb: TdbTime;
  readonly emissionTdb: TdbTime;
  readonly emitterId: string;
  readonly receiverId: string;
  /** Observer at reception to emitter at emission, in SSB-centred ICRF axes. */
  readonly observerToEmitterKm: Vec3;
  readonly rangeKm: number;
  readonly lightTimeSeconds: number;
  readonly iterations: number;
  /** Residual of delay = range(delay) / c; absolute epoch quantization is reported separately. */
  readonly residualSeconds: number;
  /** Float64 rounding in reception epoch minus reported emission epoch. */
  readonly epochRoundoffSeconds: number;
  readonly model: "geometric-retarded-reception";
}

/**
 * Solve tr - te = |x_emitter(te) - x_receiver(tr)| / c in an inertial SSB frame.
 * The receiver remains at its reception event. Both bodies must be prepared over
 * the retarded interval. Shapiro delay, light bending and stellar aberration are
 * separate effects; this result is comparable to CSPICE's converged CN position.
 */
export function receiveGeometricLight<Body extends string>(
  evaluator: GeometricStateSource<Body>,
  emitterId: Body,
  receiverId: Body,
  receptionTdb: TdbTime,
  options: ReceptionLightTimeOptions = {},
): ReceptionLightTime {
  if (receptionTdb.scale !== "TDB" || !Number.isFinite(receptionTdb.secondsSinceJ2000)) {
    throw new RangeError("Reception requires a finite TDB epoch");
  }
  const tolerance = options.toleranceSeconds ?? 1e-10;
  const maxIterations = options.maxIterations ?? 20;
  if (!(Number.isFinite(tolerance) && tolerance > 0)) throw new RangeError("Light-time tolerance must be positive and finite");
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) throw new RangeError("Iteration count must be a positive safe integer");

  const receiver = evaluator.bodyState(receiverId, receptionTdb, "ICRF", "SSB").posKm;
  let delay = 0;
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const emissionTdb: TdbTime = {scale: "TDB", secondsSinceJ2000: receptionTdb.secondsSinceJ2000 - delay};
    const emitter = evaluator.bodyState(emitterId, emissionTdb, "ICRF", "SSB").posKm;
    const vector: Vec3 = [emitter[0] - receiver[0], emitter[1] - receiver[1], emitter[2] - receiver[2]];
    const rangeKm = Math.hypot(...vector);
    const evaluatedDelay = rangeKm / LIGHT_SPEED_KM_PER_SEC;
    if (!Number.isFinite(evaluatedDelay)) throw new RangeError("Ephemeris returned a nonfinite light-time geometry");
    const residual = Math.abs(evaluatedDelay - delay);
    if (residual <= tolerance) {
      return {
        receptionTdb: {...receptionTdb}, emissionTdb, emitterId, receiverId,
        observerToEmitterKm: vector, rangeKm, lightTimeSeconds: evaluatedDelay,
        iterations: iteration, residualSeconds: residual,
        epochRoundoffSeconds: Math.abs((receptionTdb.secondsSinceJ2000 - emissionTdb.secondsSinceJ2000) - delay),
        model: "geometric-retarded-reception",
      };
    }
    delay = evaluatedDelay;
  }
  throw new RangeError(`Reception light time did not converge within ${maxIterations} iterations`);
}
