import { MAX_COINS, SURVIVE_POINTS } from "../config";

export type Scorable = { coinsRound: number; total: number; roundPoints: number; fell: boolean };

/** Mirrors `settleRound`: standing on a trap bit = fall (0 pts), else +3 + coins (capped at 20). */
export function applyFloor(players: Scorable[], positions: number[], floor: bigint): number {
  let mask = 0;
  players.forEach((p, i) => {
    const fell = ((floor >> BigInt(positions[i])) & 1n) === 1n;
    p.fell = fell;
    p.roundPoints = fell ? 0 : SURVIVE_POINTS + Math.min(MAX_COINS, p.coinsRound);
    p.total += p.roundPoints;
    if (fell) mask |= 1 << i;
  });
  return mask;
}

/** Last round's loser: lowest round points; ties → lowest total; then random. */
export function pickLoser(players: Scorable[], rand = Math.random): number {
  let best: number[] = [];
  players.forEach((p, i) => {
    if (!best.length) return void (best = [i]);
    const b = players[best[0]];
    if (p.roundPoints < b.roundPoints || (p.roundPoints === b.roundPoints && p.total < b.total)) best = [i];
    else if (p.roundPoints === b.roundPoints && p.total === b.total) best.push(i);
  });
  return best[Math.floor(rand() * best.length)];
}

/** Match winners (ties shared). */
export function winners(players: { total: number }[]): number[] {
  const top = Math.max(...players.map((p) => p.total));
  return players.map((p, i) => (p.total === top ? i : -1)).filter((i) => i >= 0);
}
