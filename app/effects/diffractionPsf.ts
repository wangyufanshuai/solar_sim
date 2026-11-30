/**
 * Roadmap A8 余项: diffraction point-spread function of the scene camera, used instead of bloom.
 *
 * Camera model. A circular, aberration-free aperture of f-number N in front of a sensor with pixel
 * pitch p (one device pixel). The monochromatic PSF is the Airy pattern
 *     I(r) = π / (4 F²) · [2 J1(x) / x]²,   x = π r / F,   F = λ N / p   (r and F in pixels),
 * normalised to unit energy over the plane; its encircled energy is EE(r) = 1 − J0(x)² − J1(x)².
 * First dark ring at r = 1.22 F, energy outside radius r → 2F / (π² r) for r ≫ F (the wings fall as r⁻³).
 *
 * Each colour channel is the Airy pattern averaged over a wavelength band (BAND_SAMPLES equally spaced
 * wavelengths, equal weights). That is an approximation of a sensor's spectral response by a top-hat
 * band; it washes out the outer rings as a real broadband PSF does. The target is integrated over each
 * pixel (SUBPIXELS² point samples per pixel), i.e. what a sensor pixel records of a point source at
 * the centre of the central pixel.
 *
 * Approximation used on the GPU. The PSF is applied as a weighted sum of
 *     w_id · (the frame itself) + Σ_k w_k · (the frame ⊗ Gaussian σ_k),
 * with non-negative weights per channel, fitted here (non-negative least squares) to the band-averaged
 * Airy pattern in rings: the central pixel, integer-radius pixel shells out to GRID_RADIUS, then
 * logarithmic annuli out to 2.5 σ of the widest kernel (≈ 340 px; the PSF is truncated beyond). The fit minimises the relative ring-energy error, with
 * Σ w = 1 as a heavily weighted extra row (energy is conserved to < 1e-3). A sum of Gaussians has no
 * dark rings, so the ring structure is replaced by its local average (the error at the first dark and
 * bright ring is reported by psfFitReport) — the halo shape follows the Airy envelope, including
 * the r⁻³ wing, but not the individual rings.
 *
 * Gaussian σ_k come from the GPU mip chain (diffractionPsfPass.ts): level 0 blurs at full resolution
 * with σ_0; level k ≥ 1 is reached by k 2×2 box downsamples, blurred with σ' level pixels and read back
 * with cubic B-spline upsampling. Its full-resolution variance is
 *     σ_k² = Σ_{j=1..k} 4^(j−1)/4  +  4^k σ'²  +  4^k/3  = 4^k (σ'² + 5/12) − 1/12
 * (2-tap box of spacing 2^(j−1): variance 4^(j−1)/4; cubic B-spline of texel 2^k: variance 4^k/3). The
 * fit treats these level kernels as Gaussians of that variance — an approximation: box and B-spline
 * kernels are not exactly Gaussian, and the mip grid makes the response depend slightly on the
 * sub-block position of the source (measured on the GPU: scripts/a8-psf-measure.mts).
 */

/** Bessel J0, rational approximation (Numerical Recipes 2nd ed. §6.5; |error| < 1e-8) */
export function besselJ0(x: number): number {
  const ax = Math.abs(x);
  if (ax < 8) {
    const y = x * x;
    const a = 57568490574.0 + y * (-13362590354.0 + y * (651619640.7 + y * (-11214424.18 + y * (77392.33017 + y * -184.9052456))));
    const b = 57568490411.0 + y * (1029532985.0 + y * (9494680.718 + y * (59272.64853 + y * (267.8532712 + y))));
    return a / b;
  }
  const z = 8 / ax, y = z * z, xx = ax - 0.785398164;
  const a = 1 + y * (-0.1098628627e-2 + y * (0.2734510407e-4 + y * (-0.2073370639e-5 + y * 0.2093887211e-6)));
  const b = -0.1562499995e-1 + y * (0.1430488765e-3 + y * (-0.6911147651e-5 + y * (0.7621095161e-6 - y * 0.934935152e-7)));
  return Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * a - z * Math.sin(xx) * b);
}

