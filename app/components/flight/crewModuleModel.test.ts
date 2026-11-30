/**
 * Roadmap F3 wrap-up: crew-module mesh load (crewModuleModel.ts) — the manifest entry, the byte
 * length / SHA-256 check, and the geometry built from the real NASA file (skipped when the
 * gitignored asset is not on this machine). Expected size: Orion's published crew module is
 * 5.02 m × 3.3 m; the print model measures 4.97 × 3.24 m.
 */
import { existsSync, readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { beforeEach, describe, expect, it } from "vitest";
import type { Sha256Subtle } from "../../lib/astro/de440Asset";
import {
  BACKSHELL_COLOR,
  buildCrewModuleGeometry,
  crewModuleEntry,
  crewModuleText,
  getCrewModuleState,
  HEAT_SHIELD_COLOR,
  loadCrewModule,
  MANIFEST_PATH,
  resetCrewModuleForTests,
  verifyModelBytes,
  type CrewModuleDeps,
} from "./crewModuleModel";

const subtle = webcrypto.subtle as unknown as Sha256Subtle;
const MANIFEST_FILE = "public/models/spacecraft/manifest.json";
const GLB_FILE = "public/models/spacecraft/orion-capsule.glb";
const haveAsset = existsSync(MANIFEST_FILE) && existsSync(GLB_FILE);

const parse = (bytes: ArrayBuffer) => new GLTFLoader().parseAsync(bytes, "").then((g) => g.scene as THREE.Object3D);
const fileFetcher = (files: Record<string, Buffer | null>) => async (path: string) => {
  const b = files[path];
  return b ? new Response(new Uint8Array(b)) : new Response("missing", { status: 404 });
};

describe("crew module model", () => {
  beforeEach(() => resetCrewModuleForTests());

  it("reads the manifest entry and rejects incomplete ones", () => {
    const ok = { assets: [{ id: "orion-capsule", path: "/m.glb", bytes: 3, sha256: "a".repeat(64), source: "s", sourceUrl: "u", license: "l" }] };
    expect(crewModuleEntry(ok)).toMatchObject({ path: "/m.glb", bytes: 3 });
    expect(crewModuleEntry({ assets: [] })).toMatch(/没有 orion-capsule/);
    expect(crewModuleEntry({ assets: [{ id: "orion-capsule", path: "/m.glb", bytes: 3, sha256: "xyz" }] })).toMatch(/SHA-256/);
    expect(crewModuleEntry(null)).toMatch(/assets/);
  });

  it("checks byte length and SHA-256", async () => {
    const bytes = new TextEncoder().encode("abc").buffer as ArrayBuffer;
    const sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const entry = { id: "orion-capsule", path: "/m", bytes: 3, sha256: sha, source: "", sourceUrl: "", license: "" };
    expect(await verifyModelBytes(bytes, entry, subtle)).toBeNull();
    expect(await verifyModelBytes(bytes, { ...entry, bytes: 4 }, subtle)).toMatch(/字节数/);
    expect(await verifyModelBytes(bytes, { ...entry, sha256: "0".repeat(64) }, subtle)).toMatch(/SHA-256/);
  });

  it("rejects a mesh whose cross-section is not round or whose size is not a crew module", () => {
    expect(buildCrewModuleGeometry(new THREE.Mesh(new THREE.BoxGeometry(16, 10, 8)))).toMatch(/不对称/);
    expect(buildCrewModuleGeometry(new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 10, 32)))).toMatch(/直径/); // 8 ft = 2.4 m
    expect(buildCrewModuleGeometry(new THREE.Group())).toMatch(/1 个网格/);
  });

  it("falls back with a reason when the file is missing", async () => {
    const deps: CrewModuleDeps = { fetcher: fileFetcher({ [MANIFEST_PATH]: Buffer.from('{"assets":[{"id":"orion-capsule","path":"/x.glb","bytes":1,"sha256":"' + "a".repeat(64) + '"}]}') }), subtle, parse };
    expect(await loadCrewModule(deps)).toBeNull();
    const s = getCrewModuleState();
    expect(s).toEqual({ phase: "fallback", reason: "模型文件 HTTP 404" });
    expect(crewModuleText(s)).toMatch(/占位几何体（模型未用：模型文件 HTTP 404）/);
  });

  it.skipIf(!haveAsset)("loads the NASA Orion capsule: verified, metres, axis +Y, heat shield at the bottom", async () => {
    const manifest = readFileSync(MANIFEST_FILE);
    const entry = crewModuleEntry(JSON.parse(manifest.toString("utf8")));
    if (typeof entry === "string") throw new Error(entry);
    const glb = readFileSync(GLB_FILE);
    const geometry = await loadCrewModule({ fetcher: fileFetcher({ [MANIFEST_PATH]: manifest, [entry.path]: glb }), subtle, parse });
    const s = getCrewModuleState();
    if (s.phase !== "ready") throw new Error(JSON.stringify(s));
    expect(geometry).not.toBeNull();
    const g = geometry!;
    console.log(`crew module: ${s.info.diameterM.toFixed(3)} × ${s.info.heightM.toFixed(3)} m, shoulder ${s.info.shoulderM.toFixed(3)} m, ${s.info.triangles} triangles`);
    expect(s.info.diameterM).toBeCloseTo(4.97, 1);
    expect(s.info.heightM).toBeCloseTo(3.24, 1);
    // heat shield at the bottom: the shoulder is in the lower third
    expect(s.info.shoulderM).toBeGreaterThan(0.3);
    expect(s.info.shoulderM).toBeLessThan(1.2);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 6);
    expect(Math.abs(g.boundingBox!.min.x + g.boundingBox!.max.x)).toBeLessThan(1e-3);
    expect(g.getAttribute("normal").count).toBe(g.getAttribute("position").count);
    // what is seen from outside faces outward: rays from outside towards the axis (36 azimuths ×
    // 8 heights) and from below onto the heat shield; the first triangle each ray hits must be
    // wound towards the ray (front faces are the ones drawn). The print model is hollow, so the
    // inner wall faces inward; rays never reach it from outside.
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const rc = new THREE.Raycaster();
    let hits = 0, front = 0;
    const cast = (o: THREE.Vector3, d: THREE.Vector3) => {
      rc.set(o, d.normalize());
      const h = rc.intersectObject(mesh)[0];
      if (!h?.face) return;
      hits++;
      if (h.face.normal.dot(d) < 0) front++;
    };
    for (let k = 0; k < 36; k++) {
      const az = (k / 36) * 2 * Math.PI;
      for (let j = 0; j < 8; j++) {
        const y = 0.1 + (j / 7) * (s.info.heightM - 0.2);
        cast(new THREE.Vector3(10 * Math.cos(az), y, 10 * Math.sin(az)), new THREE.Vector3(-Math.cos(az), 0, -Math.sin(az)));
      }
      for (const r of [0, 0.8, 1.6]) cast(new THREE.Vector3(r * Math.cos(az), -5, r * Math.sin(az)), new THREE.Vector3(0, 1, 0));
    }
    console.log(`rays from outside: ${hits} hits, ${front} on front faces`);
    expect(hits).toBeGreaterThan(36 * 10);
    expect(front).toBe(hits);
    // colours are per triangle; heat shield only below the shoulder; both colours present
    const p = g.getAttribute("position"), c = g.getAttribute("color");
    let shield = 0;
    for (let t = 0; t < p.count; t += 3) {
      expect(c.getX(t + 1)).toBe(c.getX(t));
      expect(c.getX(t + 2)).toBe(c.getX(t));
      if (Math.abs(c.getX(t) - HEAT_SHIELD_COLOR.r) < 1e-6) {
        shield++;
        expect((p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3).toBeLessThan(s.info.shoulderM);
      } else expect(c.getX(t)).toBeCloseTo(BACKSHELL_COLOR.r, 6);
    }
    console.log(`heat-shield triangles: ${shield} of ${p.count / 3}`);
    expect(shield).toBeGreaterThan(100);
    expect(crewModuleText(s)).toMatch(/SHA-256 已校验/);
  });

  it.skipIf(!haveAsset)("refuses the file when one byte changes", async () => {
    const manifest = readFileSync(MANIFEST_FILE);
    const entry = crewModuleEntry(JSON.parse(manifest.toString("utf8")));
    if (typeof entry === "string") throw new Error(entry);
    const glb = Buffer.from(readFileSync(GLB_FILE));
    glb[glb.length - 1] ^= 1;
    expect(await loadCrewModule({ fetcher: fileFetcher({ [MANIFEST_PATH]: manifest, [entry.path]: glb }), subtle, parse })).toBeNull();
    expect(getCrewModuleState()).toEqual({ phase: "fallback", reason: "SHA-256 与清单不符" });
  });
});
