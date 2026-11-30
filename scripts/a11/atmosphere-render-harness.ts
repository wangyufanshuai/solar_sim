import * as THREE from "three";
import { ATMOSPHERE, createAtmosphereShellMaterial, type V3 } from "../../app/lib/earthAtmosphere";
import { A11_ATMOSPHERE_PROFILES } from "../../app/lib/a11AtmosphereReference";

export type AtmosphereRay = {
  profile: typeof A11_ATMOSPHERE_PROFILES[number]["id"];
  label: string;
  origin: V3;
  direction: V3;
  sun: V3;
};

const pixels = new Float32Array(4);
const canvas = document.createElement("canvas");
document.body.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: false });
renderer.setSize(640, 360);
renderer.setClearColor(0x000000);
const gl = renderer.getContext();
const info = gl.getExtension("WEBGL_debug_renderer_info");
const target = new THREE.WebGLRenderTarget(5, 5, { type: THREE.FloatType });
if (!renderer.extensions.has("EXT_color_buffer_float")) throw new Error("Float render target unavailable");

function sceneFor({ profile: id, origin, direction, sun }: AtmosphereRay, photo: boolean) {
  const profile = id === "earth" ? ATMOSPHERE : A11_ATMOSPHERE_PROFILES.find(profile => profile.id === id)!;
  const radius = profile.topRadiusKm / profile.groundRadiusKm;
  const material = createAtmosphereShellMaterial(1, profile, photo ? 2.4 : 1);
  material.uniforms.uSun.value.set(...sun);
  const scene = new THREE.Scene();
  const globe = new THREE.Mesh(new THREE.SphereGeometry(radius, 256, 160), material);
  const camera = new THREE.PerspectiveCamera(photo ? 5 : 0.002, photo ? 640 / 360 : 1, 0.0001, 150);
  camera.position.set(...origin).divideScalar(profile.groundRadiusKm);
  camera.lookAt(camera.position.clone().add(new THREE.Vector3(...direction)));
  material.side = camera.position.length() < radius ? THREE.BackSide : THREE.FrontSide;
  scene.add(globe);
  if (photo) {
    const ground = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 160), new THREE.MeshLambertMaterial({ color: 0x303030 }));
    const light = new THREE.DirectionalLight(0xffffff, 2.4);
    light.position.set(...sun);
    scene.add(ground, light);
  }
  return { scene, camera, globe };
}

function dispose(scene: THREE.Scene) {
  scene.traverse(object => {
    if (object instanceof THREE.Mesh) { object.geometry.dispose(); object.material.dispose(); }
  });
}

function measure(rays: AtmosphereRay[]) {
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(target);
  const rows = rays.map(ray => {
    const { scene, camera } = sceneFor(ray, false);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 2, 2, 1, 1, pixels);
    dispose(scene);
    return Array.from(pixels.slice(0, 3));
  });
  renderer.setRenderTarget(null);
  return { renderer: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)), rows };
}

function show(ray: AtmosphereRay, atmosphereOn: boolean) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const { scene, camera, globe } = sceneFor(ray, true);
  globe.visible = atmosphereOn;
  const pixel = new Uint8Array(4);
  // The 1-pixel read waits for earlier draws to complete. Report its overhead with the render.
  const draw = () => {
    renderer.render(scene, camera);
    gl.readPixels(320, 180, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  };
  for (let n = 0; n < 6; n++) draw();
  const frameMs = Array.from({ length: 25 }, () => {
    const start = performance.now();
    draw();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  const dataUrl = canvas.toDataURL("image/png");
  dispose(scene);
  return { dataUrl, p50Ms: frameMs[12], p95Ms: frameMs[23] };
}

Object.assign(window, { measureA11Atmosphere: measure, showA11Atmosphere: show });
