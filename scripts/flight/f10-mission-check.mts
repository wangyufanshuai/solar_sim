/**
 * Roadmap F10-v3 evidence for /flight/mission (MissionWorkbenchView.tsx).
 *
 *   PW_CHANNEL=msedge npx tsx scripts/flight/f10-mission-check.mts [baseUrl] [outDir]
 *
 * 1. Presets: each of the four loads and runs in the page's Worker; the page's SHA-256 over its
 *    assembled Float64 rows must equal the Node digest in data/f10-mission-reference.json, and the
 *    page must say so (the parity mark). Codex's comparison numbers are then the page's numbers.
 * 2. Edits: through the editor inputs (Artemis OPF thrust +5 %, the TCM-3 impulse ×1.1, the 2028
 *    heliocentric cruise +1 day, Apollo without the Moon); the page's script is rerun in Node with the
 *    same DE440s and its digest must equal the page's.
 * 3. Main thread: a PerformanceObserver("longtask") is armed before each "重新计算" click and read
 *    after the run is done (DE440s is already in the Worker); every recompute must have no task > 50 ms.
 * 4. Screenshots: each preset's page (composited 2 × 2), and the Artemis 3D view and charts before and
 *    after the thrust edit from the same default camera (the after shot carries the before run as the
 *    dashed "上次结果" ghost), composited into one jpg.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import sharp from "sharp";
import type { MissionScript } from "../../app/lib/flight/missionScript";
import type { MissionProgram } from "../../app/lib/flight/missionProgram";

const require = createRequire(import.meta.url);
const { DE440S_METADATA } = require("../../app/lib/astro/de440Asset.ts") as typeof import("../../app/lib/astro/de440Asset");
const { De440Evaluator } = require("../../app/lib/astro/de440Ephemeris.ts") as typeof import("../../app/lib/astro/de440Ephemeris");
const { parseDe440Kernel } = require("../../app/lib/astro/de440Spk.ts") as typeof import("../../app/lib/astro/de440Spk");
const { sha256Hex } = require("../../app/lib/astro/sha256.ts") as typeof import("../../app/lib/astro/sha256");
const { parseMissionOem } = require("../../app/lib/flight/missionOem.ts") as typeof import("../../app/lib/flight/missionOem");
const { runMissionScript } = require("../../app/lib/flight/missionRuntime.ts") as typeof import("../../app/lib/flight/missionRuntime");
const { missionEphemerisBodyIds } = require("../../app/lib/flight/missionScript.ts") as typeof import("../../app/lib/flight/missionScript");
const { missionPresetIds } = require("../../app/lib/flight/missionPresets.ts") as typeof import("../../app/lib/flight/missionPresets");
const { packMissionRun } = require("../../app/components/flight/missionWorkbench.ts") as typeof import("../../app/components/flight/missionWorkbench");

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const base = args[0] ?? "http://127.0.0.1:3002";
const outDir = args[1] ?? "docs/screenshots/f10-mission";
mkdirSync(outDir, { recursive: true });

const reference = JSON.parse(readFileSync("app/components/flight/data/f10-mission-reference.json", "utf8")) as {
  presets: Record<string, { scriptSha256: string; valuesSha256: string; samples: number }>;
};
const kernelPath = process.env.SOLAR_SIM_EPHEMERIS_FILE ??
  join(process.env.SOLAR_SIM_EPHEMERIS_DIR ?? "D:/SolarSimData/ephemeris", "de440s.bsp");
const kernel = parseDe440Kernel(readFileSync(kernelPath));

async function nodeDigest(script: MissionScript) {
  const bodyIds = missionEphemerisBodyIds(script);
  const ephemeris = bodyIds.length ? new De440Evaluator(kernel, {
    start: { scale: "TDB", secondsSinceJ2000: script.epochTdbS },
    end: { scale: "TDB", secondsSinceJ2000: script.epochTdbS + script.segments.at(-1)!.endS },
    frame: script.frame, center: "SSB", bodyIds,
  }, DE440S_METADATA.revision) : undefined;
  const run = await runMissionScript(script, { ephemeris });
  const values = packMissionRun(run);
  return { scriptSha256: run.scriptSha256, valuesSha256: await sha256Hex(values.buffer as ArrayBuffer), samples: values.length / 15 };
}

type PageResult = { valuesSha256: string; scriptSha256: string; samples: number; events: number; deltaVMPerSec: number; workerMs: number };
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1250 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const hook = <T,>(p: Page, fn: string) => p.evaluate(`(() => { const d = window.__missionDebug; return ${fn}; })()`) as Promise<T>;
const waitDone = (p: Page) => p.waitForFunction(() => {
  const s = document.querySelector("[data-testid=mission-view]")?.getAttribute("data-status");
  return s === "done" || s === "error";
}, undefined, { timeout: 300_000 });

/** Click 重新计算 with a long-task observer armed; return the page result and the long tasks seen. */
async function recompute(p: Page) {
  await p.evaluate(() => {
    const w = window as unknown as { __longTasks: number[]; __lto?: PerformanceObserver };
    w.__longTasks = [];
    w.__lto?.disconnect();
    w.__lto = new PerformanceObserver((list) => { for (const e of list.getEntries()) w.__longTasks.push(e.duration); });
    w.__lto.observe({ type: "longtask" });
  });
  await p.locator("[data-testid=mission-run]").click();
  await p.waitForFunction(() => document.querySelector("[data-testid=mission-view]")?.getAttribute("data-status") !== "done", undefined, { timeout: 10_000 }).catch(() => undefined);
  await waitDone(p);
  await p.waitForTimeout(400); // let the result render and any trailing task be observed
  const longTasks = await p.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks);
  const result = await hook<PageResult>(p, "d.result()");
  assert.equal(await p.locator("[data-testid=mission-view]").getAttribute("data-status"), "done", "status after recompute");
  return { result, longTasks };
}

