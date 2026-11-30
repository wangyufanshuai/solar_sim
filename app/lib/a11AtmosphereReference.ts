import { ATMOSPHERE, miePhase, rayleighPhase, type AtmosphereShellProfile, type V3 } from "./earthAtmosphere";

export interface A11AtmosphereProfile extends AtmosphereShellProfile {
  readonly id: "earth" | "mars" | "venus-cloud-top" | "titan";
  readonly displayName: string;
  readonly rayleighBaseAltitudeKm: number;
  readonly mieBaseAltitudeKm: number;
  readonly sourceIds: readonly string[];
  readonly parameterNotes: Readonly<Record<string, string>>;
}

export const A11_SOURCES = {
  bruneton2017: {
    citation: "Eric Bruneton 2017, A Qualitative and Quantitative Evaluation of 8 Clear Sky Models",
    url: "https://arxiv.org/abs/1612.04336",
  },
  brunetonNeyret2008: {
    citation: "Bruneton and Neyret 2008, Precomputed Atmospheric Scattering",
    url: "https://doi.org/10.1111/j.1467-8659.2008.01245.x",
  },
  marsDust: {
    citation: "Lemmon et al. 2015, Dust aerosol, clouds, and the atmospheric optical depth record over 5 Mars years",
    url: "https://doi.org/10.1016/j.icarus.2014.03.029",
  },
  venusClouds: {
    citation: "Hansen and Hovenier 1974, Interpretation of the Polarization of Venus",
    url: "https://www.giss.nasa.gov/pubs/abs/ha08500r.html",
  },
  titanAerosols: {
    citation: "Tomasko et al. 2008, A model of Titan's aerosols based on measurements made inside the atmosphere",
    url: "https://doi.org/10.1016/j.pss.2007.11.019",
  },
  nasaPlanetaryFactSheet: {
    citation: "NASA Planetary Fact Sheet, physical radii used for the reference shell geometry",
    url: "https://nssdc.gsfc.nasa.gov/planetary/factsheet/",
  },
} as const;

const earthNotes = {
  groundRadiusKm: "Bruneton 2017 Earth reference, retained from app/lib/earthAtmosphere.ts",
  topRadiusKm: "Bruneton 2017 Earth reference, 60 km shell",
  rayleighBaseAltitudeKm: "Sea-level reference of the local Earth model",
  rayleighScattering: "Local Earth model using the approximate Bruneton RGB sea-level coefficients",
  rayleighScaleHeightKm: "Local Earth model, 8 km exponential molecular scale height",
  mieBaseAltitudeKm: "Sea-level reference of the local Earth model",
  mieScattering: "Local Earth model using the Bruneton aerosol scattering coefficient",
  mieExtinction: "Local Earth model using the Bruneton aerosol extinction",
  mieScaleHeightKm: "Local Earth model, 1.2 km exponential aerosol scale height",
  mieG: "Local Earth model, Cornette–Shanks aerosol phase parameter",
};

