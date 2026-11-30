import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeMissionOrientation,
  loadMissionOrientation,
  missionOrientationManifest,
  type MissionBodyFixedAxes,
  type MissionOrientation,
  type MissionOrientationBody,
} from "./missionOrientation";

const HIGH_START = -43_135.816087188054;
const LAST_OBSERVED = 826_891_269.1855679;
const HIGH_END = 834_494_469.184639;
const LAST_EPOCH = 978_264_000;

function expectAxes(actual: MissionBodyFixedAxes, expected: readonly (readonly number[])[]): void {
  for (const [column, axis] of [actual.x, actual.y, actual.z].entries()) {
    for (const [row, value] of axis.entries()) {
      expect(Math.abs(value - expected[column]![row]!)).toBeLessThan(2e-12);
    }
  }
}

// Columns of the local CSPICE N0067 pxform(frame, "J2000", t) matrices.
const samples: readonly { label: string; body: MissionOrientationBody; t: number; axes: readonly number[][] }[] = [
  { label: "historical Earth at J2000 day -1", body: "earth", t: -86_400, axes: [
    [0.16002468132723283, -0.9871130132042171, -0.000023000188862476456],
    [0.9871130131446951, 0.16002468063051506, 0.0000294873319157396],
    [-0.0000254267311815416, -0.000027422486623907005, 0.9999999993007442],
  ] },
  { label: "Earth first high-precision record centre", body: "earth", t: 59.71212195925909, axes: [
    [0.18126444414612053, -0.9834343906862053, -0.00002245106469794811],
    [0.9834343906198867, 0.18126444345469211, 0.000029751520547072197],
    [-0.000025189088733765065, -0.00002747204196440478, 0.9999999993053984],
  ] },
  { label: "Earth last high-precision epoch", body: "earth", t: HIGH_END, axes: [
    [-0.17369761163647293, -0.984798918709275, 0.0004789789425043711],
    [0.9847956433649772, -0.1736982693621845, -0.002540084632991102],
    [0.00258467041337362, 0.00003048974173675001, 0.9999966592690348],
  ] },
  { label: "Earth just inside the long-term prediction", body: "earth", t: HIGH_END + 0.001, axes: [
    [-0.17369143157132472, -0.9848000088838987, 0.00047864493818167153],
    [0.9847967346707954, -0.1736920884410137, -0.002539644608641402],
    [0.002584178872086498, 0.00003025346443069621, 0.9999966605465664],
  ] },
  { label: "Moon just before a record seam", body: "moon", t: 721_569_599.999, axes: [
    [0.18494399187522734, -0.9106338958340583, -0.36951539565671854],
    [0.9825778705025665, 0.16432486571290808, 0.0868220415970306],
    [-0.018342526213628266, -0.3791348655380037, 0.9251596108053908],
  ] },
  { label: "Moon just after a record seam", body: "moon", t: 721_569_600.001, axes: [
    [0.18494399710610693, -0.9106338949592215, -0.3695153951945898],
    [0.9825778695179749, 0.1643248705603963, 0.08682204356513704],
    [-0.018342526214615313, -0.37913486553824954, 0.9251596108052705],
  ] },
  { label: "Moon DE421 record centre", body: "moon", t: 721_915_200, axes: [
    [0.8937630817569873, -0.4209775953236465, -0.154807680441808],
    [0.4481611157656043, 0.8239649815727368, 0.34674677137295484],
    [-0.018416514436272298, -0.3792882457674634, 0.925095270022855],
  ] },
  { label: "Moon at the 2031 endpoint", body: "moon", t: LAST_EPOCH, axes: [
    [-0.9908554648802266, -0.13091459203547287, -0.032662169388694005],
    [0.13280027928516192, -0.9034126988193137, -0.4076880933186385],
    [0.023864901817795728, -0.4082975204482506, 0.9125369040521251],
  ] },
];

