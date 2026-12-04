# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `bdd9a2cd` (`bdd9a2cd29153ea97fdb3664ce45f99cd39ec78e`) on the local branch
`claude/f9-voyager`: art item 7 (Saturn's geometric umbra and penumbra on its rings, the
Danjon-enlarged umbra on the Moon lit by light refracted through Earth's air) and the A5
homepage opening shot (placed on the first frame, short dolly once frames are stable).
Published parent: `a1f9212886c3e3f8009c441d5d3376032de3cc6e` (F9-d playback and B-plane snapshot on `main`).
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
