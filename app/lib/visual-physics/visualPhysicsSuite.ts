/**
 * Roadmap A7: visual-physics measurements. Runs in a browser on the real GPU: each check
 * renders the production shader in isolation into a half-float target (no tone mapping,
 * linear output), reads the pixels back and compares a measured quantity with its
 * analytic value. Driven by scripts/a7-visual-physics.mts.
 *
 * Checks
 *  - sun-limb:       I(mu)/I(1) per channel of the solar photosphere vs the quadratic law
 *                    1 − u1(1−mu) − u2(1−mu)^2 it implements; disc-centre radiance vs
 *                    5772 K colour × display radiance.
 *  - ring-*:         Saturn ring transmission vs e^{−tau/mu} (two renders, black and white
 *                    background) and emitted radiance vs the slab I/F of saturnRingOptics.ts,
 *                    lit and unlit faces; planet-shadow edge radius vs ray–sphere geometry.
 *  - planet-*:       terminator position on a lit sphere vs x = −cos(phase) for the scene's
 *                    sunlight; Lambert radiance A·E/pi at the sub-solar point; no distance falloff.
 *  - sky-*:           catalogue stars rendered by the Kerr tracer (real sky, A9) from a far
 *                    observer: measured PSF centroids vs the positions projected from ICRS
 *                    (< 1 px), and the mirror test (with celestial north up, Betelgeuse is
 *                    left of Bellatrix and above Rigel).
 *  - atmosphere-*:  Earth's single-scattering shell (美 5) viewed at the limb from 4 R⊕: each sampled
 *                    pixel's radiance vs the converged CPU integral of earthAtmosphere.ts for
 *                    the same ray (800/300 nodes), worst channel error relative to the peak.
 *  - relcam-*:       A10 relativistic camera pass at β = 0.9: blackbody dots at known rest-frame
 *                    directions; measured centroids vs the aberration formula (degrees), fitted
 *                    colour temperature vs D·T, luminance flux ratio vs Y(D·T)/(Y(T)·D²); and β = 0
 *                    must equal a plain render pixel for pixel.
 *  - exposure-*:    A8 auto-exposure pass on synthetic grey fields: adapted EV vs the metering formula
 *                    log2(L̄·unit·100/K) for a uniform field, a half-empty field (pixels below the floor
 *                    must not count) and a two-level field (log-average = geometric mean), in EV; the
 *                    adaptation after 30 frames at 60 Hz vs target + (EV0 − target)·e^(−t/τ); manual mode
 *                    output vs input × 2^(EV_ref − EV); a 6e4 pixel capped at display white (16).
 *  - skyphot-*:      A8 physical sky in a float target: a catalogue star sprite's summed radiance × pixel
 *                    solid angle vs its illuminance E_v(V) (on axis and 20° off axis, where the centre-pixel
 *                    solid angle is corrected by cos³θ); the backdrop's radiance for a uniform sRGB
 *                    texel inverted back to s = 1 − e^(−L/scale) vs the texel (within half an 8-bit step).
 *  - kerr-*:         Schwarzschild shadow angular radius vs sin a = 3√3 √(1−2/D)/D; Kerr a = 0.9
 *                    edge-on shadow edges vs −lambda(r_ph) (prograde and retrograde).
 */
import * as THREE from "three";
import { createSunPhotosphereMaterial, SUN_DISPLAY_IRRADIANCE, SUN_LIMB_U1_RGB, SUN_LIMB_U2_RGB, SUN_SOLAR_FILTER, SUN_SURFACE_DISPLAY_RADIANCE } from "../sunPhotosphereMaterial";
import { photosphereLinearColor } from "../stellarPhotosphere";
import { createSaturnRingMaterial, RING_COLOR_GAIN, RING_COLOR_LINEAR } from "../saturnRingMaterial";
import { ringSlabIoverF, SATURN_RING_REGIONS } from "../saturnRingOptics";
import { ATMOSPHERE, ATMOSPHERE_SHELL_SCALE, createEarthAtmosphereMaterial, singleScattering } from "../earthAtmosphere";
import { BODY_RADIUS_KM, createEclipseUniforms, EARTH_SHADOW_RADIUS_KM, earthRefractionTable, eclipseOnBeforeCompile, eclipseVisibility, refractedFromTable, ringTransmission, type EclipseUniforms } from "../eclipseShadow";
import { KerrWebGLRendererV4 } from "../kerr-v4/kerrWebGLRendererV4";
import { KERR_V4_DEFAULTS, prepareKerrUniformsV4 } from "../kerr-v4/kerrShaderV4";
import { orbitCamera, type KerrCameraInput } from "../kerr-v4/kerrCameraV4";
import { photonOrbitLambda, photonOrbitRadii } from "../kerr-v4/kerrMetricKS";
import { buildKerrStarCellsV4, cubeCell, KERR_SKY_CELLS_V4, type KerrSkyCatalogV4 } from "../kerr-v4/kerrSkyV4";
import { RelativisticCameraPass } from "../../effects/relativisticCameraPass";
import { AutoExposurePass, DISPLAY_WHITE } from "../../effects/autoExposurePass";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { adaptEv, exposureToEv, meteredEv } from "../exposure";
import { blackbodyLinearSRGB } from "../kerr-v4/kerrDiskModel";
import { blackbodyLnY, dopplerFromRest, fitTemperature, observedDirection, type Vec3 as RelVec3 } from "../relativisticCamera";
import { icrsFromKsInScene, icrsUnit, mul, transpose, type Vec3 } from "../skyFrame";
import { SKY_SCENE_PER_DECODED_UNIT, createIcrsSkyMaterial, createStarPointMaterial, starSceneIlluminance, updateStarPixelSolidAngle } from "../skyPhotometry";

export type VisualPhysicsCheck = {
  id: string;
  quantity: string;
  expected: number;
  measured: number;
  /** |measured − expected| (absolute, in the quantity's units) */
  error: number;
  tolerance: number;
  pass: boolean;
};

type Image = { w: number; h: number; data: Float32Array };

const check = (id: string, quantity: string, expected: number, measured: number, tolerance: number): VisualPhysicsCheck => {
  const error = Math.abs(measured - expected);
  return { id, quantity, expected, measured, error, tolerance, pass: Number.isFinite(measured) && error <= tolerance };
};
/** Relative tolerance with an absolute floor. */
const rel = (expected: number, fraction: number, floor = 0) => Math.max(Math.abs(expected) * fraction, floor);

// --- three.js rendering into a linear half-float target ---------------------------------

function makeRenderer(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.toneMapping = THREE.NoToneMapping;
  return renderer;
}

