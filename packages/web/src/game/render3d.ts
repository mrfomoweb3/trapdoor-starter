// Low-poly "toy diorama" renderer (three.js). Lazy-loaded after first paint; the 2D renderer in render.ts stays as
// the fallback when WebGL is unavailable (or with ?flat=1). Same inputs as render(): the World plus a View.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GRID, PLAYER_COLORS, RADIUS } from "../config";
import type { View } from "./render";
import type { World } from "./world";

export type Renderer3D = (w: World, v: View) => void;
/** Surfaces that start flat-coloured and get the baked TSL textures (tools/bake.ts) once those load. */
export type Surfaces = { pond: THREE.Mesh; plaza: THREE.Mesh; pit: THREE.Mesh; roads: THREE.Mesh[]; grass: THREE.MeshStandardMaterial };
/** Anything that can draw the stage: WebGLRenderer or WebGPURenderer. */
export type StageRenderer = {
  setPixelRatio(r: number): void;
  getPixelRatio(): number;
  setSize(w: number, h: number, updateStyle?: boolean): void;
  setClearColor(c: number, a: number): void;
  render(scene: THREE.Scene, camera: THREE.Camera): unknown;
  shadowMap: { enabled: boolean; type: THREE.ShadowMapType };
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  outputColorSpace: string;
};

const HUD_PX = 84;
const HALF = GRID / 2;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// toy palette (generic city, no landmarks)
const PAL = {
  grass: 0x8fd16a,
  earth: 0x8a5a3c,
  earthDark: 0x6b4430,
  road: 0x4a4f63,
  dash: 0xffffff,
  plaza: 0xdfe4ee,
  water: 0x3fd0c9,
  frame: 0x3b3f8f,
  pit: 0x07091a,
  tileA: 0xf6ecd4,
  tileB: 0xeadcb8,
  trap: 0xff5a5a,
  safe: 0x2fd07a,
  scan: 0x39ff88,
  violet: 0xc04cff,
  gold: 0xffc83d,
  walls: [0xff7a59, 0x2ec4b6, 0x4cc9f0, 0xffd166, 0xb388eb, 0xf7f1e3, 0xff8fab, 0x7bdff2],
  roofs: [0xd64545, 0x3a4cc0, 0x2a9d8f, 0xf4a261, 0x6d597a],
};

function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const std = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...extra });

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], cast = true, receive = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

/** Window texture pair: map (white walls, dark panes) + emissive map (lit panes glow yellow). */
function windowTextures(rand: () => number) {
  const W = 64;
  const H = 128;
  const make = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return c;
  };
  const base = make();
  const glow = make();
  const b = base.getContext("2d")!;
  const g = glow.getContext("2d")!;
  b.fillStyle = "#fff";
  b.fillRect(0, 0, W, H);
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  for (let y = 8; y < H - 8; y += 20) {
    for (let x = 6; x < W - 6; x += 16) {
      const lit = rand() < 0.55;
      b.fillStyle = lit ? "#ffe9a8" : "#5b6a8c";
      b.fillRect(x, y, 9, 11);
      if (lit) {
        g.fillStyle = "#ffcf5a";
        g.fillRect(x, y, 9, 11);
      }
    }
  }
  const tex = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    return t;
  };
  return { map: tex(base, true), glow: tex(glow, true) };
}