export const A11_ATMOSPHERE_PROFILES: readonly A11AtmosphereProfile[] = [
  {
    id: "earth", displayName: "Earth", groundRadiusKm: ATMOSPHERE.groundRadiusKm, topRadiusKm: ATMOSPHERE.topRadiusKm,
    rayleighBaseAltitudeKm: 0, rayleighScattering: ATMOSPHERE.rayleighScattering, rayleighScaleHeightKm: ATMOSPHERE.rayleighScaleHeightKm,
    mieBaseAltitudeKm: 0, mieScattering: ATMOSPHERE.mieScattering, mieExtinction: ATMOSPHERE.mieExtinction,
    mieScaleHeightKm: ATMOSPHERE.mieScaleHeightKm, mieG: ATMOSPHERE.mieG, sourceIds: ["bruneton2017", "brunetonNeyret2008"], parameterNotes: earthNotes,
  },
  {
    id: "mars", displayName: "Mars", groundRadiusKm: 3389.5, topRadiusKm: 3460.0,
    rayleighBaseAltitudeKm: 0, rayleighScattering: [0.000085, 0.000199, 0.000486], rayleighScaleHeightKm: 10.7,
    mieBaseAltitudeKm: 0, mieScattering: 0.0315, mieExtinction: 0.035, mieScaleHeightKm: 12, mieG: 0.65,
    sourceIds: ["nasaPlanetaryFactSheet", "marsDust"],
    parameterNotes: {
      groundRadiusKm: "NASA planetary fact-sheet radius",
      topRadiusKm: "70.5 km truncation chosen for the reference CO2 and dust profiles",
      rayleighBaseAltitudeKm: "Surface pressure normalization",
      mieBaseAltitudeKm: "Exponentially distributed well-mixed dust starts at the surface",
      mieScaleHeightKm: "12 km reference choice for conversion of column optical depth into extinction",
      mieG: "0.65 approximate forward scattering, held fixed in this sweep",
      rayleighScattering: "Earth sea-level coefficients scaled by the Mars surface-pressure ratio, with CO2 RGB spectral slope retained",
      rayleighScaleHeightKm: "Representative clear-atmosphere CO2 scale height",
      mieScattering: "Clear-season dust optical-depth proxy from Lemmon et al. converted to a 12 km exponential layer",
      mieExtinction: "Dust extinction proxy, single-scattering albedo approximately 0.90",
    },
  },
  {
    id: "venus-cloud-top", displayName: "Venus cloud top", groundRadiusKm: 6051.8, topRadiusKm: 6131.8,
    rayleighBaseAltitudeKm: 0, rayleighScattering: [0.00045, 0.00105, 0.00255], rayleighScaleHeightKm: 15.9,
    mieBaseAltitudeKm: 48, mieScattering: 1.188, mieExtinction: 1.2, mieScaleHeightKm: 7.5, mieG: 0.75,
    sourceIds: ["nasaPlanetaryFactSheet", "venusClouds"],
    parameterNotes: {
      groundRadiusKm: "NASA planetary fact-sheet radius",
      topRadiusKm: "80 km truncation for the cloud-top reference",
      rayleighBaseAltitudeKm: "Extrapolated reference gas profile starts at the radius in the model",
      mieBaseAltitudeKm: "48 km lower cloud boundary in this simplified model",
      mieScaleHeightKm: "7.5 km exponential cloud profile used as a spherical approximation",
      mieG: "0.75 gray phase proxy for the H2SO4 droplets identified by polarimetry",
      rayleighScattering: "CO2-dominated gas proxy at the cloud-top reference pressure",
      rayleighScaleHeightKm: "Representative Venus CO2 scale height",
      mieScattering: "Sulfuric-acid cloud optical-depth proxy, used only for cloud-top reference data",
      mieExtinction: "Cloud extinction proxy with single-scattering albedo approximately 0.99",
    },
  },
  {
    id: "titan", displayName: "Titan", groundRadiusKm: 2574.7, topRadiusKm: 3074.7,
    rayleighBaseAltitudeKm: 0, rayleighScattering: [0.00024, 0.00056, 0.00136], rayleighScaleHeightKm: 40,
    mieBaseAltitudeKm: 80, mieScattering: 0.0108, mieExtinction: 0.012, mieScaleHeightKm: 70, mieG: 0.72,
    sourceIds: ["nasaPlanetaryFactSheet", "titanAerosols"],
    parameterNotes: {
      groundRadiusKm: "NASA planetary fact-sheet radius",
      topRadiusKm: "500 km truncation of the engineering haze shell",
      rayleighBaseAltitudeKm: "Surface pressure normalization",
      mieBaseAltitudeKm: "80 km reference aerosol profile base, a model choice",
      mieScaleHeightKm: "70 km single exponential proxy for the measured vertical haze profile",
      mieG: "0.72 gray approximation for measured forward scattering from haze",
      rayleighScattering: "Nitrogen-rich gas proxy scaled to Titan's surface column",
      rayleighScaleHeightKm: "Representative Titan nitrogen scale height",
      mieScattering: "Organic haze optical-depth proxy based on the Tomasko et al. aerosol model",
      mieExtinction: "Haze extinction proxy with single-scattering albedo approximately 0.90",
    },
  },
] as const;

