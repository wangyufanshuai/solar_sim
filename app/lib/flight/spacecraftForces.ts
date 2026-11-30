import type { Vec3 } from "../astro/contract";
import type { SpacecraftForceModel, ThrustCommand } from "./spacecraftDynamics";
import { eclipseGeometry, type EclipseGeometry, type EclipseModel } from "./eclipseEvents";
import { evaluateHarmonicGravity } from "./harmonicGravity";

const C = 299_792_458;
const AU = 149_597_870_700;
const G0 = 9.80665;

export interface ExponentialDensityParameters {
  readonly referenceAltitudeM: number;
  readonly referenceDensityKgPerM3: number;
  readonly scaleHeightM: number;
}

/** Spherical, constant-scale-height approximation, with altitude clamped at the surface. */
export function exponentialDensity({ referenceAltitudeM, referenceDensityKgPerM3, scaleHeightM }: ExponentialDensityParameters) {
  nonnegative(referenceAltitudeM, "Atmosphere reference altitude");
  nonnegative(referenceDensityKgPerM3, "Atmosphere reference density");
  if (!(Number.isFinite(scaleHeightM) && scaleHeightM > 0)) throw new RangeError("Atmosphere scale height must be positive");
  return (altitudeM: number) => referenceDensityKgPerM3 === 0 ? 0 :
    referenceDensityKgPerM3 * Math.exp((referenceAltitudeM - Math.max(0, altitudeM)) / scaleHeightM);
}

/** Uniform apparent solar disc; overlap is evaluated in the angular tangent plane. */
export function conicalShadowFactor({ separationRad: separation, sunAngularRadiusRad: sun,
  occulterAngularRadiusRad: occulter, occulterInFront }: Omit<EclipseGeometry, "phase">): number {
  if (!occulterInFront || occulter <= 0 || separation >= sun + occulter) return 1;
  if (occulter >= sun + separation) return 0;
  if (sun >= occulter + separation) return 1 - (occulter / sun) ** 2;
  const angle = (r: number, s: number) => Math.acos(Math.max(-1, Math.min(1,
    (separation ** 2 + r ** 2 - s ** 2) / (2 * separation * r))));
  const product = (-separation + sun + occulter) * (separation + sun - occulter) *
    (separation - sun + occulter) * (separation + sun + occulter);
  const overlap = sun ** 2 * angle(sun, occulter) + occulter ** 2 * angle(occulter, sun) -
    0.5 * Math.sqrt(Math.max(0, product));
  return Math.max(0, Math.min(1, 1 - overlap / (Math.PI * sun ** 2)));
}

export function finiteSolarDiscShadow(sunPositionAt: (time: number) => Vec3, occulterBodyId: string,
  occulterRadiusM: number, sunRadiusM = 695_700_000) {
  nonnegative(occulterRadiusM, "Occulter radius");
  if (!(Number.isFinite(sunRadiusM) && sunRadiusM > 0)) throw new RangeError("Solar radius must be positive");
  const model: EclipseModel = { shape: "sphere", illumination: "finite-sun-disc", correction: "geometric-NONE",
    frame: "ICRF", sunBodyId: "sun", sunRadiusKm: sunRadiusM / 1000,
    occulterBodyId, occulterRadiusKm: occulterRadiusM / 1000 };
  function geometry(time: number, [x, y, z]: Vec3) {
    const [sx, sy, sz] = sunPositionAt(time);
    return eclipseGeometry({ sunFromCraftKm: [(sx - x) / 1000, (sy - y) / 1000, (sz - z) / 1000],
      occulterFromCraftKm: [-x / 1000, -y / 1000, -z / 1000] }, model);
  }
  return {
    shadowFactorAt: (time: number, positionM: Vec3) => Math.hypot(...positionM) < occulterRadiusM ? 0 :
      conicalShadowFactor(geometry(time, positionM)),
    shadowClearanceAt: (time: number, positionM: Vec3) => {
      if (Math.hypot(...positionM) < occulterRadiusM) return -Math.PI;
      const g = geometry(time, positionM);
      return g.occulterInFront ? g.separationRad - g.sunAngularRadiusRad - g.occulterAngularRadiusRad : Math.PI;
    },
  };
}

function nonnegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(name + " must be finite and nonnegative");
}

function vector(value: Vec3, name: string): Vec3 {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(name + " must be a finite 3-vector");
  return value;
}