/** Bessel J1, rational approximation (Numerical Recipes 2nd ed. §6.5; |error| < 1e-8) */
export function besselJ1(x: number): number {
  const ax = Math.abs(x);
  if (ax < 8) {
    const y = x * x;
    const a = x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606)))));
    const b = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
    return a / b;
  }
  const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
  const a = 1 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * -0.240337019e-6)));
  const b = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
  const v = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * a - z * Math.sin(xx) * b);
  return x < 0 ? -v : v;
}

/** unit-energy Airy intensity per px² at radius r (px), F = λN/p in px */
export function airyIntensity(r: number, F: number): number {
  const x = (Math.PI * r) / F;
  const a = x < 1e-6 ? 1 : (2 * besselJ1(x)) / x;
  return (Math.PI / (4 * F * F)) * a * a;
}

/** Airy encircled energy within radius r (px) */
export function airyEncircledEnergy(r: number, F: number): number {
  const x = (Math.PI * r) / F;
  const j0 = besselJ0(x), j1 = besselJ1(x);
  return 1 - j0 * j0 - j1 * j1;
}

export type PsfCamera = {
  fNumber: number;
  /** sensor pixel pitch per device pixel, µm */
  pixelPitchUm: number;
  /** [min, max] wavelength of the R, G, B bands, nm */
  bandsNm: readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
};

/**
 * Scene camera: f/8, 4 µm pixels (F ≈ 1.1 px in green — the Airy core is about one pixel, so the
 * frame is not visibly softened, while the r⁻³ wings of anything far above display white show).
 * Bands: rough R/G/B sensitivity ranges of a Bayer sensor.
 */
export const SCENE_PSF_CAMERA: PsfCamera = {
  fNumber: 8,
  pixelPitchUm: 4,
  bandsNm: [[580, 680], [500, 600], [420, 510]],
};

export const PSF_MIP_LEVELS = 7;
/** level-0 blur σ, full-resolution px */
export const PSF_LEVEL0_SIGMA = 0.8;
/** blur σ inside each mip level ≥ 1, in that level's px */
export const PSF_LEVEL_SIGMA = 0.85;
const BAND_SAMPLES = 7;
const SUBPIXELS = 6;
const GRID_RADIUS = 24;
const OUTER_RATIO = 1.25;
/** the fit extends to this many σ of the widest kernel */
const PSF_OUTER_SIGMAS = 2.5;

/** full-resolution σ of each GPU basis kernel (index 0 = level-0 blur, then mip levels 1…K) */
export function psfBasisSigmas(levels = PSF_MIP_LEVELS): number[] {
  const s = [PSF_LEVEL0_SIGMA];
  for (let k = 1; k <= levels; k++) s.push(Math.sqrt(4 ** k * (PSF_LEVEL_SIGMA ** 2 + 5 / 12) - 1 / 12));
  return s;
}

/** F = λN/p in px for each band sample of channel c */
function bandF(camera: PsfCamera, c: number): number[] {
  const [a, b] = camera.bandsNm[c];
  return Array.from({ length: BAND_SAMPLES }, (_, i) => ((a + ((i + 0.5) * (b - a)) / BAND_SAMPLES) * 1e-3 * camera.fNumber) / camera.pixelPitchUm);
}

type Rings = { edges: number[]; /** ring index per grid pixel (quadrant, i,j ≥ 0), −1 outside the grid */ index: Int32Array };

function makeRings(outerRadius: number): Rings {
  const n = GRID_RADIUS + 1;
  const index = new Int32Array(n * n).fill(-1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const r = Math.hypot(i, j);
    if (r < GRID_RADIUS + 0.5) index[j * n + i] = Math.round(r);
  }
  // ring 0: central pixel; ring n (1…GRID_RADIUS): pixel centres in [n − ½, n + ½); then annuli
  const edges = [GRID_RADIUS + 0.5];
  while (edges[edges.length - 1] < outerRadius) edges.push(edges[edges.length - 1] * OUTER_RATIO);
  return { edges, index };
}

const quadrantMultiplicity = (i: number, j: number) => (i === 0 ? 1 : 2) * (j === 0 ? 1 : 2);

