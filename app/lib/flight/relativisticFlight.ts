import type { LocalRelativisticMode, LocalRelativisticSample, LocalRelativisticTrajectory, Vec3 } from "../astro/contract";

export const SPEED_OF_LIGHT_M_PER_S = 299_792_458;
export const STANDARD_GRAVITY_M_PER_S2 = 9.80665;
/** IAU L_G, used here as the conventional geoid effective potential W_0/c^2. */
export const GEOID_POTENTIAL_OVER_C2 = 6.969290134e-10;

export interface ClockRateResult {
  readonly fractionalRate: number;
  readonly driftUsPerDay: number;
  readonly orbitalGravitationalRate: number;
  readonly orbitalKinematicRate: number;
  readonly referenceGravitationalRate: number;
  readonly gravitationalDriftUsPerDay: number;
  readonly kinematicDriftUsPerDay: number;
  readonly model: "weak-field-static-plus-kinematic";
}
export interface LightTimeResult { readonly geometricSeconds: number; readonly shapiroSeconds: number; readonly totalSeconds: number; readonly centralMuM3PerSec2: number; readonly model: "schwarzschild-one-way"; }
export interface GeoidClockRateResult {
  readonly fractionalRate: number;
  readonly driftUsPerDay: number;
  /** Frequency preset has the opposite sign to the clock's uncorrected rate gain. */
  readonly frequencyPresetFractionalRate: number;
  readonly orbitalRate: number;
  readonly geoidRate: number;
  readonly semiMajorAxisM: number;
  readonly centralMuM3PerSec2: number;
  readonly geoidPotentialOverC2: number;
  readonly model: "weak-field-geoid-plus-kinematic";
}
/** The direction of travel stays fixed while the signed proper acceleration reverses at the midpoint. */
export interface FlipRelativisticTrajectory extends Omit<LocalRelativisticTrajectory, "mode"> {
  readonly mode: "hypothetical-1g-flip";
}
export type RelativisticTrajectorySample = LocalRelativisticSample;
export type RelativisticTrajectory = LocalRelativisticTrajectory | FlipRelativisticTrajectory;
export type RelativisticFlightMode = RelativisticTrajectory["mode"];
export interface ConstantProperAccelerationState {
  readonly properTimeS: number;
  readonly coordinateTimeS: number;
  readonly positionM: number;
  readonly velocityMPerSec: number;
  readonly beta: number;
  readonly gamma: number;
  readonly properAccelerationMPerSec2: number;
  readonly mode: LocalRelativisticMode;
}
export type Direction3 = Vec3;
export interface AberrationResult {
  /** Photon propagation direction in the inertial frame, from source toward observer. */
  readonly labPhotonDirection: Direction3;
  /** The same photon propagation direction measured in the observer rest frame. */
  readonly observerPhotonDirection: Direction3;
  /** Apparent source direction in the observer rest frame, opposite to photon propagation. */
  readonly observerSourceDirection: Direction3;
  /** Observed photon frequency divided by the inertial-frame frequency. */
  readonly frequencyRatio: number;
  readonly beta: number;
  readonly gamma: number;
  readonly model: "special-relativistic-aberration";
}

