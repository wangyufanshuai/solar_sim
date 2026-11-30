/**
 * 美 9: mean linear albedo of the default planet maps (Rec. 709 luminance of the sRGB-decoded
 * texels on the equirectangular grid, resampled to 1024×512).
 *  - area mean: weight cos φ (surface area).
 *  - disc mean: the albedo a Lambert sphere's full-phase disc actually shows, seen equator-on and
 *    averaged over rotation. A surface point contributes ∝ μ₀·μ·dA = μ²·dA with μ = cos φ·cos λ, and
 *    ∫cos²λ over the visible half is the same for every latitude, so the weight is cos³ φ. For a
 *    uniform map both means are equal; banded maps differ. The disc mean is what
 *    p = (2/3)·⟨A⟩ needs, and is copied into MAP_MEAN_ALBEDO in app/lib/planetPhotometry.ts.
 * Run: npx tsx scripts/m9/texture-mean-albedo.mts public/textures/planets/*.jpg
 */
import sharp from "sharp";

const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
for (const f of process.argv.slice(2)) {
  const { data, info } = await sharp(f).resize({ width: 1024, height: 512, fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let sa = 0, wa = 0, sd = 0, wd = 0, mx = 0;
  for (let y = 0; y < info.height; y++) {
    const c = Math.cos(((y + 0.5) / info.height - 0.5) * Math.PI);
    for (let x = 0; x < info.width; x++) {
      const j = (y * info.width + x) * info.channels;
      const Y = 0.2126 * lin(data[j]) + 0.7152 * lin(data[j + 1]) + 0.0722 * lin(data[j + 2]);
      sa += Y * c; wa += c; sd += Y * c ** 3; wd += c ** 3; mx = Math.max(mx, Y);
    }
  }
  console.log(f.padEnd(48), "area-mean", (sa / wa).toFixed(4), "disc-mean", (sd / wd).toFixed(4), "max", mx.toFixed(3));
}