describe("F10-b mission orientation asset", () => {
  let bytes: Buffer;
  let orientation: MissionOrientation;

  beforeAll(() => {
    bytes = readFileSync(new URL("../../../public/data/flight/mission-orientation.bin", import.meta.url));
    orientation = decodeMissionOrientation(bytes);
  });

  it.each(samples)("matches the CSPICE axes for $label", ({ body, t, axes }) => {
    expectAxes(orientation.bodyFixedAxesAt(body, t), axes);
  });

  it("expresses body-fixed axes in the requested ECLIPJ2000 frame", () => {
    expectAxes(orientation.bodyFixedAxesAt("earth", 721_879_253, "ECLIPJ2000"), [
      [-0.08253413164977583, -0.9142688323069948, 0.39661142114772946],
      [0.9965858118571141, -0.07659475880770363, 0.03082146213738378],
      [0.0021992539448507744, 0.39780113774999926, 0.9174690284074402],
    ]);
    expectAxes(orientation.bodyFixedAxesAt("moon", 721_879_253, "ECLIPJ2000"), [
      [0.8468567058957619, -0.5311732705170789, 0.026242644065891718],
      [0.5315019707641075, 0.8470267477602778, -0.007165448521653517],
      [-0.018422126729794364, 0.020016125170395582, 0.9996299215109132],
    ]);
  });

  it("selects the historical, high-precision and long-term products at their seams", () => {
    const source = (t: number) => orientation.sourceAt("earth", t);
    expect(source(HIGH_START - 0.001)).toMatchObject({
      fileName: "SPICEEarthCurrentKernel.bpc", quality: "observed", frame: "ITRF93",
    });
    expect(source(HIGH_START)).toMatchObject({ fileName: "earth_latest_high_prec.bpc", quality: "observed" });
    expect(source(LAST_OBSERVED).quality).toBe("observed");
    expect(source(LAST_OBSERVED + 0.001).quality).toBe("predicted");
    expect(source(HIGH_END)).toMatchObject({ fileName: "earth_latest_high_prec.bpc", quality: "predicted" });
    expect(source(HIGH_END + 0.001)).toMatchObject({ fileName: "SPICEEarthPredictedKernel.bpc", quality: "predicted" });
    expect(orientation.sourceAt("moon", 0)).toMatchObject({ frame: "MOON_PA_DE421", quality: "ephemeris" });
  });

  it("rejects epochs outside the requested windows and inside their gap", () => {
    for (const body of ["earth", "moon"] as const) {
      for (const t of [-86_400.001, 864_000.001, 599_572_799.999, LAST_EPOCH + 0.001, NaN]) {
        expect(() => orientation.bodyFixedAxesAt(body, t)).toThrow(RangeError);
      }
      expect(Number.isFinite(orientation.bodyFixedAxesAt(body, 864_000).z[2])).toBe(true);
      expect(Number.isFinite(orientation.bodyFixedAxesAt(body, 599_572_800).z[2])).toBe(true);
    }
  });

  it("rejects an incomplete or malformed binary", () => {
    expect(() => decodeMissionOrientation(bytes.subarray(0, 16))).toThrow(RangeError);
    const incorrectMagic = Uint8Array.from(bytes);
    incorrectMagic[0] = 0;
    expect(() => decodeMissionOrientation(incorrectMagic)).toThrow(RangeError);
  });

  it("loads the requested asset and verifies SHA-256 before decoding", async () => {
    const signal = new AbortController().signal;
    const loaded = await loadMissionOrientation(undefined, {
      signal,
      fetcher: async (url, init) => {
        expect(String(url)).toBe(missionOrientationManifest.url);
        expect(init?.signal).toBe(signal);
        return new Response(Uint8Array.from(bytes));
      },
    });
    expect(loaded.bodyFixedAxesAt("moon", 0)).toEqual(orientation.bodyFixedAxesAt("moon", 0));

    const corrupt = Uint8Array.from(bytes);
    corrupt[corrupt.length - 1] ^= 1;
    await expect(loadMissionOrientation(undefined, {
      fetcher: async () => new Response(corrupt),
    })).rejects.toThrow("SHA-256");
    await expect(loadMissionOrientation(undefined, {
      fetcher: async () => new Response(Uint8Array.of(1)),
    })).rejects.toThrow("size");
  });
});
