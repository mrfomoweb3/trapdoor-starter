import type { MatchLog } from "./log";
import { makeEmitter, type Referee } from "./referee";

/**
 * A chain referee that exists before the chain does. First visit → playing must take ≤20s (PRD A3), but
 * funding the session key, creating the match and arming round 1 are three Sepolia txs (~35s). None of
 * them has to finish before people start running around: the floor is invisible either way, and the
 * contract still requires it to be armed before positions lock. So round 1 starts at once, every call
 * here waits for the real referee, and only the buzzer waits if the chain is slower than the round.
 *
 * `started` rejects if the background start fails, so the game can say so right away, not at the buzzer.
 */
export class DeferredReferee implements Referee {
  readonly onchain = true;
  readonly started: Promise<void>;
  private inner: Referee | null = null;
  private ready: Promise<Referee>;
  private make: () => Promise<Referee>;
  private ev = makeEmitter();
  private placeholder: MatchLog;
  private active = false;
  private failed = false;

  constructor(make: () => Promise<Referee>, players: number, rounds: number, names: string[]) {
    this.placeholder = { mode: "chain", contract: "0x", players, roundsTotal: rounds, playerNames: names, rounds: [], startedAt: Date.now() };
    this.make = make;
    this.ready = this.start();
    this.started = this.ready.then(() => undefined);
    this.started.catch(() => undefined); // handled by whoever awaits `started`; avoid an unhandled rejection
  }

  /** One start attempt. A failure is not kept: the next call (e.g. "Try again" at the buzzer) starts over. */
  private start(): Promise<Referee> {
    const attempt = (async () => {
      if (!this.inner) {
        const r = await this.make();
        this.inner = r;
        if (this.active) r.activate?.();
        r.onChange(() => this.ev.emit());
      }
      await this.inner.begin(); // createMatch; itself retries after a failure
      this.inner.prearm(0);
      this.ev.emit();
      return this.inner;
    })();
    attempt.catch(() => {
      if (this.ready === attempt) this.failed = true;
    });
    return attempt;
  }

  private get(): Promise<Referee> {
    if (this.failed) {
      this.failed = false;
      this.ready = this.start();
    }
    return this.ready;
  }

  activate() {
    this.active = true;
    this.inner?.activate?.();
  }

  get log(): MatchLog {
    return this.inner?.log ?? this.placeholder;
  }

  begin(): Promise<void> {
    return Promise.resolve(); // already under way; see the constructor
  }
  prearm(index: number) {
    void this.get().then((r) => r.prearm(index)).catch(() => undefined);
  }
  async ensureArmed(index: number) {
    return (await this.get()).ensureArmed(index);
  }
  async sabotage(index: number, tiles: readonly [number, number, number]) {
    return (await this.get()).sabotage(index, tiles);
  }
  async scan(index: number, row: number) {
    return (await this.get()).scan(index, row);
  }
  async lock(index: number, positions: number[], coins: number[]) {
    return (await this.get()).lock(index, positions, coins);
  }
  async reveal(index: number) {
    return (await this.get()).reveal(index);
  }
  async settle(index: number) {
    return (await this.get()).settle(index);
  }
  onChange(fn: () => void) {
    return this.ev.on(fn);
  }
}
