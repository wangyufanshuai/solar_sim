import type { Vec3 } from "../astro/contract";

export interface GravityAssistRequest {
  readonly bodyId: string;
  readonly bodyRadiusKm: number;
  readonly bodyMuKm3PerSec2: number;
  readonly bodyVelocityKmPerSec: Vec3;
  /** Incoming hyperbolic excess velocity relative to the flyby body. */
  readonly incomingVInfKmPerSec: Vec3;
  readonly periapsisRadiusKm: number;
  /** Unit normal of the B-plane rotation; it must be perpendicular to incoming v∞. */
  readonly turnSign?: 1 | -1;
  readonly flybyAxis: Vec3;
}

export interface GravityAssistCandidate {
  readonly bodyId: string;
  readonly periapsisRadiusKm: number;
  readonly periapsisAltitudeKm: number;
  readonly eccentricity: number;
  readonly impactParameterKm: number;
  readonly turnAngleRad: number;
  readonly incomingVInfKmPerSec: number;
  readonly outgoingVInfKmPerSec: number;
  readonly equivalentVelocityChangeKmPerSec: number;
  readonly incomingHeliocentricVelocityKmPerSec: Vec3;
  readonly outgoingHeliocentricVelocityKmPerSec: Vec3;
  readonly status: "valid";
}

function finiteVector(value: readonly number[], label: string): Vec3 {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(`${label} must be finite and three-dimensional`);
  return [value[0]!, value[1]!, value[2]!];
}
function dot(a: Vec3, b: Vec3): number { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
function norm(a: Vec3): number { return Math.hypot(...a); }
function add(a: Vec3, b: Vec3): Vec3 { return [a[0]+b[0],a[1]+b[1],a[2]+b[2]]; }
function subtract(a: Vec3, b: Vec3): Vec3 { return [a[0]-b[0],a[1]-b[1],a[2]-b[2]]; }
function scale(a: Vec3, factor: number): Vec3 { return [a[0]*factor,a[1]*factor,a[2]*factor]; }

function rotateAroundAxis(vector: Vec3, axis: Vec3, angle: number): Vec3 {
  const cosine=Math.cos(angle), sine=Math.sin(angle);
  return add(add(scale(vector,cosine),scale([axis[1]*vector[2]-axis[2]*vector[1],axis[2]*vector[0]-axis[0]*vector[2],axis[0]*vector[1]-axis[1]*vector[0]],sine)),scale(axis,dot(axis,vector)*(1-cosine)));
}

/** Evaluate a patched-conic unpowered hyperbolic flyby; body-frame speed is conserved. */
export function evaluateGravityAssist(request: GravityAssistRequest): GravityAssistCandidate {
  if (!request.bodyId || !(request.bodyRadiusKm > 0) || !(request.bodyMuKm3PerSec2 > 0) || !(request.periapsisRadiusKm > request.bodyRadiusKm)) throw new RangeError("Flyby body and periapsis must be physically valid");
  const incoming=finiteVector(request.incomingVInfKmPerSec,"Incoming v-infinity"), bodyVelocity=finiteVector(request.bodyVelocityKmPerSec,"Body velocity"), axis=finiteVector(request.flybyAxis,"Flyby axis");
  const speed=norm(incoming), axisNorm=norm(axis);
  if (!(speed > 0) || Math.abs(axisNorm-1)>1e-10 || Math.abs(dot(incoming,axis))>1e-9*speed) throw new RangeError("Flyby v-infinity and axis must be nonzero and perpendicular");
  const sign=request.turnSign ?? 1;
  const eccentricity=1+request.periapsisRadiusKm*speed*speed/request.bodyMuKm3PerSec2;
  const turnAngle=2*Math.asin(1/eccentricity);
  const outgoing=rotateAroundAxis(incoming,axis,sign*turnAngle);
  const equivalent=norm(subtract(outgoing,incoming));
  const impact=request.periapsisRadiusKm*eccentricity;
  return { bodyId:request.bodyId,periapsisRadiusKm:request.periapsisRadiusKm,periapsisAltitudeKm:request.periapsisRadiusKm-request.bodyRadiusKm,
    eccentricity,impactParameterKm:impact,turnAngleRad:turnAngle,incomingVInfKmPerSec:speed,outgoingVInfKmPerSec:norm(outgoing),equivalentVelocityChangeKmPerSec:equivalent,
    incomingHeliocentricVelocityKmPerSec:add(bodyVelocity,incoming),outgoingHeliocentricVelocityKmPerSec:add(bodyVelocity,outgoing),status:"valid" };
}