function render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, n: number, background: number): Image {
  const rt = new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, depthBuffer: true });
  renderer.setRenderTarget(rt);
  renderer.setClearColor(new THREE.Color(background, background, background), 1);
  renderer.clear();
  renderer.render(scene, camera);
  const half = new Uint16Array(n * n * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, n, n, half);
  renderer.setRenderTarget(null);
  rt.dispose();
  const data = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) data[i] = THREE.DataUtils.fromHalfFloat(half[i]);
  return { w: n, h: n, data };
}

/** Bilinear sample at continuous pixel coordinates (pixel i covers [i, i+1), centre i + 0.5). */
function sample(img: Image, x: number, y: number, c: number): number {
  const fx = x - 0.5, fy = y - 0.5;
  const x0 = Math.max(0, Math.min(img.w - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(img.h - 2, Math.floor(fy)));
  const tx = fx - x0, ty = fy - y0;
  const at = (i: number, j: number) => img.data[(j * img.w + i) * 4 + c];
  return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
}

/** Pixel coordinates (readback convention: y up) of a world point. */
function toPixel(p: THREE.Vector3, camera: THREE.Camera, n: number): [number, number] {
  const v = p.clone().project(camera);
  return [(v.x * 0.5 + 0.5) * n, (v.y * 0.5 + 0.5) * n];
}

/** Camera at distance `d` along `dir` looking at the origin, sized so radius `extent` spans `fill` of the half-frame. */
function farCamera(dir: THREE.Vector3, d: number, extent: number, fill: number, up = new THREE.Vector3(0, 1, 0)) {
  const tanHalf = extent / d / fill;
  const cam = new THREE.PerspectiveCamera((2 * Math.atan(tanHalf) * 180) / Math.PI, 1, d * 0.5, d * 1.5);
  cam.position.copy(dir).normalize().multiplyScalar(d);
  cam.up.copy(up);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return cam;
}

// --- checks ------------------------------------------------------------------------------

function relativisticCameraChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 512, beta = 0.9, R = 100, dotRadiusDeg = 1.5;
  const fwd: RelVec3 = [0, 0, -1];
  const scene = new THREE.Scene();
  // the app camera’s near/far (0.01, 1e9): the pass must not depend on the depth range
  const camera = new THREE.PerspectiveCamera(90, 1, 0.01, 1e9);
  camera.updateMatrixWorld();
  // rest-frame polar angle from the velocity, azimuth, temperature
  const dots = [
    { theta: 0, phi: 0, T: 5772 },
    { theta: 30, phi: 0, T: 3000 },
    { theta: 60, phi: 90, T: 5772 },
    { theta: 90, phi: 200, T: 10000 },
    { theta: 120, phi: 0, T: 4000 },
  ].map((d) => {
    const t = (d.theta * Math.PI) / 180, p = (d.phi * Math.PI) / 180;
    const dir: RelVec3 = [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), -Math.cos(t)];
    const c = blackbodyLinearSRGB(d.T);
    const L = 0.5;
    const m = new THREE.Mesh(new THREE.SphereGeometry(R * Math.tan((dotRadiusDeg * Math.PI) / 180), 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0] * L, c[1] * L, c[2] * L) }));
    m.position.set(dir[0] * R, dir[1] * R, dir[2] * R);
    scene.add(m);
    return { ...d, dir };
  });
  const pass = new RelativisticCameraPass(scene, camera);
  pass.setSize(n, n);
  pass.direction.set(...fwd);
  const renderPass = (b: number): Image => {
    const rt = new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, depthBuffer: true });
    renderer.setClearColor(0x000000, 1);
    pass.beta = b;
    pass.render(renderer, rt, rt, 0, false);
    const half = new Uint16Array(n * n * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, n, n, half);
    renderer.setRenderTarget(null);
    rt.dispose();
    const data = new Float32Array(half.length);
    for (let i = 0; i < half.length; i++) data[i] = THREE.DataUtils.fromHalfFloat(half[i]);
    return { w: n, h: n, data };
  };
  const still = renderPass(0);
  const plain = render(renderer, scene, camera, n, 0);
  const moving = renderPass(beta);
  pass.dispose();
  let maxDiff = 0;
  for (let i = 0; i < still.data.length; i++) maxDiff = Math.max(maxDiff, Math.abs(still.data[i] - plain.data[i]));
  const checks = [check("relcam-beta0-identity", "max |pixel(β=0 pass) − pixel(plain render)|", 0, maxDiff, 0)];

  // pixel (x, y), y up → unit view direction; solid angle of the pixel
  const f = 1 / Math.tan(Math.PI / 4);
  const pixDir = (x: number, y: number): RelVec3 => { const u = ((2 * x) / n - 1) / f, v = ((2 * y) / n - 1) / f, l = Math.hypot(u, v, 1); return [u / l, v / l, -1 / l]; };
  const pixOmega = (x: number, y: number) => { const u = ((2 * x) / n - 1) / f, v = ((2 * y) / n - 1) / f; return (2 / n / f) ** 2 / (1 + u * u + v * v) ** 1.5; };
  const toPix = (d: RelVec3): [number, number] => [((d[0] / -d[2]) * f + 1) * n / 2, ((d[1] / -d[2]) * f + 1) * n / 2];
  const Y = (img: Image, k: number) => 0.2126 * img.data[k] + 0.7152 * img.data[k + 1] + 0.0722 * img.data[k + 2];
  // sum over a window around the expected position: Y-weighted direction, rgb, Y·dΩ
  const measure = (img: Image, centre: [number, number], halfPx: number) => {
    let flux = 0; const dir = [0, 0, 0], rgb = [0, 0, 0];
    for (let y = Math.max(0, Math.floor(centre[1] - halfPx)); y < Math.min(n, Math.ceil(centre[1] + halfPx)); y++)
      for (let x = Math.max(0, Math.floor(centre[0] - halfPx)); x < Math.min(n, Math.ceil(centre[0] + halfPx)); x++) {
        const k = (y * n + x) * 4, yy = Y(img, k);
        if (!(yy > 0)) continue;
        const om = pixOmega(x + 0.5, y + 0.5), d = pixDir(x + 0.5, y + 0.5);
        for (let c = 0; c < 3; c++) { dir[c] += yy * om * d[c]; rgb[c] += img.data[k + c] * om; }
        flux += yy * om;
      }
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    return { dir: dir.map((c) => c / l) as RelVec3, rgb, flux };
  };
  const ang = (a: RelVec3, b: RelVec3) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;
  for (const d of dots) {
    const seen = observedDirection(d.dir, fwd, beta);
    const D = dopplerFromRest(-d.dir[2], beta);
    const pxPerDeg = (n / 2) / 45;
    const restWin = dotRadiusDeg * 3 * pxPerDeg; // 3 dot radii at the centre of the view
    const m1 = measure(moving, toPix(seen), Math.max(8, (restWin * 2) / D));
    const m0 = d.theta < 45 ? measure(still, toPix(d.dir), restWin * 2) : null;
    checks.push(check(`relcam-position-${d.theta}deg`, `centroid offset from aberrated direction, deg (θ=${d.theta}° → ${ang(seen, fwd).toFixed(2)}°)`, 0, ang(m1.dir, seen), 0.1));
    const Tfit = fitTemperature(m1.rgb[0], m1.rgb[1], m1.rgb[2]);
    checks.push(check(`relcam-temperature-${d.theta}deg`, `fitted T / (D·T), D = ${D.toFixed(3)}`, 1, Tfit / (D * d.T), 0.01));
    if (m0) {
      const want = Math.exp(blackbodyLnY(D * d.T) - blackbodyLnY(d.T)) / (D * D);
      checks.push(check(`relcam-flux-${d.theta}deg`, `Y-flux ratio moving/still vs Y(DT)/(Y(T)·D²) = ${want.toFixed(3)}`, 1, m1.flux / m0.flux / want, 0.03));
    }
  }
  return checks;
}

function exposureChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const checks: VisualPhysicsCheck[] = [];
  const n = 512;
  const opts = { type: THREE.HalfFloatType, depthBuffer: false };
  const src = new THREE.WebGLRenderTarget(n, n, opts), dst = new THREE.WebGLRenderTarget(n, n, opts);
  // grey field: luminance uA for x < 0.5, uB otherwise
  const fieldMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uA: { value: 0 }, uB: { value: 0 } },
    vertexShader: "out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: "precision highp float; uniform float uA, uB; in vec2 vUv; out vec4 o; void main() { o = vec4(vec3(vUv.x < 0.5 ? uA : uB), 1.0); }",
  });
  const quad = new FullScreenQuad(fieldMat);
  const field = (a: number, b: number) => {
    fieldMat.uniforms.uA.value = a; fieldMat.uniforms.uB.value = b;
    renderer.setRenderTarget(src); quad.render(renderer);
  };
  const pass = new AutoExposurePass();
  pass.auto = true;
  renderer.toneMappingExposure = 1;
  const settle = (a: number, b: number) => { field(a, b); pass.snap(); pass.render(renderer, dst, src, 1 / 60); return pass.readState(renderer)!; };

  const L = 0.3;
  checks.push(check("exposure-uniform", `adapted EV100 for a uniform field L = ${L}, EV`, meteredEv(L), settle(L, L).ev, 0.05));
  const half = settle(0, L);
  checks.push(check("exposure-masked", "EV for a half-empty field (empty half below the floor), EV", meteredEv(L), half.ev, 0.05));
  checks.push(check("exposure-masked-fraction", "metered fraction of a half-empty field", 0.5, half.meteredFraction, 0.01));
  checks.push(check("exposure-logaverage", "EV for halves 0.1 / 10 (geometric mean 1), EV", meteredEv(1), settle(0.1, 10).ev, 0.05));

  // adaptation from the 0.1 field to the 2.0 field over 30 frames
  const ev0 = settle(0.1, 0.1).ev;
  field(2, 2);
  for (let i = 0; i < 30; i++) pass.render(renderer, dst, src, 1 / 60);
  const want = adaptEv(ev0, meteredEv(2), 0.5, pass.tau);
  checks.push(check("exposure-adaptation", `EV after 0.5 s (τ = ${pass.tau} s) from ${ev0.toFixed(2)} toward ${meteredEv(2).toFixed(2)}, EV`, want, pass.readState(renderer)!.ev, 0.05));

  // manual: one EV darker than the renderer's exposure halves the output
  pass.auto = false;
  pass.ev100 = exposureToEv(1) + 1;
  field(0.8, 0.8);
  pass.render(renderer, dst, src, 1 / 60);
  const px = new Uint16Array(4);
  renderer.readRenderTargetPixels(dst, n / 2, n / 2, 1, 1, px);
  checks.push(check("exposure-manual-apply", "output / input at EV_ref + 1", 0.5, THREE.DataUtils.fromHalfFloat(px[0]) / 0.8, 0.002));
  // highlight cap: a 6e4 pixel (physical solar disc) leaves the pass at display white, DISPLAY_WHITE / toneMappingExposure
  field(6.0e4, 6.0e4);
  pass.render(renderer, dst, src, 1 / 60);
  renderer.readRenderTargetPixels(dst, n / 2, n / 2, 1, 1, px);
  checks.push(check("exposure-highlight-cap", "output for a 6e4 input, linear", DISPLAY_WHITE, THREE.DataUtils.fromHalfFloat(px[0]), 0.02));

  renderer.setRenderTarget(null);
  pass.dispose(); quad.dispose(); fieldMat.dispose(); src.dispose(); dst.dispose();
  return checks;
}

function skyPhotometryChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const checks: VisualPhysicsCheck[] = [];
  if (!renderer.extensions.has("EXT_color_buffer_float")) return checks;
  const n = 256;
  const target = new THREE.WebGLRenderTarget(n, n, { type: THREE.FloatType, depthBuffer: false });
  const readAll = () => {
    const px = new Float32Array(n * n * 4);
    renderer.readRenderTargetPixels(target, 0, 0, n, n, px);
    return px;
  };
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e5);
  camera.updateMatrixWorld();
  renderer.setRenderTarget(target);

  // star sprite flux: V = 1 star, white of unit luminance, σ = 1.4 px (device pixel ratio 2)
  const flux = starSceneIlluminance(1);
  const material = createStarPointMaterial(1.4);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
  geometry.setAttribute("aFlux", new THREE.BufferAttribute(new Float32Array([flux]), 1));
  geometry.setAttribute("aStarColor", new THREE.BufferAttribute(new Float32Array([1, 1, 1]), 3));
  const star = new THREE.Points(geometry, material);
  star.frustumCulled = false;
  star.onBeforeRender = (r, _s, cam) => updateStarPixelSolidAngle(material, r, cam);
  const scene = new THREE.Scene();
  scene.add(star);
  const tanHalf = Math.tan((25 * Math.PI) / 180);
  for (const offDeg of [0, 20]) {
    const a = (offDeg * Math.PI) / 180;
    star.position.set(Math.sin(a) * 1000, 0, -Math.cos(a) * 1000);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, camera);
    const px = readAll();
    // exact per-pixel solid angle of a pinhole image: (2 tan(fov/2)/n)² · cos³θ
    let e = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const y = px[(j * n + i) * 4 + 1];
      if (y <= 0) continue;
      const x = ((i + 0.5) / n * 2 - 1) * tanHalf, yy = ((j + 0.5) / n * 2 - 1) * tanHalf;
      const cos3 = (1 + x * x + yy * yy) ** -1.5;
      e += y * (2 * tanHalf / n) ** 2 * cos3;
    }
    checks.push(check(`skyphot-star-flux-${offDeg}deg`, `summed radiance × pixel solid angle / E_v(V = 1), ${offDeg}° off axis`, 1, e / flux, 0.03));
  }
  geometry.dispose(); material.dispose();

  // backdrop decode: uniform sRGB texel, camera at the sphere's centre
  const sky = createIcrsSkyMaterial();
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), sky);
  const skyScene = new THREE.Scene();
  skyScene.add(sphere);
  for (const byte of [40, 128, 250]) {
    const tex = new THREE.DataTexture(new Uint8Array(4 * 4 * 4).fill(byte), 4, 4, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    sky.uniforms.uMap.value = tex;
    renderer.clear();
    renderer.render(skyScene, camera);
    const px = readAll();
    const lin = (b: number) => new THREE.Color().setRGB(b / 255, 0, 0, THREE.SRGBColorSpace).r; // sRGB → linear
    const measured = px[((n / 2) * n + n / 2) * 4 + 1];
    // compare in the texel quantity s: the inversion amplifies an error in s by 1/(1 − s), so the
    // tolerance is half an 8-bit step of the stored value (GPU sRGB decode vs the exact formula)
    checks.push(check(`skyphot-decode-${byte}`, `texel s recovered from the radiance, 1 − e^(−L/scale), sRGB byte ${byte}`,
      lin(byte), 1 - Math.exp(-measured / SKY_SCENE_PER_DECODED_UNIT), (lin(byte + 0.5) - lin(byte - 0.5)) / 2));
    tex.dispose();
  }
  sphere.geometry.dispose(); sky.dispose();
  renderer.setRenderTarget(null);
  target.dispose();
  return checks;
}

function sunLimb(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 512, D = 1000;
  const material = createSunPhotosphereMaterial();
  material.uniforms.uGranulation.value = 0;
  // measured through the close-up solar filter (centre radiance 1): the physical value exceeds half float
  material.uniforms.uExposure.value = SUN_SOLAR_FILTER;
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), material));
  const cam = farCamera(new THREE.Vector3(0, 0, 1), D, 1, 0.8);
  const img = render(renderer, scene, cam, n, 0);
  const rPx = (Math.tan(Math.asin(1 / D)) / Math.tan(((cam.fov / 2) * Math.PI) / 180)) * (n / 2);
  const out: VisualPhysicsCheck[] = [];
  const centre = [0, 1, 2].map((c) => sample(img, n / 2, n / 2, c));
  const bb = photosphereLinearColor(5772);
  ["r", "g", "b"].forEach((ch, c) => {
    const expected = bb[c] * SUN_SURFACE_DISPLAY_RADIANCE * SUN_SOLAR_FILTER;
    out.push(check(`sun-centre-${ch}`, "disc-centre linear radiance", expected, centre[c], rel(expected, 0.01)));
  });
  for (const mu of [0.9, 0.7, 0.5, 0.3]) {
    const rho = rPx * Math.sqrt(1 - mu * mu);
    ["r", "g", "b"].forEach((ch, c) => {
      const x = 1 - mu;
      const expected = 1 - SUN_LIMB_U1_RGB[c] * x - SUN_LIMB_U2_RGB[c] * x * x;
      // average the four directions to cancel any residual centring error
      const m = [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((s, [dx, dy]) => s + sample(img, n / 2 + dx * rho, n / 2 + dy * rho, c), 0) / 4;
      out.push(check(`sun-limb-mu${mu}-${ch}`, "I(mu)/I(1)", expected, m / centre[c], rel(expected, 0.03)));
    });
  }
  material.dispose();
  return out;
}

const tauOf = (name: string) => SATURN_RING_REGIONS.find((r) => r[3] === name)![2];

function ringChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 512, D = 1000, mu = 0.5, mu0 = 0.4;
  const material = createSaturnRingMaterial();
  const u = material.uniforms;
  u.uFineStructure.value = 0;
  u.uRLocal.value = 1;
  u.uR.value = 1;
  u.uCenter.value.set(0, 0, 0);
  u.uNormal.value.set(0, 0, 1);
  u.uE.value = SUN_DISPLAY_IRRADIANCE;
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.RingGeometry(1.11, 2.345, 2048, 1), material));
  // view direction at mu = 0.5 from the ring normal, looking along +y
  const cam = farCamera(new THREE.Vector3(0, -Math.sqrt(1 - mu * mu), mu), D, 2.5, 0.95, new THREE.Vector3(0, 0, 1));
  const out: VisualPhysicsCheck[] = [];
  const probes: Array<[string, number, readonly number[]]> = [
    ["C", 1.38, RING_COLOR_LINEAR.inner],
    ["B2-B4", 1.78, RING_COLOR_LINEAR.b],
    ["Cassini Division", 1.989, RING_COLOR_LINEAR.cassini],
    ["A inner", 2.12, RING_COLOR_LINEAR.a],
  ];
  for (const lit of [true, false]) {
    const sun = new THREE.Vector3(Math.sqrt(1 - mu0 * mu0), 0, lit ? mu0 : -mu0);
    u.uSunPos.value.copy(sun).multiplyScalar(1e6);
    // the planet's shadow on the ring is computed in km: Sun at Saturn's mean distance (9.54 AU)
    u.uEclSun.value.copy(sun).multiplyScalar(1.427e9);
    u.uEclSunR.value = 695_700;
    u.uEclBodyR.value = 58_232;
    const black = render(renderer, scene, cam, n, 0);
    const white = render(renderer, scene, cam, n, 1);
    const face = lit ? "lit" : "unlit";
    for (const [name, r, color] of probes) {
      // probe on the sunward side (+x), where no planet shadow falls
      const [px, py] = toPixel(new THREE.Vector3(r, 0, 0), cam, n);
      const tau = tauOf(name);
      const T = Math.exp(-tau / mu);
      const tMeasured = sample(white, px, py, 1) - sample(black, px, py, 1);
      out.push(check(`ring-${face}-transmission-${name}`, "T = e^(−τ/μ)", T, tMeasured, rel(T, 0.03, 0.004)));
      const { iof } = ringSlabIoverF(tau, mu0, mu, lit);
      const expected = (color[1] * RING_COLOR_GAIN * iof * SUN_DISPLAY_IRRADIANCE) / Math.PI;
      out.push(check(`ring-${face}-radiance-${name}`, "G radiance = albedo·(I/F)·E/π", expected, sample(black, px, py, 1), rel(expected, 0.03, 0.003)));
    }
    // Saturn's shadow along azimuth 25° from the anti-sun direction, inside the B ring
    if (lit) out.push(shadowEdge("ring-planet-shadow-edge", sun, 25, black));
  }
  // Sun 2.5° above the ring plane (as near equinox, e.g. late 2024): the shadow stretches far
  // across the ring; azimuth 35° puts its edge in the B ring
  const low = new THREE.Vector3(Math.cos((2.5 * Math.PI) / 180), 0, Math.sin((2.5 * Math.PI) / 180));
  u.uSunPos.value.copy(low).multiplyScalar(1e6);
  u.uEclSun.value.copy(low).multiplyScalar(1.427e9);
  out.push(shadowEdge("ring-planet-shadow-edge-low-sun", low, 35, render(renderer, scene, cam, n, 0)));
  // geometric edge (umbra/penumbra midpoint ≈ where the ray to the Sun's centre grazes the sphere)
  // vs the first radius along the azimuth where the drawn radiance reaches half the lit level
  function shadowEdge(id: string, sun: THREE.Vector3, psiDeg: number, img: Image): VisualPhysicsCheck {
    const psi = (psiDeg * Math.PI) / 180;
    const dir = new THREE.Vector3(-Math.cos(psi), Math.sin(psi), 0);
    const s = sun.clone().normalize();
    const dist = (r: number) => { const d = dir.clone().multiplyScalar(r); return d.clone().addScaledVector(s, -d.dot(s)).length(); };
    let lo = 1.6, hi = 1.9;
    for (let i = 0; i < 60; i++) { const m = 0.5 * (lo + hi); if (dist(m) < 1) lo = m; else hi = m; }
    const expected = 0.5 * (lo + hi);
    const radiance = (r: number) => { const [x, y] = toPixel(dir.clone().multiplyScalar(r), cam, n); return sample(img, x, y, 1); };
    const litLevel = radiance(1.88);
    let measured = NaN;
    for (let r = 1.62; r < 1.88; r += 0.0005) {
      if (radiance(r) >= 0.5 * litLevel) { measured = r; break; }
    }
    return check(id, "shadow edge radius / R_S", expected, measured, 0.015);
  }
  material.dispose();
  return out;
}

function planetChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 512, D = 1000;
  const out: VisualPhysicsCheck[] = [];
  const cam = farCamera(new THREE.Vector3(0, 0, 1), D, 1, 0.8);
  const tanHalf = Math.tan(((cam.fov / 2) * Math.PI) / 180);
  const rPx = (Math.tan(Math.asin(1 / D)) / tanHalf) * (n / 2);
  const lightAt = (scene: THREE.Scene, dir: THREE.Vector3, distance: number) => {
    // the scene's sunlight: punctual light, irradiance E at normal incidence, no falloff
    const light = new THREE.PointLight(0xffffff, SUN_DISPLAY_IRRADIANCE, 0, 0);
    light.position.copy(dir).normalize().multiplyScalar(distance);
    scene.add(light);
  };
  // terminator on the image row through the centre
  for (const phaseDeg of [30, 60, 90, 120]) {
    const a = (phaseDeg * Math.PI) / 180;
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })));
    lightAt(scene, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), 1e4);
    const img = render(renderer, scene, cam, n, 0);
    const expected = -Math.cos(a);
    // fit radiance against x on the lit side close to the terminator, extrapolate to zero
    const xs: number[] = [], ys: number[] = [];
    for (let x = -0.98; x <= 0.98; x += 0.002) {
      const cosI = x * Math.sin(a) + Math.sqrt(1 - x * x) * Math.cos(a);
      if (cosI < 0.04 || cosI > 0.2) continue;
      xs.push(x);
      ys.push(sample(img, n / 2 + x * rPx, n / 2, 1));
    }
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
    const k = xs.reduce((s, v, i) => s + (v - mx) * (ys[i] - my), 0) / xs.reduce((s, v) => s + (v - mx) ** 2, 0);
    out.push(check(`planet-terminator-phase${phaseDeg}`, "terminator x / R on the centre row", expected, mx - my / k, 0.01));
  }
  // Lambert radiance and no falloff
  const albedo = 0.5;
  const subsolar = (distance: number) => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), new THREE.MeshLambertMaterial({ color: new THREE.Color(albedo, albedo, albedo) })));
    lightAt(scene, new THREE.Vector3(0, 0, 1), distance);
    return sample(render(renderer, scene, cam, n, 0), n / 2, n / 2, 1);
  };
  const near = subsolar(1e2), far = subsolar(1e4);
  const expected = (albedo * SUN_DISPLAY_IRRADIANCE) / Math.PI;
  out.push(check("planet-lambert-subsolar", "radiance A·E/π", expected, far, rel(expected, 0.02)));
  out.push(check("planet-sunlight-no-falloff", "radiance ratio, light at 1e2 vs 1e4", 1, near / far, 0.005));
  return out;
}

function atmosphereChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 256, D = 4, km = ATMOSPHERE.groundRadiusKm;
  const material = createEarthAtmosphereMaterial(1, SUN_DISPLAY_IRRADIANCE);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(ATMOSPHERE_SHELL_SCALE, 512, 256), material));
  // camera on +z aimed at the +x limb, 0.2° field: tangent heights from about −20 to +60 km across the row
  const camPos = new THREE.Vector3(0, 0, D);
  const a = Math.asin((1 + 20 / km) / D);
  const cam = new THREE.PerspectiveCamera(0.2, 1, 0.01, 100);
  cam.position.copy(camPos);
  cam.lookAt(camPos.clone().add(new THREE.Vector3(Math.sin(a), 0, -Math.cos(a))));
  cam.updateMatrixWorld();
  const out: VisualPhysicsCheck[] = [];
  const suns: [string, THREE.Vector3][] = [
    ["sun-behind-camera", new THREE.Vector3(0, 0, 1)],
    ["sun-overhead", new THREE.Vector3(0, 1, 0)],
    ["sun-backlit", new THREE.Vector3(1, 0, -0.3).normalize()],
  ];
  for (const [name, sun] of suns) {
    (material.uniforms.uSun.value as THREE.Vector3).copy(sun);
    const img = render(renderer, scene, cam, n, 0);
    const j = n / 2;
    const rows: { gpu: number[]; ref: number[] }[] = [];
    for (let i = 4; i < n; i += 12) {
      const p = new THREE.Vector3(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1, 0.5).unproject(cam);
      const d = p.sub(camPos).normalize();
      const ref = singleScattering([0, 0, D * km], [d.x, d.y, d.z], [sun.x, sun.y, sun.z], 800, 300).map((v) => v * SUN_DISPLAY_IRRADIANCE);
      const k = (j * n + i) * 4;
      rows.push({ gpu: [img.data[k], img.data[k + 1], img.data[k + 2]], ref });
    }
    const peak = Math.max(...rows.flatMap((r) => r.ref));
    const worst = Math.max(...rows.flatMap((r) => r.ref.map((v, c) => Math.abs(r.gpu[c] - v) / peak)));
    out.push(check(`atmosphere-limb-${name}`, "worst |GPU − reference| / peak radiance along the limb row", 0, worst, 0.03));
  }
  material.dispose();
  return out;
}

