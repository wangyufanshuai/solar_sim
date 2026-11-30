/**
 * Roadmap F3 wrap-up: the crew-module mesh of the /flight spacecraft.
 *
 * Source: NASA 3D Resources, "Orion Capsule (no fbc).stl", already in the project's spacecraft
 * asset set as `orion-capsule` (public/models/spacecraft/manifest.json: path, byte length, SHA-256,
 * source URL and licence; converted from STL to GLB by trimesh). It is a 3D-printing model of the
 * crew module only (no service module, no solar arrays), one mesh, positions only, in feet: the
 * maximum diameter is 16.31 ft = 4.97 m and the height 10.63 ft = 3.24 m (Orion's published crew
 * module: 5.02 m × 3.3 m). Its symmetry axis is +Y, heat shield at −Y.
 *
 * Load pipeline, all in the browser:
 *   1. read the manifest entry `orion-capsule`;
 *   2. fetch the GLB, check its byte length and SHA-256 against the entry;
 *   3. parse it, take the single mesh with its node transform, scale feet → metres;
 *   4. check the shape: the two cross-axis extents agree within 2 % and the diameter is
 *      4.5–5.5 m (catches a different file or different units);
 *   5. move the heat-shield bottom to y = 0, compute normals with a 30° crease angle (the STL
 *      has none: smooth across the curved shells, sharp at the heat-shield rim and the hatch
 *      edges), and colour each triangle: heat shield when it lies below the shoulder (the
 *      widest section) and faces down, backshell otherwise.
 * Any failure leaves the procedural placeholder crew module in place and records why; the page
 * states which one is drawn. Colours are display choices (light-grey backshell, dark heat
 * shield), not measured reflectances.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { sha256Hex, type Sha256Subtle } from "../../lib/astro/de440Asset";
import { fetchAtlasAsset } from "../../lib/atlasAssetResolver";
import { solarAssetUrl } from "../../lib/runtimeUrls";

export const CREW_MODULE_ASSET_ID = "orion-capsule";
export const MANIFEST_PATH = "/models/spacecraft/manifest.json";
export const FT_TO_M = 0.3048;
/** crease angle for the computed normals, radians */
export const CREASE_ANGLE = (30 * Math.PI) / 180;
/** accepted diameter after the feet → metres scale, m */
export const DIAMETER_RANGE_M: readonly [number, number] = [4.5, 5.5];

export const BACKSHELL_COLOR = new THREE.Color("#c9ccd1");
export const HEAT_SHIELD_COLOR = new THREE.Color("#3b3430");

export type ModelAssetEntry = {
  id: string;
  path: string;
  bytes: number;
  sha256: string;
  source: string;
  sourceUrl: string;
  license: string;
};

export type CrewModuleInfo = {
  entry: ModelAssetEntry;
  diameterM: number;
  heightM: number;
  /** height of the widest section above the heat-shield bottom, m */
  shoulderM: number;
  triangles: number;
};

export type CrewModuleState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "ready"; info: CrewModuleInfo }
  | { phase: "fallback"; reason: string };

export type CrewModuleDeps = {
  fetcher?: (path: string) => Promise<Response>;
  subtle?: Sha256Subtle;
  parse?: (bytes: ArrayBuffer) => Promise<THREE.Object3D>;
};

/** the manifest's entry for the crew module, or a reason it is unusable */
export function crewModuleEntry(manifest: unknown): ModelAssetEntry | string {
  const assets = (manifest as { assets?: unknown })?.assets;
  if (!Array.isArray(assets)) return "清单没有 assets 列表";
  const e = assets.find((a) => (a as { id?: unknown })?.id === CREW_MODULE_ASSET_ID) as Partial<ModelAssetEntry> | undefined;
  if (!e) return `清单里没有 ${CREW_MODULE_ASSET_ID}`;
  if (typeof e.path !== "string" || typeof e.bytes !== "number" || typeof e.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(e.sha256)) return "清单条目缺少路径、字节数或 SHA-256";
  return { id: CREW_MODULE_ASSET_ID, path: e.path, bytes: e.bytes, sha256: e.sha256, source: e.source ?? "", sourceUrl: e.sourceUrl ?? "", license: e.license ?? "" };
}

/** byte length and SHA-256 check; null when the bytes match the entry */
export async function verifyModelBytes(bytes: ArrayBuffer, entry: ModelAssetEntry, subtle?: Sha256Subtle): Promise<string | null> {
  if (bytes.byteLength !== entry.bytes) return `字节数 ${bytes.byteLength}，清单为 ${entry.bytes}`;
  const hex = await sha256Hex(bytes, subtle);
  return hex === entry.sha256 ? null : "SHA-256 与清单不符";
}

/**
 * Steps 3–5 of the header on an already-parsed scene: one merged, metre-scaled, creased and
 * vertex-coloured geometry with the heat-shield bottom at y = 0 and the axis on +Y.
 */
