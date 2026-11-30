/** Recheck the production shell's HDR pixels against the frozen A11 CPU reference. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import type { V3 } from "../../app/lib/earthAtmosphere";
import type { A11ReferenceTable } from "../../app/lib/a11AtmosphereReference";
import type { AtmosphereRay } from "./atmosphere-render-harness";

const require = createRequire(import.meta.url);
const { build } = (() => {
  for (const id of ["esbuild", join(process.cwd(), "node_modules", "tsx", "node_modules", "esbuild")]) {
    try { return require(id); }
    catch { /* try the dependency under tsx */ }
  }
  throw new Error("esbuild is unavailable");
})() as {
  build: (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>;
};
const bundle = await build({
  entryPoints: ["scripts/a11/atmosphere-render-harness.ts"],
  bundle: true, write: false, format: "iife", target: "es2020",
});
const data = JSON.parse(readFileSync("app/data/a11AtmosphereReference.json", "utf8")) as {
  profiles: A11ReferenceTable[];
  earthMultipleVsSingle: {
    limb: { tangentAltitudeKm: number; sunAngleDeg: number; multipleScatteringEstimate: V3 }[];
    horizon: { sunElevationDeg: number; multipleScatteringEstimate: V3 }[];
  };
};
const deg = Math.PI / 180;
const norm = (v: V3): V3 => { const m = Math.hypot(...v); return [v[0] / m, v[1] / m, v[2] / m]; };

type RefRay = AtmosphereRay & { reference: V3; secondOrderTotal?: V3; photo?: string };
const rays: RefRay[] = data.profiles.flatMap(({ profile, radianceRows, horizonRedness }) => [
  ...radianceRows.map(row => {
    const theta = row.sunAngleDeg * deg;
    return {
      profile: profile.id, label: row.tangentAltitudeKm + " km limb, sun " + row.sunAngleDeg + " deg",
      origin: [profile.groundRadiusKm + row.tangentAltitudeKm, 0, 100_000] as V3,
      direction: [0, 0, -1] as V3, sun: [Math.cos(theta), 0, Math.sin(theta)] as V3,
      reference: row.singleScattering,
      secondOrderTotal: profile.id === "earth" ? data.earthMultipleVsSingle.limb.find(ref =>
        ref.tangentAltitudeKm === row.tangentAltitudeKm && ref.sunAngleDeg === row.sunAngleDeg)!.multipleScatteringEstimate : undefined,
      photo: row.tangentAltitudeKm === radianceRows[Math.floor(radianceRows.length / 2)]!.tangentAltitudeKm &&
        row.sunAngleDeg === 45 ? "limb" : undefined,
    };
  }),
  ...(["daytime", "sunset"] as const).map(key => {
    const sample = horizonRedness[key];
    const theta = sample.sunElevationDeg * deg;
    return {
      profile: profile.id, label: key + " horizon", photo: key,
      origin: [0, profile.groundRadiusKm + horizonRedness.observerAltitudeKm, 0] as V3,
      direction: norm([1, Math.tan(horizonRedness.viewElevationDeg * deg), 0]),
      sun: [Math.cos(theta), Math.sin(theta), 0] as V3, reference: sample.singleScattering,
      secondOrderTotal: profile.id === "earth" ? data.earthMultipleVsSingle.horizon.find(ref =>
        ref.sunElevationDeg === sample.sunElevationDeg)!.multipleScatteringEstimate : undefined,
    };
  }),
]);
// Dark-ray differences below 3e-7 sr^-1 are below one 8-bit output step at the test exposure.
const err = (rgb: number[], ref: V3) =>
  Math.max(...ref.map((expected, c) => Math.abs(rgb[c]! - expected))) / Math.max(...ref, 1e-5);
const output = "output/playwright/a11-atmosphere/gpu";
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || "msedge",
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"],
});
const errors: string[] = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.setContent("<body style='margin:0;background:black'></body>");
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const measured = await page.evaluate(inputs => (window as unknown as {
    measureA11Atmosphere: (cases: AtmosphereRay[]) => { renderer: string; rows: number[][] };
  }).measureA11Atmosphere(inputs), rays);
  const rows = rays.map((ray, index) => {
    const rgb = measured.rows[index]!;
    return { ...ray, gpu: rgb, relativeToPeak: err(rgb, ray.reference),
      redBlue: ray.reference[2] > 1e-7 && rgb[2]! > 0 ? rgb[0]! / rgb[2]! : null };
  });
  const photos = [];
  if (process.argv.includes("--photos")) for (const ray of rays.filter(ray => ray.photo)) {
    const times: Record<string, { p50Ms: number; p95Ms: number }> = {};
    for (const [side, enable] of [["on", true], ["off", false]] as const) {
      const { dataUrl, ...stats } = await page.evaluate(({ ray, enable }) => (window as unknown as {
        showA11Atmosphere: (ray: AtmosphereRay, on: boolean) => { dataUrl: string; p50Ms: number; p95Ms: number };
      }).showA11Atmosphere(ray, enable), { ray, enable });
      writeFileSync(output + "/" + ray.profile + "-" + ray.photo + "-" + side + ".png", Buffer.from(dataUrl.split(",")[1]!, "base64"));
      times[side] = stats;
    }
    photos.push({ profile: ray.profile, view: ray.photo, ...times });
  }
  const summary = data.profiles.map(({ profile }) => {
    const own = rows.filter(r => r.profile === profile.id).sort((a, b) => b.relativeToPeak - a.relativeToPeak);
    return { profile: profile.id, samples: own.length, worst: own[0], passing: own.filter(r => r.relativeToPeak < 0.03).length };
  });
  writeFileSync(output + "/measurements.json", JSON.stringify({ renderer: measured.renderer, summary, rows, photos, errors }, null, 2) + "\n");
  console.log(JSON.stringify({ summary, errors }, null, 2));
  if (errors.length || summary.some(row => row.passing !== row.samples)) process.exitCode = 1;
} finally {
  await browser.close();
}
