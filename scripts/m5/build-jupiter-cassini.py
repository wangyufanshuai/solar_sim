"""Build the app's Jupiter albedo from NASA Photojournal PIA07782 (Cassini ISS, 2000-12-11/12).

Input : the 3601x1801 TIFF (planetocentric latitude/longitude in equal 0.1 deg steps, pixel
        centres from +90 to -90 and over 360 deg of longitude; the last column repeats the first).
Steps :
  1. Drop the repeated last column and last row -> 3600x1800, treated as pixel centres at
     (i+0.5)*0.1 deg. This shifts the grid by half a source pixel (0.05 deg); an approximation
     below one output texel.
  2. Polar no-data: rows that Cassini did not image (north of ~88.8 N, south of ~82 S) are a
     single flat colour in the source. Each such row is replaced by the zonal-mean colour of the
     adjacent 1 deg of imaged rows. No features are invented; the poles carry only a mean colour
     (an approximation: the true polar cloud structure is unknown in this data set).
  3. Resample (Lanczos) to 4096x2048 for the full tier and 2048x1024 for the Lite tier, sRGB JPEG.
Usage: python -I scripts/m5/build-jupiter-cassini.py <PIA07782.tif> <out-full.jpg> <out-lite.jpg>
"""
import sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
src, out_full, out_lite = sys.argv[1:4]
a = np.asarray(Image.open(src).convert("RGB")).astype(np.float64)[:1800, :3600]
row_std = a.std(axis=1).max(axis=1)
imaged = row_std > 0.5
first, last = int(np.argmax(imaged)), int(len(imaged) - 1 - np.argmax(imaged[::-1]))
band = 10  # 1 deg of rows
north = a[first:first + band].mean(axis=(0, 1))
south = a[last - band + 1:last + 1].mean(axis=(0, 1))
a[:first] = north
a[last + 1:] = south
print(f"imaged rows {first}..{last} (lat {90 - (first + 0.5) * 0.1:.2f} .. {90 - (last + 0.5) * 0.1:.2f}); "
      f"north fill {north.round(1)}, south fill {south.round(1)}")
img = Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))
img.resize((4096, 2048), Image.LANCZOS).save(out_full, quality=90, optimize=True, progressive=True)
img.resize((2048, 1024), Image.LANCZOS).save(out_lite, quality=88, optimize=True, progressive=True)
