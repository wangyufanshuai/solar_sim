# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `3dd942fe` (`3dd942fe0c62f533718bceb44a6a943a138c40dc`) on the local branch `claude/f9-voyager`: Codex's
12-04 delivery merged (time scales, start epoch `?epoch=`, lunar phase fix, frozen Galilean
shadow ephemeris, F7 / F8 / S7 / S8 / X5 / X6 reports), Jupiter's moon shadows driven by
that ephemeris (art item 7-c), the Saturn ring shadow checked at 2024-12-15 (7-a), the lunar
eclipse page rechecked against DE440 (7-b), and the F7-d free-return DE440 note.
Published parent: `71f3a474` (F10-v3 occlusion and phone items snapshot on `main`).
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
