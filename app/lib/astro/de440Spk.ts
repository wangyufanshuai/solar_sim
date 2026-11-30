import { naifIdForBody } from "./bodyCatalog";

const DAF_RECORD_BYTES = 1024;
const DAF_WORD_BYTES = 8;
const NATIVE_LITTLE_ENDIAN = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

export interface SpkSegmentMetadata {
  readonly target: number;
  readonly center: number;
  readonly frame: number;
  readonly dataType: number;
  readonly startTdbSeconds: number;
  readonly endTdbSeconds: number;
  readonly arrayStartWord: number;
  readonly arrayEndWord: number;
  readonly name: string;
}

export interface Type2Segment extends SpkSegmentMetadata {
  readonly dataType: 2;
  readonly initialEpoch: number;
  readonly intervalLength: number;
  readonly recordSize: number;
  readonly recordCount: number;
  readonly coefficientCount: number;
  /** Record data followed by INIT, INTLEN, RSIZE and N. */
  readonly data: Float64Array;
}

export interface StateKm {
  readonly posKm: readonly [number, number, number];
  readonly velKmPerSec: readonly [number, number, number];
}

export interface De440KernelSummary {
  readonly idWord: string;
  readonly architecture: string;
  readonly segmentCount: number;
  readonly type2SegmentCount: number;
  readonly coverageStartTdbSeconds: number;
  readonly coverageEndTdbSeconds: number;
}

function trimAscii(bytes: Uint8Array): string {
  return new TextDecoder("ascii").decode(bytes).replace(/[\0 ]+$/g, "").trim();
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
}

function chebyshevValueAndDerivative(coefficients: Float64Array, x: number): readonly [number, number] {
  let value = coefficients[0] ?? 0;
  let derivative = 0;
  if (coefficients.length === 1) return [value, derivative];

  let previous = 1;
  let current = x;
  let previousDerivative = 0;
  let currentDerivative = 1;
  value += coefficients[1]! * current;
  derivative += coefficients[1]! * currentDerivative;
  for (let index = 2; index < coefficients.length; index++) {
    const next = 2 * x * current - previous;
    const nextDerivative = 2 * current + 2 * x * currentDerivative - previousDerivative;
    value += coefficients[index]! * next;
    derivative += coefficients[index]! * nextDerivative;
    previous = current;
    current = next;
    previousDerivative = currentDerivative;
    currentDerivative = nextDerivative;
  }
  return [value, derivative];
}

function evaluateType2Record(data: Float64Array, recordSize: number, coefficientCount: number, index: number, et: number): StateKm {
  const offset = index * recordSize;
  const midpoint = data[offset]!;
  const radius = data[offset + 1]!;
  if (!(radius > 0) || !Number.isFinite(radius)) throw new RangeError("Invalid Type 2 record radius");

  const normalizedTime = (et - midpoint) / radius;
  if (Math.abs(normalizedTime) > 1 + 32 * Number.EPSILON) throw new RangeError("Epoch exceeds Type 2 record domain");
  const positions: [number, number, number] = [0, 0, 0];
  const velocities: [number, number, number] = [0, 0, 0];
  for (let component = 0; component < 3; component++) {
    const coefficients = data.subarray(offset + 2 + component * coefficientCount, offset + 2 + (component + 1) * coefficientCount);
    const [position, derivative] = chebyshevValueAndDerivative(coefficients, normalizedTime);
    positions[component] = position;
    velocities[component] = derivative / radius;
  }
  return { posKm: positions, velKmPerSec: velocities };
}

function validateType2Data(data: Float64Array): Pick<Type2Segment, "initialEpoch" | "intervalLength" | "recordSize" | "recordCount" | "coefficientCount"> {
  if (data.length < 4) throw new RangeError("Type 2 array is missing its directory");
  const initialEpoch = data[data.length - 4]!;
  const intervalLength = data[data.length - 3]!;
  const recordSize = data[data.length - 2]!;
  const recordCount = data[data.length - 1]!;
  assertFinite(initialEpoch, "Type 2 initial epoch");
  assertFinite(intervalLength, "Type 2 interval length");
  if (!(intervalLength > 0) || !Number.isInteger(recordSize) || recordSize < 5 ||
      !Number.isInteger(recordCount) || recordCount < 1 || (recordSize - 2) % 3 !== 0 ||
      recordCount * recordSize + 4 !== data.length) {
    throw new RangeError("Invalid Type 2 directory");
  }
  for (let index = 0; index < recordCount; index++) {
    const expectedMidpoint = initialEpoch + (index + 0.5) * intervalLength;
    const tolerance = 32 * Number.EPSILON * Math.max(1, Math.abs(expectedMidpoint), intervalLength);
    if (Math.abs(data[index * recordSize]! - expectedMidpoint) > tolerance ||
        Math.abs(data[index * recordSize + 1]! - intervalLength / 2) > tolerance) {
      throw new RangeError("Type 2 record domain disagrees with directory");
    }
  }
  return { initialEpoch, intervalLength, recordSize, recordCount, coefficientCount: (recordSize - 2) / 3 };
}