export function validateForceModel(model: SpacecraftForceModel): void {
  nonnegative(model.central.muM3PerSec2, "Central GM");
  nonnegative(model.central.radiusM, "Central radius");
  if (!Number.isFinite(model.dryMassKg) || model.dryMassKg <= 0) throw new RangeError("Dry mass must be positive");
  if (model.central.soiRadiusM !== undefined && !(Number.isFinite(model.central.soiRadiusM) && model.central.soiRadiusM > 0)) throw new RangeError("Invalid SOI radius");
  if (model.central.j2 !== undefined && !Number.isFinite(model.central.j2)) throw new RangeError("Invalid J2");
  const zonals = model.central.zonalCoefficients ?? [];
  if (zonals.length > 19 || !zonals.every(Number.isFinite)) throw new RangeError("Expected finite J2 through J20");
  for (const body of model.thirdBodies ?? []) nonnegative(body.muM3PerSec2, "Third-body GM");
  if (model.sun) {
    nonnegative(model.sun.areaM2 ?? 0, "SRP area");
    nonnegative(model.sun.coefficientOfReflectivity ?? 1, "SRP coefficient");
    nonnegative(model.sun.irradianceWPerM2 ?? 1361, "Irradiance");
  }
  if (model.atmosphere) {
    nonnegative(model.atmosphere.areaM2, "Drag area");
    nonnegative(model.atmosphere.dragCoefficient, "Drag coefficient");
    if (!Number.isFinite(model.atmosphere.rotationRadPerSec ?? 0)) throw new RangeError("Invalid atmosphere rotation");
  }
}

function pole(t: number, model: SpacecraftForceModel): Vec3 {
  const result = vector(model.central.poleAt?.(t) ?? [0,0,1], "Central pole");
  if (Math.abs(Math.hypot(...result) - 1) > 1e-10) throw new RangeError("Central pole must be a unit vector");
  return result;
}

/** Signed distance from the spherical centre to the Sun-craft segment, less radius.
 * This is an opaque sphere and point Sun model; it has no penumbra/refraction.
 */
export function eclipseClearance(t: number, state: Float64Array, model: SpacecraftForceModel): number {
  if (!model.sun) return Infinity;
  if (model.sun.shadowClearanceAt) return model.sun.shadowClearanceAt(t, [state[0]!, state[1]!, state[2]!]);
  const sun = vector(model.sun.positionAt(t), "Sun position");
  const delta = [state[0]! - sun[0], state[1]! - sun[1], state[2]! - sun[2]];
  const length2 = delta.reduce((sum,x) => sum + x*x, 0);
  if (length2 === 0) throw new RangeError("Spacecraft coincides with Sun source");
  const fraction = Math.max(0, Math.min(1, -sun.reduce((sum,x,i) => sum + x*delta[i]!,0) / length2));
  return Math.hypot(...sun.map((x,i) => x + fraction*delta[i]!)) - model.central.radiusM;
}

export function thrustCommand(t: number, state: Float64Array, model: SpacecraftForceModel, fuel: boolean): ThrustCommand {
  const requested = model.thrust(t, state);
  vector(requested.thrustN, "Thrust");
  const magnitude = Math.hypot(...requested.thrustN);
  if (magnitude > 0 && !(requested.ispS > 0 && Number.isFinite(requested.ispS))) throw new RangeError("Active thrust requires positive finite Isp");
  return fuel ? requested : {thrustN:[0,0,0], ispS:requested.ispS};
}

