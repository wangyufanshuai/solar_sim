# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `47ad64b6` (`47ad64b6091dfdd2e282a8abc3679ca3d714871b`) on the local branch `claude/f9-voyager`: Codex's
F7 free-return targeting/closure delivery merged; the F7-d DE440 free return replayed on
`/flight/earth-moon?mission=free-return&model=de440` (event times within 0.12 ms of the closure
report); a design draft for drawing the Galilean moons at their ephemeris positions (7-c);
and the Moon's blocky close-up texture fixed (KTX2 transcoder falls back to `public/basis/`).
Published parent: `0b32cf4a` (Codex 12-04 delivery and eclipse rechecks snapshot on `main`).
The June 2026 `main` is kept unchanged as `archive/main-2026-06`.

The local development history is not published: it carries data files above GitHub's
100 MB limit. This branch is a chain of source-only snapshots instead, each one commit.

The snapshot preserves the source commit's web application, workers, verification scripts,
handoff reports and compact fixtures. The same exclusions as the F10 snapshot apply:

- Public textures (including the new `public/textures/moon-lro/` LRO maps), Atlas Lite and
  vendor payloads are staged separately.
- The three public Gaia catalogue payloads above 25 MiB and generated content pack files
  are staged separately. Content pack manifests and small mission assets remain in source.
- Acquisition caches, raw downloads, desktop runtime distributions and old release
  archives are stored outside the source snapshot.

See [the release handoff](docs/handoff/f10-production-release.md) for asset digests
and the (standalone-full) delivery profile.
