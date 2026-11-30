/**
 * Roadmap A7: GPU visual-physics measurements (app/lib/visual-physics/visualPhysicsSuite.ts).
 * Run from next-web:  PW_CHANNEL=chrome npx tsx scripts/a7-visual-physics.mts
 * SOFTWARE=1 uses SwiftShader instead of the GPU.
 * Writes app/lib/visual-physics/validation/visual-physics-{gpu,software}.json and exits 1 if any check fails.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { build } = (() => {
  for (const id of ["esbuild", join(process.cwd(), "node_modules", "tsx", "node_modules", "esbuild")]) {
    try {
      return require(id);
    } catch {
      /* try next */
    }
  }
  throw new Error("esbuild not found (install it or keep tsx in devDependencies)");
})() as { build: (o: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }> };

const entry = `import { runVisualPhysicsSuite } from "./app/lib/visual-physics/visualPhysicsSuite";
(window as any).runVisualPhysicsSuite = runVisualPhysicsSuite;`;
const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "iife", target: "es2020" });
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: process.env.SOFTWARE ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11", "--force_high_performance_gpu"],
});
const page = await browser.newPage();
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.setContent(`<canvas id=t width=512 height=512></canvas><canvas id=k width=8 height=8></canvas><canvas id=s width=8 height=8></canvas><script>${bundle.outputFiles[0].text.replace(/<\/script/g, "<\\/script")}</script>`);
const skyCatalog = JSON.parse(readFileSync("public/data/sky-bright-stars-v1.json", "utf8"));
const result = await page.evaluate((cat) =>
  (window as any).runVisualPhysicsSuite(document.getElementById("t"), document.getElementById("k"), document.getElementById("s"), cat),
  skyCatalog,
) as { renderer: string; checks: Array<{ id: string; quantity: string; expected: number; measured: number; error: number; tolerance: number; pass: boolean }> };
await browser.close();

const fmt = (v: number) => (Number.isFinite(v) ? (Math.abs(v) >= 1e-3 || v === 0 ? v.toFixed(4) : v.toExponential(2)) : String(v));
for (const c of result.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.id.padEnd(40)} expected ${fmt(c.expected).padStart(9)}  measured ${fmt(c.measured).padStart(9)}  |err| ${fmt(c.error)} ≤ ${fmt(c.tolerance)}`);
for (const e of errors) console.log("console error:", e.slice(0, 300));
const failed = result.checks.filter((c) => !c.pass).length;
console.log(`${result.checks.length - failed}/${result.checks.length} passed on ${result.renderer}`);

const outDir = "app/lib/visual-physics/validation";
mkdirSync(outDir, { recursive: true });
writeFileSync(
  `${outDir}/visual-physics-${process.env.SOFTWARE ? "software" : "gpu"}.json`,
  JSON.stringify({ generatedAt: new Date().toISOString(), renderer: result.renderer, passed: result.checks.length - failed, total: result.checks.length, checks: result.checks }, null, 2),
);
process.exit(failed || errors.length ? 1 : 0);
