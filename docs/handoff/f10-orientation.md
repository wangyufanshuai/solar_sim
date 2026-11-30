# F10-b Earth and Moon body-fixed orientation

This supplies the Earth and Moon rotation inputs for F10-b's 8×8 gravity fields. The synchronous context returns the body-fixed +X, +Y, and +Z unit axes for a TDB epoch. The axes are the columns of the body-to-inertial rotation.

## Integration

~~~ts
import { loadMissionOrientation } from "./missionOrientation";

const orientation = await loadMissionOrientation();
const bodyFixedAxesAt = (t: number) => orientation.bodyFixedAxesAt("earth", t);
const poleAt = (t: number) => bodyFixedAxesAt(t).z;
~~~

Call the loader when the force model is selected. It fetches one asset, checks its byte length and SHA-256 with Web Crypto, and compiles the lookup. It accepts an alternate URL and optional `signal`, `fetcher`, and `subtle` options. The same context can be created synchronously with `decodeMissionOrientation(bytes)` for trusted local inputs in Node or for bytes already loaded into a Worker. The decoder retains a view of those bytes for the life of the context.

Use `"moon"` for GL0660B. ICRF is the default output and follows the CSPICE `J2000` convention used by the mission code. For an ecliptic integrator, pass `"ECLIPJ2000"` as the third argument. `orientation.sourceAt(body, t)` provides the selected kernel and its epoch-specific `quality` (`"observed"`, `"predicted"`, or `"ephemeris"`). A query outside the included windows throws `RangeError`.

## Coverage and sources

The two inclusive windows are TDB days −1 through +10 relative to J2000, and TDB midnight on 2019-01-01 through TDB midnight on 2031-01-01. Their bounds in TDB seconds since J2000 are `[-86400, 864000]` and `[599572800, 978264000]`. The [asset manifest](../../app/lib/astro/missionOrientationManifest.json) records source names, original kernel coverage, selected windows, frame IDs, byte sizes, and SHA-256 hashes.

| Source under GMAT R2026a `data/planetary_coeff` | Fixed frame | Retained records and selection |
| --- | --- | --- |
| `SPICEEarthCurrentKernel.bpc` | ITRF93 | 1 record covering the beginning of the first window before TDB −43135.816087188054 s |
| `earth_latest_high_prec.bpc` | ITRF93 | 2,731 records. The last observed epoch in the PCK comments is 2026-03-16 00:00 UTC (TDB 826891269.1855679 s). Its short-term prediction continues through TDB 834494469.184639 s (2026-06-12 00:00 UTC) |
| `SPICEEarthPredictedKernel.bpc` | ITRF93 | 1,664 records. The long-term prediction is used after the high-precision kernel ends |
| `SPICELunaCurrentKernel.bpc` and `SPICELunaFrameKernel.tf` | MOON_PA_DE421 | 552 records from the DE421 principal-axis solution. The original coverage ends at 2051-01-01 00:00 TDB |

The high-precision Earth kernel wins at both shared source endpoints. Its observations take precedence over predictions wherever they overlap. At the early historical seam, both Earth kernels at the same epoch differ by `5.30e-12 rad`. At the long-term prediction seam they differ by `6.23e-6 rad` (about 39.7 m at the EGM2008 reference radius). The lookup preserves that source change. The prediction's physical orientation accuracy depends on the predicted Earth orientation parameters.

## Binary layout and verification

The 2,427,776-byte binary starts with `F10ORIEN`, a uint32 format number, and a uint32 segment count. Each 48-byte directory entry stores four uint32 fields (manifest kernel index, Chebyshev coefficient count per angle, row count, and first original row index) and four float64 values (inclusive clipped start and stop, original directory origin, and interval). The payload stores full Type 2 rows in directory order. Each row has its original centre and half-span followed by three Chebyshev blocks. All values are little-endian. Trimming retains complete source rows at the window boundaries.

The lookup evaluates the three Euler angles with Clenshaw recurrence. It applies the active body-to-base rotation `Rz(a1) Rx(a2) Rz(a3)` directly to the stored angles in radians. The Earth PCK uses base frame 17 (ECLIPJ2000) and the Moon PCK uses base frame 1 (J2000). The existing inertial frame transform supplies the fixed conversion when requested.

The generator compared the trimmed coefficients to CSPICE N0067 `pxform` at all included record centres and at seams, with probes at the seam, adjacent representable times, and ±1 ms. The TypeScript decoder was also checked against those references in both output frames. Maximum rotation differences for the TypeScript comparison were:

| Body | Centre epochs | Seam probe epochs | Max at centres (rad) | Max at seams (rad) |
| --- | ---: | ---: | ---: | ---: |
| Earth | 4,395 | 21,982 | 2.80e-16 | 4.63e-16 |
| Moon | 549 | 2,762 | 6.49e-13 | 6.49e-13 |

From the contract worktree, run the byte-for-byte asset check and the fixed CSPICE reference tests with the installed tools.

~~~powershell
python -B scripts/generate-f10-orientation.py --check
node node_modules/vitest/vitest.mjs run app/lib/astro/missionOrientation.test.ts --maxWorkers 1 --no-cache --configLoader runner
~~~
