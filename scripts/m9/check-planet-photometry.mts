/** Measure the existing homepage render against the Mei 9 Johnson V reference table. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import { ACESFilmicToneMapping, Matrix3, Vector3 } from "three";
import { createRequire } from "node:module";
import {
  bodies, buildPhotometryReferenceTable, decodeSrgbByte, lambertPhase, measurementPhases,
  referencePhotometry, type PhotometryBody,
} from "./planet-photometry-reference.mts";

const require = createRequire(import.meta.url);
const { sceneSkyDirection } = require("../../app/lib/skyFrame.ts") as typeof import("../../app/lib/skyFrame");
const { bodyPoleEcliptic } = require("../../app/lib/bodyPoles.ts") as typeof import("../../app/lib/bodyPoles");
const { EARTH_SHELL_PPHI, bisectorLatitudeDeg, latitudeScaleAt, photometricTables } =
  require("../../app/lib/planetPhotometry.ts") as typeof import("../../app/lib/planetPhotometry");
const output = process.env.PHOTOMETRY_OUT ?? "output/playwright/m9-reference";

function writeJson(name: string, data: unknown) {
  writeFileSync(join(output, name), `${JSON.stringify(data, null, 2)}\n`);
}

function unit(vector: number[]) {
  return new Vector3().fromArray(vector).normalize();
}

const j2000Tdb = 2451545;
const distanceInRadii = 12;
const degrees = 180 / Math.PI;
const viewport = { width: 1200, height: 900 };
// Diagnostic overrides (defaults reproduce the delivered measurement): PHOTOMETRY_BODIES=earth,venus,
// PHOTOMETRY_PHASES=5,30,60 and PHOTOMETRY_HIDE=earth-atmosphere (object names hidden in the real shot,
// e.g. to measure one layer's share by difference).
const measuredBodies = process.env.PHOTOMETRY_BODIES ? process.env.PHOTOMETRY_BODIES.split(",") as PhotometryBody[] : bodies;
const phases = process.env.PHOTOMETRY_PHASES ? process.env.PHOTOMETRY_PHASES.split(",").map(Number) : [...measurementPhases];
const hidden = process.env.PHOTOMETRY_HIDE ? process.env.PHOTOMETRY_HIDE.split(",") : [];
const earthLayers = process.argv.includes("--earth-components");
function isAlbedoPath(path: string, body: PhotometryBody) {
  return path.endsWith("/textures/planets/" + body + ".jpg")
    || path.endsWith("/textures/ktx2/planets_" + body + ".ktx2");
}
type Disc = { id: string; world: number[]; x: number; y: number; r: number; drawn: string[] };
type Screen = { bodies: Disc[]; camera: number[]; toneMapping: number; toneMappingExposure: number };

function probe<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(({ name, args }) => {
    const method = (window as unknown as Record<string, (...args: unknown[]) => unknown>)[name];
    if (typeof method !== "function") throw new Error(`Missing homepage measurement hook ${name}`);
    return method(...args);
  }, { name, args }) as Promise<T>;
}

function disc(screen: Screen, body: string) {
  const match = screen.bodies.find(({ id }) => id === body);
  assert.ok(match, `Homepage did not mount ${body}`);
  return match;
}

async function snapshot(page: Page, body: PhotometryBody) {
  const screen = await probe<Screen>(page, "__atlasBodyScreenV1");
  const target = disc(screen, body);
  const sun = new Vector3().fromArray(disc(screen, "sun").world).sub(new Vector3().fromArray(target.world));
  const view = new Vector3().fromArray(screen.camera).sub(new Vector3().fromArray(target.world));
  const { jdTdb, positionsJdTdb } = await probe<{ jdTdb: number; positionsJdTdb: number }>(page, "__atlasRingShadowV1", "earth");
  assert.equal(jdTdb, j2000Tdb, "Simulation clock must stay at J2000 TDB");
  assert.equal(positionsJdTdb, j2000Tdb, "Positions must stay at J2000 TDB");
  assert.equal(screen.toneMapping, ACESFilmicToneMapping);
  assert.ok(target.r > 30 && target.drawn.some((entry) => entry === "Mesh:MeshPhysicalMaterial" || entry === "Mesh:MeshLambertMaterial"), `${body} needs a rendered sphere`);
  return { target, sun, view, screen, phaseDeg: view.angleTo(sun) * degrees };
}

async function measureRender() {
  // three.js ACESFilmicToneMapping input and output matrices (row-major).
  const inputInverse = new Matrix3().set(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777).invert();
  const outputInverse = new Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602).invert();
  const srgb = Float64Array.from({ length: 256 }, (_, i) => decodeSrgbByte(i));
  const rgb = new Vector3();

  function inverseRrt(y: number): number {
    // Positive branch of RRTAndODTFit, with a stable quadratic root.
    const a = 1 - 0.983729 * y;
    const b = 0.0245786 - 0.432951 * y;
    const c = -(0.238081 * y + 0.000090537);
    return (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c));
  }

  async function integrate(png: Buffer, target: Disc, exposure: number) {
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 3);
    const outer = target.r * 1.24;
    assert.ok(target.x - outer >= 0 && target.y - outer >= 0 && target.x + outer < info.width && target.y + outer < info.height, "Photometry aperture is clipped by the viewport");
    let discFlux = 0;
    let backgroundFlux = 0;
    let discPixels = 0;
    let backgroundPixels = 0;
    let peak = 0;
    let clippedPixels = 0;
    for (let y = Math.floor(target.y - outer); y <= Math.ceil(target.y + outer); y++) {
      for (let x = Math.floor(target.x - outer); x <= Math.ceil(target.x + outer); x++) {
        const r2 = ((x + 0.5 - target.x) ** 2 + (y + 0.5 - target.y) ** 2) / target.r ** 2;
        if (r2 > 1.24 ** 2 || (r2 > 1 && r2 < 1.14 ** 2)) continue;
        const offset = (y * info.width + x) * info.channels;
        const [red, green, blue] = [data[offset]!, data[offset + 1]!, data[offset + 2]!];
        let luminance = 0;
        if (red || green || blue) {
          rgb.set(srgb[red]!, srgb[green]!, srgb[blue]!).applyMatrix3(outputInverse);
          rgb.set(inverseRrt(Math.min(1, Math.max(0, rgb.x))), inverseRrt(Math.min(1, Math.max(0, rgb.y))), inverseRrt(Math.min(1, Math.max(0, rgb.z))));
          rgb.applyMatrix3(inputInverse);
          luminance = Math.max(0, (0.2126 * rgb.x + 0.7152 * rgb.y + 0.0722 * rgb.z) * 0.6 / exposure);
        }
        if (r2 <= 1) {
          discFlux += luminance;
          discPixels++;
          const brightest = Math.max(red, green, blue);
          peak = Math.max(peak, brightest);
          if (brightest === 255) clippedPixels++;
        } else {
          backgroundFlux += luminance;
          backgroundPixels++;
        }
      }
    }
    const backgroundMean = backgroundFlux / backgroundPixels;
    return { flux: discFlux - discPixels * backgroundMean, backgroundMean, discPixels, peak, clippedPixels };
  }

  const url = new URL("/?dev=1&opening=0&v596VisualCheckpoint=1", process.env.BASE_URL ?? "http://127.0.0.1:3002");
  const channel = process.env.PW_CHANNEL || "msedge";
  const browser = await chromium.launch({ channel, args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"] });
  const rows = [];
  const loadedAssets = new Set<string>();
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    await page.route("**/*", (route) => {
      const requested = new URL(route.request().url());
      return requested.origin === url.origin || !["http:", "https:"].includes(requested.protocol) ? route.continue() : route.abort();
    });
    page.on("response", (response) => {
      const path = new URL(response.url()).pathname;
      if (response.ok() && bodies.some(body => isAlbedoPath(path, body))) loadedAssets.add(path);
    });
    const [response] = await Promise.all([
      page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 240_000 }),
      ...measuredBodies.map((body) => page.waitForResponse(
        (response) => isAlbedoPath(new URL(response.url()).pathname, body) && response.ok(),
        { timeout: 240_000 },
      ).then((response) => response.finished())),
    ]);
    assert.ok(response?.ok(), "Homepage did not load");
    await page.waitForFunction(() => "__atlasBodyViewV1" in window && "__atlasExposureV1" in window, undefined, { timeout: 150_000 });
    await page.locator('[aria-label="播放"]').first().waitFor({ state: "attached" });
    for (const body of measuredBodies) assert.ok([...loadedAssets].some(path => isAlbedoPath(path, body)), `${body} albedo request did not succeed`);
    await page.waitForFunction(() => {
      const tree = (window as unknown as { __atlasBodyTreeV1: (id: string) => { material: string }[] }).__atlasBodyTreeV1;
      return tree("earth").some((child) => child.material === "MeshStandardMaterial");
    }, undefined, { timeout: 60_000 });
    await probe(page, "__atlasEclipseV1", "earth", false);
    await page.addStyleTag({ content: "*{visibility:hidden!important}canvas{visibility:visible!important}" });
    const settle = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
    assert.equal((await probe<{ auto: boolean }>(page, "__atlasExposureV1")).auto, false, "Use fixed exposure for paired photometry");

    async function stableScreenshot(body: PhotometryBody, target: Disc) {
      const margin = 1.24 * target.r + 2;
      const x = Math.floor(target.x - margin), y = Math.floor(target.y - margin);
      const width = Math.ceil(target.x + margin) - x, height = Math.ceil(target.y + margin) - y;
      const clip = { x, y, width, height };
      let previous: Buffer | undefined;
      let consecutive = 0;
      for (let attempt = 0; attempt < 30; attempt++) {
        await settle();
        const image = await page.screenshot({ clip });
        consecutive = previous?.equals(image) ? consecutive + 1 : 1;
        if (consecutive === 3) return { image, aperture: { ...target, x: target.x - x, y: target.y - y } };
        previous = image;
      }
      throw new Error(`${body} disc did not settle to three identical frames`);
    }

    for (const name of hidden) assert.ok(await probe<number>(page, "__atlasSetVisibleV1", name, false) > 0, `no object named ${name}`);
    for (const body of measuredBodies) {
      assert.ok(await probe<number>(page, "__atlasIsolateBodyV1", body) > 0, "Planet isolation must hide non-target draws");
      const screen = await probe<Screen>(page, "__atlasBodyScreenV1");
      const sun = new Vector3().fromArray(disc(screen, "sun").world).sub(new Vector3().fromArray(disc(screen, body).world)).normalize();
      const tangent = new Vector3(-sun.y, sun.x, 0).normalize();
      assert.ok(tangent.length() > 0, "Solar direction needs a component in the ecliptic plane");
      for (const phase of phases) {
        const angle = phase / degrees;
        const direction = sun.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
        await probe(page, "__atlasBodyViewV1", body, direction.toArray(), distanceInRadii);
        await settle();
        const real = await snapshot(page, body);
        assert.ok(Math.abs(real.phaseDeg - phase) <= 0.05, `${body} camera missed ${phase}°`);
        if (body === "earth") assert.ok(real.target.drawn.includes("Mesh:MeshStandardMaterial"), "Earth cloud layer was hidden");
        const realShot = await stableScreenshot(body, real.target);
        // PHOTOMETRY_SHOTS=1 keeps the as-rendered aperture crop for same-camera before/after montages
        if (process.env.PHOTOMETRY_SHOTS) writeFileSync(join(output, `${body}-${phase}.png`), realShot.image);
        let earthComponents = null;
        if (earthLayers && body === "earth" && (phase === 90 || phase === 120)) {
          const shellName = "earth-atmosphere";
          const nightName = "earth-night-lights";
          const toggle = (name: string, visible: boolean) => probe<number>(page, "__atlasSetVisibleV1", name, visible);
          const integrateVariant = async (name: string) => {
            const shot = await stableScreenshot(body, real.target);
            if (process.env.PHOTOMETRY_SHOTS) writeFileSync(join(output, "earth-" + phase + "-" + name + ".png"), shot.image);
            const lit = await integrate(shot.image, shot.aperture, real.screen.toneMappingExposure);
            assert.equal(lit.clippedPixels, 0, name + " contains clipped pixels");
            return lit.flux;
          };
          assert.ok(await toggle(shellName, false) > 0);
          const withoutShell = await integrateVariant("without-shell");
          const nightMounts = await toggle(nightName, false);
          const diffuse = nightMounts ? await integrateVariant("surface-clouds") : withoutShell;
          assert.ok(await probe<number>(page, "__atlasEarthEquatorialGainV1", true) > 0, "Missing the Earth photometry table");
          const equatorialDiffuse = await integrateVariant("equatorial-gain");
          assert.ok(await probe<number>(page, "__atlasEarthEquatorialGainV1", false) > 0);
          await toggle(shellName, true);
          const withoutNight = nightMounts ? await integrateVariant("without-night") : null;
          await toggle(nightName, true);
          const restored = await stableScreenshot(body, real.target);
          assert.ok(restored.image.equals(realShot.image), "The original Earth image did not recover");
          earthComponents = { withoutShell, withoutNight, diffuse, equatorialDiffuse, nightMounts };
        }
        const replaced = await probe<Array<{ id: string }>>(page, "__atlasBodyPlainMaterialV1", "white-only");
        assert.ok(replaced.some((entry) => entry.id === body), `${body} white Lambert swap failed`);
        await settle();
        const white = await snapshot(page, body);
        // the camera controller can re-derive the pose with last-bit differences (~1e-13 scene units)
        const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= 1e-9 * Math.max(1, Math.abs(b[i]!)));
        assert.ok(same(white.screen.camera, real.screen.camera), "White reference camera moved");
        assert.ok(same(white.target.world, real.target.world), "White reference planet moved");
        assert.ok(Math.abs(white.target.r - real.target.r) <= 1e-9 * real.target.r, "White reference aperture changed");
        assert.equal(white.screen.toneMappingExposure, real.screen.toneMappingExposure, "White reference exposure changed");
        const whiteShot = await stableScreenshot(body, white.target);
        await probe(page, "__atlasBodyPlainMaterialV1", false);
        await settle();
        const exposure = real.screen.toneMappingExposure;
        const realFlux = await integrate(realShot.image, realShot.aperture, exposure);
        const whiteFlux = await integrate(whiteShot.image, whiteShot.aperture, exposure);
        assert.ok(realFlux.flux > 0 && whiteFlux.flux > 0, `${body} has nonpositive background-subtracted flux`);
        assert.equal(realFlux.clippedPixels + whiteFlux.clippedPixels, 0, `${body} contains clipped display pixels`);
        const subsolarDeg = iceGiantLatitude(body, real.sun);
        const subobserverDeg = iceGiantLatitude(body, real.view);
        const reference = referencePhotometry(body, real.phaseDeg, subsolarDeg ?? 0, subobserverDeg ?? 0);
        const measuredPPhi = (realFlux.flux / whiteFlux.flux) * (2 / 3) * lambertPhase(real.phaseDeg);
        const ratio = measuredPPhi / reference.pPhi;
        const row = { body, commandedPhaseDeg: phase, phaseDeg: real.phaseDeg, subsolarDeg, subobserverDeg, camera: real.screen.camera, center: real.target.world, radiusPx: real.target.r, exposure, real: realFlux, white: whiteFlux, reference, measuredPPhi, ratio, inBand: ratio >= 0.85 && ratio <= 1.15 };
        if (earthComponents) {
          const { withoutShell, withoutNight, diffuse, equatorialDiffuse, nightMounts } = earthComponents;
          const unitPPhi = (2 / 3) * lambertPhase(real.phaseDeg) / whiteFlux.flux;
          const shellTablePPhi = EARTH_SHELL_PPHI[phase / 5]!;
          const beta = bisectorLatitudeDeg(real.sun.toArray(), real.view.toArray(), bodyPoleEcliptic("earth")!.toArray());
          const table = photometricTables("earth")!.latitude;
          const targetDiffusePPhi = reference.pPhi - shellTablePPhi;
          Object.assign(row, {
            earthComponents: {
              beta, latitudeGain: latitudeScaleAt(table, beta), equatorialGain: latitudeScaleAt(table, 0),
              latitudeEffectPPhi: (diffuse - equatorialDiffuse) * unitPPhi,
              shellTablePPhi, shellWithNightPPhi: (realFlux.flux - withoutShell) * unitPPhi,
              shellWithoutNightPPhi: withoutNight == null ? null : (withoutNight - diffuse) * unitPPhi,
              nightMounts, nightWithoutShellPPhi: (withoutShell - diffuse) * unitPPhi,
              nightWithShellPPhi: withoutNight == null ? 0 : (realFlux.flux - withoutNight) * unitPPhi,
              targetDiffusePPhi, diffusePPhi: diffuse * unitPPhi,
              diffuseResidualPPhi: diffuse * unitPPhi - targetDiffusePPhi,
            },
          });
        }
        rows.push(row);
        console.log(`${body.padEnd(7)} ${String(phase).padStart(3)}°  ${ratio.toFixed(4)}  ${row.inBand ? "in band" : "out of band"}`);
      }
      await probe(page, "__atlasIsolateBodyV1", null);
    }
    writeJson("measurements.json", {
      sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      url: url.pathname + url.search,
      browser: `${channel} ${browser.version()}`,
      j2000Tdb, distanceInRadii, viewport, texturePaths: [...loadedAssets].sort(), rows,
    });
  } finally {
    await browser.close();
  }
}

function iceGiantLatitude(body: PhotometryBody, ray: Vector3): number | null {
  if (body !== "uranus" && body !== "neptune") return null;
  // pck00011.tpc BODY799/BODY899 pole terms at J2000, including Neptune's periodic term.
  const neptuneTerm = 357.85 / degrees;
  const [ra, dec, ratio] = body === "uranus"
    ? [257.311, -15.175, 24973 / 25559]
    : [299.36 + 0.70 * Math.sin(neptuneTerm), 43.46 - 0.51 * Math.cos(neptuneTerm), 24341 / 24764];
  const sine = ray.clone().normalize().dot(unit(sceneSkyDirection(ra, dec)));
  return Math.atan2(sine, Math.sqrt(Math.max(0, 1 - sine * sine)) * ratio ** 2) * degrees;
}

mkdirSync(output, { recursive: true });
writeJson("reference.json", await buildPhotometryReferenceTable());
if (!process.argv.includes("--table-only")) await measureRender();
