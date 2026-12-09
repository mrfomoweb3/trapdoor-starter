import type { Hex } from "viem";

export type ScanLog = { row: number; bits?: number; tx?: Hex; ms?: number; error?: string };

export type RoundLog = {
  index: number;
  roundId?: string; // bigint as string (sessionStorage-safe)
  armTx?: Hex;
  floorHandle?: Hex;
  sabotaged: boolean;
  sabotageTx?: Hex;
  scans: ScanLog[];
  lockTx?: Hex;
  positions?: number[];
  coins?: number[];
  revealedFloor?: string; // KMS-signed cleartext, bigint as string
  settleTx?: Hex;
  fellMaskChain?: number;
  scoresChain?: number[];
  settleError?: string;
  timings: { armMs?: number; sabotageMs?: number; lockMs?: number; decryptMs?: number; settleMs?: number; buzzerToDropMs?: number };
};

export type MatchLog = {
  mode: "chain" | "practice";
  contract?: Hex;
  matchId?: string;
  createTx?: Hex;
  players: number;
  roundsTotal: number;
  playerNames: string[];
  rounds: RoundLog[];
  startedAt: number;
};

const STORE = "trapdoor.match";

export function saveLog(log: MatchLog) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(log));
  } catch {
    /* storage unavailable: memory only */
  }
}

export function loadLog(): MatchLog | null {
  try {
    const raw = sessionStorage.getItem(STORE);
    return raw ? (JSON.parse(raw) as MatchLog) : null;
  } catch {
    return null;
  }
}

export function emptyRound(index: number): RoundLog {
  return { index, sabotaged: false, scans: [], timings: {} };
}

/** Recompute fallers from a revealed floor, exactly like `settleRound` does onchain. */
export function fellMaskFor(floor: bigint, positions: number[]): number {
  let mask = 0;
  positions.forEach((pos, p) => {
    if ((floor >> BigInt(pos)) & 1n) mask |= 1 << p;
  });
  return mask;
}

export const rowBitsOf = (floor: bigint, row: number) => Number((floor >> BigInt(row * 8)) & 0xffn);
