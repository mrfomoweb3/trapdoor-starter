import type { Hex } from "viem";
import * as chain from "./client";
import { encryptSabotage, getFhe, publicDecryptWithRetry, type Decrypted } from "./fhe";
import { emptyRound, saveLog, type MatchLog, type RoundLog } from "./log";
import { makeEmitter, type Referee } from "./referee";
import { CONTRACT_ADDRESS } from "../config";

type Armed = { roundId: bigint; floorHandle: Hex };

/**
 * Sepolia referee (PRD §7.5). Latency masking rules:
 *  - rounds are pre-armed in the background while the previous one is played;
 *  - only the buzzer → reveal step blocks the game (the freeze is diegetic);
 *  - settlement runs in the background, but round k+1 can only lock after round k settled (contract rule).
 */
export class ChainReferee implements Referee {
  readonly onchain = true;
  readonly log: MatchLog;
  private ev = makeEmitter();
  private matchId: bigint | null = null;
  private armed = new Map<number, Armed>();
  private armChain: Promise<unknown> = Promise.resolve();
  private settles = new Map<number, Promise<void>>();
  private decrypted = new Map<number, Decrypted>();
  // Sabotage runs in the background (encrypt + ZK proof + tx ≈ 30s on Sepolia). The contract only
  // allows it before any scan, so scans and the lock of that round wait for it, not the whole game.
  private sabotages = new Map<number, Promise<void>>();
  private user: Hex | null = null;
  private created: Promise<void> | null = null;
  private begun = false;
  private active = false;

  constructor(players: number, rounds: number, names: string[]) {
    this.log = { mode: "chain", contract: CONTRACT_ADDRESS as Hex, players, roundsTotal: rounds, playerNames: names, rounds: [], startedAt: Date.now() };
  }

  onChange(fn: () => void) {
    return this.ev.on(fn);
  }
  activate() {
    this.active = true;
    saveLog(this.log);
  }
  private changed() {
    if (this.active) saveLog(this.log); // a match prepared in the background must not clobber the live one
    this.ev.emit();
  }
  private round(i: number): RoundLog {
    return (this.log.rounds[i] ??= emptyRound(i));
  }
  private armedOrThrow(i: number): Armed {
    const a = this.armed.get(i);
    if (!a) throw new chain.ChainError("round", `round ${i + 1} is not armed`);
    return a;
  }
  /** Round 1 may still be arming while it's played; anything that needs its id waits here. */
  private async armedRound(i: number): Promise<Armed> {
    await this.ensureArmed(i);
    return this.armedOrThrow(i);
  }

  begin(): Promise<void> {
    this.begun = true;
    // A failed create (RPC down) is forgotten, so the next call after "Try again" creates the match afresh.
    this.created ??= this.create().catch((e) => {
      this.created = null;
      throw e;
    });
    return this.created;
  }

  private async create() {
    this.user = (await chain.getSigner()).address;
    void getFhe().catch(() => undefined); // warm the SDK while the match is created
    const m = await chain.createMatch(this.log.players, this.log.roundsTotal);
    this.matchId = m.matchId;
    this.log.matchId = m.matchId.toString();
    this.log.createTx = m.hash;
    this.changed();
    // Round 1 is armed by the caller (prearm / ensureArmed); scan, sabotage and lock wait for it themselves.
  }

  prearm(index: number) {
    if (index < this.log.roundsTotal) this.ensureArmed(index).catch(() => undefined); // retried by ensureArmed later
  }

  /** Arms rounds strictly in order up to `index`. Recorded by the index in the RoundArmed event. */
  ensureArmed(index: number): Promise<void> {
    if (this.armed.has(index)) return Promise.resolve();
    if (this.matchId === null) {
      // taken before createMatch confirmed: wait for it (a failed create rejects here too)
      if (!this.begun) return Promise.reject(new chain.ChainError("round", "the match isn't created yet"));
      return this.begin().then(() => this.ensureArmed(index));
    }
    const run = this.armChain.then(async () => {
      while (!this.armed.has(index)) {
        const r = await chain.armRound(this.matchId!);
        const i = Number(r.index);
        this.armed.set(i, { roundId: r.roundId, floorHandle: r.floorHandle });
        Object.assign(this.round(i), { roundId: r.roundId.toString(), armTx: r.hash, floorHandle: r.floorHandle });
        this.round(i).timings.armMs = r.ms;
        this.changed();
      }
    });
    this.armChain = run.catch(() => undefined);
    return run;
  }

