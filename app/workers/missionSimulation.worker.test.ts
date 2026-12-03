import { describe, expect, it } from "vitest";
import { parseMissionOem } from "../lib/flight/missionOem";
import { runMissionScript } from "../lib/flight/missionRuntime";
import type { MissionProgram } from "../lib/flight/missionProgram";
import type { MissionScript } from "../lib/flight/missionScript";
import { createMissionSimulationWorkerHandler, type MissionSimulationWorkerResponse } from "./missionSimulation.worker";

const script: MissionScript = {
  id: "worker-test",
  revision: 1,
  epochTdbS: 600_000_000,
  origin: "SSB",
  frame: "ICRF",
  spacecraft: { dryMassKg: 50 },
  initialState: { positionM: [10_000, 0, 0], velocityMPerSec: [0, 2, 0], massKg: 100 },
  forceModel: { central: { muM3PerSec2: 0, radiusM: 0 } },
  segments: [{ id: "coast", kind: "propagate", endS: 300, sampleStepS: 1 }],
};

describe("mission simulation worker", () => {
  it("streams transferable sample chunks identical to the Node runtime", async () => {
    const messages: MissionSimulationWorkerResponse[] = [];
    const transferCounts: number[] = [];
    const handle = createMissionSimulationWorkerHandler((message, transfer) => {
      messages.push(structuredClone(message, { transfer: [...transfer] }));
      transferCounts.push(transfer.length);
    }, async () => {});
    await handle({ type: "run", requestId: 1, script });
    const reference = await runMissionScript(script);
    const chunks = messages.filter(message => message.type === "chunk");
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map(chunk => chunk.sampleOffset)).toEqual([0, 256]);
    expect(transferCounts.reduce((sum, value) => sum + value, 0)).toBe(chunks.length);
    expect(chunks.every(chunk => !("thirdBodyPositions" in chunk))).toBe(true);
    expect(messages.at(-1)).not.toHaveProperty("oem");
    const samples = reference.segments[0]!.trajectory.samples;
    expect(chunks.flatMap(chunk => [...chunk.values])).toEqual(samples.flatMap(s => [
      s.tdb.secondsSinceJ2000, ...s.pos, ...s.vel, s.massKg, ...s.thrustN, ...s.attitude,
    ]));
    expect(messages.at(-1)).toMatchObject({ type: "done", requestId: 1, scriptSha256: reference.scriptSha256, segments: [
      { id: "coast", sampleCount: 301 },
    ] });
  });

  it("preserves the trajectory when the optional OEM cannot be produced", async () => {
    const messages: MissionSimulationWorkerResponse[] = [];
    const handle = createMissionSimulationWorkerHandler(message => messages.push(message), async () => {});
    await handle({ type: "run", requestId: 1, script, oem: { creationDateUtc: "invalid-date" } });
    expect(messages.some(message => message.type === "chunk")).toBe(true);
    expect(messages.at(-1)).toMatchObject({ type: "done", oem: { status: "error" } });
  });

  it("cancels during a single long segment and allows another request", async () => {
    const messages: MissionSimulationWorkerResponse[] = [];
    let yields = 0;
    const handle = createMissionSimulationWorkerHandler(message => messages.push(message), async () => {
      if (++yields === 2) await handle({ type: "cancel", requestId: 1 });
    });
    await handle({ type: "run", requestId: 1, script });
    expect(messages.at(-1)).toEqual({ type: "cancelled", requestId: 1 });
    expect(messages.some(message => message.type === "chunk")).toBe(false);
    await handle({ type: "run", requestId: 2, script });
    expect(messages.at(-1)).toMatchObject({ type: "done", requestId: 2 });
  });

  it("ignores a duplicate ID until the original run acknowledges cancellation", async () => {
    const messages: MissionSimulationWorkerResponse[] = [];
    let releaseFirstYield: () => void = () => { throw new Error("first yield was not reached"); };
    let firstYield = true;
    const handle = createMissionSimulationWorkerHandler(message => messages.push(message), async () => {
      if (firstYield) {
        firstYield = false;
        await new Promise<void>(resolve => { releaseFirstYield = resolve; });
      }
    });
    const first = handle({ type: "run", requestId: 7, script });
    await handle({ type: "cancel", requestId: 7 });
    await handle({ type: "run", requestId: 7, script });
    releaseFirstYield();
    await first;
    expect(messages.map(message => message.type)).toEqual(["progress", "cancelled"]);
    await handle({ type: "run", requestId: 8, script });
    expect(messages.at(-1)).toMatchObject({ type: "done", requestId: 8 });
  });

  it("publishes no chunks if cancelled while preparing a multi-chunk result", async () => {
    const messages: MissionSimulationWorkerResponse[] = [];
    let publishYields = 0;
    const handle = createMissionSimulationWorkerHandler(message => messages.push(message), async () => {
      if (messages.some(message => message.type === "progress" && message.finishedSegments === message.totalSegments)) {
        if (++publishYields === 2) await handle({ type: "cancel", requestId: 1 });
      }
    });
    await handle({ type: "run", requestId: 1, script });
    expect(messages.map(message => message.type)).toEqual(["progress", "progress", "cancelled"]);
  });

  it("resolves serialized controls and publishes only the final trajectory", async () => {
    const program: MissionProgram = { ...script, segments: [...script.segments, {
      id: "target", kind: "target-vary-achieve", endS: 300,
      controls: [{ kind: "leg-duration", segmentId: "coast", lower: 100, upper: 500, step: 1 }],
      goals: [{ kind: "position", segmentId: "coast", axis: 1, target: 800, tolerance: 1e-6 }],
    }] };
    const messages: MissionSimulationWorkerResponse[] = [];
    const handle = createMissionSimulationWorkerHandler(message => messages.push(message), async () => {});
    await handle({ type: "run-program", requestId: 1, program, oem: { creationDateUtc: "2026-11-30T00:00:00Z" } });
    expect(messages.at(-1)).toMatchObject({ type: "done", requestId: 1, program: {
      status: "feasible", resolvedScript: { segments: [{ id: "coast", endS: expect.closeTo(400, 8) }] },
      targeting: [{ id: "target", solution: { status: "feasible" } }],
    } });
    expect(messages.filter(message => message.type === "chunk").map(message => message.sampleOffset)).toEqual([0, 256]);

    const completed = messages.at(-1);
    if (completed?.type !== "done" || completed.oem?.status !== "ready") throw new Error("Expected OEM for resolved trajectory");
    const exported = parseMissionOem(completed.oem.text, completed.scriptSha256);
    expect(exported.provenance).toEqual(completed.oem.provenance);
    expect(exported.segments[0]!.states.at(-1)!.tdb.secondsSinceJ2000).toBeCloseTo(script.epochTdbS + 400, 5);

    const directive = program.segments[1]!;
    if (directive.kind !== "target-vary-achieve") throw new Error("Test directive missing");
    const unavailable = { ...program, segments: [program.segments[0]!, { ...directive, goals: [
      { ...directive.goals[0]!, target: 2000 },
    ] }] };
    await handle({ type: "run-program", requestId: 2, program: unavailable, oem: { creationDateUtc: "2026-11-30T00:00:00Z" } });
    expect(messages.at(-1)).toMatchObject({ type: "targeting-failed", requestId: 2, status: "constraint-violation" });
    expect(messages.some(message => message.requestId === 2 && message.type === "chunk")).toBe(false);
  });
});
