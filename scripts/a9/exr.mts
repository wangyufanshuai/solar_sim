/** Minimal EXR → Float32 RGBA reader for Node via three.js' EXRLoader (no native deps). */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";

export function readExr(path: string): { width: number; height: number; data: Float32Array } {
  const buf = readFileSync(path);
  const loader = new EXRLoader();
  loader.setDataType(THREE.FloatType);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const r = loader.parse(ab as ArrayBuffer) as unknown as { width: number; height: number; data: Float32Array };
  return { width: r.width, height: r.height, data: r.data };
}