  sabotage(index: number, tiles: readonly [number, number, number]): Promise<void> {
    const p = (async () => {
      const { roundId } = await this.armedRound(index);
      const t0 = performance.now();
      const enc = await encryptSabotage(CONTRACT_ADDRESS as Hex, this.user!, tiles);
      const r = await chain.sabotage(roundId, enc.handles, enc.proof);
      Object.assign(this.round(index), { sabotaged: true, sabotageTx: r.hash });
      this.round(index).timings.sabotageMs = performance.now() - t0;
      this.changed();
    })();
    this.sabotages.set(index, p);
    return p;
  }

  /** Waits for a pending sabotage of this round. A failed sabotage doesn't block the round. */
  private async sabotageSettled(index: number) {
    await this.sabotages.get(index)?.catch(() => undefined);
  }

  async scan(index: number, row: number) {
    const entry = { row } as RoundLog["scans"][number];
    this.round(index).scans.push(entry);
    this.changed();
    const t0 = performance.now();
    try {
      const { roundId } = await this.armedRound(index);
      await this.sabotageSettled(index); // contract: sabotage must land before any scan
      const s = await chain.scanRow(roundId, row);
      entry.tx = s.hash;
      this.changed();
      const d = await publicDecryptWithRetry(s.rowHandle);
      entry.bits = Number(d.value & 0xffn);
      entry.ms = performance.now() - t0;
      this.changed();
      return entry.bits;
    } catch (e) {
      entry.error = chain.shortError(e);
      this.changed();
      throw e;
    }
  }

  async lock(index: number, positions: number[], coins: number[]) {
    const { roundId } = await this.armedRound(index);
    if (index > 0) await this.settle(index - 1); // contract: rounds lock strictly in order
    await this.sabotageSettled(index);
    const r = await chain.lockRound(roundId, positions, coins);
    // Sabotage replaces the floor ciphertext, and lock makes only the *current* floor publicly decryptable,
    // so reveal and settle must use the handle from RoundLocked, not the one from arming.
    this.armed.set(index, { roundId, floorHandle: r.floorHandle });
    Object.assign(this.round(index), { lockTx: r.hash, positions, coins, floorHandle: r.floorHandle });
    this.round(index).timings.lockMs = r.ms;
    this.changed();
  }

  async reveal(index: number) {
    const cached = this.decrypted.get(index);
    if (cached) return cached.value;
    const { floorHandle } = this.armedOrThrow(index);
    const d = await publicDecryptWithRetry(floorHandle);
    this.decrypted.set(index, d);
    this.round(index).revealedFloor = d.value.toString();
    this.round(index).timings.decryptMs = d.ms;
    this.changed();
    return d.value;
  }

  settle(index: number): Promise<void> {
    const existing = this.settles.get(index);
    if (existing) return existing;
    const p = (async () => {
      const { roundId } = this.armedOrThrow(index);
      const d = this.decrypted.get(index) ?? (await this.reveal(index), this.decrypted.get(index)!);
      const r = await chain.settleRound(roundId, d.abi, d.proof);
      Object.assign(this.round(index), {
        settleTx: r.hash,
        fellMaskChain: r.fellMask,
        scoresChain: r.scores,
        revealedFloor: r.floor.toString(),
        settleError: undefined,
      });
      this.round(index).timings.settleMs = r.ms;
      this.changed();
    })();
    this.settles.set(index, p);
    p.catch((e) => {
      this.settles.delete(index); // allow retry
      this.round(index).settleError = chain.shortError(e);
      this.changed();
    });
    return p;
  }
}

/**
 * After a refresh: anything locked but not settled is settled now (settlement is permissionless).
 * Returns the number of rounds that were settled.
 */
export async function resumeSettlement(log: MatchLog, onUpdate: () => void): Promise<number> {
  if (log.mode !== "chain") return 0;
  let n = 0;
  for (const r of log.rounds) {
    if (!r.lockTx || r.settleTx || !r.roundId) continue;
    const roundId = BigInt(r.roundId);
    const state = await chain.readRound(roundId);
    if (state.state === 3) {
      Object.assign(r, { revealedFloor: state.revealedFloor.toString(), fellMaskChain: state.fellMask });
    } else if (state.state === 2) {
      const handle = await chain.readFloorHandle(roundId);
      const d = await publicDecryptWithRetry(handle);
      const s = await chain.settleRound(roundId, d.abi, d.proof);
      Object.assign(r, { settleTx: s.hash, fellMaskChain: s.fellMask, scoresChain: s.scores, revealedFloor: s.floor.toString() });
      n++;
    }
    saveLog(log);
    onUpdate();
  }
  return n;
}
