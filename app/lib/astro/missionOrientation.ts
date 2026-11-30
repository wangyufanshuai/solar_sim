import type { Vec3 } from "./contract";
import { transformInertialVector, type InertialFrame } from "./frames";
import manifest from "./missionOrientationManifest.json";
import { sha256Hex, type Sha256Subtle } from "./sha256";

export const missionOrientationManifest = Object.freeze(manifest);

export type MissionOrientationBody = "earth" | "moon";
export type MissionOrientationQuality = "observed" | "predicted" | "ephemeris";

export interface MissionBodyFixedAxes {
  readonly x: Vec3;
  readonly y: Vec3;
  readonly z: Vec3;
}

type Kernel = Readonly<(typeof manifest.kernels)[number]>;

export type MissionOrientationSource = Kernel & { readonly quality: MissionOrientationQuality };

export interface MissionOrientation {
  /** Body-fixed +X/+Y/+Z expressed in the requested inertial axes, default ICRF. */
  readonly bodyFixedAxesAt: (body: MissionOrientationBody, tdbSeconds: number, frame?: InertialFrame) => MissionBodyFixedAxes;
  readonly sourceAt: (body: MissionOrientationBody, tdbSeconds: number) => MissionOrientationSource;
}

const MAGIC = "F10ORIEN";
const FORMAT = 1;
const HEADER_BYTES = 16;
const DIRECTORY_ENTRY_BYTES = 48;
const FLOAT_BYTES = 8;

interface Segment {
  readonly kernel: Kernel;
  readonly start: number;
  readonly stop: number;
  readonly initial: number;
  readonly interval: number;
  readonly firstIndex: number;
  readonly count: number;
  readonly coefficients: number;
  readonly offset: number;
  readonly stride: number;
}

function chebyshev(view: DataView, offset: number, count: number, time: number): number {
  let next = 0;
  let afterNext = 0;
  for (let i = count - 1; i > 0; i -= 1) {
    const term = view.getFloat64(offset + i * FLOAT_BYTES, true);
    const current = 2 * time * next - afterNext + term;
    afterNext = next;
    next = current;
  }
  return view.getFloat64(offset, true) + (time * next - afterNext);
}

function readAxes(view: DataView, segment: Segment, tdbSeconds: number, frame: InertialFrame): MissionBodyFixedAxes {
  if (frame !== "ICRF" && frame !== "ECLIPJ2000") throw new RangeError("Unsupported mission orientation output frame");
  // Select with the original PCK directory, including its final endpoint.
  const index = Math.floor((tdbSeconds - segment.initial) / segment.interval) - segment.firstIndex;
  const offset = segment.offset + Math.min(Math.max(index, 0), segment.count - 1) * segment.stride;
  const time = (tdbSeconds - view.getFloat64(offset, true)) / view.getFloat64(offset + FLOAT_BYTES, true);
  const blockBytes = segment.coefficients * FLOAT_BYTES;
  const a1 = chebyshev(view, offset + 2 * FLOAT_BYTES, segment.coefficients, time);
  const a2 = chebyshev(view, offset + 2 * FLOAT_BYTES + blockBytes, segment.coefficients, time);
  const a3 = chebyshev(view, offset + 2 * FLOAT_BYTES + 2 * blockBytes, segment.coefficients, time);
  const c1 = Math.cos(a1), s1 = Math.sin(a1);
  const c2 = Math.cos(a2), s2 = Math.sin(a2);
  const c3 = Math.cos(a3), s3 = Math.sin(a3);

  // Columns of the active body-to-base Rz(a1) Rx(a2) Rz(a3) rotation.
  // Type 2 records supply the Euler angles directly in radians.
  const x: Vec3 = [c1 * c3 - s1 * c2 * s3, s1 * c3 + c1 * c2 * s3, s2 * s3];
  const y: Vec3 = [-c1 * s3 - s1 * c2 * c3, -s1 * s3 + c1 * c2 * c3, s2 * c3];
  const z: Vec3 = [s1 * s2, -c1 * s2, c2];
  const base = segment.kernel.baseFrameId === 17 ? "ECLIPJ2000" : "ICRF";
  if (base === frame) return { x, y, z };
  return {
    x: transformInertialVector(x, base, frame),
    y: transformInertialVector(y, base, frame),
    z: transformInertialVector(z, base, frame),
  };
}

function validateRows(view: DataView, segment: Segment): void {
  const tolerance = 32 * Number.EPSILON * Math.max(
    Math.abs(segment.start), Math.abs(segment.stop), Math.abs(segment.initial), segment.interval,
  );
  const gridStart = segment.initial + segment.firstIndex * segment.interval;
  const gridStop = segment.initial + (segment.firstIndex + segment.count) * segment.interval;
  if (segment.start < gridStart - tolerance || segment.stop > gridStop + tolerance) {
    throw new RangeError("Mission orientation coverage exceeds its Type 2 rows");
  }
  for (let row = 0; row < segment.count; row += 1) {
    const offset = segment.offset + row * segment.stride;
    const midpoint = view.getFloat64(offset, true);
    const halfspan = view.getFloat64(offset + FLOAT_BYTES, true);
    const expectedMidpoint = segment.initial + (segment.firstIndex + row + 0.5) * segment.interval;
    if (!Number.isFinite(midpoint) || !Number.isFinite(halfspan) || halfspan <= 0
      || Math.abs(midpoint - expectedMidpoint) > tolerance || Math.abs(halfspan - segment.interval / 2) > tolerance) {
      throw new RangeError("Invalid mission orientation Type 2 record domain");
    }
    for (let k = offset + 2 * FLOAT_BYTES; k < offset + segment.stride; k += FLOAT_BYTES) {
      if (!Number.isFinite(view.getFloat64(k, true))) throw new RangeError("Nonfinite mission orientation coefficient");
    }
  }
}