export interface A11RadianceRow {
  readonly tangentAltitudeKm: number;
  readonly sunAngleDeg: number;
  readonly singleScattering: Rgb;
  readonly normalizedLimbColor: Rgb;
}

export interface A11ConvergenceRow {
  readonly tangentAltitudeKm: number;
  readonly sunAngleDeg: number;
  readonly sampleCounts: { readonly view: number; readonly light: number };
  readonly reference: Rgb;
  readonly doubledSamples: Rgb;
  readonly maxRelativeChange: number;
}

export interface A11ReferenceTable {
  readonly profile: A11AtmosphereProfile;
  readonly radianceRows: readonly A11RadianceRow[];
  readonly convergenceRows: readonly A11ConvergenceRow[];
  readonly horizonRedness: {
    readonly viewElevationDeg: number;
    readonly observerAltitudeKm: number;
    readonly sunset: ReturnType<typeof horizonCase>;
    readonly daytime: ReturnType<typeof horizonCase>;
  };
}

function dot(a: V3, b: V3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function at(o: V3, d: V3, t: number): V3 { return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]; }
function raySphere(o: V3, d: V3, r: number): [number, number] | null {
  const b = dot(o, d), q = at(o, d, -b), disc = r * r - dot(q, q);
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  return [-b - s, -b + s];
}
function expSegment(a: number, b: number, dt: number): number {
  if (a <= 0 || b <= 0) return 0.5 * (a + b) * dt;
  const r = Math.log(b / a);
  return Math.abs(r) < 1e-4 ? 0.5 * (a + b) * dt : ((b - a) * dt) / r;
}
function forEachNode(o: V3, d: V3, t0: number, t1: number, n: number, visit: (t: number, w: number) => void): void {
  const tc = Math.min(Math.max(-dot(o, d), t0), t1);
  for (const [length, sign] of [[tc - t0, -1], [t1 - tc, 1]] as const) {
    if (length <= 0) continue;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      visit(tc + sign * length * u * u, (2 * length * u) / n);
    }
  }
}
function density(altitudeKm: number, baseAltitudeKm: number, scaleHeightKm: number): number {
  return altitudeKm < baseAltitudeKm ? 0 : Math.exp(-(altitudeKm - baseAltitudeKm) / scaleHeightKm);
}
function layerBreaks(profile: A11AtmosphereProfile, o: V3, d: V3, start: number, end: number): number[] {
  const breaks: number[] = [];
  for (const altitude of [profile.rayleighBaseAltitudeKm, profile.mieBaseAltitudeKm]) {
    if (altitude <= 0) continue;
    const hits = raySphere(o, d, profile.groundRadiusKm + altitude) ?? [];
    for (const t of hits) if (t > start && t < end) breaks.push(t);
  }
  return breaks;
}
function profileOpticalDepthToTop(profile: A11AtmosphereProfile, p: V3, d: V3, n: number): [number, number] | null {
  const ground = raySphere(p, d, profile.groundRadiusKm);
  if (ground && ground[0] > 1e-10) return null;
  const top = raySphere(p, d, profile.topRadiusKm);
  if (!top) return [0, 0];
  let rayleigh = 0, mie = 0;
  const end = Math.max(top[1], 0);
  const breaks = [0, ...layerBreaks(profile, p, d, 0, end), end].sort((a, b) => a - b);
  for (let i = 1; i < breaks.length; i++) {
    forEachNode(p, d, breaks[i - 1], breaks[i], n, (t, w) => {
      const altitude = Math.hypot(...at(p, d, t)) - profile.groundRadiusKm;
      rayleigh += density(altitude, profile.rayleighBaseAltitudeKm, profile.rayleighScaleHeightKm) * w;
      mie += density(altitude, profile.mieBaseAltitudeKm, profile.mieScaleHeightKm) * w;
    });
  }
  return [rayleigh, mie];
}

