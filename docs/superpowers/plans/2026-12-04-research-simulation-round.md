# Radiometric Observables and High-Fidelity NRHO Implementation Plan

> For agentic workers: use this plan task by task. Each task ends with an independent verification and a local commit.

**Goal:** Add a reusable two-way radiometric observable model and validate the existing Earth–Moon NRHO seed against a direct DE440 Earth–Moon–Sun propagation.

**Architecture:** The radiometric module solves the two retarded light-time legs in an inertial frame and derives range rate from a documented centered difference. The NRHO validator converts the circular restricted three-body seed into an Earth-centered ICRF state, propagates it with the existing DOP853 spacecraft engine and DE440 differential third-body forces, and compares the result with an independent SciPy DOP853 implementation.

**Tech Stack:** TypeScript, Vitest, existing DOP853 spacecraft integrator, DE440s, Python SciPy DOP853.

**Spec:** User request to continue the simulation and research mainline independently of Claude.

## Global Constraints

- Work only in the Codex-owned app/lib/flight, app/lib/astro, scripts, and docs/handoff areas.
- Do not download data, modify Claude-owned components, push, deploy, or touch existing unrelated uncommitted files.
- Preserve existing Cassini, F6, F7, F8, F10, Kerr, and A7 behavior.
- Each milestone gets one local commit.
- Every numerical claim includes units, time scale, frame, data revision, and an independent reference or a clearly labelled model limitation.

## Review Focus

- A two-way observation must use the target state at the turnaround event and the observer state at the reception event.
- Range-rate must have a declared sign convention and must not silently include Shapiro delay.
- A light-time iteration must report residuals and fail on non-finite or non-convergent states.
- The high-fidelity NRHO propagation must compare the same Earth-centered ICRF state and epoch in both implementations.
- CR3BP Jacobi conservation must not be presented as an invariant of the DE440 propagation.

---

### Task 1: Reusable two-way radiometric observables

**Files:**

- Create app/lib/flight/radiometricObservables.ts
- Create app/lib/flight/radiometricObservables.test.ts
- Create docs/handoff/radiometric-observables.md

**Interfaces:**

- RadiometricState contains positionM and velocityMPerSec.
- RadiometricStateProvider exposes stateAt(bodyId: string, tdbSeconds: number): RadiometricState.
- solveTwoWayRangeObservation(provider, observerId, targetId, receptionTdbSeconds, options) returns both leg epochs, geometric light times, two-way light time, range in metres, range rate in metres per second, iteration counts, and geometric residuals.
- Range is c multiplied by (t3 minus t1) divided by 2. Positive range rate means the measured two-way range is increasing with reception TDB time.
- The model is geometric only. It excludes Shapiro delay, plasma, station coordinates, Earth rotation, and relativistic Doppler.

**Steps:**

- [x] Write failing tests for a static target, a target with constant radial velocity, an exact turnaround epoch, non-convergence, and invalid states.
- [x] Implement the two fixed-point retarded-leg solves with configurable time tolerance and iteration cap.
- [x] Derive range rate with a centered difference using the same solver and a documented half-step.
- [ ] Run vitest run app/lib/flight/radiometricObservables.test.ts.
- [ ] Run the affected flight tests and TypeScript check.
- [ ] Commit feat(flight): add two-way radiometric observables.

---

### Task 2: Direct DE440 NRHO propagation

**Files:**

- Create scripts/validate-nrho-high-fidelity.mts
- Create scripts/validate-nrho-high-fidelity.py
- Create docs/handoff/f7-nrho-high-fidelity-report.json
- Create docs/handoff/f7-nrho-high-fidelity.md
- Modify docs/handoff/codex-next.md

**Interfaces:**

- The TypeScript script reads SOLAR_SIM_EPHEMERIS_DIR or the existing default D:/SolarSimData/ephemeris/de440s.bsp.
- It uses correctNrho92, the J2000 DE440 Earth–Moon barycentre state, integrateSpacecraftTrajectory, and thirdBodyForceFromEphemeris.
- The direct model is Earth-centred ICRF with Earth point mass, Moon and Sun differential point-mass forces, no thrust, no atmosphere, no SRP, and no Earth J2. These omissions are explicit in the report.
- The Python script independently integrates the same Earth-centred equations with SciPy DOP853 and compares position and velocity at the TypeScript output epochs.
- The report includes the CR3BP seed period, the direct-propagation endpoint difference from the seed, maximum independent implementation difference, minimum Earth and Moon altitude, accepted and rejected steps, and kernel SHA-256.

**Steps:**

- [x] Add the independent Python propagation and make it consume a compact JSON request from stdin.
- [x] Add the TypeScript conversion from the rotating CR3BP seed to Earth-centred ICRF, the DE440 force model, and compact sampled output.
- [x] Run the validator and reject the report if the TypeScript/Python position difference exceeds 1 mm or velocity difference exceeds 1 micrometre per second.
- [x] Record the direct-model deviation from the circular CR3BP seed without treating it as an error against a real mission.
- [ ] Run the CR3BP tests, spacecraft dynamics tests, validator, and TypeScript check.
- [ ] Commit feat(F7): validate NRHO against DE440 three-body propagation.

---

### Task 3: Radiometric diagnostic on an existing mission archive

**Files:**

- Create scripts/validate-mars2020-radiometric.mts
- Create docs/handoff/mars2020-radiometric.md
- Create docs/handoff/mars2020-radiometric-report.json
- Modify docs/handoff/codex-next.md

**Interfaces:**

- Use the existing Mars 2020 cruise archive and DE440 Earth state without downloading or changing the archive.
- Interpolate the spacecraft archive only within its source coverage and report the interpolation model and sample spacing.
- Produce geocentric two-way geometric range, range rate, one-way leg epochs, and light-time residuals at fixed TDB sample epochs.
- Cross-check the same epochs with the existing CSPICE/PDS Mars 2020 SPK when available. If the PDS kernel does not cover a selected epoch, mark that row unavailable rather than extrapolating.
- Report the result as a geometric observability diagnostic, not as a reconstruction of DSN telemetry.

**Steps:**

- [x] Add a deterministic provider backed by the existing archive and DE440 evaluator.
- [x] Generate the sample table and compare the geometric light-time solution with the PDS state source.
- [x] Add tests for interpolation bounds, epoch ordering, and the range-rate sign convention.
- [x] Run the Mars 2020 navigation checks, the new diagnostic, and the affected flight tests.
- [ ] Commit feat(F8): add Mars 2020 radiometric diagnostic.

## Verification commands

- node node_modules/vitest/vitest.mjs run --maxWorkers=2 app/lib/flight/radiometricObservables.test.ts app/lib/flight/cr3bp.test.ts app/lib/flight/spacecraftDynamics.test.ts app/lib/flight/mars2020Navigation.test.ts
- node --import tsx scripts/validate-nrho-high-fidelity.mts
- node --import tsx scripts/validate-mars2020-radiometric.mts
- node node_modules/typescript/bin/tsc --noEmit --pretty false
- git -c core.whitespace=cr-at-eol diff --check
