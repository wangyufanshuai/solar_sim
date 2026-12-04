# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `9f69d64c` (`9f69d64c4e8cc7981b3997af0233a7a00d1a6f67`) on the local branch
`claude/f9-voyager`: F9-d deep-space playback with exact stops at fixture events, the B-plane
view for each deep-space flyby, and the A5 phone UI share reduction on the main Atlas page.
It also carries the C21 F9/F10 integrated-acceptance merge.
Published parent: `1a224944a5e122af76dc84c944dc3cf81d9771c0` (F9 deep-space and F10-v3 snapshot on `main`).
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
