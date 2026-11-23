# Solar Sim to MechSpace Link

This document records the Solar Sim side of the MechSpace integration described in `SOLAR_SIM_LINK_PLAN_2026-11-20.md`.

## L0 baseline

The Solar Sim checkout was a shallow clone at the start of this work. `git fetch --unshallow` completed successfully on 2026-11-20. The checkout is now a full clone.

The existing user changes remain in the working tree.

- `README.md` remains modified.
- `public/textures/planets/moon.jpg` remains deleted.
- `public/textures/planets/moon_2k.jpg` remains deleted.

Baseline commands were run after dependency installation.

| Command | Result |
| --- | --- |
| `npm ci` | Passed. 549 packages installed. npm reported existing deprecation and blocked install-script warnings. |
| `npm run test:mission` | Passed. 3 test files and 32 tests passed. |
| `npm run build` | Passed. Next.js compiled, type checking completed, and 7 static pages were generated. Existing React hook lint warnings remain. |

## L1 handoff contract

`app/lib/missionHandoff.ts` implements `mission-handoff` version 1.

- `createMissionHandoffV1` constructs and validates a frame.
- `parseMissionHandoff` and `parseMissionHandoffJson` reject missing fields, invalid UTC epochs, non-finite values, zero solar direction, invalid orbit values, and unsupported versions.
- `encodeMissionHandoff` and `decodeMissionHandoff` use UTF-8 base64url without padding.
- `missionHandoffToMechSpaceLink` generates a `?handoff=<base64url>` link.
- `downloadMissionHandoff` downloads the validated frame as JSON.

The frame records the Solar Sim source commit, solver, source model, mission identity, UTC epoch, mission time in seconds, target orbit in meters and radians, solar direction, eclipse model, and optional relative state in meters and meters per second.

The Mission Workbench exposes `Handoff JSON` and `Open MechSpace` beside the selected plan. The frame source commit defaults to the current Git `HEAD` at Next.js build time and can be overridden with `NEXT_PUBLIC_GIT_COMMIT`. The default local target is `http://localhost:4187/`. Set `NEXT_PUBLIC_MECHSPACE_URL` when a different MechSpace base URL is needed.

The existing interplanetary Mission Workbench does not yet produce a planetocentric rendezvous state. Its handoff export therefore marks the frame as `ephemeris`, uses the plan parking-orbit altitude as a prescribed circular target orbit, derives the solar direction from the first leg departure vector, and omits `relative` unless a caller supplies one through `missionPlanToHandoff`. These defaults are explicit in the exported frame and leave the L2 and L3 handoff state for later integration.

## L2 deep links

`app/lib/missionDeepLink.ts` parses the supported query parameters `mission`, `t`, and `focus`.

- `mission` selects a launch mission profile.
- `t` gives the selected mission's elapsed time in seconds. Omit it for T+0.
- `focus` selects a solar-system body or the `earth-moon` view.
- Unknown parameters stay in the browser URL and produce a visible warning.
- Invalid mission, time, or focus values produce a visible warning without redirecting.

The root page opens the launch panel and pauses the background solar-system playback when a valid mission profile is present. The task preview has its own clock with a fixed teaching epoch of `2000-01-01T12:00:00.000Z`. Its UTC is that epoch plus T+. The preview leaves the global simulation epoch and the live launch telemetry clock independent.

### U17 task clock and MechSpace handoff

The preview's `<time>` exposes `data-mission-profile-id`, `data-mission-time-s`, `data-mission-utc`, `data-mission-focus`, and `data-source-commit`. For `/?mission=leo_validation&t=600&focus=earth`, **在 MechSpace 中查看机构** opens a v1 handoff for SADA with those same identity and time values. Build with `NEXT_PUBLIC_MECHSPACE_URL=http://127.0.0.1:4188/` for the local dual-preview test. Links exceeding 2,048 characters use a JSON download.

The LEO preview uses the launch profile's parking altitude and inclination, with a prescribed circular orbit advanced to the selected time. The Sun direction and eclipse flag are illustrative. Rendezvous states and physical eclipse computation are planned separately.

Browser verification on 2026-11-20 covered the following URLs.

| Scenario | Result | Screenshot |
| --- | --- | --- |
| `mission=artemis_ii&t=4500&focus=moon` | Loaded Artemis II, T+4500 s, and locked the Moon | `output/playwright/l2-artemis-moon.png` |
| `mission=mars_cargo&t=6200&focus=mars` | Loaded Mars Cargo, T+6200 s, and locked Mars | `output/playwright/l2-mars-cargo.png` |
| `mission=gateway_logistics&t=5200&focus=earth-moon` | Loaded Gateway Logistics, T+5200 s, and opened the Earth–Moon view | `output/playwright/l2-gateway-earth-moon.png` |
| `mission=unknown&t=-1&focus=not-a-body&debug=true` | Preserved the full query string and displayed warnings for all invalid or unknown values | `output/playwright/l2-invalid-params.png` |

## Verification

The L1 tests in `app/lib/__tests__/missionHandoff.test.ts` cover JSON and base64url round trips, SI-valued fields, invalid field rejection, unsupported versions, and MechSpace link generation.

The L2 tests in `app/lib/__tests__/missionDeepLink.test.ts` cover valid values, ignored parameters, invalid values, UTC and payload agreement at T+0 and T+600, and the oversized-link fallback.
