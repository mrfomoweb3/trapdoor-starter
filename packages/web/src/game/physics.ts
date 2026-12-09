import {
  ACCEL,
  COIN_RESPAWN,
  DASH_COOLDOWN,
  DASH_MULT,
  DASH_TIME,
  FRICTION,
  GRID,
  MAX_COINS,
  MAX_COINS_ON_BOARD,
  MAX_SPEED,
  PLAYER_COLORS,
  RADIUS,
  SCANNER_SPAWNS,
  SHOVE_IMPULSE,
} from "../config";
import type { PlayerInput } from "./input";
import { burst, spawnCoin, spawnScanner, type World } from "./world";

/** One fixed-timestep tick of play. Pure game rules; no chain, no rendering. */
export function stepPlay(w: World, inputs: PlayerInput[], dt: number) {
  w.t += dt;

  // timed spawns
  while (w.scannerSpawnsDone < SCANNER_SPAWNS.length && w.t >= SCANNER_SPAWNS[w.scannerSpawnsDone]) {
    spawnScanner(w);
    w.scannerSpawnsDone++;
  }
  for (let i = w.coinTimers.length - 1; i >= 0; i--) {
    w.coinTimers[i] -= dt;
    if (w.coinTimers[i] <= 0) {
      w.coinTimers.splice(i, 1);
      if (w.coins.length < MAX_COINS_ON_BOARD) spawnCoin(w);
    }
  }

  // movement
  w.players.forEach((p, i) => {
    const inp = inputs[i];
    p.dashCd = Math.max(0, p.dashCd - dt);
    if (inp.x || inp.y) {
      const l = Math.hypot(inp.x, inp.y) || 1;
      p.fx = inp.x / l;
      p.fy = inp.y / l;
    }
    if (inp.dash && p.dashCd <= 0) {
      p.dashT = DASH_TIME;
      p.dashCd = DASH_COOLDOWN;
      p.hitThisDash.clear();
      const dx = inp.x || inp.y ? inp.x : p.fx;
      const dy = inp.x || inp.y ? inp.y : p.fy;
      const l = Math.hypot(dx, dy) || 1;
      p.vx = (dx / l) * MAX_SPEED * DASH_MULT;
      p.vy = (dy / l) * MAX_SPEED * DASH_MULT;
      p.squash = 1;
      w.events.push({ type: "dash", slot: i });
    }
    if (p.dashT > 0) {
      p.dashT -= dt;
    } else {
      p.vx += inp.x * ACCEL * dt;
      p.vy += inp.y * ACCEL * dt;
      const speed = Math.hypot(p.vx, p.vy);
      const hasInput = inp.x !== 0 || inp.y !== 0;
      // top speed follows stick tilt: a half-tilted stick walks, it doesn't run
      const cap = MAX_SPEED * Math.min(1, Math.hypot(inp.x, inp.y));
      if (!hasInput || speed > cap) {
        // friction when idle; overspeed from shoves/dashes decays smoothly back to the cap
        const damp = Math.exp(-FRICTION * dt);
        const target = hasInput ? Math.max(cap, speed * damp) : speed * damp;
        const k = speed > 0 ? target / speed : 0;
        p.vx *= k;
        p.vy *= k;
      }
    }
    p.squash = Math.max(0, p.squash - dt * 5);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // walls
    if (p.x < RADIUS) (p.x = RADIUS), (p.vx = Math.abs(p.vx) * 0.2);
    if (p.x > GRID - RADIUS) (p.x = GRID - RADIUS), (p.vx = -Math.abs(p.vx) * 0.2);
    if (p.y < RADIUS) (p.y = RADIUS), (p.vy = Math.abs(p.vy) * 0.2);
    if (p.y > GRID - RADIUS) (p.y = GRID - RADIUS), (p.vy = -Math.abs(p.vy) * 0.2);
  });

  // player-player collisions and shoves
  const ps = w.players;
  for (let a = 0; a < ps.length; a++) {
    for (let b = a + 1; b < ps.length; b++) {
      const A = ps[a];
      const B = ps[b];
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const d = Math.hypot(dx, dy);
      if (d >= RADIUS * 2 || d === 0) continue;
      const nx = dx / d;
      const ny = dy / d;
      const overlap = RADIUS * 2 - d;
      A.x -= (nx * overlap) / 2;
      A.y -= (ny * overlap) / 2;
      B.x += (nx * overlap) / 2;
      B.y += (ny * overlap) / 2;
      const shove = (from: typeof A, to: typeof B, sx: number, sy: number) => {
        if (from.dashT <= 0 || from.hitThisDash.has(to.slot)) return;
        from.hitThisDash.add(to.slot);
        to.vx += sx * SHOVE_IMPULSE;
        to.vy += sy * SHOVE_IMPULSE;
        to.dashT = 0; // a shove cancels the victim's dash
        w.events.push({ type: "shove", from: from.slot, to: to.slot, strength: 1 });
        w.shake = Math.min(1, w.shake + 0.6);
        burst(w, (A.x + B.x) / 2, (A.y + B.y) / 2, "#ffffff", 8, 4);
      };
      shove(A, B, nx, ny);
      shove(B, A, -nx, -ny);
    }
  }

  // pickups
  for (const p of ps) {
    for (let i = w.coins.length - 1; i >= 0; i--) {
      const c = w.coins[i];
      if (Math.hypot(c.x - p.x, c.y - p.y) < RADIUS + 0.22) {
        w.coins.splice(i, 1);
        w.coinTimers.push(COIN_RESPAWN);
        p.coinsRound = Math.min(MAX_COINS, p.coinsRound + 1);
        w.events.push({ type: "coin", slot: p.slot });
        burst(w, c.x, c.y, "#ffd54a", 8, 2.5);
      }
    }
    if (!p.scanner) {
      for (let i = w.pickups.length - 1; i >= 0; i--) {
        const k = w.pickups[i];
        if (Math.hypot(k.x - p.x, k.y - p.y) < RADIUS + 0.28) {
          w.pickups.splice(i, 1);
          p.scanner = true;
          w.events.push({ type: "pickup", slot: p.slot });
          burst(w, k.x, k.y, "#39ff88", 12, 3);
        }
      }
    }
  }

  // scanner use
  ps.forEach((p, i) => {
    if (!inputs[i].scan || !p.scanner) return;
    const row = Math.min(GRID - 1, Math.max(0, Math.floor(p.y)));
    if (w.scans.some((s) => s.row === row)) {
      w.events.push({ type: "scanDenied", slot: i, reason: `Row ${row + 1} already scanned` });
      return;
    }
    p.scanner = false;
    w.scans.push({ row, bits: null, by: i, startedAt: w.clock });
    w.events.push({ type: "scan", slot: i, row });
  });

  stepParticles(w, dt);
  w.shake = Math.max(0, w.shake - dt * 2.5);
}

export function stepParticles(w: World, dt: number) {
  for (let i = w.particles.length - 1; i >= 0; i--) {
    const q = w.particles[i];
    q.life += dt;
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    q.vx *= 0.92;
    q.vy *= 0.92;
    if (q.life >= q.max) w.particles.splice(i, 1);
  }
}

export const playerColor = (slot: number) => PLAYER_COLORS[slot].fill;