/** The static city block around the board. Returns the hot-air balloon so it can drift. */
function buildCity(scene: THREE.Scene, surfaces: Partial<Surfaces>) {
  const rand = mulberry(20261214);
  const city = new THREE.Group();
  scene.add(city);
  const S = 15; // half-size of the diorama slab

  // diorama slab: grass top, earth sides
  const grassMat = std(PAL.grass, { flatShading: true });
  surfaces.grass = grassMat;
  const slab = mesh(new RoundedBoxGeometry(S * 2, 1.6, S * 2, 3, 0.35), [
    std(PAL.earth),
    std(PAL.earth),
    grassMat,
    std(PAL.earthDark),
    std(PAL.earth),
    std(PAL.earth),
  ], false, true);
  slab.position.y = -1.05;
  city.add(slab);

  // plaza paving around the board, then the ring road
  const plaza = mesh(new RoundedBoxGeometry(13, 0.12, 13, 2, 0.05), std(PAL.plaza), false, true);
  plaza.position.y = -0.22;
  city.add(plaza);
  const roadMat = std(PAL.road, { roughness: 0.9 });
  surfaces.plaza = plaza;
  surfaces.roads = [];
  const roads: [number, number, number, number][] = [
    [0, -7.6, 17.6, 1.8],
    [0, 7.6, 17.6, 1.8],
    [-7.6, 0, 1.8, 13.4],
    [7.6, 0, 1.8, 13.4],
    // spurs to the slab edge
    [0, -11.5, 1.8, 6],
    [-11.6, 3, 6.2, 1.8],
    [11.6, -3, 6.2, 1.8],
  ];
  const dashGeo = new THREE.BoxGeometry(0.5, 0.02, 0.12);
  const dashes: THREE.Matrix4[] = [];
  for (const [x, z, w, d] of roads) {
    const r = mesh(new THREE.BoxGeometry(w, 0.1, d), roadMat, false, true);
    r.position.set(x, -0.2, z);
    city.add(r);
    surfaces.roads.push(r);
    const along = w > d;
    const len = Math.max(w, d);
    for (let s = -len / 2 + 0.6; s < len / 2 - 0.4; s += 1.1) {
      const m = new THREE.Matrix4().makeRotationY(along ? 0 : Math.PI / 2);
      m.setPosition(along ? x + s : x, -0.14, along ? z : z + s);
      dashes.push(m);
    }
  }
  const dashMesh = new THREE.InstancedMesh(dashGeo, std(PAL.dash), dashes.length);
  dashes.forEach((m, i) => dashMesh.setMatrixAt(i, m));
  dashMesh.receiveShadow = true;
  city.add(dashMesh);

  // pond at the front-left (low, so it never hides the board)
  const pond = mesh(new THREE.CylinderGeometry(3.2, 3.2, 0.1, 9), std(PAL.water, { roughness: 0.25, metalness: 0.1 }), false, true);
  pond.scale.set(1.3, 1, 0.75);
  pond.position.set(-10.2, -0.22, 11);
  city.add(pond);
  surfaces.pond = pond;
  const rim = mesh(new THREE.CylinderGeometry(3.45, 3.45, 0.08, 9), std(0xcfd5e2), false, true);
  rim.scale.copy(pond.scale);
  rim.position.set(-10.2, -0.26, 11);
  city.add(rim);

  // buildings: tall at the back, medium at the sides, low houses at the front (near the camera)
  const tex = windowTextures(rand);
  const roofMat = PAL.roofs.map((c) => std(c, { flatShading: true }));
  const addBuilding = (x: number, z: number, w: number, d: number, h: number, kind: "tower" | "house" | "block") => {
    const wall = PAL.walls[Math.floor(rand() * PAL.walls.length)];
    const map = tex.map.clone();
    const glow = tex.glow.clone();
    map.repeat.set(Math.max(1, Math.round(w)), Math.max(1, Math.round(h / 1.6)));
    glow.repeat.copy(map.repeat);
    const side = std(wall, { map, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.9 });
    const top = std(wall, { flatShading: true });
    const body = mesh(new THREE.BoxGeometry(w, h, d), [side, side, top, top, side, side]);
    body.position.set(x, -0.25 + h / 2, z);
    city.add(body);
    if (kind === "house") {
      const roof = mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, h * 0.55, 4, 1), roofMat[Math.floor(rand() * roofMat.length)]);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      roof.position.set(x, -0.25 + h + h * 0.275, z);
      city.add(roof);
    } else {
      const cap = mesh(new THREE.BoxGeometry(w * 1.06, 0.22, d * 1.06), std(0xf2f2f2));
      cap.position.set(x, -0.25 + h + 0.11, z);
      city.add(cap);
      if (kind === "tower" && rand() < 0.6) {
        const tank = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.6, 6), roofMat[Math.floor(rand() * roofMat.length)]);
        tank.position.set(x + (rand() - 0.5) * w * 0.4, -0.25 + h + 0.5, z + (rand() - 0.5) * d * 0.4);
        city.add(tank);
      }
    }
  };
  // back row (z < -9): towers
  for (let x = -13; x <= 13; x += 2.9) {
    if (Math.abs(x) < 1.6) continue; // the spur road
    addBuilding(x + rand() * 0.4, -12 + rand() * 0.6, 2.2, 2.2, 3.5 + rand() * 4.5, "tower");
  }
  // sides: blocks
  for (const sx of [-1, 1]) {
    for (let z = -5.4; z <= 6.4; z += 2.6) {
      if (Math.abs(z - (sx < 0 ? 3 : -3)) < 1.6) continue; // side spur
      addBuilding(sx * (11.2 + rand() * 0.8), z, 2, 2, 1.8 + rand() * 2.4, rand() < 0.4 ? "house" : "block");
    }
  }
  // front: little houses on the right, the pond on the left
  for (let x = 1.5; x <= 13; x += 2.6) addBuilding(x, 11.4 + rand() * 0.8, 1.8, 1.6, 1.1 + rand() * 0.6, "house");

  // trees (instanced): along the inner edge of the roads and around the pond
  const spots: [number, number][] = [];
  for (let i = -6; i <= 6; i += 2) {
    spots.push([i, -9.2], [-9.3, i], [9.3, i]);
  }
  for (let i = 0; i < 9; i++) spots.push([-14 + rand() * 8, 6.5 + rand() * 1.5], [2 + rand() * 11, 9 + rand() * 0.8]);
  spots.push([-6.2, 9.8], [-6.5, 12.8], [-13.6, 13.6]);
  const trunkGeo = new THREE.CylinderGeometry(0.09, 0.12, 0.5, 5);
  const crownGeo = new THREE.IcosahedronGeometry(0.5, 0);
  const coneGeo = new THREE.ConeGeometry(0.5, 1.3, 6);
  const trunks = new THREE.InstancedMesh(trunkGeo, std(0x7a4b2a, { flatShading: true }), spots.length);
  const crowns = new THREE.InstancedMesh(crownGeo, std(0xffffff, { flatShading: true }), spots.length);
  const cones = new THREE.InstancedMesh(coneGeo, std(0xffffff, { flatShading: true }), spots.length);
  const greens = [0x3aa655, 0x56c46a, 0x2f8f4e, 0x7bcf5a];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  spots.forEach(([x, z], i) => {
    const s = 0.8 + rand() * 0.5;
    m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s, s));
    trunks.setMatrixAt(i, m4);
    const col = new THREE.Color(greens[Math.floor(rand() * greens.length)]);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6);
    if (rand() < 0.5) {
      m4.compose(new THREE.Vector3(x, 0.6 * s, z), q, new THREE.Vector3(s, s * 1.1, s));
      crowns.setMatrixAt(i, m4);
      cones.setMatrixAt(i, hide);
    } else {
      m4.compose(new THREE.Vector3(x, 0.75 * s, z), q, new THREE.Vector3(s * 0.9, s, s * 0.9));
      cones.setMatrixAt(i, m4);
      crowns.setMatrixAt(i, hide);
    }
    crowns.setColorAt(i, col);
    cones.setColorAt(i, col);
    q.identity();
  });
  for (const t of [trunks, crowns, cones]) {
    t.castShadow = true;
    t.receiveShadow = true;
    city.add(t);
  }

  // hot-air balloon (striped lathe envelope + basket)
  const balloon = new THREE.Group();
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    pts.push(new THREE.Vector2(Math.sin(a) * (1 - 0.35 * (i / 10) ** 3) * 1.1 + 0.05, -Math.cos(a) * 1.25));
  }
  const stripes = [0xff5a5a, 0xffd166, 0x4cc9f0, 0xffffff];
  for (let s = 0; s < 8; s++) {
    const seg = mesh(new THREE.LatheGeometry(pts, 3, (s / 8) * Math.PI * 2, Math.PI / 4), std(stripes[s % 4], { flatShading: true, side: THREE.DoubleSide }), true, false);
    seg.rotation.x = Math.PI;
    balloon.add(seg);
  }
  const basket = mesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), std(0x9c6b3e, { flatShading: true }), true, false);
  basket.position.y = -1.75;
  balloon.add(basket);
  balloon.position.set(-9, 7.5, -6);
  scene.add(balloon);

  // a few chunky clouds
  const cloudMat = std(0xffffff, { flatShading: true, roughness: 1 });
  const clouds = new THREE.Group();
  for (const [x, y, z, s] of [
    [9, 9, -10, 1.3],
    [-13, 10, 3, 1],
    [4, 11, -16, 1.6],
  ] as const) {
    const c = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const puff = mesh(new THREE.IcosahedronGeometry(0.7 + rand() * 0.4, 0), cloudMat, false, false);
      puff.position.set(i * 0.8 - 1.2, rand() * 0.3, rand() * 0.4);
      c.add(puff);
    }
    c.scale.setScalar(s);
    c.position.set(x, y, z);
    clouds.add(c);
  }
  scene.add(clouds);

  // nothing in the city moves: skip per-frame matrix work
  city.traverse((o) => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  return { balloon, clouds };
}

