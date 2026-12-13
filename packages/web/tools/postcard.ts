// Dev-only: path-traces the real game diorama (same createStage() as the game) with three-gpu-pathtracer on
// WebGPU, for the README, video thumbnail and X post. Far too slow for live play; that stays on WebGLRenderer.
// Run: `npm run postcard` (dev server up). Shots are staged, illustrative scenes, labelled as such in the README.
import { WebGPURenderer, ACESFilmicToneMapping, SRGBColorSpace } from "three/webgpu";
import { HemisphereLight } from "three";
import { GradientEquirectTexture } from "three-gpu-pathtracer";
import { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";
import { applyBakedTextures, createStage } from "../src/game/render3d";
import { makePlayer, makeWorld, tileCenter } from "../src/game/world";
import type { View } from "../src/game/render";
import { GRID } from "../src/config";

type Shot = { name: string; w: number; h: number; samples: number; cam: [number, number, number]; look: [number, number, number]; fov: number; dropT: number };

const SHOTS: Record<string, Shot> = {
  // the moment trapdoors open and Red drops through
  drop: { name: "drop", w: 1600, h: 1000, samples: 256, cam: [7.5, 8.2, 10.5], look: [0, -0.3, 0.6], fov: 34, dropT: 0.62 },
  // the whole toy city, for the title / thumbnail
  city: { name: "city", w: 1600, h: 1000, samples: 256, cam: [19, 17, 23], look: [0, 0, 0], fov: 32, dropT: 0.45 },
};

function stagedWorld() {
  const players = [0, 1, 2, 3].map((s) => makePlayer(s, s > 0, null));
  const w = makeWorld(players);
  // a fixed floor so the shot is reproducible: 12 trapdoors
  const traps = [3, 9, 14, 20, 27, 30, 36, 41, 45, 50, 54, 61];
  w.revealFloor = traps.reduce((f, t) => f | (1n << BigInt(t)), 0n);
  const place = (slot: number, tile: number, dx = 0, dy = 0) => {
    const c = tileCenter(tile);
    players[slot].x = c.x + dx;
    players[slot].y = c.y + dy;
  };
  place(0, 26, 0.1, 0.05); // Blue, safe beside a trap
  place(1, 27); // Red, on a trap: falling
  players[1].fell = true;
  place(2, 44, 0.2); // Yellow
  place(3, 37, -0.1); // Green, holding a scanner
  players[3].scanner = true;
  players[0].fx = 1;
  players[0].fy = 0.3;
  // row 6 was scanned during the round: its bits match the floor
  const row = 6;
  w.scans.push({ row, bits: Number((w.revealFloor >> BigInt(row * GRID)) & 0xffn), by: 3, startedAt: 0 });
  for (const [x, y] of [[1.4, 2.3], [5.6, 1.5], [6.4, 4.6], [2.5, 6.4]]) w.coins.push({ x, y, born: -10 });
  w.clock = 10;
  return w;
}

async function shoot(key: string) {
  const s = SHOTS[key];
  const canvas = document.getElementById("out") as HTMLCanvasElement;
  canvas.style.width = `${s.w / devicePixelRatio}px`;
  canvas.style.height = `${s.h / devicePixelRatio}px`;
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(s.w, s.h, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;

  const stage = createStage();
  await applyBakedTextures(stage.surfaces).ready;
  const view: View = { tremble: false, dropT: s.dropT, cursor: null, picks: [], dim: false, confetti: false };
  const w = stagedWorld();
  stage.update(w, view, s.w, s.h);
  renderer.toneMappingExposure = 1.0;

  // the path tracer lights with an environment map, not hemisphere lights: swap in a sky gradient
  stage.scene.traverse((o) => {
    if (o instanceof HemisphereLight) o.visible = false;
  });
  const sky = new GradientEquirectTexture();
  sky.topColor.set(0x8fb4ff);
  sky.bottomColor.set(0xf3e6cf);
  sky.update();
  stage.scene.environment = sky;
  stage.scene.background = sky;
  stage.scene.environmentIntensity = 1.1;

  const cam = stage.camera;
  cam.clearViewOffset();
  cam.fov = s.fov;
  cam.aspect = s.w / s.h;
  cam.position.set(...s.cam);
  cam.lookAt(...s.look);
  cam.updateProjectionMatrix();
  stage.scene.updateMatrixWorld(true);

  const pt = new WebGPUPathTracer(renderer);
  pt.maxSamples = s.samples;
  pt.maxBounces = 6;
  const status = document.getElementById("status")!;
  status.textContent = `${key}: building BVH…`;
  await pt.setScene(stage.scene, cam);
  const t0 = performance.now();
  await new Promise<void>((done) => {
    const tick = () => {
      pt.renderSample();
      status.textContent = `${key}: ${((performance.now() - t0) / 1000).toFixed(0)}s`;
      if (pt.complete) done();
      else requestAnimationFrame(tick);
    };
    tick();
  });
  status.textContent = `${key}: done in ${((performance.now() - t0) / 1000).toFixed(0)}s`;
  return { w: s.w, h: s.h, ms: performance.now() - t0 };
}

(window as unknown as { __shoot: typeof shoot }).__shoot = shoot;