/** Compile trusted asset bytes synchronously. The lookup retains a view of the input, which must stay immutable. */
export function decodeMissionOrientation(bytes: ArrayBuffer | Uint8Array): MissionOrientation {
  const view = ArrayBuffer.isView(bytes)
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new DataView(bytes);
  if (view.byteLength !== manifest.byteLength || view.byteLength < HEADER_BYTES) {
    throw new RangeError("Invalid mission orientation asset size");
  }
  const magic = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset, MAGIC.length));
  if (magic !== MAGIC || view.getUint32(8, true) !== FORMAT) throw new RangeError("Invalid mission orientation header");

  const segmentCount = view.getUint32(12, true);
  let dataOffset = HEADER_BYTES + segmentCount * DIRECTORY_ENTRY_BYTES;
  if (segmentCount === 0 || dataOffset >= view.byteLength) throw new RangeError("Invalid mission orientation directory");

  const segments: Record<MissionOrientationBody, Segment[]> = { earth: [], moon: [] };
  let lastKernelIndex = -1;
  for (let i = 0; i < segmentCount; i += 1) {
    const header = HEADER_BYTES + i * DIRECTORY_ENTRY_BYTES;
    const kernelIndex = view.getUint32(header, true);
    const kernel = manifest.kernels[kernelIndex];
    if (!kernel || kernelIndex < lastKernelIndex || (kernel.body !== "earth" && kernel.body !== "moon")
      || (kernel.baseFrameId !== 1 && kernel.baseFrameId !== 17)) {
      throw new RangeError("Invalid mission orientation source");
    }
    lastKernelIndex = kernelIndex;

    const coefficients = view.getUint32(header + 4, true);
    const count = view.getUint32(header + 8, true);
    const firstIndex = view.getUint32(header + 12, true);
    const start = view.getFloat64(header + 16, true);
    const stop = view.getFloat64(header + 24, true);
    const initial = view.getFloat64(header + 32, true);
    const interval = view.getFloat64(header + 40, true);
    const stride = (2 + 3 * coefficients) * FLOAT_BYTES;
    const dataEnd = dataOffset + count * stride;
    const withinSource = kernel.assetWindowsTdbSeconds.some(([lo, hi]) => start >= lo! && stop <= hi!);
    if (!withinSource || start > stop || !Number.isFinite(initial) || !Number.isFinite(interval) || interval <= 0
      || coefficients === 0 || count === 0 || dataEnd > view.byteLength) {
      throw new RangeError("Invalid mission orientation segment");
    }
    const segment: Segment = { kernel, start, stop, initial, interval, firstIndex, count, coefficients, offset: dataOffset, stride };
    validateRows(view, segment);
    segments[kernel.body].push(segment);
    dataOffset = dataEnd;
  }
  if (dataOffset !== view.byteLength || !segments.earth.length || !segments.moon.length) {
    throw new RangeError("Incomplete mission orientation asset");
  }
  // Match CSPICE's later-loaded/later-segment precedence at shared endpoints.
  segments.earth.reverse();
  segments.moon.reverse();

  function segmentAt(body: MissionOrientationBody, tdbSeconds: number): Segment {
    if (body !== "earth" && body !== "moon") throw new RangeError("Unsupported mission orientation body");
    if (!Number.isFinite(tdbSeconds)) throw new RangeError("Mission orientation requires finite TDB seconds since J2000");
    const segment = segments[body].find(({ start, stop }) => start <= tdbSeconds && tdbSeconds <= stop);
    if (!segment) throw new RangeError(`Mission orientation has no ${body} coverage at TDB ${tdbSeconds}`);
    return segment;
  }

  return {
    bodyFixedAxesAt: (body, tdbSeconds, frame = "ICRF") => readAxes(view, segmentAt(body, tdbSeconds), tdbSeconds, frame),
    sourceAt(body, tdbSeconds) {
      const { kernel } = segmentAt(body, tdbSeconds);
      const lastObserved = kernel.lastObservedTdbSeconds;
      const quality = lastObserved === null ? "ephemeris" : tdbSeconds <= lastObserved ? "observed" : "predicted";
      return { ...kernel, quality };
    },
  };
}

export interface MissionOrientationLoadOptions {
  readonly fetcher?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly subtle?: Sha256Subtle;
}

/** Fetch the asset only when requested. SHA-256 verification precedes synchronous decoding. */
export async function loadMissionOrientation(
  url = manifest.url,
  options: MissionOrientationLoadOptions = {},
): Promise<MissionOrientation> {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const response = await fetcher(url, { signal: options.signal });
  if (!response.ok) throw new Error(`Mission orientation asset request failed: ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== manifest.byteLength) throw new RangeError("Invalid mission orientation asset size");
  if (await sha256Hex(bytes, options.subtle) !== manifest.sha256) throw new Error("Mission orientation asset SHA-256 mismatch");
  return decodeMissionOrientation(bytes);
}