function finite(value: number, label: string): number { if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`); return value; }
function positive(value: number, label: string): number { if (!(finite(value,label)>0)) throw new RangeError(`${label} must be positive`); return value; }
function normaliseDirection(vector: Direction3, label: string): Direction3 {
  const x=finite(vector[0],`${label}.x`), y=finite(vector[1],`${label}.y`), z=finite(vector[2],`${label}.z`);
  const scale=Math.max(Math.abs(x),Math.abs(y),Math.abs(z));
  if (!(scale>0)) throw new RangeError(`${label} must be nonzero`);
  const length=Math.hypot(x/scale,y/scale,z/scale);
  return [x/scale/length,y/scale/length,z/scale/length];
}

/** Weak-field gravitational plus kinetic proper-time rate for a circular orbit. */
export function gpsClockRate(centralMuM3PerSec2: number, orbitalRadiusM: number, referenceRadiusM: number): ClockRateResult {
  const mu=positive(centralMuM3PerSec2,"Central GM"), radius=positive(orbitalRadiusM,"Orbital radius"), reference=positive(referenceRadiusM,"Reference radius"), c2=SPEED_OF_LIGHT_M_PER_S**2;
  const orbitalGravitationalRate=-mu/radius/c2;
  const orbitalKinematicRate=-mu/(2*radius)/c2;
  const referenceGravitationalRate=-mu/reference/c2;
  const gravitationalDifference=orbitalGravitationalRate-referenceGravitationalRate;
  const fractionalRate=gravitationalDifference+orbitalKinematicRate;
  const toUsPerDay=(rate:number)=>rate*86400*1e6;
  return { fractionalRate, driftUsPerDay:toUsPerDay(fractionalRate), orbitalGravitationalRate, orbitalKinematicRate, referenceGravitationalRate, gravitationalDriftUsPerDay:toUsPerDay(gravitationalDifference), kinematicDriftUsPerDay:toUsPerDay(orbitalKinematicRate), model:"weak-field-static-plus-kinematic" };
}

/** Orbit-averaged O(c^-2) rate relative to the conventional geoid, Ashby & Nelson eq. (2.5). */
export function gpsGeoidClockRate(
  semiMajorAxisM=26_560_000,
  centralMuM3PerSec2=3.986004418e14,
  geoidPotentialOverC2=GEOID_POTENTIAL_OVER_C2,
): GeoidClockRateResult {
  const radius=positive(semiMajorAxisM,"Semi-major axis");
  const mu=positive(centralMuM3PerSec2,"Central GM");
  const potential=positive(geoidPotentialOverC2,"Geoid potential over c squared");
  const orbitalRate=-1.5*(mu/radius)/SPEED_OF_LIGHT_M_PER_S**2;
  const geoidRate=-potential;
  const fractionalRate=orbitalRate-geoidRate;
  return {fractionalRate,driftUsPerDay:fractionalRate*86400*1e6,
    frequencyPresetFractionalRate:-fractionalRate,orbitalRate,geoidRate,
    semiMajorAxisM:radius,centralMuM3PerSec2:mu,geoidPotentialOverC2:potential,
    model:"weak-field-geoid-plus-kinematic"};
}

/** First post-Newtonian, one-way static monopole delay (IERS 2010 eq. 11.17, one mass). */
export function shapiroDelaySeconds(centralMuM3PerSec2: number, emitterRadiusM: number, receiverRadiusM: number, separationM: number): LightTimeResult {
  const mu=positive(centralMuM3PerSec2,"Central GM"), r1=positive(emitterRadiusM,"Emitter radius"), r2=positive(receiverRadiusM,"Receiver radius"), R=finite(separationM,"Separation");
  if (R<0) throw new RangeError("Separation must be nonnegative");
  if (R < Math.abs(r1-r2) || R >= r1+r2) throw new RangeError("Light path geometry is invalid");
  const geometricSeconds=R/SPEED_OF_LIGHT_M_PER_S;
  const shapiroSeconds=2*mu/SPEED_OF_LIGHT_M_PER_S**3*Math.log1p(2*R/(r1+r2-R));
  if (!Number.isFinite(shapiroSeconds)) throw new RangeError("Light time is outside the finite numeric range");
  return { geometricSeconds, shapiroSeconds, totalSeconds:geometricSeconds+shapiroSeconds, centralMuM3PerSec2:mu, model:"schwarzschild-one-way" };
}

/** Closed-form 1D constant-proper-acceleration worldline from rest at the origin. */
export function constantProperAcceleration(properTimeS: number, properAccelerationMPerSec2=STANDARD_GRAVITY_M_PER_S2): ConstantProperAccelerationState {
  const tau=finite(properTimeS,"Proper time"), a=positive(properAccelerationMPerSec2,"Proper acceleration");
  if (tau<0) throw new RangeError("Proper time must be nonnegative");
  const rapidity=(a/SPEED_OF_LIGHT_M_PER_S)*tau;
  const coordinateTimeS=tau*(rapidity===0 ? 1 : Math.sinh(rapidity)/rapidity);
  // sinh(eta)*tanh(eta/2) = cosh(eta)-1 without small-eta cancellation.
  const positionM=(SPEED_OF_LIGHT_M_PER_S*Math.tanh(rapidity/2))*coordinateTimeS;
  const beta=Math.tanh(rapidity), velocityMPerSec=SPEED_OF_LIGHT_M_PER_S*beta, gamma=Math.cosh(rapidity);
  if (![coordinateTimeS,positionM,velocityMPerSec,beta,gamma].every(Number.isFinite)) throw new RangeError("Relativistic state is outside the finite numeric range");
  if (beta>=1 || velocityMPerSec>=SPEED_OF_LIGHT_M_PER_S) throw new RangeError("Speed is indistinguishable from c at float64 precision");
  return {properTimeS:tau,coordinateTimeS,positionM,velocityMPerSec,beta,gamma,properAccelerationMPerSec2:a,mode:"hypothetical-constant-proper-acceleration"};
}

export function constantProperAccelerationFromCoordinateTime(coordinateTimeS: number, properAccelerationMPerSec2=STANDARD_GRAVITY_M_PER_S2): ConstantProperAccelerationState {
  const t=finite(coordinateTimeS,"Coordinate time"), a=positive(properAccelerationMPerSec2,"Proper acceleration");
  if (t<0) throw new RangeError("Coordinate time must be nonnegative");
  const scaledTime=(a/SPEED_OF_LIGHT_M_PER_S)*t;
  const gamma=Math.hypot(1,scaledTime), beta=scaledTime/gamma;
  const properTimeS=t*(scaledTime===0 ? 1 : Math.asinh(scaledTime)/scaledTime);
  const positionM=(SPEED_OF_LIGHT_M_PER_S*(scaledTime/(gamma+1)))*t;
  const velocityMPerSec=SPEED_OF_LIGHT_M_PER_S*beta;
  if (![properTimeS,positionM,velocityMPerSec,beta,gamma].every(Number.isFinite) || beta>=1 || velocityMPerSec>=SPEED_OF_LIGHT_M_PER_S) throw new RangeError("Relativistic state is outside the float64 domain");
  return {properTimeS,coordinateTimeS:t,positionM,velocityMPerSec,beta,gamma,properAccelerationMPerSec2:a,mode:"hypothetical-constant-proper-acceleration"};
}

function localTrajectory<Mode extends RelativisticFlightMode>(
  samples: LocalRelativisticSample[],
  properAccelerationMPerSec2: number,
  mode: Mode,
) {
  return {
    samples, properAccelerationMPerSec2, referenceFrame: "local-inertial", origin: "initial-rest-event",
    travelAxisLocal: [1, 0, 0], units: { time: "s", position: "m", velocity: "m/s", acceleration: "m/s^2" },
    provenance: { source: "closed-form", model: "flat-spacetime-hyperbolic-worldline", includesGravity: false },
    mode,
  } as const;
}

/** Sample the analytic worldline while preserving both time coordinates in every sample. */
export function constantProperAccelerationTrajectory(properDurationS: number, sampleCount: number, properAccelerationMPerSec2=STANDARD_GRAVITY_M_PER_S2): LocalRelativisticTrajectory {
  const duration=finite(properDurationS,"Proper duration"), count=finite(sampleCount,"Sample count"), a=positive(properAccelerationMPerSec2,"Proper acceleration");
  if (duration<=0) throw new RangeError("Trajectory proper duration must be positive");
  if (!Number.isSafeInteger(count) || count<2) throw new RangeError("Sample count must be a safe integer of at least two");
  const samples=Array.from({length:count},(_,index):LocalRelativisticSample=>{
    const state=constantProperAcceleration(duration*(index/(count-1)),a);
    return {properTimeS:state.properTimeS,coordinateTimeS:state.coordinateTimeS,
      posM:[state.positionM,0,0],velMPerSec:[state.velocityMPerSec,0,0],beta:state.beta,gamma:state.gamma};
  });
  return localTrajectory(samples, a, "hypothetical-constant-proper-acceleration");
}

/** Uniform proper-time samples of the two hyperbolae, with their shared midpoint stored once. */
export function flipProperAccelerationTrajectory(
  distanceM: number,
  samplesPerLeg: number,
  properAccelerationMPerSec2 = STANDARD_GRAVITY_M_PER_S2,
): FlipRelativisticTrajectory {
  const distance = positive(distanceM, "Target distance");
  const acceleration = positive(properAccelerationMPerSec2, "Proper acceleration");
  if (!Number.isSafeInteger(samplesPerLeg) || samplesPerLeg < 2) {
    throw new RangeError("Samples per leg must be a safe integer of at least two");
  }
  const c = SPEED_OF_LIGHT_M_PER_S;
  const gammaMinusOne = (distance / 2) * (acceleration / c ** 2);
  // arcosh(1 + q) = 2 asinh(sqrt(q / 2)), including the small-distance limit.
  const halfRapidity = 2 * Math.asinh(Math.sqrt(gammaMinusOne / 2));
  const halfProperTime = (c / acceleration) * halfRapidity;
  const midpoint = constantProperAcceleration(halfProperTime, acceleration);
  const totalCoordinateTime = 2 * midpoint.coordinateTimeS;
  if (!(halfProperTime > 0) || !Number.isFinite(totalCoordinateTime)) {
    throw new RangeError("Flip duration is outside the float64 domain");
  }
  const intervals = samplesPerLeg - 1;
  const samples = Array.from({ length: 2 * intervals + 1 }, (_, index): LocalRelativisticSample => {
    const decelerating = index > intervals;
    const mirroredIndex = decelerating ? 2 * intervals - index : index;
    const state = index === intervals
      ? midpoint
      : constantProperAcceleration(halfProperTime * (mirroredIndex / intervals), acceleration);
    // In the second half x(tau) = D - x_+(tau_total - tau). Its velocity is forward
    // and identical to the accelerating branch at the shared turnaround event.
    const position = decelerating ? distance - state.positionM : state.positionM;
    return {
      properTimeS: decelerating ? 2 * halfProperTime - state.properTimeS : state.properTimeS,
      coordinateTimeS: decelerating ? totalCoordinateTime - state.coordinateTimeS : state.coordinateTimeS,
      posM: [index === intervals ? distance / 2 : position, 0, 0],
      velMPerSec: [state.velocityMPerSec, 0, 0],
      beta: state.beta,
      gamma: state.gamma,
    };
  });
  return localTrajectory(samples, acceleration, "hypothetical-1g-flip");
}

/**
 * Transform a photon propagation direction from an inertial frame into the observer rest frame.
 * The observer velocity is measured in the inertial frame and the returned source direction is
 * opposite to the transformed photon propagation direction.
 */
export function aberratePhotonDirection(labPhotonDirection: Direction3, observerVelocityMPerSec: Direction3): AberrationResult {
  const direction=normaliseDirection(labPhotonDirection,"Photon direction");
  const velocity:[number,number,number]=[
    finite(observerVelocityMPerSec[0],"Observer velocity.x"),
    finite(observerVelocityMPerSec[1],"Observer velocity.y"),
    finite(observerVelocityMPerSec[2],"Observer velocity.z"),
  ];
  const betaVector:Direction3=[velocity[0]/SPEED_OF_LIGHT_M_PER_S,velocity[1]/SPEED_OF_LIGHT_M_PER_S,velocity[2]/SPEED_OF_LIGHT_M_PER_S];
  const betaSquared=betaVector[0]**2+betaVector[1]**2+betaVector[2]**2;
  if (!(betaSquared<1)) throw new RangeError("Observer speed must be below the speed of light");
  const beta=Math.sqrt(betaSquared), gamma=1/Math.sqrt(1-betaSquared), dot=betaVector[0]*direction[0]+betaVector[1]*direction[1]+betaVector[2]*direction[2];
  const frequencyRatio=gamma*(1-dot);
  // (gamma-1)/beta^2 = gamma^2/(gamma+1) also holds in the beta -> 0 limit.
  const longitudinalScale=gamma*(gamma/(gamma+1)*dot-1);
  const transformed:Direction3=[
    direction[0]+longitudinalScale*betaVector[0],
    direction[1]+longitudinalScale*betaVector[1],
    direction[2]+longitudinalScale*betaVector[2],
  ];
  const observerPhotonDirection=normaliseDirection(transformed,"Transformed photon direction");
  const observerSourceDirection:Direction3=[-observerPhotonDirection[0],-observerPhotonDirection[1],-observerPhotonDirection[2]];
  return {labPhotonDirection:direction,observerPhotonDirection,observerSourceDirection,frequencyRatio,beta,gamma,model:"special-relativistic-aberration"};
}

function worldlineRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RangeError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function worldlineVector(value: unknown, label: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(`${label} must contain three finite numbers`);
  return value as unknown as Vec3;
}

/**
 * Validate the R6 data boundary without modifying the input. Throws RangeError on failure.
 * Published JSON must use requireSampling; this checks shape and physical conventions,
 * while the independent numerical error report remains the accuracy evidence.
 */
export function validateLocalRelativisticTrajectory(
  input: unknown,
  options: { readonly requireSampling?: boolean; readonly mode: FlipRelativisticTrajectory["mode"] },
): FlipRelativisticTrajectory;
export function validateLocalRelativisticTrajectory(
  input: unknown,
  options?: { readonly requireSampling?: boolean; readonly mode?: LocalRelativisticMode },
): LocalRelativisticTrajectory;
export function validateLocalRelativisticTrajectory(
  input: unknown,
  options: { readonly requireSampling?: boolean; readonly mode?: RelativisticFlightMode } = {},
): RelativisticTrajectory {
  const data=worldlineRecord(input,"Local worldline");
  const mode = options.mode ?? "hypothetical-constant-proper-acceleration";
  const flip = mode === "hypothetical-1g-flip";
  const rejectForeignFields=(record: Record<string, unknown>, label: string) => {
    for (const key of ["tdb","utc","tt","tai","scale","frame","massKg","thrustN","attitude"]) {
      if (key in record) throw new RangeError(`${label} must not contain ${key}`);
    }
  };
  rejectForeignFields(data,"Local worldline");
  const units=worldlineRecord(data.units,"Local units"), provenance=worldlineRecord(data.provenance,"Local provenance");
  if (units.time!=="s" || units.position!=="m" || units.velocity!=="m/s" || units.acceleration!=="m/s^2") throw new RangeError("Local worldline units must be SI");
  if ((!flip && mode !== "hypothetical-constant-proper-acceleration") || data.mode !== mode || data.referenceFrame!=="local-inertial" || data.origin!=="initial-rest-event") throw new RangeError("Invalid local worldline mode, frame or origin");
  if (provenance.source!=="closed-form" || provenance.model!=="flat-spacetime-hyperbolic-worldline" || provenance.includesGravity!==false) throw new RangeError("Invalid local worldline provenance");
  positive(data.properAccelerationMPerSec2 as number,"Local proper acceleration");
  const axis=worldlineVector(data.travelAxisLocal,"Local travel axis");
  if (Math.abs(Math.hypot(...axis)-1)>1e-12) throw new RangeError("Local travel axis must be a unit vector");
  if (!Array.isArray(data.samples) || data.samples.length<2) throw new RangeError("Local worldline requires at least two samples");
  if (flip && data.samples.length < 3) throw new RangeError("A flip worldline needs departure, turnaround and arrival samples");
  const collinear=(vector: Vec3): boolean => {
    const norm=Math.hypot(...vector);
    const cross=Math.hypot(vector[1]*axis[2]-vector[2]*axis[1],vector[2]*axis[0]-vector[0]*axis[2],vector[0]*axis[1]-vector[1]*axis[0]);
    const along=vector[0]*axis[0]+vector[1]*axis[1]+vector[2]*axis[2];
    return Number.isFinite(norm) && cross<=1e-12*norm && along>=0;
  };
  const agrees=(actual: number,expected: number): boolean => Math.abs(actual-expected)<=1e-12*Math.max(Math.abs(actual),Math.abs(expected));
  let previousTau=-Infinity,previousTime=-Infinity;
  for (let index=0;index<data.samples.length;index++) {
    const sample=worldlineRecord(data.samples[index],`Local sample ${index}`);
    rejectForeignFields(sample,`Local sample ${index}`);
    const tau=finite(sample.properTimeS as number,"Ship clock"), time=finite(sample.coordinateTimeS as number,"Reference clock");
    const pos=worldlineVector(sample.posM,"Local position"), vel=worldlineVector(sample.velMPerSec,"Local velocity");
    const beta=finite(sample.beta as number,"Local beta"), gamma=finite(sample.gamma as number,"Local gamma");
    if (index===0 && (tau!==0 || time!==0 || Math.hypot(...pos)!==0 || Math.hypot(...vel)!==0)) throw new RangeError("Local sample zero must be the initial rest event");
    if (!(tau>previousTau && time>previousTime && time>=tau)) throw new RangeError("Local clocks must increase strictly with reference time >= proper time");
    if (!(beta>=0 && beta<1 && gamma>=1) || !agrees(Math.hypot(...vel)/SPEED_OF_LIGHT_M_PER_S,beta) || !agrees(gamma,1/Math.sqrt((1-beta)*(1+beta)))) throw new RangeError("Local velocity, beta and gamma are inconsistent");
    if (!collinear(pos) || !collinear(vel)) throw new RangeError("Local position and velocity must follow the travel axis");
    if (flip && index === data.samples.length - 1 && (beta >= 1e-12 || Math.hypot(...pos) === 0)) {
      throw new RangeError("A flip worldline must finish at a displaced final rest event");
    }
    previousTau=tau; previousTime=time;
  }
  if (options.requireSampling && data.sampling===undefined) throw new RangeError("Published local worldline requires sampling metadata");
  if (data.sampling!==undefined) {
    const sampling=worldlineRecord(data.sampling,"Local sampling");
    if (sampling.sampleCount!==data.samples.length || !["proper-time","coordinate-time"].includes(sampling.parameter as string) || sampling.interpolation!=="coordinate-time cubic Hermite") throw new RangeError("Local sampling does not match the sample set");
    if (finite(sampling.maximumMidpointPositionErrorM as number,"Midpoint position error")<0 || finite(sampling.maximumMidpointProperTimeErrorS as number,"Midpoint proper-time error")<0) throw new RangeError("Local sampling errors must be nonnegative");
  }
  return input as RelativisticTrajectory;
}