export function profileSingleScattering(
  profile: A11AtmosphereProfile,
  o: V3,
  d: V3,
  sun: V3,
  viewSamples = 160,
  lightSamples = 80,
): [number, number, number] {
  const top = raySphere(o, d, profile.topRadiusKm);
  if (!top || top[1] <= 0) return [0, 0, 0];
  const t0 = Math.max(top[0], 0);
  let t1 = top[1];
  const ground = raySphere(o, d, profile.groundRadiusKm);
  if (ground && ground[0] > 0) t1 = Math.min(t1, ground[0]);
  const nodes: [number, number][] = [];
  const breaks = [...pathBreaks(o, d, sun, profile.groundRadiusKm, t0, t1), ...layerBreaks(profile, o, d, t0, t1)]
    .sort((a, b) => a - b);
  for (let i = 1; i < breaks.length; i++) {
    forEachNode(o, d, breaks[i - 1], breaks[i], viewSamples, (t, w) => nodes.push([t, w]));
  }
  nodes.sort((a, b) => a[0] - b[0]);
  const sumR = [0, 0, 0], sumM = [0, 0, 0];
  let odR = 0, odM = 0, prevT = t0, prevRhoR = 0, prevRhoM = 0;
  for (let k = 0; k < nodes.length; k++) {
    const [t, w] = nodes[k];
    const p = at(o, d, t), altitude = Math.hypot(...p) - profile.groundRadiusKm;
    const rhoR = density(altitude, profile.rayleighBaseAltitudeKm, profile.rayleighScaleHeightKm);
    const rhoM = density(altitude, profile.mieBaseAltitudeKm, profile.mieScaleHeightKm);
    if (k === 0) { odR = rhoR * (t - t0); odM = rhoM * (t - t0); }
    else { odR += expSegment(prevRhoR, rhoR, t - prevT); odM += expSegment(prevRhoM, rhoM, t - prevT); }
    prevT = t; prevRhoR = rhoR; prevRhoM = rhoM;
    const light = profileOpticalDepthToTop(profile, p, sun, lightSamples);
    if (!light) continue;
    const tauR = odR + light[0], tauM = odM + light[1];
    for (let c = 0; c < 3; c++) {
      const transmittance = Math.exp(-(profile.rayleighScattering[c] * tauR + profile.mieExtinction * tauM));
      sumR[c] += transmittance * rhoR * w;
      sumM[c] += transmittance * rhoM * w;
    }
  }
  const mu = dot(d, sun), rayleigh = rayleighPhase(mu), mie = miePhase(mu, profile.mieG);
  return [0, 1, 2].map(c => profile.rayleighScattering[c] * sumR[c] * rayleigh + profile.mieScattering * sumM[c] * mie) as [number, number, number];
}

type Rgb = [number, number, number];
type Columns = [number, number];
type ColumnLookup = (p: V3, direction: V3) => Columns | null;
type Quadrature = readonly { readonly x: number; readonly weight: number }[];