function parseArchitecture(bytes: Uint8Array): { littleEndian: boolean; architecture: string } {
  const architecture = trimAscii(bytes.slice(88, 96));
  if (architecture === "LTL-IEEE") return { littleEndian: true, architecture };
  if (architecture === "BIG-IEEE") return { littleEndian: false, architecture };
  throw new RangeError(`Unsupported DAF architecture: ${architecture}`);
}

export function parseDe440Kernel(input: ArrayBuffer | Uint8Array): De440Kernel {
  return new De440Kernel(input);
}

export class De440Kernel {
  readonly segments: readonly SpkSegmentMetadata[];
  readonly type2Segments: readonly Type2Segment[];
  readonly summary: De440KernelSummary;

  private view?: DataView;
  private littleEndian = true;

  constructor(input: ArrayBuffer | Uint8Array | readonly Type2Segment[]) {
    if (Array.isArray(input)) {
      this.segments = input;
      this.type2Segments = input;
      this.summary = {
        idWord: "DAF/SPK", architecture: "coefficient-window", segmentCount: input.length,
        type2SegmentCount: input.length,
        coverageStartTdbSeconds: input.length ? Math.min(...input.map((segment) => segment.startTdbSeconds)) : 0,
        coverageEndTdbSeconds: input.length ? Math.max(...input.map((segment) => segment.endTdbSeconds)) : 0,
      };
      return;
    }
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input as ArrayBuffer);
    if (bytes.byteLength < DAF_RECORD_BYTES * 2) throw new RangeError("DAF file is too small");
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const idWord = trimAscii(bytes.slice(0, 8));
    if (idWord !== "DAF/SPK") throw new RangeError(`Expected DAF/SPK, received ${idWord}`);
    const { littleEndian, architecture } = parseArchitecture(bytes);
    this.littleEndian = littleEndian;
    const nd = this.readInt32(8);
    const ni = this.readInt32(12);
    const firstSummaryRecord = this.readInt32(76);
    if (nd !== 2 || ni !== 6 || firstSummaryRecord < 1) throw new RangeError("Unsupported SPK summary layout");

