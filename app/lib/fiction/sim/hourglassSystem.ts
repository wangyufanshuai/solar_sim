import { FICTION_SI, type FictionBody, type FictionBodyState, type FictionVector3 } from "./fictionReplayContract";
import type { NewtonianBody, NewtonianSnapshot, Vector3 } from "./regularizedChain";

export const HOURGLASS_G = 4 * Math.PI ** 2;
export const HANHAI_ID = "fiction:planet/hanhai";
export const HOURGLASS_ID = "fiction:system/hourglass";
export const HANHAI_SPIN_PERIOD_S = 31 * 3600;
export const HANHAI_OBLIQUITY_DEG = 18;

const counterfactual = true as const;
const starSource = {counterfactual, parameterSource: "X0 §4.2"};
const planetSource = {counterfactual, parameterSource: "X0 §4.4 and X1 approved large-moon configuration"};
const solarRadiusM = 695_700_000, solarLuminosityW = 3.828e26;
// Nominal Earth-to-Sun mass ratio from the IAU B3 mass parameters.
const earthMassSolar = 3.986004e14 / 1.3271244e20;

export const HOURGLASS_BODIES = [
  {...starSource, id:"fiction:star/heng", kind:"star", name:"衡", massSolar:0.95, radiusM:0.96*solarRadiusM, luminosityW:0.81*solarLuminosityW, effectiveTemperatureK:5600},
  {...starSource, id:"fiction:star/banhuo", kind:"star", name:"伴火", massSolar:0.70, radiusM:0.75*solarRadiusM, luminosityW:0.24*solarLuminosityW, effectiveTemperatureK:4660},
  {...starSource, id:"fiction:star/youtong", kind:"star", name:"游瞳", massSolar:0.35, radiusM:0.34*solarRadiusM, luminosityW:0.021*solarLuminosityW, effectiveTemperatureK:3750},
  {...planetSource, id:HANHAI_ID, kind:"planet", name:"旱海", massSolar:0.8*earthMassSolar, radiusM:0.93*6_378_100},
  {counterfactual, parameterSource:"X1 illustrative large-moon parameters", id:"fiction:moon/hanhai", primaryId:HANHAI_ID,
    kind:"moon", name:"旱海卫星", massSolar:0.0123*earthMassSolar, radiusM:1_737_400},
] satisfies readonly FictionBody[];

interface RelativeOrbit {
  readonly semimajorAxisAu: number;
  readonly eccentricity: number;
  readonly inclinationDeg: number;
  readonly anomalyDeg: number;
}

export const HOURGLASS_ORBITS = {
  innerStars: {semimajorAxisAu:10, eccentricity:0.20, inclinationDeg:0, anomalyDeg:180},
  outerStar: {semimajorAxisAu:64, eccentricity:0.40, inclinationDeg:15, anomalyDeg:180},
  planetMoonAroundHeng: {semimajorAxisAu:0.80, eccentricity:0, inclinationDeg:3, anomalyDeg:0},
  moonAroundHanhai: {semimajorAxisAu:384_400_000/FICTION_SI.metresPerAu, eccentricity:0, inclinationDeg:3, anomalyDeg:0},
} satisfies Record<string, RelativeOrbit>;

interface State {
  readonly position: Vector3;
  readonly velocity: Vector3;
}

function addScaled(a: Vector3, b: Vector3, factor: number): Vector3 {
  return [a[0] + factor*b[0], a[1] + factor*b[1], a[2] + factor*b[2]];
}
function offset(a: State, b: State, factor: number): State {
  return {position:addScaled(a.position,b.position,factor), velocity:addScaled(a.velocity,b.velocity,factor)};
}

const zero = {position:[0,0,0], velocity:[0,0,0]} as const;
const radians = (degrees: number) => degrees * Math.PI / 180;

