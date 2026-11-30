import type { FictionVector3, IncidentStarlight } from "./fictionReplayContract";

export interface ZonalClimateParameters {
  readonly albedo: number;
  readonly heatCapacityJm2K: number;
  readonly diffusionWm2K: number;
  readonly olrAtReferenceWm2: number;
  readonly olrSlopeWm2K: number;
  readonly referenceTemperatureK: number;
}

/** Idealized dry-world coefficients. These define the X1 model, not measured climate properties. */
export const HANHAI_CLIMATE = {
  albedo:0.35,
  heatCapacityJm2K:8.0e6,
  diffusionWm2K:0.45,
  olrAtReferenceWm2:280,
  olrSlopeWm2K:2.1,
  referenceTemperatureK:288,
} satisfies ZonalClimateParameters;

function clampCosine(value: number): number {
  return Math.max(-1,Math.min(value,1));
}

/** Average the positive zenith cosine over one rotation with fixed stellar direction. */
export function dailyInsolationFraction(sinLatitude: number, sinDeclination: number): number {
  const latitude = clampCosine(sinLatitude), declination = clampCosine(sinDeclination);
  const a = latitude*declination;
  const b = Math.sqrt(Math.max(0,(1-latitude**2)*(1-declination**2)));
  if (a >= b) return a;
  if (a <= -b) return 0;
  const sunsetAngle = Math.acos(-a/b);
  return (a*sunsetAngle+b*Math.sin(sunsetAngle))/Math.PI;
}

function solveTridiagonal(lower: readonly number[], diagonal: readonly number[], upper: readonly number[], rhs: readonly number[]): number[] {
  const n = rhs.length;
  const c = new Float64Array(n), d = new Float64Array(n);
  c[0] = upper[0]!/diagonal[0]!;
  d[0] = rhs[0]!/diagonal[0]!;
  for (let i = 1; i < n; i++) {
    const scale = diagonal[i]! - lower[i]!*c[i-1]!;
    c[i] = upper[i]!/scale;
    d[i] = (rhs[i]! - lower[i]!*d[i-1]!)/scale;
  }
  const result = Array.from(d);
  for (let i = n - 2; i >= 0; i--) result[i] -= c[i]!*result[i+1]!;
  return result;
}

/** 1D diffusive energy balance in equal-area cells of sin(latitude), with zero polar flux. */
export class ZonalClimate {
  readonly latitudeDeg: readonly number[];
  private readonly centers: readonly number[];
  private readonly west: readonly number[];
  private readonly east: readonly number[];
  private readonly loss: readonly number[];

  constructor(cells: number, private readonly parameters: ZonalClimateParameters = HANHAI_CLIMATE) {
    const p = parameters;
    if (!Number.isInteger(cells) || cells < 3 || cells > 300 ||
        !Object.values(p).every(Number.isFinite) || p.albedo < 0 || p.albedo >= 1 ||
        p.heatCapacityJm2K <= 0 || p.diffusionWm2K < 0 || p.olrSlopeWm2K <= 0 || p.referenceTemperatureK <= 0) {
      throw new RangeError("Invalid zonal climate grid or coefficients");
    }
    const span = 2/cells;
    this.centers = Array.from({length:cells},(_,i) => -1+(i+0.5)*span);
    const factors = Array.from({length:cells+1},(_,i) => (1-(-1+i*span)**2)*p.diffusionWm2K/span**2);
    factors[0] = factors[cells] = 0;
    this.west = factors.slice(0,cells);
    this.east = factors.slice(1);
    this.loss = this.west.map((value,i) => value+this.east[i]!+p.olrSlopeWm2K);
    this.latitudeDeg = this.centers.map(mu => Math.asin(mu)*180/Math.PI);
  }

  absorbedFlux(lights: readonly IncidentStarlight[], pole: FictionVector3): number[] {
    const subsolar = lights.map(({directionFromPlanet:[x,y,z],irradianceWm2}) => ({
      sinDeclination:x*pole[0]+y*pole[1]+z*pole[2],
      irradianceWm2,
    }));
    return this.centers.map(mu => (1-this.parameters.albedo)*subsolar.reduce(
      (sum, source) => sum+source.irradianceWm2*dailyInsolationFraction(mu,source.sinDeclination),0,
    ));
  }

  private forcing(absorbedWm2: readonly number[]): number[] {
    if (absorbedWm2.length !== this.centers.length ||
        absorbedWm2.some(value => value < 0 || !Number.isFinite(value))) throw new RangeError("Invalid insolation profile");
    const p = this.parameters;
    return absorbedWm2.map(value => value - p.olrAtReferenceWm2 + p.olrSlopeWm2K*p.referenceTemperatureK);
  }

  equilibrium(absorbedWm2: readonly number[]): number[] {
    return solveTridiagonal(this.west.map(value => -value),this.loss,this.east.map(value => -value),this.forcing(absorbedWm2));
  }

  /** Crank–Nicolson diffusion and cooling with external insolation at the step midpoint. */
  step(temperatureK: readonly number[], midpointAbsorbedWm2: readonly number[], seconds: number): number[] {
    if (!Number.isFinite(seconds) || seconds <= 0 || temperatureK.length !== this.centers.length ||
        temperatureK.some(value => !Number.isFinite(value) || value <= 0)) throw new RangeError("Invalid climate state or duration");
    const q = this.forcing(midpointAbsorbedWm2);
    const scale = seconds/(2*this.parameters.heatCapacityJm2K);
    const lower = this.west.map(value => -scale*value);
    const upper = this.east.map(value => -scale*value);
    const diagonal = this.loss.map(value => 1+scale*value);
    const rhs = temperatureK.map((temp,i) =>
      (1-scale*this.loss[i]!)*temp-lower[i]!*(temperatureK[i-1]??0)-upper[i]!*(temperatureK[i+1]??0)+2*scale*q[i]!,
    );
    const result = solveTridiagonal(lower,diagonal,upper,rhs);
    if (result.some(value => value <= 0 || !Number.isFinite(value))) throw new RangeError("Climate left the linear model's physical range");
    return result;
  }
}