/**
 * A11: Moon's shadow on an Earth-sized sphere, and Saturn's rings on Saturn. The same lit
 * sphere is rendered with and without the eclipse patch; the per-pixel ratio is the GPU
 * sunlight fraction, compared with the double-precision CPU model (`eclipseVisibility`,
 * `ringTransmission`) at the surface point under the pixel centre.
 */
function eclipseChecks(renderer: THREE.WebGLRenderer): VisualPhysicsCheck[] {
  const n = 384, D = 1000;
  const shot = (uniforms: EclipseUniforms | null, sunDir: THREE.Vector3, cam: THREE.Camera) => {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    if (uniforms) material.onBeforeCompile = eclipseOnBeforeCompile(uniforms);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 512, 256), material));
    const light = new THREE.PointLight(0xffffff, SUN_DISPLAY_IRRADIANCE, 0, 0);
    light.position.copy(sunDir).multiplyScalar(1e4);
    scene.add(light);
    const img = render(renderer, scene, cam, n, 0);
    material.dispose();
    return img;
  };
  /** visits every pixel on the sphere with GPU sunlight fraction per channel (lit channels only) */
  const compare = (uniforms: EclipseUniforms, sunDir: THREE.Vector3, cam: THREE.Camera, visit: (hit: THREE.Vector3, gpu: number[], radiance: number[]) => void) => {
    const lit = shot(null, sunDir, cam), ecl = shot(uniforms, sunDir, cam);
    const ray = new THREE.Ray(), sphere = new THREE.Sphere(new THREE.Vector3(), 1), hit = new THREE.Vector3();
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const ndc = new THREE.Vector3(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1, 0.5).unproject(cam);
      ray.set(cam.position, ndc.sub(cam.position).normalize());
      if (!ray.intersectSphere(sphere, hit) || hit.dot(sunDir) < 0.3) continue;
      const k = (j * n + i) * 4;
      if (Math.min(lit.data[k], lit.data[k + 1], lit.data[k + 2]) < 0.05) continue;
      visit(hit, [0, 1, 2].map((c) => ecl.data[k + c] / lit.data[k + c]), [0, 1, 2].map((c) => ecl.data[k + c]));
    }
  };
  const out: VisualPhysicsCheck[] = [];
  {
    const Re = BODY_RADIUS_KM.earth;
    const sunKm: [number, number, number] = [0, 0, 1.496e8];
    const moon = { center: [2500, 1200, 357000] as const, radiusKm: BODY_RADIUS_KM.moon };
    const u = createEclipseUniforms("earth");
    u.uEclSun.value.set(...sunKm);
    u.uEclOcc.value[0].set(moon.center[0], moon.center[1], moon.center[2], moon.radiusKm);
    let worst = 0, umbraMax = -Infinity, samples = 0;
    compare(u, new THREE.Vector3(0, 0, 1), farCamera(new THREE.Vector3(0, 0, 1), D, 1, 0.9), (hit, gpu, radiance) => {
      const ref = eclipseVisibility([hit.x * Re, hit.y * Re, hit.z * Re], sunKm, BODY_RADIUS_KM.sun, [moon]);
      for (let c = 0; c < 3; c++) {
        worst = Math.max(worst, Math.abs(gpu[c] - ref[c]));
        if (ref[c] === 0) umbraMax = Math.max(umbraMax, radiance[c]);
      }
      samples++;
    });
    out.push(check("eclipse-moon-on-earth-fraction", `worst |GPU − reference| sunlight fraction over ${samples} pixels`, 0, worst, 0.005));
    out.push(check("eclipse-moon-on-earth-umbra", "brightest radiance inside the umbra", 0, Number.isFinite(umbraMax) ? umbraMax : NaN, 1e-3));
  }
  {
    // 美 7-b: the Moon in Earth's Danjon-enlarged umbra, lit by light refracted through Earth's atmosphere
    const Rm = BODY_RADIUS_KM.moon;
    const sunKm: [number, number, number] = [0, 0, 1.496e8];
    const earth = { center: [2500, 1200, 384400] as const, radiusKm: EARTH_SHADOW_RADIUS_KM, refracts: true };
    const u = createEclipseUniforms("moon");
    u.uEclSun.value.set(...sunKm);
    u.uEclOcc.value[0].set(earth.center[0], earth.center[1], earth.center[2], earth.radiusKm);
    u.uEclAtmSlot.value = 1;
    earthRefractionTable(Math.hypot(...earth.center), u.uEclAtm.value);
    let worst = 0, worstRel = 0, samples = 0, umbraSamples = 0;
    const noRefraction = { ...earth, refracts: false };
    compare(u, new THREE.Vector3(0, 0, 1), farCamera(new THREE.Vector3(0, 0, 1), D, 1, 0.9), (hit, gpu) => {
      const p: [number, number, number] = [hit.x * Rm, hit.y * Rm, hit.z * Rm];
      const ref = eclipseVisibility(p, sunKm, BODY_RADIUS_KM.sun, [earth]);
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(gpu[c] - ref[c]));
      // The refracted light is checked against what the shader implements: the geometric fraction
      // plus the CPU sum of the same table, built at the Moon centre's distance. eclipseVisibility
      // rebuilds the table at each point's own distance; that fixed-distance approximation differs
      // by a median 2.5 % and up to 24 % (blue at 1.6e-5 of sunlight) in this umbra (handoff 美 7-b).
      if (ref[0] < 0.02) {
        umbraSamples++;
        const geo = eclipseVisibility(p, sunKm, BODY_RADIUS_KM.sun, [noRefraction]);
        const v = [earth.center[0] - p[0], earth.center[1] - p[1], earth.center[2] - p[2]], sv = [sunKm[0] - p[0], sunKm[1] - p[1], sunKm[2] - p[2]];
        const lv = Math.hypot(v[0], v[1], v[2]), ls = Math.hypot(sv[0], sv[1], sv[2]);
        const sep = Math.acos((v[0] * sv[0] + v[1] * sv[1] + v[2] * sv[2]) / (lv * ls));
        const t = refractedFromTable(u.uEclAtm.value, sep, Math.asin(BODY_RADIUS_KM.sun / ls));
        // channels above 1e-5 of sunlight: the half-float target is subnormal below ~6e-5 with a
        // fixed step of 6e-8, i.e. < 1 % at 1e-5 (blue drops below 1e-6 at the centre)
        for (let c = 0; c < 3; c++) {
          const expect = Math.min(1, geo[c] + t[c]);
          if (expect > 1e-5) worstRel = Math.max(worstRel, Math.abs(gpu[c] - expect) / expect);
        }
      }
      samples++;
    });
    out.push(check("eclipse-earth-on-moon-fraction", `worst |GPU − reference| sunlight fraction over ${samples} pixels`, 0, worst, 0.005));
    out.push(check("eclipse-earth-on-moon-refracted", `worst relative error of the refracted light vs the CPU table sum (channels > 1e-5) over ${umbraSamples} umbra pixels`, 0, umbraSamples ? worstRel : NaN, 0.05));
  }
  {
    // ring normal +y; Sun 20° above the ring plane; seen from the Sun's direction
    const Rs = BODY_RADIUS_KM.saturn, b = (20 * Math.PI) / 180;
    const sunDir = new THREE.Vector3(Math.cos(b) * 0.8, Math.sin(b), Math.cos(b) * 0.6);
    const sunKm: [number, number, number] = [sunDir.x * 1.43e9, sunDir.y * 1.43e9, sunDir.z * 1.43e9];
    const u = createEclipseUniforms("saturn");
    u.uEclSun.value.set(...sunKm);
    u.uEclRing.value.set(0, 1, 0, 1);
    let edgeFree = 0, worst = 0, shadowed = 0;
    compare(u, sunDir, farCamera(sunDir, D, 1, 0.9), (hit, gpu) => {
      const tAt = (h: THREE.Vector3) => {
        const p: [number, number, number] = [h.x * Rs, h.y * Rs, h.z * Rs];
        const s = new THREE.Vector3(sunKm[0] - p[0], sunKm[1] - p[1], sunKm[2] - p[2]).normalize();
        return ringTransmission([h.x, h.y, h.z], [s.x, s.y, s.z], [0, 1, 0]);
      };
      const ref = tAt(hit);
      if (ref < 0.99) shadowed++;
      // region edges are discontinuities: skip pixels whose ±1e-3 R neighbourhood straddles one
      const e = 1e-3;
      const nb = [[e, 0, 0], [-e, 0, 0], [0, e, 0], [0, -e, 0], [0, 0, e], [0, 0, -e]].map(([x, y, z]) => tAt(hit.clone().add(new THREE.Vector3(x, y, z)).normalize()));
      if (nb.some((t) => Math.abs(t - ref) > 1e-3)) return;
      edgeFree++;
      for (let c = 0; c < 3; c++) {
        worst = Math.max(worst, Math.abs(gpu[c] - ref));
      }
    });
    out.push(check("eclipse-saturn-ring-shadow", `worst |GPU − exp(−τ/μ₀)| away from region edges (${edgeFree} px, ${shadowed} in shadow)`, 0, worst, 0.005));
  }
  return out;
}

