// Dev-only: bakes procedural TSL textures (tsl-textures) into PNGs for the 3D board.
// Why bake: WebGPURenderer ran the live scene at 20-30 fps on a 2019 MacBook (Iris 655) vs 60 fps on
// WebGLRenderer, so the game keeps WebGL and ships these as plain images. Run: `npm run bake` (dev server up).
import { Mesh, MeshBasicNodeMaterial, NoToneMapping, OrthographicCamera, PlaneGeometry, RenderTarget, Scene, WebGPURenderer, type Node } from "three/webgpu";
import { color, mix, positionGeometry, vec3 } from "three/tsl";
import { caustics, perlinNoise, romanPaving, turbulentSmoke } from "tsl-textures";

type Spec = { name: string; w: number; h: number; px: number; node: () => Node<"vec3"> };

// w/h are the surface's size in world units, so pattern scale matches the scene (1 unit = 1 tile)
const SPECS: Spec[] = [
  { name: "plaza", w: 13, h: 13, px: 1024, node: () => mix(color(0xa4acbf), color(0xe9ecf3), romanPaving({ position: positionGeometry.mul(0.32), scale: 1.5, depth: 0.45 })) },
  { name: "pond", w: 8.3, h: 4.8, px: 512, node: () => mix(color(0x1f9fa6), color(0xc8fbf3), caustics({ position: positionGeometry.mul(0.55), scale: 1.6, color: color(0x808080) }).x.clamp(0, 1).pow(1.6)) },
  {
    name: "pit",
    w: 8,
    h: 8,
    px: 512,
    node: () => mix(vec3(0.015, 0.015, 0.05), vec3(0.3, 0.07, 0.5), turbulentSmoke({ position: positionGeometry.mul(0.5), scale: 2 }).pow(2.2).mul(0.7)),
  },
  { name: "road", w: 4, h: 4, px: 256, node: () => perlinNoise({ position: positionGeometry.mul(1.8), scale: 2, color: color(0x575d73), background: color(0x41465a) }) },
  { name: "grass", w: 30, h: 30, px: 512, node: () => perlinNoise({ position: positionGeometry.mul(0.35), scale: 2, color: color(0x9ad874), background: color(0x7cc35a) }) },
];

const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

async function bake(): Promise<Record<string, string>> {
  const renderer = new WebGPURenderer({ antialias: false });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("WebGPU backend required for baking");
  renderer.toneMapping = NoToneMapping;
  const out: Record<string, string> = {};
  for (const s of SPECS) {
    const scene = new Scene();
    const mat = new MeshBasicNodeMaterial();
    mat.colorNode = s.node();
    scene.add(new Mesh(new PlaneGeometry(s.w, s.h), mat));
    const cam = new OrthographicCamera(-s.w / 2, s.w / 2, s.h / 2, -s.h / 2, 0.1, 10);
    cam.position.z = 5;
    const rt = new RenderTarget(s.px, s.px);
    renderer.setRenderTarget(rt);
    await renderer.renderAsync(scene, cam);
    renderer.setRenderTarget(null);
    const px = (await renderer.readRenderTargetPixelsAsync(rt, 0, 0, s.px, s.px)) as Uint8Array;
    // the render target holds linear values; PNGs are sRGB
    const c = document.createElement("canvas");
    c.width = c.height = s.px;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(s.px, s.px);
    for (let i = 0; i < px.length; i += 4) {
      img.data[i] = Math.round(toSrgb(px[i] / 255) * 255);
      img.data[i + 1] = Math.round(toSrgb(px[i + 1] / 255) * 255);
      img.data[i + 2] = Math.round(toSrgb(px[i + 2] / 255) * 255);
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    out[s.name] = c.toDataURL("image/jpeg", 0.85);
    rt.dispose();
    const el = new Image();
    el.src = out[s.name];
    el.width = 256;
    el.title = s.name;
    document.body.append(el);
  }
  return out;
}

(window as unknown as { __bake: typeof bake }).__bake = bake;