export function buildCrewModuleGeometry(root: THREE.Object3D): { geometry: THREE.BufferGeometry; diameterM: number; heightM: number; shoulderM: number } | string {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  if (meshes.length !== 1) return `模型应只有 1 个网格，实际 ${meshes.length} 个`;
  const mesh = meshes[0]!;
  let g = mesh.geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position") g.deleteAttribute(name);
  g.applyMatrix4(mesh.matrixWorld);
  g.scale(FT_TO_M, FT_TO_M, FT_TO_M);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const dx = bb.max.x - bb.min.x, dz = bb.max.z - bb.min.z, h = bb.max.y - bb.min.y;
  if (Math.abs(dx - dz) > 0.02 * Math.max(dx, dz)) return `横向尺寸不对称（${dx.toFixed(2)} m / ${dz.toFixed(2)} m），对称轴不是 +Y`;
  const diameterM = (dx + dz) / 2;
  if (diameterM < DIAMETER_RANGE_M[0] || diameterM > DIAMETER_RANGE_M[1]) return `直径 ${diameterM.toFixed(2)} m，不在 ${DIAMETER_RANGE_M[0]}–${DIAMETER_RANGE_M[1]} m（单位或文件不对）`;
  // centre on the axis, heat-shield bottom at y = 0
  g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);

  // shoulder: the height of the widest vertex
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  let rMax = 0, shoulderM = 0;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (r > rMax) { rMax = r; shoulderM = pos.getY(i); }
  }

  g = toCreasedNormals(g, CREASE_ANGLE);
  // per triangle (the creased geometry is non-indexed): heat shield where the centroid is below the
  // shoulder and the face points down, backshell elsewhere, so no triangle blends the two colours
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(p.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t + 2 < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z); // y of (b − a) × (c − a)
    const col = (a.y + b.y + c.y) / 3 < shoulderM && ny < 0 ? HEAT_SHIELD_COLOR : BACKSHELL_COLOR;
    for (let k = 0; k < 3; k++) { colors[3 * (t + k)] = col.r; colors[3 * (t + k) + 1] = col.g; colors[3 * (t + k) + 2] = col.b; }
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeBoundingSphere();
  return { geometry: g, diameterM, heightM: h, shoulderM };
}

async function defaultParse(bytes: ArrayBuffer): Promise<THREE.Object3D> {
  return (await new GLTFLoader().parseAsync(bytes, "")).scene;
}

const defaultFetcher = (path: string) => fetchAtlasAsset(solarAssetUrl(path));

/** steps 1–5; resolves to the geometry and its description, or rejects with a Chinese reason */
export async function loadCrewModuleGeometry(deps: CrewModuleDeps = {}): Promise<{ geometry: THREE.BufferGeometry; info: CrewModuleInfo }> {
  const fetcher = deps.fetcher ?? defaultFetcher;
  const mres = await fetcher(MANIFEST_PATH);
  if (!mres.ok) throw new Error(`模型清单 HTTP ${mres.status}`);
  const entry = crewModuleEntry(await mres.json());
  if (typeof entry === "string") throw new Error(entry);
  const res = await fetcher(entry.path);
  if (!res.ok) throw new Error(`模型文件 HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const bad = await verifyModelBytes(bytes, entry, deps.subtle);
  if (bad) throw new Error(bad);
  const built = buildCrewModuleGeometry(await (deps.parse ?? defaultParse)(bytes));
  if (typeof built === "string") throw new Error(built);
  const triangles = built.geometry.getAttribute("position").count / 3;
  return { geometry: built.geometry, info: { entry, diameterM: built.diameterM, heightM: built.heightM, shoulderM: built.shoulderM, triangles } };
}

// shared load: one fetch per page, observable state for the UI
let state: CrewModuleState = { phase: "idle" };
let pending: Promise<THREE.BufferGeometry | null> | null = null;
const listeners = new Set<() => void>();
const setState = (s: CrewModuleState) => { state = s; listeners.forEach((l) => l()); };

export const getCrewModuleState = () => state;
export function subscribeCrewModule(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** starts the load once; resolves to the geometry, or null after a failure (state says why) */
export function loadCrewModule(deps?: CrewModuleDeps): Promise<THREE.BufferGeometry | null> {
  if (!pending) {
    setState({ phase: "loading" });
    pending = loadCrewModuleGeometry(deps).then(
      ({ geometry, info }) => { setState({ phase: "ready", info }); return geometry; },
      (e: unknown) => { setState({ phase: "fallback", reason: e instanceof Error ? e.message : String(e) }); return null; },
    );
  }
  return pending;
}

export function resetCrewModuleForTests() {
  state = { phase: "idle" };
  pending = null;
}

/** the page's one-line description of the crew module that is drawn */
export function crewModuleText(s: CrewModuleState): string {
  switch (s.phase) {
    case "ready":
      return "机组舱：NASA Orion 网格（SHA-256 已校验）；其余为示意几何";
    case "fallback":
      return `机组舱：占位几何体（模型未用：${s.reason}）`;
    default:
      return "机组舱：模型加载中，暂用占位几何体";
  }
}

/** hover detail for the ready state: source, licence, size */
export function crewModuleDetail(s: CrewModuleState): string | undefined {
  if (s.phase !== "ready") return undefined;
  const { entry, diameterM, heightM, triangles } = s.info;
  return `${entry.source}（${entry.license}）；STL 转 GLB，英尺换算为米：${diameterM.toFixed(2)} × ${heightM.toFixed(2)} m，${triangles} 个三角形。服务舱、适配段、太阳翼、喷管与尾焰为示意几何，不是该航天器的模型。`;
}
