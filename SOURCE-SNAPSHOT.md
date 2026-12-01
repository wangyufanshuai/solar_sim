# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `78c0e591` (`78c0e591a9fd728bbb0abcd8c5bd6c85878bac36`) on the local development
trunk, after the F10 release merge and the art items 10-a to 11-b.
Published parent: `591d0040bd0d87b23f751c86dc6eea174f4d09ab` (F10 engineering mission source snapshot).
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