const zeroRgb = (): Rgb => [0, 0, 0];
const opposite = (a: V3): V3 => [-a[0], -a[1], -a[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: V3): V3 => mul(a, 1 / Math.hypot(...a));

function gaussLegendre(n: number): Quadrature {
  const samples: { x: number; weight: number }[] = [];
  const evaluate = (x: number): [number, number] => {
    let last = 1, current = x;
    for (let j = 2; j <= n; j++) {
      [last, current] = [current, ((2 * j - 1) * x * current - (j - 1) * last) / j];
    }
    return [current, n * (last - x * current) / (1 - x * x)];
  };
  for (let i = 0; i < Math.ceil(n / 2); i++) {
    let x = Math.cos(Math.PI * (i + 0.75) / (n + 0.5));
    for (let iteration = 0; iteration < 16; iteration++) {
      const [value, derivative] = evaluate(x);
      const delta = value / derivative;
      x -= delta;
      if (Math.abs(delta) < 1e-14) break;
    }
    const derivative = evaluate(x)[1];
    const weight = 2 / ((1 - x * x) * derivative ** 2);
    samples.push({ x, weight });
    if (i < Math.floor(n / 2)) samples.push({ x: -x, weight });
  }
  return samples.sort((a, b) => a.x - b.x);
}

function forGauss(nodes: Quadrature, low: number, high: number, visit: (x: number, w: number) => void): void {
  const mid = (low + high) / 2, half = (high - low) / 2;
  for (const { x, weight } of nodes) visit(mid + half * x, weight * half);
}

/** Break ray integrals at closest approach and at the hard shadow edge of the spherical ground. */
function pathBreaks(o: V3, d: V3, sun: V3, r: number, low: number, high: number): number[] {
  const breaks = [low, high];
  const b = dot(o, d), os = dot(o, sun), ds = dot(d, sun);
  if (-b > low && -b < high) breaks.push(-b);
  const a = 1 - ds * ds, k = b - os * ds;
  const discriminant = k * k - a * (dot(o, o) - os * os - r * r);
  if (a > 1e-12 && discriminant > 0) {
    const root = Math.sqrt(discriminant);
    for (const t of [(-k - root) / a, (-k + root) / a]) {
      if (t > low && t < high && os + t * ds < 0) breaks.push(t);
    }
  }
  return breaks.sort((left, right) => left - right);
}

function groundHorizon(r: number, groundRadius: number): number {
  return -Math.sqrt(Math.max(0, (r - groundRadius) * (r + groundRadius))) / r;
}

function buildColumnLookup(profile: A11AtmosphereProfile, divisions: number, pathSamples: number): ColumnLookup {
  const ground = profile.groundRadiusKm;
  const height = profile.topRadiusKm - ground;
  const side = divisions + 1;
  const grid = new Float64Array(2 * side * side);
  // Radial and angular coordinates concentrate nodes near the surface and ground tangent.
  for (let i = 0; i < side; i++) {
    const r = ground + height * (i / divisions) ** 2;
    const low = groundHorizon(r, ground);
    const origin: V3 = [0, 0, r];
    for (let j = 0; j < side; j++) {
      const mu = low + (1 - low) * (j / divisions) ** 2;
      const dir: V3 = [Math.sqrt(Math.max(0, 1 - mu * mu)), 0, mu];
      const end = raySphere(origin, dir, profile.topRadiusKm)?.[1] ?? 0;
      const index = 2 * (i * side + j);
      forEachNode(origin, dir, 0, end, pathSamples, (t, w) => {
        const altitude = Math.max(0, Math.hypot(...at(origin, dir, t)) - ground);
        grid[index] += Math.exp(-altitude / profile.rayleighScaleHeightKm) * w;
        grid[index + 1] += Math.exp(-altitude / profile.mieScaleHeightKm) * w;
      });
    }
  }
  return (p, dir) => {
    const r = Math.hypot(...p);
    const horizon = groundHorizon(r, ground);
    const mu = dot(p, dir) / r;
    if (mu < horizon - 1e-12) return null;
    const x = divisions * Math.sqrt(Math.min(1, Math.max(0, (r - ground) / height)));
    const y = divisions * Math.sqrt(Math.min(1, Math.max(0, (mu - horizon) / (1 - horizon))));
    const i = Math.min(divisions - 1, Math.floor(x)), j = Math.min(divisions - 1, Math.floor(y));
    const tx = x - i, ty = y - j;
    const a = 2 * (i * side + j), b = a + 2 * side;
    const interpolate = (channel: number) => (1 - tx) * ((1 - ty) * grid[a + channel] + ty * grid[a + channel + 2]) +
      tx * ((1 - ty) * grid[b + channel] + ty * grid[b + channel + 2]);
    return [interpolate(0), interpolate(1)];
  };
}

function firstScatterAlong(
  profile: A11AtmosphereProfile, p: V3, d: V3, sun: V3, column: ColumnLookup, nodes: Quadrature,
): Rgb {
  const outbound = column(p, d);
  const pathDirection = outbound ? d : opposite(d);
  const base = outbound ?? column(p, pathDirection)!;
  const hit = outbound ? raySphere(p, d, profile.topRadiusKm)?.[1] : raySphere(p, d, profile.groundRadiusKm)?.[0];
  const radiance = zeroRgb();
  if (hit === undefined || hit <= 0) return radiance;
  const travelSign = outbound ? 1 : -1;
  const rPhase = rayleighPhase(dot(d, sun)), mPhase = miePhase(dot(d, sun), profile.mieG);
  const breaks = pathBreaks(p, d, sun, profile.groundRadiusKm, 0, hit);
  for (let i = 1; i < breaks.length; i++) {
    forGauss(nodes, breaks[i - 1], breaks[i], (t, w) => {
      const q = at(p, d, t), sunlight = column(q, sun);
      if (!sunlight) return;
      const local = column(q, pathDirection)!;
      const altitude = Math.max(0, Math.hypot(...q) - profile.groundRadiusKm);
      const rhoR = Math.exp(-altitude / profile.rayleighScaleHeightKm), rhoM = Math.exp(-altitude / profile.mieScaleHeightKm);
      const opticalR = sunlight[0] + Math.max(0, travelSign * (base[0] - local[0]));
      const opticalM = sunlight[1] + Math.max(0, travelSign * (base[1] - local[1]));
      for (let c = 0; c < 3; c++) {
        const rayleigh = profile.rayleighScattering[c];
        radiance[c] += w * Math.exp(-rayleigh * opticalR - profile.mieExtinction * opticalM) *
          (rhoR * rayleigh * rPhase + rhoM * profile.mieScattering * mPhase);
      }
    });
  }
  return radiance;
}

interface EarthDoubleResolution {
  readonly outer: number;
  readonly polar: number;
  readonly azimuth: number;
  readonly inner: number;
  readonly columnGrid: number;
  readonly columnPath: number;
}

function makeEarthDoubleScattering(profile: A11AtmosphereProfile, resolution: EarthDoubleResolution) {
  const outer = gaussLegendre(resolution.outer), polar = gaussLegendre(resolution.polar), inner = gaussLegendre(resolution.inner);
  const column = buildColumnLookup(profile, resolution.columnGrid, resolution.columnPath);
  const azimuths = Array.from({ length: resolution.azimuth }, (_, i) => {
    const phi = 2 * Math.PI * (i + 0.5) / resolution.azimuth;
    return { cos: Math.cos(phi), sin: Math.sin(phi) };
  });
  const azimuthWeight = 2 * Math.PI / resolution.azimuth;
  return (o: V3, d: V3, sun: V3): Rgb => {
    const top = raySphere(o, d, profile.topRadiusKm);
    const radiance = zeroRgb();
    if (!top || top[1] <= 0) return radiance;
    const start = Math.max(0, top[0]);
    const ground = raySphere(o, d, profile.groundRadiusKm)?.[0];
    const end = ground !== undefined && ground > 0 ? Math.min(ground, top[1]) : top[1];
    const entry = at(o, d, start), back = opposite(d);
    const reverseColumn = column(entry, back);
    const attenuateToward = reverseColumn === null ? d : back;
    const base = reverseColumn ?? column(entry, d)!;
    const columnDifferenceSign = reverseColumn === null ? -1 : 1;
    const breaks = pathBreaks(o, d, sun, profile.groundRadiusKm, start, end);
    for (let index = 1; index < breaks.length; index++) {
      forGauss(outer, breaks[index - 1], breaks[index], (t, viewWeight) => {
        const p = at(o, d, t), radius = Math.hypot(...p);
        const normal = mul(p, 1 / radius);
        const side = cross(normal, Math.abs(dot(normal, d)) < 0.99999 ? d : Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]);
        const binormal = normalize(side);
        const tangent = cross(binormal, normal);
        const altitude = radius - profile.groundRadiusKm;
        const rhoR = Math.exp(-altitude / profile.rayleighScaleHeightKm), rhoM = Math.exp(-altitude / profile.mieScaleHeightKm);
        const integral = zeroRgb();
        const horizon = groundHorizon(radius, profile.groundRadiusKm);
        const segments = [-1, horizon, 0.15, 1];
        for (let j = 1; j < segments.length; j++) {
          forGauss(polar, segments[j - 1], segments[j], (mu, polarWeight) => {
            const sinTheta = Math.sqrt(1 - mu * mu);
            for (const az of azimuths) {
              const towardsSource = at(at(mul(normal, mu), tangent, sinTheta * az.cos), binormal, sinTheta * az.sin);
              const first = firstScatterAlong(profile, p, towardsSource, sun, column, inner);
              const rPhase = rayleighPhase(dot(d, towardsSource)), mPhase = miePhase(dot(d, towardsSource), profile.mieG);
              for (let c = 0; c < 3; c++) {
                integral[c] += polarWeight * azimuthWeight * first[c] *
                  (rhoR * profile.rayleighScattering[c] * rPhase + rhoM * profile.mieScattering * mPhase);
              }
            }
          });
        }
        const od = column(p, attenuateToward)!;
        for (let c = 0; c < 3; c++) {
          const transmittance = Math.exp(-profile.rayleighScattering[c] * Math.max(0, columnDifferenceSign * (od[0] - base[0])) -
            profile.mieExtinction * Math.max(0, columnDifferenceSign * (od[1] - base[1])));
          radiance[c] += integral[c] * transmittance * viewWeight;
        }
      });
    }
    return radiance;
  };
}

