# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `1b3ea299` (`1b3ea299e6367485ec46ac8a35e8a4383c387c2c`) on the local branch
`claude/f9-voyager`: F9 JWST L2, Voyager 1/2 and New Horizons on /flight/deep-space, and the
F10-v3 third-body tracks in the workbench 3D view.
Published parent: `5ab48262781720604b0c8038da8b21edaa1fe734` (art items 10-a to 11-b snapshot on `main`).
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
