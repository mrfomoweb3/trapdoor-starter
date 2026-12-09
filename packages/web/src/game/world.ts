import { GRID, MAX_COINS_ON_BOARD, PLAYER_COLORS, RADIUS } from "../config";
import type { Device } from "./input";

export type Personality = "Greedy" | "Cautious" | "Bully";

export type Player = {
  slot: number; // 0..3, also the onchain player index
  name: string;
  isBot: boolean;
  personality?: Personality;
  device: Device | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number; // facing
  fy: number;
  dashT: number;
  dashCd: number;
  hitThisDash: Set<number>;
  coinsRound: number;
  scanner: boolean;
  total: number;
  roundPoints: number;
  fell: boolean;
  fallT: number;
  squash: number;
  // bot memory
  botTarget?: { x: number; y: number };
  botThinkT?: number;
};

export type Coin = { x: number; y: number; born: number };
export type Pickup = { x: number; y: number; born: number };
export type ScanState = { row: number; bits: number | null; by: number; startedAt: number };

export type WorldEvent =
  | { type: "coin"; slot: number }
  | { type: "dash"; slot: number }
  | { type: "shove"; from: number; to: number; strength: number }
  | { type: "pickup"; slot: number }
  | { type: "scan"; slot: number; row: number }
  | { type: "scanDenied"; slot: number; reason: string };

export type Particle = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number };

export type World = {
  players: Player[];
  coins: Coin[];
  pickups: Pickup[];
  coinTimers: number[];
  scannerSpawnsDone: number;
  scans: ScanState[];
  t: number; // seconds into PLAY
  clock: number; // monotonic seconds, for animation
  events: WorldEvent[];
  particles: Particle[];
  shake: number;
  revealFloor: bigint | null;
  sabotagePicks: number[];
};

export const tileOf = (x: number, y: number) => {
  const c = Math.min(GRID - 1, Math.max(0, Math.floor(x)));
  const r = Math.min(GRID - 1, Math.max(0, Math.floor(y)));
  return r * GRID + c;
};
export const tileCenter = (t: number) => ({ x: (t % GRID) + 0.5, y: Math.floor(t / GRID) + 0.5 });
export const randInt = (n: number) => Math.floor(Math.random() * n);

const SPAWNS = [
  { x: 1.5, y: 1.5 },
  { x: 6.5, y: 6.5 },
  { x: 6.5, y: 1.5 },
  { x: 1.5, y: 6.5 },
];

export function makePlayer(slot: number, isBot: boolean, device: Device | null, personality?: Personality): Player {
  const c = PLAYER_COLORS[slot];
  return {
    slot,
    name: isBot ? `${c.name} bot` : c.name,
    isBot,
    personality,
    device,
    x: SPAWNS[slot].x,
    y: SPAWNS[slot].y,
    vx: 0,
    vy: 0,
    fx: 0,
    fy: 1,
    dashT: 0,
    dashCd: 0,
    hitThisDash: new Set(),
    coinsRound: 0,
    scanner: false,
    total: 0,
    roundPoints: 0,
    fell: false,
    fallT: 0,
    squash: 0,
  };
}

export function makeWorld(players: Player[]): World {
  return {
    players,
    coins: [],
    pickups: [],
    coinTimers: [],
    scannerSpawnsDone: 0,
    scans: [],
    t: 0,
    clock: 0,
    events: [],
    particles: [],
    shake: 0,
    revealFloor: null,
    sabotagePicks: [],
  };
}

/** Reset per-round state; totals carry over. */
export function resetRound(w: World) {
  w.players.forEach((p, i) => {
    Object.assign(p, { x: SPAWNS[i].x, y: SPAWNS[i].y, vx: 0, vy: 0, dashT: 0, dashCd: 0, coinsRound: 0, scanner: false, fell: false, fallT: 0, roundPoints: 0 });
    p.hitThisDash.clear();
    p.botTarget = undefined;
  });
  w.coins = [];
  w.pickups = [];
  w.coinTimers = [];
  w.scannerSpawnsDone = 0;
  w.scans = [];
  w.t = 0;
  w.events = [];
  w.revealFloor = null;
  w.sabotagePicks = [];
  for (let i = 0; i < MAX_COINS_ON_BOARD; i++) spawnCoin(w);
}

function freeTile(w: World): { x: number; y: number } {
  for (let tries = 0; tries < 40; tries++) {
    const t = randInt(GRID * GRID);
    const c = tileCenter(t);
    const busy =
      w.coins.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < 0.5) ||
      w.pickups.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < 0.5) ||
      w.players.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < RADIUS + 0.6);
    if (!busy) return c;
  }
  return tileCenter(randInt(GRID * GRID));
}

export function spawnCoin(w: World) {
  const c = freeTile(w);
  w.coins.push({ ...c, born: w.clock });
}
export function spawnScanner(w: World) {
  const c = freeTile(w);
  w.pickups.push({ ...c, born: w.clock });
}

export function burst(w: World, x: number, y: number, color: string, n = 10, speed = 3) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = speed * (0.4 + Math.random() * 0.8);
    w.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 0.4 + Math.random() * 0.4, color, size: 0.05 + Math.random() * 0.05 });
  }
}

/** Trap bits known from scans: 1 = trap, 0 = safe, undefined = unknown. */
export function knownTile(w: World, t: number): 0 | 1 | undefined {
  const row = Math.floor(t / GRID);
  const s = w.scans.find((s) => s.row === row && s.bits !== null);
  if (!s || s.bits === null) return undefined;
  return ((s.bits >> (t % GRID)) & 1) as 0 | 1;
}
