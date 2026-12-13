import type { MatchLog } from "./log";

/**
 * The referee owns the floor. The game loop only ever talks to this interface, so the same game runs
 * against Sepolia (ChainReferee) or a clearly-labelled local practice floor (PracticeReferee).
 */
export interface Referee {
  readonly onchain: boolean;
  readonly log: MatchLog;
  /** createMatch + arm round 0 */
  begin(): Promise<void>;
  /** Fire-and-forget arming of a later round, to hide latency. */
  prearm(index: number): void;
  /** Resolves once round `index` has a floor. */
  ensureArmed(index: number): Promise<void>;
  sabotage(index: number, tiles: readonly [number, number, number]): Promise<void>;
  /** Returns the 8 trap bits of `row` (bit c = column c). */
  scan(index: number, row: number): Promise<number>;
  /** Buzzer: commit positions (tile per player) and coins. */
  lock(index: number, positions: number[], coins: number[]): Promise<void>;
  /** The full floor bitmap after lock. */
  reveal(index: number): Promise<bigint>;
  /** Proof-verified settlement; may run in the background. */
  settle(index: number): Promise<void>;
  /**
   * This is now the match being played: from here on its log is persisted (for the Verify panel and
   * settle-after-refresh). A referee prepared in the background must not overwrite the live match's log.
   */
  activate?(): void;
  /** Subscribe to log changes (Verify panel, badges). */
  onChange(fn: () => void): () => void;
}

export function makeEmitter() {
  const subs = new Set<() => void>();
  return {
    on(fn: () => void) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    emit() {
      for (const fn of subs) fn();
    },
  };
}