function normalizedColor(rgb: readonly [number, number, number]): [number, number, number] {
  const peak = Math.max(...rgb, 1e-30);
  return rgb.map(value => value / peak) as [number, number, number];
}

function rayForTangent(profile: A11AtmosphereProfile, tangentAltitudeKm: number): { origin: V3; direction: V3 } {
  return { origin: [profile.groundRadiusKm + tangentAltitudeKm, 0, 100_000], direction: [0, 0, -1] };
}

function maxRelativeChange(a: Rgb, b: Rgb): number {
  // Use an absolute floor of 1e-12 radiance per unit incident spectral irradiance in dark pixels.
  return Math.max(...a.map((value, i) => Math.abs(b[i] - value) / Math.max(Math.abs(value), Math.abs(b[i]), 1e-12)));
}

function refineSingle(profile: A11AtmosphereProfile, origin: V3, direction: V3, sun: V3) {
  let view = 160, light = 80;
  let reference = profileSingleScattering(profile, origin, direction, sun, view, light);
  while (true) {
    const doubledSamples = profileSingleScattering(profile, origin, direction, sun, view * 2, light * 2);
    const error = maxRelativeChange(reference, doubledSamples);
    if (error < 0.01 || view >= 1280) return { sampleCounts: { view, light }, reference, doubledSamples, maxRelativeChange: error };
    view *= 2;
    light *= 2;
    reference = doubledSamples;
  }
}