type TileObj = { x0: number; z: number; base: THREE.Color; cross: THREE.Object3D; check: THREE.Object3D };

function buildBoard(scene: THREE.Scene, surfaces: Partial<Surfaces>) {
  const board = new THREE.Group();
  scene.add(board);
  // the pit: an opaque dark block under every tile, so anything falling through vanishes into it
  const pit = mesh(new THREE.BoxGeometry(GRID, 3, GRID), std(PAL.pit, { roughness: 1 }), false, false);
  pit.position.y = -1.56;
  surfaces.pit = pit;
  // dark grout under the gaps between tiles, so the pit's glow shows only through an open trapdoor
  const groutMat = std(0x1a1d38, { roughness: 1 });
  for (let i = 0; i <= GRID; i++) {
    // just above the pit's top face (y = -0.06), below the flap tops
    const along = mesh(new THREE.BoxGeometry(GRID, 0.02, 0.1), groutMat, false, true);
    along.position.set(0, -0.045, i - HALF);
    const across = mesh(new THREE.BoxGeometry(0.1, 0.02, GRID), groutMat, false, true);
    across.position.set(i - HALF, -0.045, 0);
    board.add(along, across);
  }
  board.add(pit);
  // frame
  const frameMat = std(PAL.frame);
  for (const [x, z, w, d] of [
    [0, -HALF - 0.3, GRID + 1.2, 0.6],
    [0, HALF + 0.3, GRID + 1.2, 0.6],
    [-HALF - 0.3, 0, 0.6, GRID],
    [HALF + 0.3, 0, 0.6, GRID],
  ] as const) {
    const f = mesh(new RoundedBoxGeometry(w, 0.5, d, 2, 0.12), frameMat);
    f.position.set(x, -0.05, z);
    board.add(f);
  }
  const posts = std(PAL.gold, { metalness: 0.3, roughness: 0.4 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const p = mesh(new RoundedBoxGeometry(0.8, 0.7, 0.8, 2, 0.15), posts);
      p.position.set(sx * (HALF + 0.3), 0.05, sz * (HALF + 0.3));
      board.add(p);
    }

  const flapGeo = new RoundedBoxGeometry(0.47, 0.16, 0.92, 2, 0.05); // two flaps meet at the tile centre
  const barGeo = new RoundedBoxGeometry(0.6, 0.06, 0.13, 1, 0.03);
  const crossMat = new THREE.MeshStandardMaterial({ color: 0x8a1010, roughness: 0.5 });
  const checkMat = new THREE.MeshStandardMaterial({ color: 0x0b5a2f, roughness: 0.5 });
  const tiles: TileObj[] = [];
  for (let t = 0; t < GRID * GRID; t++) {
    const c = t % GRID;
    const r = Math.floor(t / GRID);
    const base = new THREE.Color((r + c) % 2 ? PAL.tileB : PAL.tileA);
    const x0 = c - HALF;
    const z = r - HALF + 0.5;
    // scan result icons (shape + colour, for colour-blind safety)
    const cross = new THREE.Group();
    for (const s of [1, -1]) {
      const bar = mesh(barGeo, crossMat, false, false);
      bar.rotation.y = (s * Math.PI) / 4;
      cross.add(bar);
    }
    const check = new THREE.Group();
    const short = mesh(barGeo, checkMat, false, false);
    short.scale.x = 0.45;
    short.rotation.y = -Math.PI / 4;
    short.position.set(-0.13, 0, 0.02);
    const long = mesh(barGeo, checkMat, false, false);
    long.scale.x = 0.85;
    long.rotation.y = Math.PI / 4.6;
    long.position.set(0.07, 0, -0.04);
    check.add(short, long);
    for (const g of [cross, check]) {
      g.position.set(x0 + 0.5, 0.11, z);
      g.visible = false;
      board.add(g);
    }
    tiles.push({ x0, z, base, cross, check });
  }
  // all 128 flaps (two per tile, hinged on the outer edges) in one instanced draw call
  const flaps = new THREE.InstancedMesh(flapGeo, std(0xffffff, { roughness: 0.6 }), GRID * GRID * 2);
  flaps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  flaps.castShadow = true;
  flaps.receiveShadow = true;
  tiles.forEach((t, i) => {
    flaps.setColorAt(i * 2, t.base);
    flaps.setColorAt(i * 2 + 1, t.base);
  });
  board.add(flaps);
  return { tiles, flaps };
}

const MARKS = [
  () => new THREE.ConeGeometry(0.13, 0.22, 4),
  () => new THREE.SphereGeometry(0.11, 10, 8),
  () => new THREE.BoxGeometry(0.18, 0.18, 0.18),
  () => new THREE.OctahedronGeometry(0.14, 0),
];

type PlayerObj = { root: THREE.Group; body: THREE.Group; scan: THREE.Object3D };

function buildPlayer(slot: number): PlayerObj {
  const col = PLAYER_COLORS[slot];
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const r = RADIUS * 0.95;
  const capsule = mesh(new THREE.CapsuleGeometry(r, 0.28, 6, 14), std(new THREE.Color(col.fill).getHex(), { roughness: 0.35 }));
  capsule.position.y = r + 0.14;
  body.add(capsule);
  // two stubby feet read as a character; a base ring read as a stack of discs
  const footMat = std(new THREE.Color(col.dark).getHex(), { roughness: 0.5 });
  for (const sx of [-1, 1]) {
    const foot = mesh(new THREE.SphereGeometry(0.1, 10, 6), footMat);
    foot.scale.set(1, 0.6, 1.35);
    foot.position.set(sx * 0.13, 0.06, 0.04);
    body.add(foot);
  }
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const black = new THREE.MeshBasicMaterial({ color: 0x111111 });
  for (const s of [-1, 1]) {
    const eye = mesh(new THREE.SphereGeometry(0.075, 10, 8), white, false, false);
    eye.position.set(s * 0.1, r + 0.26, r * 0.86);
    const pupil = mesh(new THREE.SphereGeometry(0.035, 8, 6), black, false, false);
    pupil.position.set(s * 0.1, r + 0.26, r * 0.86 + 0.055);
    body.add(eye, pupil);
  }
  const mark = mesh(MARKS[slot](), std(0xffffff, { flatShading: true, roughness: 0.4 }));
  mark.position.y = 2 * r + 0.42;
  body.add(mark);
  const scan = mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: PAL.scan, emissive: PAL.scan, emissiveIntensity: 1.2 }), false, false);
  scan.position.y = 2 * r + 0.85;
  scan.visible = false;
  root.add(scan);
  return { root, body, scan };
}