async function setField(p: Page, testId: string, value: number) {
  const input = p.locator(`[data-testid="${testId}"]`);
  await input.fill(String(value));
  await input.press("Enter");
}

const report: Record<string, unknown> = { base, presets: {}, edits: {} };
for (const id of missionPresetIds) {
  await page.goto(`${base}/flight/mission?preset=${id}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
  await page.waitForFunction(() => !!(window as unknown as { __missionDebug?: unknown }).__missionDebug, undefined, { timeout: 120_000 });
  await waitDone(page);
  const first = await hook<PageResult>(page, "d.result()");
  const ref = reference.presets[id]!;
  assert.equal(first.scriptSha256, ref.scriptSha256, `${id} script digest`);
  assert.equal(first.valuesSha256, ref.valuesSha256, `${id} values digest (Worker vs Node)`);
  assert.match(await page.locator("[data-testid=mission-parity]").innerText(), /逐位一致/, `${id} parity mark`);
  const again = await recompute(page);
  assert.equal(again.result.valuesSha256, ref.valuesSha256, `${id} recompute digest`);
  const gmat = page.getByTestId("mission-gmat");
  const hasGmat = id === "artemis-opf" || id === "earth-mars-2028";
  assert.equal(await gmat.count(), Number(hasGmat), id + " exact GMAT evidence");
  if (id === "artemis-opf") assert.match(await gmat.innerText(), /0\.0924186 m/u);
  if (id === "earth-mars-2028") assert.match(await gmat.innerText(), /12\.7416 m/u);
  const source = await page.getByTestId("mission-oem-source").innerText();
  assert.ok(source.includes(ref.scriptSha256.slice(0, 16)), id + " OEM cites the completed script");
  const maxLong = Math.max(0, ...again.longTasks);
  await page.screenshot({ path: `${outDir}/${id}.png` });
  (report.presets as Record<string, unknown>)[id] = {
    samples: first.samples, valuesSha256: first.valuesSha256, identicalToNode: true, recomputeWorkerMs: again.result.workerMs, gmatMatched: hasGmat,
    longTasksOver50Ms: again.longTasks.filter((d) => d > 50), maxLongTaskMs: maxLong,
  };
  console.log(id, first.samples, "samples, bitwise = Node; recompute", again.result.workerMs.toFixed(0), "ms, long tasks", JSON.stringify(again.longTasks));
}

type Edit = { preset: string; label: string; apply: (p: Page, script: MissionScript) => Promise<void> };
const edits: Edit[] = [
  {
    preset: "artemis-opf", label: "OPF 推力 +5 %", apply: async (p, s) => {
      const opf = s.segments.find((g) => g.kind === "finite-burn")!;
      await setField(p, `thrust-${opf.id}`, Math.hypot(...(opf as { thrustN: readonly number[] }).thrustN) * 1.05);
    },
  },
  {
    preset: "mars2020-tcm3", label: "TCM-3 Δv ×1.1", apply: async (p, s) => {
      const tcm = s.segments.find((g) => g.kind === "impulsive-burn")!;
      await setField(p, `dv-${tcm.id}`, Math.hypot(...(tcm as { deltaVMPerSec: readonly number[] }).deltaVMPerSec) * 1.1);
    },
  },
  {
    preset: "earth-mars-2028", label: "日心巡航 +1 天", apply: async (p, s) => {
      const k = s.segments.findIndex((g) => g.kind === "propagate" && g.origin && g.origin !== "SSB" && g.origin.bodyId === "sun");
      const g = s.segments[k]!;
      await setField(p, `dur-${g.id}`, g.endS - s.segments[k - 1]!.endS + 86400);
    },
  },
  { preset: "apollo-free-return", label: "去掉月球引力", apply: async (p) => { await p.locator("[data-testid=third-moon]").uncheck(); } },
];

for (const edit of edits) {
  await page.goto(`${base}/flight/mission?preset=${edit.preset}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
  await page.waitForFunction(() => !!(window as unknown as { __missionDebug?: unknown }).__missionDebug, undefined, { timeout: 120_000 });
  await waitDone(page);
  const shot = edit.preset === "artemis-opf";
  if (shot) {
    await page.locator("[data-testid=mission-scene]").screenshot({ path: `${outDir}/edit-before-scene.png` });
    await page.locator("[data-testid=mission-charts]").screenshot({ path: `${outDir}/edit-before-charts.png` });
  }
  const before = await hook<MissionScript>(page, "d.script()");
  await edit.apply(page, before);
  const edited = await hook<MissionScript>(page, "d.script()");
  assert.notDeepEqual(edited, before, `${edit.label} changed the script`);
  assert.equal(await page.locator("[data-testid=mission-edit-error]").count(), 0, `${edit.label} accepted`);
  assert.equal(await page.getByTestId("mission-gmat").count(), 0, edit.label + " clears stale GMAT evidence");
  assert.ok(await page.getByTestId("mission-oem").isDisabled(), edit.label + " cannot export stale OEM");
  const { result, longTasks } = await recompute(page);
  assert.equal(await page.getByTestId("mission-gmat").count(), 0, edit.label + " has no matching GMAT evidence");
  const node = await nodeDigest(edited);
  assert.equal(result.scriptSha256, node.scriptSha256, `${edit.label} script digest`);
  assert.equal(result.valuesSha256, node.valuesSha256, `${edit.label} values digest (Worker vs Node)`);
  assert.notEqual(result.valuesSha256, reference.presets[edit.preset]!.valuesSha256, `${edit.label} changed the result`);
  if (shot) {
    await page.locator("[data-testid=mission-scene]").screenshot({ path: `${outDir}/edit-after-scene.png` });
    await page.locator("[data-testid=mission-charts]").screenshot({ path: `${outDir}/edit-after-charts.png` });
  }
  (report.edits as Record<string, unknown>)[`${edit.preset}: ${edit.label}`] = {
    samples: result.samples, deltaVMPerSec: result.deltaVMPerSec, valuesSha256: result.valuesSha256, identicalToNode: true,
    recomputeWorkerMs: result.workerMs, longTasksOver50Ms: longTasks.filter((d) => d > 50), maxLongTaskMs: Math.max(0, ...longTasks),
  };
  console.log(edit.preset, edit.label, "bitwise = Node", result.samples, "samples, Δv", result.deltaVMPerSec, "long tasks", JSON.stringify(longTasks));
}

// cursor: clicking an event moves the shared cursor; the 3D dot and the chart readout follow it
await page.goto(`${base}/flight/mission?preset=earth-mars-2028`, { waitUntil: "domcontentloaded", timeout: 300_000 });
await waitDone(page);
await page.locator("[data-testid=mission-events] tr[data-event]").nth(2).click();
assert.match(await page.locator("[data-testid=mission-cursor-time]").innerText(), /TDB/, "event click sets the cursor");
await page.screenshot({ path: `${outDir}/earth-mars-2028-cursor.png` });

// Apply a real targeting program through the existing JSON editor and inspect the downloaded OEM.
const coast = { id: "coast", kind: "propagate", endS: 300, sampleStepS: 10 } as const;
const directive = {
  id: "target", kind: "target-vary-achieve", endS: 300,
  controls: [{ kind: "leg-duration", segmentId: "coast", lower: 100, upper: 500, step: 1 }],
  goals: [{ kind: "position", segmentId: "coast", axis: 1, target: 800, tolerance: 1e-6 }],
} as const;
const program: MissionProgram = {
  id: "workbench-target-test", revision: 1, epochTdbS: 600_000_000, origin: "SSB", frame: "ICRF",
  spacecraft: { dryMassKg: 50 },
  initialState: { positionM: [10_000, 0, 0], velocityMPerSec: [0, 2, 0], massKg: 100 },
  forceModel: { central: { muM3PerSec2: 0, radiusM: 0 } },
  segments: [coast, directive],
};
const json = page.getByTestId("mission-json");
await page.getByText("任务脚本 JSON（支持 target-vary-achieve）", { exact: true }).click();
// The details toggle initializes the editor asynchronously from the active preset.
await page.waitForFunction(() => {
  const field = document.querySelector<HTMLTextAreaElement>('[data-testid="mission-json"]');
  return field?.value.includes('"id": "earth-mars-2028"');
});
async function applyProgram(value: MissionProgram) {
  await json.fill(JSON.stringify(value));
  await page.getByRole("button", { name: "应用 JSON" }).click();
  await page.getByText("打靶程序的初值、控制量和约束在此编辑。").waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="mission-oem"]')?.disabled);
}
await applyProgram(program);
const targeted = await recompute(page);
assert.equal(await page.locator('[data-target-status="feasible"]').count(), 1);
assert.match(await page.getByTestId("mission-targeting").innerText(), /控制量 400/u);
const download = page.waitForEvent("download");
await page.getByTestId("mission-oem").click();
const path = await (await download).path();
assert.ok(path, "OEM download path");
const oem = parseMissionOem(readFileSync(path, "utf8"), targeted.result.scriptSha256);
assert.equal(oem.provenance.missionId, program.id);
assert.equal(oem.segments[0]!.states.length, targeted.result.samples);
assert.ok(Math.abs(oem.segments[0]!.states.at(-1)!.tdb.secondsSinceJ2000 - program.epochTdbS - 400) < 1e-6);
assert.equal(await page.getByTestId("mission-gmat").count(), 0);
await page.getByTestId("mission-targeting").screenshot({ path: join(outDir, "targeting-feasible.png") });

