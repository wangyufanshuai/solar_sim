/**
 * Standalone interactive demo for the Kerr v4 renderer (no React, no three.js).
 * Built into a single HTML file by scripts/kerr-v4/build-demo.mjs.
 */
import { circularOrbitCamera, clampKsRadius, orbitCamera, type KerrCameraInput, type KerrObserver } from "../../app/lib/kerr-v4/kerrCameraV4";
import { geodesicCamera, integrateObserver, observerAt, type ObserverWorldline } from "../../app/lib/kerr-v4/kerrGeodesicObserver";
import { GEODESIC_ORBITS } from "../../app/lib/kerr-v4/kerrGeodesicView";
import { circularOrbit, iscoRadius, ksMetricLower, ksRadius, outerHorizon, photonOrbitRadii } from "../../app/lib/kerr-v4/kerrMetricKS";
import { KERR_V4_CINEMATIC, KERR_V4_SCIENCE, prepareKerrUniformsV4, type KerrRenderSettingsV4 } from "../../app/lib/kerr-v4/kerrShaderV4";
import { KerrCinematicPipelineV4, KerrWebGLRendererV4 } from "../../app/lib/kerr-v4/kerrWebGLRendererV4";
import { loadKerrSkyV4 } from "../../app/lib/kerr-v4/kerrSkyV4";
import { icrsFromKsGalacticBackdrop } from "../../app/lib/skyFrame";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });

const GEO_PRESETS = GEODESIC_ORBITS;

const state = {
  spin: 0.9,
  incl: 83,
  az: 0,
  dist: 110,
  fov: 20,
  tmax: 7000,
  mode: "cinematic" as "cinematic" | "science",
  observer: "static" as KerrObserver,
  animate: false,
  time: 40,
  /** geodesic observer: orbit preset, position along it (‰ of the integrated proper time), camera orientation */
  geo: "rain" as keyof typeof GEO_PRESETS,
  tau: 0,
  look: "gyroscope" as "gyroscope" | "hole",
};

const fmt = (v: number, d = 3) => v.toFixed(d);
// an equatorial orbiter must stay outside the disk (rOut = 28 M in both presets)
const orbitRadius = () => Math.max(state.dist, KERR_V4_CINEMATIC.rOut + 2);
// a static camera keeps 18 M; the infalling one may come down to BL r = r₊ + 0.1 M
const minDist = () => (state.observer === "infall" || state.observer === "geodesic" ? 2 : 18);
function infallCamera(aspect: number): KerrCameraInput {
  const cam = orbitCamera(state.spin, state.dist, (state.incl * Math.PI) / 180, (state.az * Math.PI) / 180, (state.fov * Math.PI) / 180, aspect);
  return { ...cam, position: clampKsRadius(state.spin, cam.position, outerHorizon(state.spin) + 0.1), observer: "infall" };
}

// The geodesic observer starts where the falling camera would be (same pose, same clamp) and
// moving inwards; its tetrad starts as the falling camera's and is then parallel-transported.
let geoCache: { key: string; w: ObserverWorldline | null; error: string } | null = null;
function geoWorldline() {
  const key = [state.spin, state.dist, state.incl, state.az, state.geo].join("|");
  if (geoCache?.key === key) return geoCache;
  const a = state.spin;
  const p = infallCamera(1).position;
  const r = ksRadius(a, p[0], p[1], p[2]);
  const theta = Math.acos(Math.max(-1, Math.min(1, p[2] / r)));
  const phi = Math.atan2(p[1], p[0]) - Math.atan2(a, r);
  try {
    const w = integrateObserver(a, { ...GEO_PRESETS[state.geo], r, theta, phi, radialSign: -1, polarSign: 1 }, { rMax: 1.2 * r + 1 });
    geoCache = { key, w, error: "" };
  } catch (e) {
    geoCache = { key, w: null, error: (e as Error).message.includes("Θ") ? "no such orbit through this point: move the inclination towards 90°" : (e as Error).message };
  }
  return geoCache;
}
function geoSample() {
  const { w } = geoWorldline();
  if (!w) return null;
  const end = w.samples[w.samples.length - 1].tau;
  return { w, end, s: observerAt(w, (state.tau / 1000) * end) };
}