/** SI point mass, unnormalised zonals, static-centre 1PN, tides, cannonball SRP and drag. */
export function spacecraftDerivative(t: number, state: Float64Array, out: Float64Array, model: SpacecraftForceModel, fuel: boolean): void {
  if (!state.every(Number.isFinite)) throw new RangeError("Spacecraft state must be finite");
  const rvec: Vec3 = [state[0]!,state[1]!,state[2]!];
  const v = [state[3]!,state[4]!,state[5]!];
  const r = Math.hypot(...rvec);
  if (!(r > 0)) throw new RangeError("Spacecraft cannot occupy the central origin");
  // Trial stages may cross the fuel root; the accepted step is truncated there.
  const mass = Math.max(model.dryMassKg, state[6]!);
  const harmonic = model.central.harmonicGravity;
  const mu = harmonic?.muM3PerSec2 ?? model.central.muM3PerSec2;
  const acceleration = harmonic ? [...evaluateHarmonicGravity(harmonic, rvec, t).accelerationMPerSec2] :
    rvec.map(x => -mu*x/r**3);
  const axis = harmonic ? harmonic.poleAt(t) : pole(t, model);
  const s = rvec.reduce((sum,x,i) => sum + x*axis[i]!,0)/r;
  const zonals = harmonic ? [] : model.central.zonalCoefficients ?? [model.central.j2 ?? 0];
  let pnMinus2 = 1, pnMinus1 = s, dpMinus2 = 0, dpMinus1 = 1;
  for (let n = 2; n <= zonals.length + 1; n++) {
    const pn = ((2*n-1)*s*pnMinus1 - (n-1)*pnMinus2)/n;
    const dp = ((2*n-1)*(pnMinus1+s*dpMinus1) - (n-1)*dpMinus2)/n;
    const factor = mu/r**3 * zonals[n-2]! * (model.central.radiusM/r)**n;
    for (let i=0;i<3;i++) acceleration[i] += factor * (((n+1)*pn+s*dp)*rvec[i]! - r*dp*axis[i]!);
    [pnMinus2,pnMinus1,dpMinus2,dpMinus1]=[pnMinus1,pn,dpMinus1,dp];
  }
  if (model.central.includeSchwarzschild1PN) {
    const speed2 = v.reduce((sum,x)=>sum+x*x,0);
    const rv = rvec.reduce((sum,x,i)=>sum+x*v[i]!,0);
    for(let i=0;i<3;i++) acceleration[i] += mu/(C*C*r**3) * ((4*mu/r-speed2)*rvec[i]!+4*rv*v[i]!);
  }
  for (const body of model.thirdBodies ?? []) {
    const third = vector(body.stateAt(t).positionM, "Third-body position");
    const delta = third.map((x,i)=>x-rvec[i]!);
    const distance = Math.hypot(...delta), centreDistance = Math.hypot(...third);
    const softening = body.distanceSofteningM ?? 0;
    const exclusion = body.distanceExclusionRadiusM ?? 0;
    if (!(centreDistance > 0) || (!(distance > 0) && !(softening > 0 || exclusion > 0))) throw new RangeError("Singular third-body geometry");
    let directScale = 0;
    if (distance > exclusion) {
      const transition = exclusion > 0 ? Math.min(1, Math.max(0, (distance-exclusion)/exclusion)) : 1;
      directScale = transition*transition*(3-2*transition);
    }
    const softenedDistance = Math.sqrt(distance*distance + softening**2);
    const directTerm = directScale > 0 && softenedDistance > 0 ? delta.map(value => directScale*value/softenedDistance**3) : [0,0,0];
    for(let i=0;i<3;i++) acceleration[i] += body.muM3PerSec2 * (directTerm[i]! - third[i]!/centreDistance**3);
  }
  const visibility = model.sun && (model.sun.areaM2 ?? 0) > 0
    ? model.sun.shadowFactorAt?.(t, rvec) ?? Number(eclipseClearance(t,state,model) > 0) : 0;
  if (!(visibility >= 0 && visibility <= 1)) throw new RangeError("Solar visibility must lie between zero and one");
  if (model.sun && visibility > 0) {
    const sun = vector(model.sun.positionAt(t), "Sun position");
    const away = rvec.map((x,i)=>x-sun[i]!);
    const distance = Math.hypot(...away);
    if (!(distance > 0)) throw new RangeError("Singular SRP geometry");
    const pressure = (model.sun.irradianceWPerM2 ?? 1361)/C;
    const factor = visibility * (pressure*(model.sun.coefficientOfReflectivity ?? 1)*model.sun.areaM2!/mass * (AU/distance)**2/distance);
    for(let i=0;i<3;i++) acceleration[i] += factor*away[i]!;
  }
  if (model.atmosphere) {
    const density = model.atmosphere.densityKgPerM3(r-model.central.radiusM,t);
    nonnegative(density,"Atmosphere density");
    const omega = model.atmosphere.rotationRadPerSec ?? 0;
    const relativeV = [
      v[0]! - omega*(axis[1]*rvec[2]!-axis[2]*rvec[1]!),
      v[1]! - omega*(axis[2]*rvec[0]!-axis[0]*rvec[2]!),
      v[2]! - omega*(axis[0]*rvec[1]!-axis[1]*rvec[0]!),
    ];
    const factor = -0.5*density*model.atmosphere.dragCoefficient*model.atmosphere.areaM2*Math.hypot(...relativeV)/mass;
    for(let i=0;i<3;i++) acceleration[i] += factor*relativeV[i]!;
  }
  const command = thrustCommand(t,state,model,fuel);
  for(let i=0;i<3;i++) {
    out[i]=v[i]!;
    out[i+3]=acceleration[i]!+command.thrustN[i]!/mass;
  }
  const force = Math.hypot(...command.thrustN);
  out[6] = force > 0 ? -force/(command.ispS*G0) : 0;
  if (!out.every(Number.isFinite)) throw new RangeError("Nonfinite spacecraft force");
}