/** ring energies of a point source through the band-averaged Airy PSF, integrated over pixels */
function airyRings(Fs: number[], rings: Rings): number[] {
  const n = GRID_RADIUS + 1;
  const out = new Array(GRID_RADIUS + 1 + rings.edges.length - 1).fill(0);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const ring = rings.index[j * n + i];
    if (ring < 0) continue;
    let e = 0;
    for (let v = 0; v < SUBPIXELS; v++) for (let u = 0; u < SUBPIXELS; u++) {
      const r = Math.hypot(i - 0.5 + (u + 0.5) / SUBPIXELS, j - 0.5 + (v + 0.5) / SUBPIXELS);
      for (const F of Fs) e += airyIntensity(r, F);
    }
    out[ring] += (quadrantMultiplicity(i, j) * e) / (SUBPIXELS * SUBPIXELS * Fs.length);
  }
  for (let m = 0; m + 1 < rings.edges.length; m++) {
    let e = 0;
    for (const F of Fs) e += airyEncircledEnergy(rings.edges[m + 1], F) - airyEncircledEnergy(rings.edges[m], F);
    out[GRID_RADIUS + 1 + m] = e / Fs.length;
  }
  return out;
}

/** ring energies of the identity (the pixel itself) and of a Gaussian sampled at pixel centres */
function basisRings(sigma: number | null, rings: Rings): number[] {
  const n = GRID_RADIUS + 1;
  const out = new Array(GRID_RADIUS + 1 + rings.edges.length - 1).fill(0);
  if (sigma === null) { out[0] = 1; return out; }
  // separable kernel normalised over a wide 1D support, as on the GPU for level 0
  const half = Math.ceil(10 * sigma) + GRID_RADIUS;
  let norm = 0;
  for (let i = -half; i <= half; i++) norm += Math.exp((-i * i) / (2 * sigma * sigma));
  const g = (i: number) => Math.exp((-i * i) / (2 * sigma * sigma)) / norm;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const ring = rings.index[j * n + i];
    if (ring >= 0) out[ring] += quadrantMultiplicity(i, j) * g(i) * g(j);
  }
  const ee = (r: number) => 1 - Math.exp((-r * r) / (2 * sigma * sigma));
  for (let m = 0; m + 1 < rings.edges.length; m++) out[GRID_RADIUS + 1 + m] = ee(rings.edges[m + 1]) - ee(rings.edges[m]);
  return out;
}

/** Lawson–Hanson non-negative least squares: min ‖A x − b‖, x ≥ 0 (A: rows × cols, small) */
export function nnls(A: number[][], b: number[]): number[] {
  const m = A.length, n = A[0].length;
  const x = new Array(n).fill(0);
  const passive = new Array(n).fill(false);
  const grad = () => {
    const r = b.map((bi, i) => bi - A[i].reduce((s, a, j) => s + a * x[j], 0));
    return Array.from({ length: n }, (_, j) => A.reduce((s, row, i) => s + row[j] * r[i], 0));
  };
  const solvePassive = (): number[] => {
    const P = passive.map((p, j) => (p ? j : -1)).filter((j) => j >= 0);
    const k = P.length;
    const M = Array.from({ length: k }, (_, a) => [...Array.from({ length: k }, (_, c) => A.reduce((s, row) => s + row[P[a]] * row[P[c]], 0)), A.reduce((s, row, i) => s + row[P[a]] * b[i], 0)]);
    for (let c = 0; c < k; c++) { // Gaussian elimination with partial pivoting
      let p = c;
      for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < k; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let q = c; q <= k; q++) M[r][q] -= f * M[c][q]; }
    }
    const z = new Array(n).fill(0);
    P.forEach((j, a) => { z[j] = M[a][k] / M[a][a]; });
    return z;
  };
  for (let outer = 0; outer < 3 * n; outer++) {
    const w = grad();
    let t = -1;
    for (let j = 0; j < n; j++) if (!passive[j] && w[j] > 1e-12 && (t < 0 || w[j] > w[t])) t = j;
    if (t < 0) break;
    passive[t] = true;
    for (let inner = 0; inner < 3 * n; inner++) {
      const z = solvePassive();
      if (passive.every((p, j) => !p || z[j] > 0)) { for (let j = 0; j < n; j++) x[j] = z[j]; break; }
      let alpha = Infinity;
      for (let j = 0; j < n; j++) if (passive[j] && z[j] <= 0) alpha = Math.min(alpha, x[j] / (x[j] - z[j]));
      for (let j = 0; j < n; j++) {
        x[j] += alpha * (z[j] - x[j]);
        if (passive[j] && x[j] <= 1e-15) { passive[j] = false; x[j] = 0; }
      }
    }
  }
  return x;
}

