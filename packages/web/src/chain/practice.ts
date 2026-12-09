import { emptyRound, fellMaskFor, type MatchLog } from "./log";
import { makeEmitter, type Referee } from "./referee";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function randomU64(): bigint {
  const a = new BigUint64Array(1);
  crypto.getRandomValues(a);
  return a[0];
}

/** Local floor, NOT onchain. Used when funding/chain is unavailable; always labelled in the UI. */
export class PracticeReferee implements Referee {
  readonly onchain = false;
  readonly log: MatchLog;
  private floors: bigint[] = [];
  private ev = makeEmitter();

  constructor(players: number, rounds: number, names: string[]) {
    this.log = { mode: "practice", players, roundsTotal: rounds, playerNames: names, rounds: [], startedAt: Date.now() };
  }
  onChange(fn: () => void) {
    return this.ev.on(fn);
  }
  private round(i: number) {
    return (this.log.rounds[i] ??= emptyRound(i));
  }
  async begin() {
    await this.ensureArmed(0);
  }
  prearm(index: number) {
    void this.ensureArmed(index);
  }
  async ensureArmed(index: number) {
    if (this.floors[index] === undefined) this.floors[index] = randomU64() & randomU64(); // p(trap) = 1/4, like the contract
    this.round(index);
  }
  async sabotage(index: number, tiles: readonly [number, number, number]) {
    await wait(600);
    for (const t of tiles) this.floors[index] |= 1n << BigInt(t & 63);
    this.round(index).sabotaged = true;
    this.ev.emit();
  }
  async scan(index: number, row: number) {
    await wait(1400);
    const bits = Number((this.floors[index] >> BigInt(row * 8)) & 0xffn);
    this.round(index).scans.push({ row, bits });
    this.ev.emit();
    return bits;
  }
  async lock(index: number, positions: number[], coins: number[]) {
    Object.assign(this.round(index), { positions, coins });
  }
  async reveal(index: number) {
    await wait(1800);
    const r = this.round(index);
    r.revealedFloor = this.floors[index].toString();
    r.fellMaskChain = fellMaskFor(this.floors[index], r.positions ?? []);
    this.ev.emit();
    return this.floors[index];
  }
  async settle() {
    /* nothing to settle offchain */
  }
}
