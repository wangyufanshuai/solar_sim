"""美 3 sky measurements from scripts/a9-sky-check.mts output.

Usage: python -I scripts/a9-sky-measure.py output/playwright/a9-sky/<label> [<before-label-dir>]

Star position error: in each 41×41 crop (centred on the projected catalogue position) take the
luminance (Rec. 709 on the 8-bit values), subtract the crop median, find the brightest pixel and
take the intensity-weighted centroid of the pixels within 3 px of it, re-centring the disc on that
centroid five times (pixel centres at i + 0.5); the error is the distance
from that centroid to the projected position (px). A crop whose peak is < 12/255 above the
median counts as "not found".

Orion: Betelgeuse must be up-and-left (east is left with north up) of Rigel in orion.png,
using projected positions refined by the same centroid on the full frame.

Noise: luminance high-pass (image − Gaussian blur, σ = 3 px) standard deviation over the
darkest half of the pixels (by blurred luminance) of overview.png and orion.png.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


def lum(img):
    a = np.asarray(img.convert("RGB"), dtype=float)
    return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]


def centroid(l, cx, cy, radius=20):
    h, w = l.shape
    x0, y0 = max(0, int(round(cx)) - radius), max(0, int(round(cy)) - radius)
    crop = l[y0:min(h, int(round(cy)) + radius + 1), x0:min(w, int(round(cx)) + radius + 1)]
    base = np.median(crop)
    c = np.clip(crop - base, 0, None)
    j, i = np.unravel_index(np.argmax(c), c.shape)
    if c[j, i] < 12:
        return None
    yy, xx = np.mgrid[0:c.shape[0], 0:c.shape[1]]
    # re-centre the 3 px disc on its own centroid: a saturated star is a flat 255 plateau and
    # argmax returns its first (top-left) pixel, which would bias a single-pass centroid
    fx, fy = float(i), float(j)
    for _ in range(5):
        m = ((yy - fy) ** 2 + (xx - fx) ** 2 <= 9) * c
        fx, fy = (m * xx).sum() / m.sum(), (m * yy).sum() / m.sum()
    # +0.5: pixel index i covers [i, i + 1) in the CSS-px coordinates the projection uses
    return x0 + fx + 0.5, y0 + fy + 0.5


def noise(path):
    img = Image.open(path).convert("RGB")
    l = lum(img)
    blur = lum(img.filter(ImageFilter.GaussianBlur(3)))
    hp = l - blur
    dark = blur <= np.median(blur)
    return float(hp[dark].std()), float(blur[dark].mean())


def run(d):
    d = Path(d)
    meta = json.loads((d / "sky-check.json").read_text())
    out = {"label": meta["label"], "tiers": meta["tiers"], "stars": []}
    for s in meta["stars"]:
        row = {"name": s["name"]}
        for layer in ("sky", "layer"):
            f = d / f"{layer}-{s['name']}.png"
            if not f.exists():
                continue
            c = centroid(lum(Image.open(f)), s["x"], s["y"])
            row[layer] = None if c is None else round(float(np.hypot(c[0] - s["x"], c[1] - s["y"])), 3)
        out["stars"].append(row)
    for layer in ("sky", "layer"):
        errs = [r[layer] for r in out["stars"] if r.get(layer) is not None]
        out[f"{layer}_found"] = len(errs)
        out[f"{layer}_max_px"] = max(errs) if errs else None
        out[f"{layer}_median_px"] = float(np.median(errs)) if errs else None
    if meta.get("orion"):
        l = lum(Image.open(d / "orion-sky-only.png")) if (d / "orion-sky-only.png").exists() else lum(Image.open(d / "orion.png"))
        b, r = meta["orion"]
        cb, cr = centroid(l, b["x"], b["y"]), centroid(l, r["x"], r["y"])
        out["orion"] = {
            "betelgeuse": cb, "rigel": cr,
            "pass": bool(cb and cr and cb[0] < cr[0] and cb[1] < cr[1]),
        }
    out["noise"] = {name: noise(d / f"{name}.png") for name in ("overview", "orion") if (d / f"{name}.png").exists()}
    return out


if __name__ == "__main__":
    results = [run(p) for p in sys.argv[1:]]
    for r in results:
        print(json.dumps(r, indent=1, default=float))
        Path(sys.argv[1 + results.index(r)], "measure.json").write_text(json.dumps(r, indent=1, default=float))