function kerrChecks(canvas: HTMLCanvasElement): VisualPhysicsCheck[] {
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("webgl2 unavailable");
  const tracer = new KerrWebGLRendererV4(gl);
  const out: VisualPhysicsCheck[] = [];
  // Schwarzschild, face-on, D = 50: captured-pixel area → angular radius
  {
    const D = 50, n = 768;
    const tanHalf = 0.17;
    const cam: KerrCameraInput = { spin: 0, position: [0, 0, D], forward: [0, 0, -1], up: [0, 1, 0], fovY: 2 * Math.atan(tanHalf), aspect: 1 };
    // thin disk annulus (6 to 6.2 M) so the measurement is of the shadow alone
    const settings = { ...KERR_V4_DEFAULTS, rOut: 6.2, stepScale: 0.02, maxSteps: 4000 };
    const diag = tracer.diagnostics(prepareKerrUniformsV4(cam, settings), settings, n, n);
    let captured = 0;
    for (let p = 0; p < n * n; p++) if (diag[p * 4] === 2) captured++;
    const tanMeasured = Math.sqrt(captured / Math.PI) * ((2 * tanHalf) / n);
    const expected = Math.asin((3 * Math.sqrt(3) * Math.sqrt(1 - 2 / D)) / D);
    out.push(check("kerr-schwarzschild-shadow-radius", "angular radius (rad), D = 50 M", expected, Math.atan(tanMeasured), rel(expected, 0.005)));
  }
  // Kerr a = 0.9, edge-on, D = 2000: shadow edges on the equatorial row
  {
    const a = 0.9, D = 2000, W = 1025, H = 3, halfWidth = 0.006;
    const cam = orbitCamera(a, D, Math.PI / 2, 0, 2 * Math.atan(halfWidth / (W / H)), W / H);
    // disk shrunk to a sliver; the equatorial row never registers a crossing anyway
    const settings = { ...KERR_V4_DEFAULTS, rOut: 2.33, stepScale: 0.02, maxSteps: 4000 };
    const diag = tracer.diagnostics(prepareKerrUniformsV4(cam, settings), settings, W, H);
    const row = 1;
    const status = (i: number) => diag[(row * W + i) * 4];
    // Near-critical rays wind around the photon orbit until the step budget runs out
    // (status 4, undecided; drawn as shadow). Each edge is placed at the middle of the
    // band between the last escaped (3) and the first captured (2) pixel.
    let first = -1, last = -1;
    for (let i = 0; i < W; i++) if (status(i) === 2) { if (first < 0) first = i; last = i; }
    let lastEscapedLeft = first - 1;
    while (lastEscapedLeft >= 0 && status(lastEscapedLeft) !== 3) lastEscapedLeft--;
    let firstEscapedRight = last + 1;
    while (firstEscapedRight < W && status(firstEscapedRight) !== 3) firstEscapedRight++;
    // pixel i spans boundaries [i, i + 1]
    const leftEdge = 0.5 * (lastEscapedLeft + 1 + first), rightEdge = 0.5 * (last + 1 + firstEscapedRight);
    const t = (boundary: number) => ((boundary / W) * 2 - 1) * halfWidth;
    const toM = (tt: number) => (D * Math.sin(Math.atan(tt))) / Math.sqrt(1 - 2 / D);
    const { prograde, retrograde } = photonOrbitRadii(a);
    out.push(check("kerr-a0.9-edge-prograde", "left shadow edge (M)", -photonOrbitLambda(a, prograde), toM(t(leftEdge)), 0.03));
    out.push(check("kerr-a0.9-edge-retrograde", "right shadow edge (M)", -photonOrbitLambda(a, retrograde), toM(t(rightEdge)), 0.03));
    const undecided = first - lastEscapedLeft - 1 + firstEscapedRight - last - 1;
    out.push(check("kerr-a0.9-undecided-pixels", "step-budget pixels at the two edges (count)", 0, undecided, 8));
  }
  return out;
}