export type Stage = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  surfaces: Surfaces;
  sun: THREE.DirectionalLight;
  /** Pose everything for this frame. Returns the tone-mapping exposure the frame wants. */
  update(w: World, v: View, cw: number, ch: number): number;
};

/** The whole diorama and its per-frame posing, independent of any renderer. */
export function createStage(): Stage {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x6f7f5a, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.position.set(7, 16, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -17;
  sc.right = sc.top = 17;
  sc.near = 1;
  sc.far = 50;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const surfaces: Partial<Surfaces> = {};
  const { balloon, clouds } = buildCity(scene, surfaces);
  const { tiles, flaps } = buildBoard(scene, surfaces);
  const hingeM = new THREE.Matrix4();
  const offM = new THREE.Matrix4();
  const rotM = new THREE.Matrix4();

  // scan sweep bars (one per row) and the sabotage cursor
  const sweepMat = new THREE.MeshBasicMaterial({ color: PAL.scan, transparent: true, opacity: 0.55, depthWrite: false });
  const rowGlowMat = new THREE.MeshBasicMaterial({ color: PAL.scan, transparent: true, opacity: 0.16, depthWrite: false });
  const sweeps = Array.from({ length: GRID }, () => {
    const g = new THREE.Group();
    const glow = new THREE.Mesh(new THREE.BoxGeometry(GRID, 0.04, 0.96), rowGlowMat);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.96), sweepMat);
    bar.position.y = 0.2;
    g.add(glow, bar);
    g.visible = false;
    scene.add(g);
    return { g, bar };
  });
  const cursor = new THREE.Group();
  const cursorMat = new THREE.MeshStandardMaterial({ color: PAL.violet, emissive: PAL.violet, emissiveIntensity: 0.9 });
  for (const [x, z, w, d] of [
    [0, -0.46, 1, 0.08],
    [0, 0.46, 1, 0.08],
    [-0.46, 0, 0.08, 1],
    [0.46, 0, 0.08, 1],
  ] as const) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), cursorMat);
    e.position.set(x, 0.14, z);
    cursor.add(e);
  }
  cursor.visible = false;
  scene.add(cursor);
  const pickGeo = new THREE.OctahedronGeometry(0.17, 0);
  const pickMarks = Array.from({ length: 8 }, () => {
    const m = mesh(pickGeo, cursorMat, true, false);
    m.visible = false;
    scene.add(m);
    return m;
  });

  // coins and scanner pickups (pooled)
  const coinGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.1, 14);
  coinGeo.rotateX(Math.PI / 2);
  const coinMat = std(PAL.gold, { metalness: 0.55, roughness: 0.3, emissive: 0x5a3a00, emissiveIntensity: 0.5 });
  const coins = Array.from({ length: 16 }, () => {
    const m = mesh(coinGeo, coinMat, true, false);
    m.visible = false;
    scene.add(m);
    return m;
  });
  const pickupMat = new THREE.MeshStandardMaterial({ color: PAL.scan, emissive: PAL.scan, emissiveIntensity: 1.1, flatShading: true });
  const pickups = Array.from({ length: 4 }, () => {
    const m = mesh(new THREE.OctahedronGeometry(0.24, 0), pickupMat, true, false);
    m.visible = false;
    scene.add(m);
    return m;
  });

  const players = [0, 1, 2, 3].map((s) => {
    const p = buildPlayer(s);
    p.root.visible = false;
    scene.add(p.root);
    return p;
  });

  // particles and confetti (instanced)
  const MAXP = 320;
  const parts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAXP);
  parts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  parts.count = 0;
  scene.add(parts);
  const MAXC = 220;
  const conf = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.08), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }), MAXC);
  conf.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  conf.count = 0;
  scene.add(conf);
  let confetti: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; c: THREE.Color }[] = [];

  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
  const look = new THREE.Vector3(0, 0, 0.25);
  let yaw = 0;
  let zoom = 1;
  let lastClock = 0;
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const tmpS = new THREE.Vector3();
  const tmpC = new THREE.Color();
  const trapColor = new THREE.Color(PAL.trap);
  const safeColor = new THREE.Color(PAL.safe);
  const violet = new THREE.Color(PAL.violet);

  let exposure = 1.05;
  const update = (w: World, v: View, cw: number, ch: number) => {
    const motion = !reducedMotion.matches;
    const dt = Math.min(0.1, Math.max(0, w.clock - lastClock));
    lastClock = w.clock;
    const now = performance.now() / 1000;

    // camera: from the south (so "up" on the stick is up on screen), orbiting slowly behind menus
    const menu = v.dim && v.dropT < 0 && !v.tremble;
    if (menu && motion) yaw += dt * 0.12;
    else {
      yaw = wrapAngle(yaw) * Math.pow(0.02, dt); // ease back to the play view
      if (Math.abs(yaw) < 0.002) yaw = 0;
    }
    zoom += ((menu ? 1.55 : 1) - zoom) * Math.min(1, dt * 3);
    const elev = 0.92; // radians above the horizon
    const availH = Math.max(100, ch - HUD_PX);
    const vfov = THREE.MathUtils.degToRad(camera.fov);
    const aspect = cw / availH;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
    const span = GRID + 1.6;
    const dist = Math.max((span * Math.sin(elev) + 1.6) / 2 / Math.tan(vfov / 2), span / 2 / Math.tan(hfov / 2) + span / 2 * Math.cos(elev)) * 1.06 * zoom;
    camera.aspect = cw / ch;
    camera.setViewOffset(cw, ch, 0, -HUD_PX / 2, cw, ch);
    camera.position.set(Math.sin(yaw) * Math.cos(elev) * dist, Math.sin(elev) * dist, Math.cos(yaw) * Math.cos(elev) * dist).add(look);
    if (motion && w.shake > 0) camera.position.add(tmpV.set((Math.random() - 0.5) * w.shake, (Math.random() - 0.5) * w.shake * 0.5, 0).multiplyScalar(0.35));
    camera.lookAt(look);
    camera.updateProjectionMatrix();
    exposure += ((menu ? 0.85 : 1.05) - exposure) * Math.min(1, dt * 4);

    if (motion) {
      balloon.position.y = 7.5 + Math.sin(now * 0.6) * 0.4;
      balloon.rotation.y = now * 0.1;
      clouds.position.x = Math.sin(now * 0.05) * 1.5;
    }

    // tiles
    const floor = w.revealFloor;
    const open = v.dropT >= 0 ? easeOutBack(Math.min(1, v.dropT / 0.45)) : 0;
    const rowBits: (number | null | undefined)[] = new Array(GRID).fill(undefined);
    for (const s of w.scans) rowBits[s.row] = s.bits;
    for (let t = 0; t < tiles.length; t++) {
      const T = tiles[t];
      const r = Math.floor(t / GRID);
      const c = t % GRID;
      const trap = floor !== null && ((floor >> BigInt(t)) & 1n) === 1n;
      const angle = trap && v.dropT >= 0 ? open * 1.75 : 0;
      const jig = v.tremble && motion ? (Math.random() - 0.5) * 0.05 : 0;
      // flap matrix = hinge position * swing about z * offset from the hinge
      hingeM.makeTranslation(T.x0 + 0.03, jig, T.z);
      flaps.setMatrixAt(t * 2, hingeM.multiply(rotM.makeRotationZ(-angle)).multiply(offM.makeTranslation(0.235, 0, 0)));
      hingeM.makeTranslation(T.x0 + 0.97, jig, T.z);
      flaps.setMatrixAt(t * 2 + 1, hingeM.multiply(rotM.makeRotationZ(angle)).multiply(offM.makeTranslation(-0.235, 0, 0)));
      const bits = rowBits[r];
      const scannedTrap = bits !== undefined && bits !== null && ((bits >> c) & 1) === 1;
      const scannedSafe = bits !== undefined && bits !== null && !scannedTrap;
      T.cross.visible = scannedTrap && angle === 0;
      T.check.visible = scannedSafe && angle === 0;
      tmpC.copy(T.base);
      if (scannedTrap) tmpC.lerp(trapColor, 0.55);
      else if (scannedSafe) tmpC.lerp(safeColor, 0.4);
      if (trap && v.dropT < 0) tmpC.lerp(trapColor, 0.5 + 0.2 * Math.sin(now * 8));
      if (v.cursor !== null && v.picks.includes(t)) tmpC.lerp(violet, 0.6);
      flaps.setColorAt(t * 2, tmpC);
      flaps.setColorAt(t * 2 + 1, tmpC);
    }
    flaps.instanceMatrix.needsUpdate = true;
    if (flaps.instanceColor) flaps.instanceColor.needsUpdate = true;

    // pending scans: sweeping bar
    for (let r = 0; r < GRID; r++) {
      const s = w.scans.find((x) => x.row === r && x.bits === null);
      const sw = sweeps[r];
      sw.g.visible = !!s;
      if (s) {
        const k = ((w.clock - s.startedAt) * 1.2) % 1;
        sw.g.position.set(0, 0.1, r - HALF + 0.5);
        sw.bar.position.x = -HALF + k * GRID;
      }
    }

    // sabotage cursor + picks
    cursor.visible = v.cursor !== null;
    if (v.cursor !== null) {
      cursor.position.set((v.cursor % GRID) - HALF + 0.5, motion ? Math.sin(now * 6) * 0.03 : 0, Math.floor(v.cursor / GRID) - HALF + 0.5);
    }
    pickMarks.forEach((m, i) => {
      const t = v.cursor !== null ? v.picks[i] : undefined;
      m.visible = t !== undefined;
      if (t !== undefined) {
        m.position.set((t % GRID) - HALF + 0.5, 0.45 + (motion ? Math.sin(now * 3 + i) * 0.06 : 0), Math.floor(t / GRID) - HALF + 0.5);
        m.rotation.y = motion ? now * 2 : 0;
      }
    });

    // coins
    coins.forEach((m, i) => {
      const c = w.coins[i];
      m.visible = !!c;
      if (!c) return;
      const pop = Math.min(1, (w.clock - c.born) * 4);
      m.scale.setScalar(Math.max(0.01, easeOutBack(pop)));
      m.position.set(c.x - HALF, 0.38 + (motion ? Math.sin(w.clock * 4 + c.x * 3) * 0.06 : 0), c.y - HALF);
      m.rotation.y = motion ? w.clock * 3 + c.x : 0.6;
    });
    pickups.forEach((m, i) => {
      const k = w.pickups[i];
      m.visible = !!k;
      if (!k) return;
      m.position.set(k.x - HALF, 0.5 + (motion ? Math.sin(w.clock * 5) * 0.08 : 0), k.y - HALF);
      m.rotation.y = motion ? w.clock * 2.5 : 0;
      m.scale.setScalar(1 + (motion ? Math.sin(w.clock * 6) * 0.1 : 0));
    });

    // players
    players.forEach((o, slot) => {
      const p = w.players.find((q) => q.slot === slot);
      if (!p) {
        o.root.visible = false;
        return;
      }
      let y = 0.08;
      let spin = 0;
      let scale = 1;
      if (p.fell && v.dropT >= 0) {
        const k = Math.min(1, Math.max(0, (v.dropT - 0.2) / 0.9));
        y -= k * k * 3.5;
        spin = k * Math.PI * 3;
        scale = 1 - k * 0.3;
        if (k >= 1) {
          o.root.visible = false;
          return;
        }
      } else if (v.dropT > 0.5) {
        y += Math.abs(Math.sin((v.dropT - 0.5) * 8)) * Math.max(0, 1 - (v.dropT - 0.5) / 1.5) * 0.35;
      }
      o.root.visible = true;
      o.root.position.set(p.x - HALF, y, p.y - HALF);
      o.root.rotation.y = Math.atan2(p.fx, p.fy) + spin;
      const sq = p.squash * 0.25;
      o.body.scale.set(scale * (1 + sq), scale * (1 - sq), scale * (1 + sq));
      o.scan.visible = p.scanner;
      if (p.scanner) {
        o.scan.rotation.y = w.clock * 3;
        o.scan.position.y = 2 * RADIUS * 0.95 + 0.85 + (motion ? Math.sin(w.clock * 5) * 0.05 : 0);
      }
    });

    // particles
    const n = Math.min(MAXP, w.particles.length);
    for (let i = 0; i < n; i++) {
      const q = w.particles[i];
      const f = q.life / q.max;
      tmpV.set(q.x - HALF, 0.3 + Math.sin(Math.PI * Math.min(1, f)) * 0.45, q.y - HALF);
      tmpS.setScalar(Math.max(0.001, q.size * (1 - f)));
      tmpM.compose(tmpV, tmpQ.identity(), tmpS);
      parts.setMatrixAt(i, tmpM);
      parts.setColorAt(i, tmpC.set(q.color));
    }
    parts.count = n;
    parts.instanceMatrix.needsUpdate = true;
    if (parts.instanceColor) parts.instanceColor.needsUpdate = true;

    // confetti
    if (v.confetti && motion) {
      for (let i = 0; i < 3 && confetti.length < MAXC; i++)
        confetti.push({
          p: new THREE.Vector3((Math.random() - 0.5) * 12, 7 + Math.random() * 2, (Math.random() - 0.5) * 10),
          v: new THREE.Vector3((Math.random() - 0.5) * 0.8, -1.4 - Math.random() * 1.2, (Math.random() - 0.5) * 0.8),
          r: new THREE.Euler(Math.random() * 6, Math.random() * 6, 0),
          c: new THREE.Color(PLAYER_COLORS[Math.floor(Math.random() * 4)].fill),
        });
      confetti = confetti.filter((k) => k.p.y > -0.3);
      confetti.forEach((k, i) => {
        k.p.addScaledVector(k.v, dt);
        k.r.x += dt * 4;
        k.r.y += dt * 3;
        tmpM.compose(k.p, tmpQ.setFromEuler(k.r), tmpS.setScalar(1));
        conf.setMatrixAt(i, tmpM);
        conf.setColorAt(i, k.c);
      });
      conf.count = confetti.length;
      conf.instanceMatrix.needsUpdate = true;
      if (conf.instanceColor) conf.instanceColor.needsUpdate = true;
    } else {
      confetti = [];
      conf.count = 0;
    }

    return exposure;
  };
  return { scene, camera, surfaces: surfaces as Surfaces, sun, update };
}