function relativeKepler(orbit: RelativeOrbit, totalMass: number): State {
  const {semimajorAxisAu, eccentricity, inclinationDeg, anomalyDeg} = orbit;
  const semilatus = semimajorAxisAu * (1 - eccentricity ** 2);
  const anomaly = radians(anomalyDeg), inclination = radians(inclinationDeg);
  // All nodes and arguments of periapsis are zero in the X0 inner-binary frame.
  const cos = Math.cos(anomaly), sin = anomalyDeg === 180 ? 0 : Math.sin(anomaly);
  const radius = semilatus / (1 + eccentricity*cos);
  const speed = Math.sqrt(HOURGLASS_G * totalMass / semilatus);
  const lift = (x: number, y: number): Vector3 => [x, y*Math.cos(inclination), y*Math.sin(inclination)];
  return {position:lift(radius*cos,radius*sin), velocity:lift(-speed*sin,speed*(eccentricity+cos))};
}

export function hourglassInitialBodies(
  mode: "all" | "stars" = "all",
  outerPositionOffsetAu?: Vector3,
  outerSemimajorAxisAu = HOURGLASS_ORBITS.outerStar.semimajorAxisAu,
): NewtonianBody[] {
  const [a,b,c,planet,moon] = HOURGLASS_BODIES.map(body => body.massSolar) as [number,number,number,number,number];
  const innerMass = a+b, starsMass = innerMass+c;
  const inner = relativeKepler(HOURGLASS_ORBITS.innerStars, innerMass);
  if (!(outerSemimajorAxisAu > 0) || !Number.isFinite(outerSemimajorAxisAu)) {
    throw new RangeError("Outer stellar semimajor axis must be positive and finite");
  }
  const outer = relativeKepler({...HOURGLASS_ORBITS.outerStar, semimajorAxisAu:outerSemimajorAxisAu}, starsMass);
  const innerCenter = offset(zero, outer, -c/starsMass);
  const states = [
    offset(innerCenter, inner, -b/innerMass),
    offset(innerCenter, inner, a/innerMass),
    offset(zero, outer, innerMass/starsMass),
  ];
  if (outerPositionOffsetAu) {
    const exterior = states[2]!;
    states[2] = {...exterior, position:addScaled(exterior.position, outerPositionOffsetAu, 1)};
  }
  if (mode === "all") {
    const localMass = planet + moon;
    const aroundHeng = relativeKepler(HOURGLASS_ORBITS.planetMoonAroundHeng, a + localMass);
    const localCenter = offset(states[0]!, aroundHeng, 1);
    const lunar = relativeKepler(HOURGLASS_ORBITS.moonAroundHanhai, localMass);
    states.push(offset(localCenter,lunar,-moon/localMass), offset(localCenter,lunar,planet/localMass));
  }
  const bodies = states.map((state, i) => ({...state, mass:HOURGLASS_BODIES[i]!.massSolar}));
  const mass = bodies.reduce((sum, body) => sum + body.mass, 0);
  const center = bodies.reduce<State>((sum, body) => offset(sum, body, body.mass/mass), zero);
  return bodies.map(body => ({...offset(body,center,-1), mass:body.mass}));
}

export function hourglassReplayStates({bodies}: NewtonianSnapshot): FictionBodyState[] {
  return bodies.map((body, index) => ({
    id:HOURGLASS_BODIES[index]!.id, posAu:body.position, velAuPerJulianYear:body.velocity,
  }));
}

export const HANHAI_SPIN_AXIS: FictionVector3 = [
  Math.sin(radians(HANHAI_OBLIQUITY_DEG)),
  -Math.cos(radians(HANHAI_OBLIQUITY_DEG))*Math.sin(radians(HOURGLASS_ORBITS.planetMoonAroundHeng.inclinationDeg)),
  Math.cos(radians(HANHAI_OBLIQUITY_DEG))*Math.cos(radians(HOURGLASS_ORBITS.planetMoonAroundHeng.inclinationDeg)),
];