function skyChecks(canvas: HTMLCanvasElement, catalog: KerrSkyCatalogV4): VisualPhysicsCheck[] {
  const gl = canvas.getContext("webgl2");
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) throw new Error("webgl2 float targets unavailable");
  const tracer = new KerrWebGLRendererV4(gl);
  const n = KERR_SKY_CELLS_V4;
  const { cells, dropped } = buildKerrStarCellsV4(catalog.stars, n);
  // the scene mapping used by the app (spin along scene +Z, scene = J2000 ecliptic)
  const icrsFromKs = icrsFromKsInScene("z");
  tracer.setSky({ cells, n, dropped, milkyWayImage: null, icrsFromKs });
  const ksFromIcrs = transpose(icrsFromKs);
  // far static observer (D = 1e5 M) looking away from the hole toward Orion, celestial north up
  const W = 1200, H = 800, D = 1e5;
  const look = mul(ksFromIcrs, icrsUnit(88, 2));
  const up = mul(ksFromIcrs, [0, 0, 1]);
  const cam: KerrCameraInput = { spin: 0, position: [-D * look[0], -D * look[1], -D * look[2]], forward: look, up, fovY: (60 * Math.PI) / 180, aspect: W / H };
  const settings = { ...KERR_V4_DEFAULTS, rOut: 6.2, diskDetail: 0, exposure: 1, starBrightness: 1, luminanceGamma: 1 };
  const values = prepareKerrUniformsV4(cam, settings);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, null);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  tracer.draw(values, settings, W, H, 2);
  const px = new Float32Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const lum = (i: number, j: number) => { const k = (j * W + i) * 4; return 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]; };
  // expected pixel of a direction: flat-space projection on the camera frame (at D = 1e5 M the
  // deflection of rays pointing away from the hole is ~1e-5 rad, under 1% of a pixel)
  const f = values.frame;
  const sp = (e: number[]): Vec3 => [e[1], e[2], e[3]];
  const eF = sp(f.eForward), eR = sp(f.eRight), eU = sp(f.eUp);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const project = (ra: number, dec: number): [number, number] | null => {
    const d = mul(ksFromIcrs, icrsUnit(ra, dec));
    const z = dot(d, eF);
    if (z <= 0) return null;
    const sx = dot(d, eR) / z, sy = dot(d, eU) / z;
    return [(sx / (f.tanHalfFovY * f.aspect) + 1) * 0.5 * W, (sy / f.tanHalfFovY + 1) * 0.5 * H];
  };
  const centroid = (x: number, y: number): [number, number] => {
    const ci = Math.floor(x), cj = Math.floor(y);
    let bg = Infinity;
    for (let j = cj - 3; j <= cj + 3; j++) for (let i = ci - 3; i <= ci + 3; i++) bg = Math.min(bg, lum(i, j));
    let sw = 0, sxw = 0, syw = 0;
    for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) { const w = lum(i, j) - bg; sw += w; sxw += w * (i + 0.5); syw += w * (j + 0.5); }
    return [sxw / sw, syw / sw];
  };
  const out: VisualPhysicsCheck[] = [];
  // 20 brightest isolated stars in frame that own their cell
  const placed = catalog.stars.map((s) => ({ s, p: project(s[0], s[1]) })).filter((x) => x.p && x.p[0] > 6 && x.p[0] < W - 6 && x.p[1] > 6 && x.p[1] < H - 6);
  const owns = (s: KerrSkyCatalogV4["stars"][number]) => {
    const c = cubeCell(icrsUnit(s[0], s[1]), n);
    const f = Math.pow(10, -0.4 * s[2]);
    return [0, 1].some((slot) => Math.abs(cells[(((slot * n + Math.floor(c.gy)) * 6 * n + c.face * n + Math.floor(c.gx)) * 4) + 2] - f) < 1e-9);
  };
  const chosen = placed.filter(({ s, p }) => owns(s) && !placed.some((o) => o.s !== s && Math.hypot(o.p![0] - p![0], o.p![1] - p![1]) < 5 && o.s[2] < s[2] + 2.5)).slice(0, 20);
  const measured = new Map<string, [number, number]>();
  for (const { s, p } of chosen) {
    const c = centroid(p![0], p![1]);
    const label = s[4] ?? `ra${s[0].toFixed(2)}`;
    measured.set(label, c);
    out.push(check(`sky-star-position-${label}`, "PSF centroid offset from ICRS projection (px)", 0, Math.hypot(c[0] - p![0], c[1] - p![1]), 1));
  }
  const at = (name: string) => { const s = catalog.stars.find((x) => x[4] === name)!; const p = project(s[0], s[1])!; return centroid(p[0], p[1]); };
  const bet = at("Betelgeuse"), bel = at("Bellatrix"), rig = at("Rigel");
  out.push(check("sky-mirror-east-left", "Betelgeuse left of Bellatrix with north up (1 = yes)", 1, bet[0] < bel[0] ? 1 : 0, 0));
  out.push(check("sky-mirror-north-up", "Betelgeuse above Rigel (1 = yes)", 1, bet[1] > rig[1] ? 1 : 0, 0));
  out.push(check("sky-cell-collisions", "catalogue stars with no free slot in their cell (count)", 0, dropped, 0.005 * catalog.stars.length));
  tracer.setSky(null);
  return out;
}

export function runVisualPhysicsSuite(threeCanvas: HTMLCanvasElement, kerrCanvas: HTMLCanvasElement, skyCanvas: HTMLCanvasElement, skyCatalog: KerrSkyCatalogV4): { renderer: string; checks: VisualPhysicsCheck[] } {
  const renderer = makeRenderer(threeCanvas);
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const checks = [...sunLimb(renderer), ...ringChecks(renderer), ...planetChecks(renderer), ...atmosphereChecks(renderer), ...eclipseChecks(renderer), ...relativisticCameraChecks(renderer), ...exposureChecks(renderer), ...skyPhotometryChecks(renderer), ...kerrChecks(kerrCanvas), ...skyChecks(skyCanvas, skyCatalog)];
  renderer.dispose();
  return { renderer: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown", checks };
}