await applyProgram({ ...program, segments: [coast, { ...directive, controls: [{ ...directive.controls[0], upper: 320 }] }] });
await page.getByTestId("mission-run").click();
await page.locator('[data-testid="mission-view"][data-status="targeting-failed"]').waitFor();
assert.equal(await page.locator('[data-target-status="constraint-violation"]').count(), 1);
assert.match(await page.getByTestId("mission-targeting").innerText(), /上界/u);
assert.equal(await page.getByTestId("mission-scene").count(), 0);
assert.equal(await page.getByTestId("mission-oem").count(), 0);
await page.getByTestId("mission-targeting").screenshot({ path: join(outDir, "targeting-bound.png") });
report.targeting = { oemSourceHash: oem.provenance.sourceHash, samples: targeted.result.samples,
  resolvedDurationS: 400, rejectedStatus: "constraint-violation", rejectedHasTrajectory: false };

// composites (jpg; the per-shot PNGs stay local)
{
  const label = (text: string, w: number) => Buffer.from(`<svg width="${w}" height="26"><text x="6" y="18" fill="#f0efec" font-size="15" font-family="sans-serif">${text}</text></svg>`);
  const scene = await sharp(`${outDir}/edit-before-scene.png`).metadata(), charts = await sharp(`${outDir}/edit-before-charts.png`).metadata();
  const rowH = Math.max(scene.height!, charts.height!) + 30, W = scene.width! + charts.width! + 30;
  const parts = (["before", "after"] as const).flatMap((t, k) => [
    { input: label(t === "before" ? "改前：Artemis OPF 预设" : "改后：OPF 推力 +5 %（同一相机；虚线为改前结果）", W), left: 0, top: k * rowH },
    { input: `${outDir}/edit-${t}-scene.png`, left: 0, top: k * rowH + 26 },
    { input: `${outDir}/edit-${t}-charts.png`, left: scene.width! + 30, top: k * rowH + 26 },
  ]);
  await sharp({ create: { width: W, height: 2 * rowH, channels: 3, background: "#000" } }).composite(parts).jpeg({ quality: 85 })
    .toFile(`${outDir}/f10-mission-artemis-edit-before-after.jpg`);
  const tiles = await Promise.all(missionPresetIds.map((id) => sharp(`${outDir}/${id}.png`).resize(720).toBuffer()));
  const th = (await sharp(tiles[0]!).metadata()).height!;
  await sharp({ create: { width: 1440, height: 2 * th, channels: 3, background: "#000" } })
    .composite(tiles.map((input, k) => ({ input, left: (k % 2) * 720, top: Math.floor(k / 2) * th }))).jpeg({ quality: 82 })
    .toFile(`${outDir}/f10-mission-presets.jpg`);
}

const allLong = [...Object.values(report.presets as Record<string, { longTasksOver50Ms: number[] }>), ...Object.values(report.edits as Record<string, { longTasksOver50Ms: number[] }>)]
  .flatMap((r) => r.longTasksOver50Ms);
report.longTasksOver50Ms = allLong;
report.pageErrors = errors;
writeFileSync(`${outDir}/check.json`, JSON.stringify(report, null, 2) + "\n");
await browser.close();
assert.deepEqual(errors, [], "page errors");
assert.deepEqual(allLong, [], "no main-thread task over 50 ms during a recompute");
console.log("F10-v3 check passed:", outDir);
