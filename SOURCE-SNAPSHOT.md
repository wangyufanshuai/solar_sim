# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `d7b40b95` (`d7b40b959afff66be472b90ef14d51d32c7c20b2`) on the local branch `claude/f9-voyager`: the Moon,
Mars and Saturn close-ups no longer use the v49 roughness maps (they are contrast-stretched
albedo and produced a mirror glint at the sub-viewer point); Earth keeps its ocean/land map.
Published parent: `69795d31` (F7-d DE440 free return on the page, Moon KTX2 transcoder fix).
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