/**
 * Mount the 3D board on a WebGLRenderer. (WebGPURenderer measured 2-3x slower on a 2019 MacBook's Iris GPU, so
 * WebGPU is used only offline, to bake the TSL textures in tools/bake.ts.) Returns null without WebGL.
 */
export function create3D(host: HTMLElement, replaces: HTMLCanvasElement): Renderer3D | null {
  let renderer: StageRenderer;
  const canvas = document.createElement("canvas");
  canvas.id = "stage3d";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", replaces.getAttribute("aria-label") ?? "Game board");
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    return null; // no WebGL: keep the 2D board
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const stage = createStage();
  const { drifting } = applyBakedTextures(stage.surfaces);
  host.insertBefore(canvas, replaces);
  replaces.style.display = "none";

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pr = renderer.getPixelRatio();
    if (canvas.width !== Math.round(w * pr) || canvas.height !== Math.round(h * pr)) renderer.setSize(w, h, false);
    return { w, h };
  }

  // adaptive quality: if frames run slow (weak GPU / software GL), drop shadows, then resolution
  let slowFrames = 0;
  let quality = 2;
  let lastFrame = performance.now();
  function adapt() {
    const t = performance.now();
    const ft = t - lastFrame;
    lastFrame = t;
    if (document.hidden || ft > 500) return; // tab switches are not slowness
    slowFrames = ft > 21 ? slowFrames + (ft > 60 ? 3 : 1) : Math.max(0, slowFrames - 0.5);
    if (slowFrames < 30 || quality === 0) return;
    slowFrames = 0;
    quality--;
    if (quality === 1) renderer.setPixelRatio(1);
    else {
      renderer.shadowMap.enabled = false;
      stage.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
    }
  }

  return (w: World, v: View) => {
    adapt();
    const { w: cw, h: ch } = resize();
    if (cw === 0 || ch === 0) return;
    renderer.toneMappingExposure = stage.update(w, v, cw, ch);
    if (!reducedMotion.matches) {
      const t = performance.now() / 1000;
      for (const d of drifting) d.offset.set(t * 0.006, t * 0.004);
    }
    renderer.render(stage.scene, stage.camera);
  };
}

