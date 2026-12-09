import { GRID, ROUND_SECONDS, TILES } from "../config";
import { IDLE, type PlayerInput } from "./input";
import { knownTile, tileCenter, tileOf, type Personality, type Player, type World } from "./world";

// `speed` and `think` keep bots beatable but lively. Measured over 30 simulated rounds: at full speed a
// bot hits the 20-coin cap nearly every round; with these values Greedy averages ~15, Bully ~12.5,
// Cautious ~10, while a human moves up to ~1.7-2x faster.
const WEIGHTS: Record<Personality, { coin: number; safeAt: number; shovePerSec: number; trapFear: number; speed: number; think: number }> = {
  Greedy: { coin: 1.4, safeAt: 6, shovePerSec: 0.2, trapFear: 1.5, speed: 0.6, think: 1.1 },
  Cautious: { coin: 0.8, safeAt: 11, shovePerSec: 0.1, trapFear: 4, speed: 0.5, think: 1.3 },
  Bully: { coin: 1, safeAt: 8, shovePerSec: 0.6, trapFear: 2, speed: 0.56, think: 1.2 },
};

export const PERSONALITIES: Personality[] = ["Greedy", "Cautious", "Bully"];

/** Score for standing on tile t at the buzzer: known safe ≫ unknown ≫ known trap. */
function tileSafety(w: World, t: number): number {
  const k = knownTile(w, t);
  return k === 0 ? 2 : k === 1 ? -10 : 0;
}

function bestSafeTile(w: World, p: Player): number {
  let best = tileOf(p.x, p.y);
  let bestScore = -Infinity;
  for (let t = 0; t < TILES; t++) {
    const c = tileCenter(t);
    const crowd = w.players.filter((o) => o !== p && Math.hypot(o.x - c.x, o.y - c.y) < 0.9).length;
    const score = tileSafety(w, t) * 3 - Math.hypot(c.x - p.x, c.y - p.y) * 0.45 - crowd * 1.5;
    if (score > bestScore) (bestScore = score), (best = t);
  }
  return best;
}

/** Per-frame utility AI (PRD §3.7). */
export function botInput(w: World, p: Player, dt: number): PlayerInput {
  const wt = WEIGHTS[p.personality ?? "Greedy"];
  const timeLeft = ROUND_SECONDS - w.t;
  const out: PlayerInput = { ...IDLE };

  // 3. scan immediately if holding a scanner in an unscanned row
  const row = Math.floor(p.y);
  if (p.scanner && !w.scans.some((s) => s.row === row)) out.scan = true;

  // re-think a few times per second, not every frame (cheaper, and looks less robotic)
  p.botThinkT = (p.botThinkT ?? 0) - dt;
  if (p.botThinkT <= 0 || !p.botTarget) {
    p.botThinkT = wt.think + Math.random() * 0.3; // reaction time
    if (timeLeft < wt.safeAt) {
      // 2. late game: settle on the best known-safe tile
      p.botTarget = tileCenter(bestSafeTile(w, p));
    } else {
      // 1. nearest coin, discounted by known traps; scanners are attractive while unused
      let best: { x: number; y: number } | null = null;
      let bestScore = -Infinity;
      for (const c of w.coins) {
        const s = wt.coin * 3 - Math.hypot(c.x - p.x, c.y - p.y) + tileSafety(w, tileOf(c.x, c.y)) * 0.2 * wt.trapFear;
        if (s > bestScore) (bestScore = s), (best = c);
      }
      if (!p.scanner)
        for (const k of w.pickups) {
          const s = 4 - Math.hypot(k.x - p.x, k.y - p.y);
          if (s > bestScore) (bestScore = s), (best = k);
        }
      p.botTarget = best ?? tileCenter(bestSafeTile(w, p));
    }
  }

  // steer with arrival slowdown, plus a little wobble so bots don't look on rails
  const dx = p.botTarget.x - p.x;
  const dy = p.botTarget.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d > 0.08) {
    const speed = Math.min(1, d / 0.6) * (timeLeft < wt.safeAt ? 0.9 : wt.speed);
    const wob = Math.sin(w.clock * 3 + p.slot * 2) * 0.15;
    out.x = (dx / d) * speed + -dy / d * wob * speed;
    out.y = (dy / d) * speed + (dx / d) * wob * speed;
  }

  // 4. shove a nearby human sometimes
  const victim = w.players.find((o) => !o.isBot && !o.fell && Math.hypot(o.x - p.x, o.y - p.y) < 1.2);
  if (victim && p.dashCd <= 0 && Math.random() < wt.shovePerSec * dt) {
    const vx = victim.x - p.x;
    const vy = victim.y - p.y;
    const l = Math.hypot(vx, vy) || 1;
    out.x = vx / l;
    out.y = vy / l;
    out.dash = true;
  }
  return out;
}

/** Bot sabotage: three random tiles, weighted towards the centre (where people stand). */
export function botSabotageTiles(): [number, number, number] {
  const pick = () => {
    for (;;) {
      const t = Math.floor(Math.random() * TILES);
      const c = tileCenter(t);
      const dist = Math.hypot(c.x - GRID / 2, c.y - GRID / 2);
      if (Math.random() < 1 - dist / 6.5) return t;
    }
  };
  return [pick(), pick(), pick()];
}