function readouts() {
  const a = state.spin;
  const ph = photonOrbitRadii(a);
  $("ro-rh").textContent = fmt(outerHorizon(a));
  $("ro-isco").textContent = fmt(iscoRadius(a));
  $("ro-ph").textContent = `${fmt(a >= 0 ? ph.prograde : ph.retrograde)} / ${fmt(a >= 0 ? ph.retrograde : ph.prograde)}`;
  $("val-spin").textContent = fmt(a, 3);
  if (state.observer === "circular") {
    // γ = −u·u_static = E/√(1 − 2/r) on the equator; D spans √((1∓v)/(1±v))
    const r = orbitRadius();
    const gamma = circularOrbit(a, r).energy / Math.sqrt(1 - 2 / r);
    const v = Math.sqrt(Math.max(0, 1 - 1 / (gamma * gamma)));
    $("ro-v").textContent = `${fmt(v)} c · D ${fmt(Math.sqrt((1 - v) / (1 + v)), 2)}–${fmt(Math.sqrt((1 + v) / (1 - v)), 2)}`;
  } else if (state.observer === "infall") {
    // E = 1: γ relative to the static observer = 1/√(−g_tt), g_tt = −(1 − 2r/Σ); none inside the ergosphere
    const p = infallCamera(1).position;
    const r = ksRadius(a, p[0], p[1], p[2]), ct = p[2] / r;
    const gtt = 1 - (2 * r) / (r * r + a * a * ct * ct);
    $("ro-v").textContent = gtt > 0 ? `${fmt(Math.sqrt(1 - gtt))} c (r = ${fmt(r, 2)} M)` : `no static observer (r = ${fmt(r, 2)} M, in the ergosphere)`;
  } else if (state.observer === "geodesic") {
    const g = geoSample();
    if (!g) {
      $("ro-v").textContent = geoWorldline().error;
    } else {
      // γ relative to the static observer = E/√(−g_tt) (u_t = −E); none inside the ergosphere
      const r = ksRadius(a, g.s.x[0], g.s.x[1], g.s.x[2]);
      const gtt = ksMetricLower(a, g.s.x[0], g.s.x[1], g.s.x[2])[0][0];
      const E = -g.w.pt;
      $("ro-v").textContent = gtt < 0 ? `${fmt(Math.sqrt(Math.max(0, 1 + gtt / (E * E))))} c (r = ${fmt(r, 2)} M)` : `no static observer (r = ${fmt(r, 2)} M, in the ergosphere)`;
      $("ro-geo").textContent = `τ ${fmt(g.s.tau, 1)} of ${fmt(g.end, 1)} M · ${g.w.end === "horizon" ? "ends 0.1 M above r₊" : "turns back outward"}`;
    }
    $("val-tau").textContent = g ? `${fmt(g.s.tau, 1)} M` : "—";
  } else {
    $("ro-v").textContent = "0 (at rest)";
  }
  $("ro-geo").hidden = $("ro-geo-label").hidden = state.observer !== "geodesic" || !geoSample();
  $("val-incl").textContent = state.observer === "circular" ? "90° (orbit plane)" : `${state.incl.toFixed(0)}°`;
  $("val-dist").textContent = state.observer === "circular" ? `r = ${orbitRadius().toFixed(0)} M` : `${state.dist.toFixed(state.dist < 10 ? 1 : 0)} M`;
  $("val-fov").textContent = `${state.fov.toFixed(0)}°`;
  $("val-temp").textContent = `${(state.tmax / 1000).toFixed(1)} kK`;
}