/**
 * Procedural TSL textures, baked to JPEG by tools/bake.ts (tsl-textures on WebGPU). Each loads in the
 * background; until then the surface keeps its flat colour. Returns textures that drift slowly.
 */
export function applyBakedTextures(s: Surfaces) {
  const loader = new THREE.TextureLoader();
  const drifting: THREE.Texture[] = [];
  const pending: Promise<void>[] = [];
  const load = (name: string, apply: (t: THREE.Texture) => void) =>
    pending.push(new Promise<void>((done) => loader.load(`${import.meta.env.BASE_URL}textures/${name}.jpg`, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; // seamless when repeated or scrolled
      apply(t);
      done();
    }, undefined, () => done()))); // a missing texture just leaves the flat colour
  const skin = (m: THREE.Material | THREE.Material[], t: THREE.Texture) => {
    const mat = m as THREE.MeshStandardMaterial;
    mat.map = t;
    mat.color.set(0xffffff);
    mat.needsUpdate = true;
  };
  load("plaza", (t) => skin(s.plaza.material, t));
  load("grass", (t) => skin(s.grass, t));
  load("pond", (t) => {
    skin(s.pond.material, t);
    drifting.push(t);
  });
  load("pit", (t) => {
    const mat = s.pit.material as THREE.MeshStandardMaterial;
    skin(mat, t);
    mat.emissive.set(0xffffff);
    mat.emissiveMap = t; // the void glows faintly, so open trapdoors read as "encrypted", not just black
    mat.emissiveIntensity = 0.55;
    drifting.push(t);
  });
  load("road", (t) => {
    for (const r of s.roads) {
      const g = (r.geometry as THREE.BoxGeometry).parameters;
      const tex = t.clone();
      tex.repeat.set(g.width / 4, g.depth / 4);
      tex.needsUpdate = true;
      r.material = (r.material as THREE.MeshStandardMaterial).clone();
      skin(r.material, tex);
    }
  });
  return { drifting, ready: Promise.all(pending) };
}

function easeOutBack(x: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
function wrapAngle(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
