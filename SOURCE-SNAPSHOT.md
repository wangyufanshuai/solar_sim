# Orbit Atlas F10 engineering mission source snapshot

Source commit: `77faac91354ca8f8b00050056b4526d384c35e33` on the Codex development branch.
Published parent: `bf0b73ccd83342127a1b735838195fc463816088`.

The snapshot preserves the source commit's web application, workers, verification scripts,
handoff reports and compact fixtures. The deployment stages the required runtime assets
from the source tree and the approved external data directory.

- Public textures, Atlas Lite and vendor payloads are staged separately.
- The three public Gaia catalogue payloads above 25 MiB and generated content pack files
  are staged separately. Content pack manifests and small mission assets remain in source.
- Acquisition caches, raw downloads, desktop runtime distributions and old release
  archives are stored outside the source snapshot.

See [the release handoff](docs/handoff/f10-production-release.md) for asset digests
and the (standalone-full) delivery profile.