function horizonCase(profile: A11AtmosphereProfile, origin: V3, direction: V3, sunElevationDeg: number) {
  const theta = sunElevationDeg * Math.PI / 180;
  const result = refineSingle(profile, origin, direction, [Math.cos(theta), Math.sin(theta), 0]);
  const singleScattering = result.doubledSamples;
  return {
    ...result, sunElevationDeg, singleScattering,
    redToBlue: singleScattering[0] / Math.max(singleScattering[2], 1e-30),
  };
}

export function buildA11ReferenceTable(
  profile: A11AtmosphereProfile,
  tangentAltitudesKm: readonly number[],
  sunAnglesDeg: readonly number[],
): A11ReferenceTable {
  const convergenceRows = tangentAltitudesKm.flatMap(tangentAltitudeKm => sunAnglesDeg.map(sunAngleDeg => {
    const { origin, direction } = rayForTangent(profile, tangentAltitudeKm);
    const angle = sunAngleDeg * Math.PI / 180;
    return {
      tangentAltitudeKm, sunAngleDeg,
      ...refineSingle(profile, origin, direction, [Math.cos(angle), 0, Math.sin(angle)]),
    };
  }));
  const radianceRows = convergenceRows.map(({ tangentAltitudeKm, sunAngleDeg, doubledSamples }) => ({
    tangentAltitudeKm, sunAngleDeg, singleScattering: doubledSamples,
    normalizedLimbColor: normalizedColor(doubledSamples),
  }));
  const viewElevationDeg = Math.atan(0.02) * 180 / Math.PI;
  const observerAltitudeKm = profile.id === "venus-cloud-top" ? 70 : 0.01;
  const origin: V3 = [0, profile.groundRadiusKm + observerAltitudeKm, 0];
  const direction = normalize([1, 0.02, 0]);
  return {
    profile, radianceRows, convergenceRows, horizonRedness: {
      viewElevationDeg, observerAltitudeKm,
      sunset: horizonCase(profile, origin, direction, 0.05 * 180 / Math.PI),
      daytime: horizonCase(profile, origin, direction, 45),
    },
  };
}

