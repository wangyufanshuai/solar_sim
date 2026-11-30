import * as THREE from "three";
import { atlasAssetCandidates } from "../lib/atlasAssetResolver";

// Sky texture loading shared by IcrsSkySphere: sampler setup for an sRGB plate-carrée map
// (wrap in u, clamp in v, trilinear mips, up to 8× anisotropy) and a loader that tries each
// resolved asset candidate in order until one loads.
export function configureSkyTexture(texture: THREE.Texture, gl: THREE.WebGLRenderer): void {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.UVMapping;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
}

export function loadFirstAvailable(
  loader: THREE.TextureLoader,
  urls: readonly string[],
  onLoad: (texture: THREE.Texture) => void,
  onExhausted?: () => void,
): void {
  const candidates = Array.from(new Set(urls.flatMap((url) => atlasAssetCandidates(url))));
  const loadAt = (index: number) => {
    const url = candidates[index];
    if (!url) {
      onExhausted?.();
      return;
    }
    loader.load(url, onLoad, undefined, () => loadAt(index + 1));
  };
  loadAt(0);
}