export type PsfFit = {
  /** σ of each Gaussian basis kernel, full-resolution px */
  sigmas: number[];
  /** weights[c] = [w_identity, w_σ0, w_σ1, …] for channel c (R, G, B); each row sums to 1 */
  weights: number[][];
  /** F = λN/p at the band centres, px */
  bandCentreF: number[];
};

export type PsfChannelReport = {
  /** ring outer radii, px (central pixel: 0.5; pixel shells to GRID_RADIUS + ½, then annuli) */
  radii: number[];
  target: number[];
  model: number[];
  /** max |EE_model − EE_target| over the ring boundaries */
  maxEncircledEnergyError: number;
  /** energy outside the fitted rings and Σw − 1 */
  energyError: number;
};

const ENERGY_ROW_WEIGHT = 1e3;

/** fit the GPU basis to the band-averaged Airy PSF of `camera` (≈ 20 ms; call once) */
export function fitDiffractionPsf(camera: PsfCamera = SCENE_PSF_CAMERA, levels = PSF_MIP_LEVELS): PsfFit & { report: PsfChannelReport[] } {
  const sigmas = psfBasisSigmas(levels);
  // beyond ~2.5 σ of the widest kernel the basis has no energy left to fit with (the PSF is truncated there)
  const rings = makeRings(PSF_OUTER_SIGMAS * sigmas[sigmas.length - 1]);
  const basis = [basisRings(null, rings), ...sigmas.map((s) => basisRings(s, rings))];
  const radii = [...Array.from({ length: GRID_RADIUS + 1 }, (_, n) => n + 0.5), ...rings.edges.slice(1)];
  const weights: number[][] = [];
  const report: PsfChannelReport[] = [];
  for (let c = 0; c < 3; c++) {
    const target = airyRings(bandF(camera, c), rings);
    const A = target.map((t, b) => basis.map((B) => B[b] / t));
    const rhs = target.map(() => 1);
    A.push(basis.map(() => ENERGY_ROW_WEIGHT));
    rhs.push(ENERGY_ROW_WEIGHT);
    const w = nnls(A, rhs);
    weights.push(w);
    const model = target.map((_, b) => basis.reduce((s, B, k) => s + w[k] * B[b], 0));
    let eeT = 0, eeM = 0, worst = 0;
    for (let b = 0; b < target.length; b++) { eeT += target[b]; eeM += model[b]; worst = Math.max(worst, Math.abs(eeM - eeT)); }
    report.push({ radii, target, model, maxEncircledEnergyError: worst, energyError: w.reduce((s, v) => s + v, 0) - 1 });
  }
  const bandCentreF = camera.bandsNm.map(([a, b]) => (((a + b) / 2) * 1e-3 * camera.fNumber) / camera.pixelPitchUm);
  return { sigmas, weights, bandCentreF, report };
}

/**
 * Ring energies of a rendered point-source image (RGBA floats, row-major, `size` × `size`, source at
 * pixel `at`), binned like the fit: shells by rounded pixel-centre radius up to GRID_RADIUS, then by
 * annulus. `radii` are the outer radii from PsfChannelReport.
 */
export function imageRingEnergies(img: Float32Array, size: number, at: [number, number], channel: number, radii: number[]): number[] {
  const out = new Array(radii.length).fill(0);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x - at[0], y - at[1]);
    let ring = r < GRID_RADIUS + 0.5 ? Math.round(r) : -1;
    if (ring < 0) for (let b = GRID_RADIUS + 1; b < radii.length; b++) if (r < radii[b]) { ring = b; break; }
    if (ring >= 0) out[ring] += img[(y * size + x) * 4 + channel];
  }
  return out;
}
