# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `7f02dd0c` (`7f02dd0c31ae1f69fea63194aeb706f26997ad03`) on the local branch
`claude/f9-voyager`: F10-v3 third-body occlusion (trajectory behind a drawn disc is faint and
dashed in the workbench 3D view) and two phone items (44 px name-label tap area below 640 px,
390 px Orion journey panel check).
Published parent: `aa0d804d5b1f2405c2eaf301e6c1799ecc8056a7` (art item 7 and A5 opening shot snapshot on `main`).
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