const doubleResolution: EarthDoubleResolution = { outer: 12, polar: 10, azimuth: 28, inner: 10, columnGrid: 88, columnPath: 48 };
const doubledResolution: EarthDoubleResolution = { outer: 24, polar: 20, azimuth: 56, inner: 20, columnGrid: 176, columnPath: 96 };

function addRadiance(first: Rgb, second: Rgb): Rgb {
  return [first[0] + second[0], first[1] + second[1], first[2] + second[2]];
}

export function buildEarthMultipleScatteringTable(earth: A11ReferenceTable) {
  const { profile } = earth;
  if (profile.id !== "earth") throw new RangeError("The two-scatter transfer solver uses the Earth exponential profiles");
  const coarse = makeEarthDoubleScattering(profile, doubleResolution);
  const fine = makeEarthDoubleScattering(profile, doubledResolution);
  const refinedResolution: EarthDoubleResolution = { outer: 48, polar: 40, azimuth: 112, inner: 40, columnGrid: 352, columnPath: 192 };
  let finer: ReturnType<typeof makeEarthDoubleScattering> | undefined;
  const evaluate = (single: Rgb, origin: V3, direction: V3, sun: V3) => {
    let coarseSecondOrder = coarse(origin, direction, sun);
    let secondOrder = fine(origin, direction, sun);
    const refined = maxRelativeChange(coarseSecondOrder, secondOrder) >= 0.01;
    if (refined) {
      finer ??= makeEarthDoubleScattering(profile, refinedResolution);
      coarseSecondOrder = secondOrder;
      secondOrder = finer(origin, direction, sun);
    }
    const multipleScatteringEstimate = addRadiance(single, secondOrder);
    return {
      singleScattering: single, secondOrder, multipleScatteringEstimate, refined,
      relativeIncrease: secondOrder.map((value, i) => single[i] > 1e-12 ? value / single[i] : null),
      maxRelativeChange: maxRelativeChange(addRadiance(single, coarseSecondOrder), multipleScatteringEstimate),
      maxSecondOrderRelativeChange: maxRelativeChange(coarseSecondOrder, secondOrder),
    };
  };
  const limb = earth.radianceRows.map(({ tangentAltitudeKm, sunAngleDeg, singleScattering }) => {
    const { origin, direction } = rayForTangent(profile, tangentAltitudeKm);
    const angle = sunAngleDeg * Math.PI / 180;
    return {
      tangentAltitudeKm, sunAngleDeg,
      ...evaluate(singleScattering, origin, direction, [Math.cos(angle), 0, Math.sin(angle)]),
    };
  });
  const horizon = [earth.horizonRedness.sunset, earth.horizonRedness.daytime].map(reference => {
    const theta = reference.sunElevationDeg * Math.PI / 180;
    return {
      sunElevationDeg: reference.sunElevationDeg, viewElevationDeg: earth.horizonRedness.viewElevationDeg,
      ...evaluate(reference.singleScattering, [0, profile.groundRadiusKm + 0.01, 0],
        normalize([1, 0.02, 0]), [Math.cos(theta), Math.sin(theta), 0]),
    };
  });
  return { coarseResolution: doubleResolution, fineResolution: doubledResolution, refinedResolution, limb, horizon };
}

export const A11_TANGENT_ALTITUDES_KM: Readonly<Record<A11AtmosphereProfile["id"], readonly number[]>> = {
  earth: [0.5, 2, 5, 10, 20, 40],
  mars: [1, 5, 10, 20, 35, 50],
  "venus-cloud-top": [48, 52, 60, 68, 75],
  titan: [80, 120, 180, 250, 350, 450],
};

export const A11_SUN_ANGLES_DEG = [0, 45, 90, 100, 120, 150, 180] as const;

export function buildAllA11ReferenceTables(): readonly A11ReferenceTable[] {
  return A11_ATMOSPHERE_PROFILES.map(profile => buildA11ReferenceTable(profile, A11_TANGENT_ALTITUDES_KM[profile.id], A11_SUN_ANGLES_DEG));
}