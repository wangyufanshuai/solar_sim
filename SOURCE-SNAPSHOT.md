# Orbit Atlas source snapshot (GitHub `main`)

Source commit: `f1de434e` (`f1de434e56ef387aa3884b976e8cec10df4b78ad`) on the local branch `claude/f9-voyager`: the selected Moon on
the home page is lit with the LROC Hapke photometry (per-pixel error vs the model 0.05-0.16 %),
Galilean globes sit at their ephemeris positions, a local asset 404 survey, and the LOLA normal
map rebuilt without its resampling grid.
Published parent: `b68fc9c0` (v49 roughness maps removed from the Moon, Mars and Saturn close-ups).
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