    const parsed = this.readSegments(firstSummaryRecord, nd, ni, bytes);
    this.segments = parsed;
    this.type2Segments = parsed.filter((segment): segment is Type2Segment => segment.dataType === 2);
    if (this.type2Segments.length === 0) throw new RangeError("SPK contains no Type 2 segments");
    const starts = this.segments.map((segment) => segment.startTdbSeconds);
    const ends = this.segments.map((segment) => segment.endTdbSeconds);
    this.summary = {
      idWord,
      architecture,
      segmentCount: this.segments.length,
      type2SegmentCount: this.type2Segments.length,
      coverageStartTdbSeconds: Math.min(...starts),
      coverageEndTdbSeconds: Math.max(...ends),
    };
    this.view = undefined;
  }

  private readInt32(byteOffset: number): number {
    return this.view!.getInt32(byteOffset, this.littleEndian);
  }

  private readFloat64(byteOffset: number): number {
    return this.view!.getFloat64(byteOffset, this.littleEndian);
  }

  private readSegments(firstSummaryRecord: number, nd: number, ni: number, bytes: Uint8Array): SpkSegmentMetadata[] {
    const summaryWords = nd + Math.ceil(ni / 2);
    const summaryBytes = summaryWords * DAF_WORD_BYTES;
    const nameChars = 8 * summaryWords;
    const result: SpkSegmentMetadata[] = [];
    const visited = new Set<number>();
    let recordNumber = firstSummaryRecord;
    while (recordNumber !== 0) {
      if (visited.has(recordNumber)) throw new RangeError("DAF summary records contain a cycle");
      visited.add(recordNumber);
      const summaryOffset = (recordNumber - 1) * DAF_RECORD_BYTES;
      const nextRecord = this.readFloat64(summaryOffset);
      const count = this.readFloat64(summaryOffset + 16);
      if (!Number.isInteger(nextRecord) || nextRecord < 0 || !Number.isInteger(count) ||
          count < 0 || count > Math.floor((DAF_RECORD_BYTES - 24) / summaryBytes)) {
        throw new RangeError("Invalid DAF summary record");
      }
      const nameOffset = recordNumber * DAF_RECORD_BYTES;
      for (let index = 0; index < count; index++) {
        const offset = summaryOffset + 24 + index * summaryBytes;
        const startTdbSeconds = this.readFloat64(offset);
        const endTdbSeconds = this.readFloat64(offset + 8);
        const integerOffset = offset + nd * 8;
        const integers = Array.from({ length: ni }, (_, integerIndex) => this.readInt32(integerOffset + integerIndex * 4));
        const [target, center, frame, dataType, arrayStartWord, arrayEndWord] = integers;
        if (arrayStartWord < 1 || arrayEndWord < arrayStartWord || arrayEndWord * DAF_WORD_BYTES > bytes.byteLength) {
          throw new RangeError("Invalid SPK array address");
        }
        if (!Number.isFinite(startTdbSeconds) || !Number.isFinite(endTdbSeconds) || startTdbSeconds > endTdbSeconds) {
          throw new RangeError("Invalid SPK segment coverage");
        }
        const name = trimAscii(bytes.slice(nameOffset + index * nameChars, nameOffset + (index + 1) * nameChars));
        const metadata = { target, center, frame, dataType, startTdbSeconds, endTdbSeconds, arrayStartWord, arrayEndWord, name };
        if (dataType !== 2) {
          result.push(metadata);
          continue;
        }
        const elementCount = arrayEndWord - arrayStartWord + 1;
        const arrayOffset = (arrayStartWord - 1) * DAF_WORD_BYTES;
        const bufferOffset = bytes.byteOffset + arrayOffset;
        let data: Float64Array;
        if (this.littleEndian === NATIVE_LITTLE_ENDIAN && bufferOffset % DAF_WORD_BYTES === 0) {
          // Keep an independent copy so the parsed kernel need not hold the original file.
          data = new Float64Array(bytes.buffer, bufferOffset, elementCount).slice();
        } else {
          data = new Float64Array(elementCount);
          for (let word = 0; word < elementCount; word++) data[word] = this.readFloat64(arrayOffset + word * DAF_WORD_BYTES);
        }
        const directory = validateType2Data(data);
        for (let word = 0; word < data.length; word++) {
          if (!Number.isFinite(data[word])) throw new RangeError("SPK coefficients must be finite");
        }
        if (startTdbSeconds < directory.initialEpoch ||
            endTdbSeconds > directory.initialEpoch + directory.intervalLength * directory.recordCount) {
          throw new RangeError("SPK descriptor exceeds Type 2 record coverage");
        }
        if (directory.recordSize * directory.recordCount + 4 !== elementCount) throw new RangeError("Type 2 array size does not match directory");
        const type2Segment: Type2Segment = { ...metadata, dataType: 2, data, ...directory };
        result.push(type2Segment);
      }
      recordNumber = nextRecord;
    }
    return result;
  }

  findType2Segment(target: number, tdbSeconds: number): Type2Segment {
    assertFinite(tdbSeconds, "TDB seconds");
    for (let index = this.segments.length - 1; index >= 0; index--) {
      const segment = this.segments[index]!;
      if (segment.target !== target || tdbSeconds < segment.startTdbSeconds || tdbSeconds > segment.endTdbSeconds) continue;
      if (segment.dataType !== 2) throw new RangeError(`Unsupported SPK data type ${segment.dataType}`);
      if (segment.frame !== 1) throw new RangeError(`Unsupported SPK frame ${segment.frame}`);
      return segment as Type2Segment;
    }
    throw new RangeError(`No DE440 Type 2 segment for target ${target} at TDB ${tdbSeconds}`);
  }

  evaluateSegment(segment: Type2Segment, tdbSeconds: number): StateKm {
    assertFinite(tdbSeconds, "TDB seconds");
    if (tdbSeconds < segment.startTdbSeconds || tdbSeconds > segment.endTdbSeconds) throw new RangeError("TDB epoch is outside the SPK segment");
    let index = Math.floor((tdbSeconds - segment.initialEpoch) / segment.intervalLength);
    if (index === segment.recordCount && tdbSeconds === segment.initialEpoch + segment.recordCount * segment.intervalLength) index--;
    if (index < 0 || index >= segment.recordCount) throw new RangeError("Missing Type 2 record for epoch");
    return evaluateType2Record(segment.data, segment.recordSize, segment.coefficientCount, index, tdbSeconds);
  }

  evaluateTargetRelativeToSsb(target: number, tdbSeconds: number, stack: readonly number[] = []): StateKm {
    assertFinite(tdbSeconds, "TDB seconds");
    if (target === 0) return { posKm: [0, 0, 0], velKmPerSec: [0, 0, 0] };
    if (stack.includes(target)) throw new RangeError(`SPK center cycle for target ${target}`);
    const segment = this.findType2Segment(target, tdbSeconds);
    const relative = this.evaluateSegment(segment, tdbSeconds);
    if (segment.center === 0) return relative;
    const parent = this.evaluateTargetRelativeToSsb(segment.center, tdbSeconds, [...stack, target]);
    return addState(relative, parent);
  }

  evaluateBodyRelative(bodyId: string, centerId: string, tdbSeconds: number): StateKm {
    const target = naifIdForBody(bodyId);
    const center = naifIdForBody(centerId);
    return subtractState(this.evaluateTargetRelativeToSsb(target, tdbSeconds), this.evaluateTargetRelativeToSsb(center, tdbSeconds));
  }

  hasTarget(bodyId: string, tdbSeconds: number): boolean {
    try {
      this.evaluateTargetRelativeToSsb(naifIdForBody(bodyId), tdbSeconds);
      return true;
    } catch {
      return false;
    }
  }

  /** Copy only records required by this window, including every reference-centre chain. */
  windowSegments(bodyIds: readonly string[], start: number, end: number): Type2Segment[] {
    assertFinite(start, "Window start");
    assertFinite(end, "Window end");
    if (start > end) throw new RangeError("Window start must not exceed end");
    const targets = new Set(bodyIds.map(naifIdForBody));
    const selected = new Set<Type2Segment>();
    for (const target of targets) {
      if (target === 0) continue;
      const segments = this.segments.filter((segment) => segment.target === target && segment.endTdbSeconds >= start && segment.startTdbSeconds <= end);
      let coveredUntil = start;
      for (const segment of [...segments].sort((a, b) => a.startTdbSeconds - b.startTdbSeconds)) {
        if (segment.startTdbSeconds > coveredUntil || segment.dataType !== 2 || segment.frame !== 1) {
          throw new RangeError(`Unsupported or incomplete coverage for target ${target}`);
        }
        coveredUntil = Math.max(coveredUntil, segment.endTdbSeconds);
        selected.add(segment as Type2Segment);
        targets.add(segment.center);
      }
      if (segments.length === 0 || coveredUntil < end) throw new RangeError(`Incomplete window coverage for target ${target}`);
    }
    return this.type2Segments.filter((segment) => selected.has(segment)).map((segment) => {
      const first = Math.min(segment.recordCount - 1, Math.max(0, Math.floor((Math.max(start, segment.startTdbSeconds) - segment.initialEpoch) / segment.intervalLength)));
      const last = Math.min(segment.recordCount - 1, Math.floor((Math.min(end, segment.endTdbSeconds) - segment.initialEpoch) / segment.intervalLength));
      const count = last - first + 1;
      const data = new Float64Array(count * segment.recordSize + 4);
      data.set(segment.data.subarray(first * segment.recordSize, (last + 1) * segment.recordSize));
      const initialEpoch = segment.initialEpoch + first * segment.intervalLength;
      data.set([initialEpoch, segment.intervalLength, segment.recordSize, count], data.length - 4);
      return { ...segment, startTdbSeconds: Math.max(start, segment.startTdbSeconds),
        endTdbSeconds: Math.min(end, segment.endTdbSeconds), initialEpoch, recordCount: count, data };
    });
  }
}

function subtractState(a: StateKm, b: StateKm): StateKm {
  return {
    posKm: [a.posKm[0] - b.posKm[0], a.posKm[1] - b.posKm[1], a.posKm[2] - b.posKm[2]],
    velKmPerSec: [a.velKmPerSec[0] - b.velKmPerSec[0], a.velKmPerSec[1] - b.velKmPerSec[1], a.velKmPerSec[2] - b.velKmPerSec[2]],
  };
}

function addState(a: StateKm, b: StateKm): StateKm {
  return {
    posKm: [a.posKm[0] + b.posKm[0], a.posKm[1] + b.posKm[1], a.posKm[2] + b.posKm[2]],
    velKmPerSec: [a.velKmPerSec[0] + b.velKmPerSec[0], a.velKmPerSec[1] + b.velKmPerSec[1], a.velKmPerSec[2] + b.velKmPerSec[2]],
  };
}