if (!gl) {
  $("fallback").hidden = false;
} else {
  const tracer = new KerrWebGLRendererV4(gl);
  const pipeline = new KerrCinematicPipelineV4(gl, tracer);
  let interactiveUntil = 0;
  let dirty = true;
  // temporal supersampling: after a full-resolution still trace, add jittered
  // samples into the running mean until STILL_SAMPLES (cinematic path only)
  const STILL_SAMPLES = 16;
  let stillSample = STILL_SAMPLES;
  // Real sky when served over http (catalogue + NASA SVS Milky Way, galactic centre behind
  // the hole); a file:// page keeps the procedural sky.
  loadKerrSkyV4(icrsFromKsGalacticBackdrop())
    .then((sky) => { tracer.setSky(sky); dirty = true; document.documentElement.dataset.kerrSky = "real"; })
    .catch(() => { document.documentElement.dataset.kerrSky = "procedural"; });

  const settings = (): KerrRenderSettingsV4 => ({
    ...(state.mode === "science" ? KERR_V4_SCIENCE : KERR_V4_CINEMATIC),
    diskTMax: state.tmax,
  });

  const geodesicView = (aspect: number): KerrCameraInput => {
    const g = geoSample();
    if (!g) throw new Error(geoWorldline().error);
    return geodesicCamera(state.spin, g.s, state.look, (state.fov * Math.PI) / 180, aspect);
  };

  const render = (scale: number, sample = 0) => {
    const W = Math.max(160, Math.floor(canvas.clientWidth * scale));
    const H = Math.max(90, Math.floor(canvas.clientHeight * scale));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const cam =
      state.observer === "circular"
        ? circularOrbitCamera(state.spin, orbitRadius(), (state.az * Math.PI) / 180, (state.fov * Math.PI) / 180, W / H)
        : state.observer === "infall"
        ? infallCamera(W / H)
        : state.observer === "geodesic"
        ? geodesicView(W / H)
        : orbitCamera(state.spin, state.dist, (state.incl * Math.PI) / 180, (state.az * Math.PI) / 180, (state.fov * Math.PI) / 180, W / H);
    const t0 = performance.now();
    try {
      const s = settings();
      const values = prepareKerrUniformsV4(cam, s);
      if (state.mode === "science") {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        tracer.draw(values, s, W, H, 0, state.time);
      } else {
        pipeline.render(values, s, W, H, state.time, sample);
      }
      gl.finish();
      $("ro-frame").textContent = `${(performance.now() - t0).toFixed(0)} ms · ${W}×${H}${sample > 0 ? ` · ${sample + 1} spp` : ""}`;
    } catch (e) {
      $("ro-frame").textContent = String((e as Error).message).slice(0, 60);
    }
  };

  const frame = (now: number) => {
    const interacting = now < interactiveUntil;
    const full = Math.min(devicePixelRatio || 1, 1.5);
    if (state.animate) {
      state.time += 0.6;
      render(0.45);
    } else if (dirty) {
      render(interacting ? 0.45 : full);
      dirty = interacting; // one more full-resolution trace once the interaction settles
      stillSample = interacting || state.mode === "science" ? STILL_SAMPLES : 1;
    } else if (stillSample < STILL_SAMPLES) {
      render(full, stillSample++);
    }
    requestAnimationFrame(frame);
  };

  const touch = (settle = 260) => {
    interactiveUntil = performance.now() + settle;
    dirty = true;
    readouts();
  };

  let drag: { x: number; y: number; az: number; incl: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, az: state.az, incl: state.incl };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    state.az = drag.az - (e.clientX - drag.x) * 0.3;
    state.incl = Math.min(177, Math.max(3, drag.incl - (e.clientY - drag.y) * 0.25));
    ($("in-incl") as HTMLInputElement).value = String(state.incl);
    touch();
  });
  const endDrag = () => {
    drag = null;
    touch(0);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      state.dist = Math.min(400, Math.max(minDist(), state.dist * Math.exp(e.deltaY * 0.001)));
      ($("in-dist") as HTMLInputElement).value = String(state.dist);
      touch();
    },
    { passive: false },
  );

  const bind = (id: string, key: "spin" | "incl" | "dist" | "fov" | "tmax") => {
    const el = $<HTMLInputElement>(id);
    el.value = String(state[key]);
    el.addEventListener("input", () => {
      state[key] = Number(el.value);
      touch();
    });
    el.addEventListener("change", () => touch(0));
  };
  bind("in-spin", "spin");
  bind("in-incl", "incl");
  bind("in-dist", "dist");
  bind("in-fov", "fov");
  bind("in-temp", "tmax");

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode as "cinematic" | "science";
      for (const b of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) b.setAttribute("aria-pressed", String(b === btn));
      $("mode-note").textContent =
        state.mode === "science"
          ? "Smooth Page–Thorne emissivity, physical visible-band luminance, no bloom."
          : "Same geometry, redshift and colour. Adds disk turbulence, luminance compression (γ = 0.42) and bloom.";
      touch(0);
    });
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-observer]")) {
    btn.addEventListener("click", () => {
      state.observer = btn.dataset.observer as KerrObserver;
      for (const b of document.querySelectorAll<HTMLButtonElement>("[data-observer]")) b.setAttribute("aria-pressed", String(b === btn));
      $<HTMLInputElement>("in-incl").disabled = state.observer === "circular";
      $("geo-ctl").hidden = state.observer !== "geodesic";
      const dist = $<HTMLInputElement>("in-dist");
      dist.min = String(minDist());
      if (state.dist < minDist()) state.dist = minDist();
      dist.value = String(state.dist);
      $("observer-note").textContent =
        state.observer === "circular"
          ? "On the circular geodesic in the equatorial plane, r ≥ 30 M so it stays outside the disk; aimed so the centre pixel sees what a static camera's centre pixel sees. Aberration and the Doppler shift of starlight are traced; the camera's own gravitational blueshift is not."
          : state.observer === "geodesic"
          ? "Free fall on a general timelike geodesic (E, L, Carter Q), integrated in proper time from the chosen point (RK4, step 0.001 r). Gyroscope: the camera axes are parallel-transported along the fall, so the view turns only by geodetic precession and frame dragging. Toward hole: same velocity, aimed at the hole's coordinate direction. Starlight colours are relative to infinity."
          : state.observer === "infall"
          ? "Falling freely from rest at infinity, straight in (E = 1, L = 0), passing the chosen point with the static camera's coordinate aim; allowed down to 0.1 M above the horizon, inside the ergosphere. Starlight colours are relative to infinity, so the fall's blueshift is included."
          : "At rest outside the hole. Sky colours as a static observer sees them.";
      touch(0);
    });
  }
  const tau = $<HTMLInputElement>("in-tau");
  tau.addEventListener("input", () => { state.tau = Number(tau.value); touch(); });
  tau.addEventListener("change", () => touch(0));
  $<HTMLSelectElement>("in-geo").addEventListener("change", (e) => {
    state.geo = (e.target as HTMLSelectElement).value as keyof typeof GEO_PRESETS;
    touch(0);
  });
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-look]")) {
    btn.addEventListener("click", () => {
      state.look = btn.dataset.look as "gyroscope" | "hole";
      for (const b of document.querySelectorAll<HTMLButtonElement>("[data-look]")) b.setAttribute("aria-pressed", String(b === btn));
      touch(0);
    });
  }
  $<HTMLInputElement>("in-animate").addEventListener("change", (e) => {
    state.animate = (e.target as HTMLInputElement).checked;
    touch(0);
  });
  new ResizeObserver(() => touch(0)).observe(canvas);
  readouts();
  requestAnimationFrame(frame);
}
