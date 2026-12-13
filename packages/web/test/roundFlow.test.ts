import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake chain that enforces Trapdoor.sol's ordering rules, so the referee's latency tricks are
// checked against the same constraints the real contract has.
const chain = vi.hoisted(() => {
  const s = {
    createFails: 0,
    armed: 0,
    settled: 0,
    calls: [] as string[],
    settleFailures: 0,
    lockGate: null as Promise<void> | null,
    scanFails: false,
    scansDone: new Set<number>(),
    sabotaged: new Set<number>(),
    decryptable: new Set<string>(),
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  class ChainError extends Error {}
  return {
    s,
    ChainError,
    shortError: (e: unknown) => (e as Error).message,
    getSigner: async () => ({ address: "0x00000000000000000000000000000000000000aa", injected: false }),
    createMatch: async () => {
      if (s.createFails > 0) {
        s.createFails--;
        throw new Error("HTTP request failed.");
      }
      return s.calls.push("createMatch"), { matchId: 1n, hash: "0xc0", ms: 1 };
    },
    armRound: async () => {
      await tick();
      const index = s.armed++;
      s.calls.push(`arm:${index}`);
      return { roundId: BigInt(index + 1), index, floorHandle: `0xf${index}`, hash: `0xa${index}`, ms: 1, gas: 0n };
    },
    sabotage: async (roundId: bigint) => {
      await new Promise((r) => setTimeout(r, 40)); // encrypt + proof + tx is slow
      if (s.scansDone.has(Number(roundId))) throw new ChainError("BadState: sabotage after scan");
      s.sabotaged.add(Number(roundId));
      s.calls.push(`sabotage:${roundId}`);
      return { hash: "0x5a", ms: 1, gas: 0n };
    },
    scanRow: async (roundId: bigint, row: number) => {
      if (s.scanFails) throw new ChainError("scan reverted");
      s.scansDone.add(Number(roundId));
      s.calls.push(`scan:${roundId}:${row}`);
      return { rowHandle: `0x5${row}`, hash: "0x5c", ms: 1, gas: 0n };
    },
    lockRound: async (roundId: bigint) => {
      if (s.lockGate) await s.lockGate;
      // contract: r.index == m.roundsSettled
      if (Number(roundId) - 1 !== s.settled) throw new ChainError(`BadState: lock ${roundId} with ${s.settled} settled`);
      s.calls.push(`lock:${roundId}`);
      // like Trapdoor.sol: sabotage replaced the floor ciphertext; only the current one becomes decryptable
      const floorHandle = s.sabotaged.has(Number(roundId)) ? `0xfs${Number(roundId) - 1}` : `0xf${Number(roundId) - 1}`;
      s.decryptable.add(floorHandle);
      return { floorHandle, hash: "0x10", ms: 1, gas: 0n };
    },
    settleRound: async (roundId: bigint) => {
      await tick();
      if (s.settleFailures > 0) {
        s.settleFailures--;
        throw new ChainError("rpc timeout");
      }
      s.settled++;
      s.calls.push(`settle:${roundId}`);
      return { hash: "0x5e", ms: 1, floor: 0b10n, fellMask: 0, scores: [3, 3], gas: 0n };
    },
    readRound: async () => ({}),
    readFloorHandle: async () => "0x0",
  };
});
vi.mock("../src/chain/client", () => chain);

const fhe = vi.hoisted(() => ({ decrypts: [] as string[] }));
vi.mock("../src/chain/fhe", () => ({
  getFhe: async () => ({}),
  encryptSabotage: async () => ({ handles: ["0x1", "0x2", "0x3"], proof: "0x4" }),
  publicDecryptWithRetry: async (h: string) => {
    if (h.startsWith("0xf") && !chain.s.decryptable.has(h)) throw new Error(`Handle ${h} is not allowed for public decryption`);
    fhe.decrypts.push(h);
    return { value: h.startsWith("0x5") ? 0b1010n : 0b10n, abi: "0xab", proof: "0xpr", ms: 1, attempts: 1 };
  },
}));

import { ChainReferee } from "../src/chain/roundFlow";
import { DeferredReferee } from "../src/chain/deferred";

const ref = () => new ChainReferee(2, 3, ["A", "B"]);

beforeEach(() => {
  Object.assign(chain.s, { createFails: 0, armed: 0, settled: 0, calls: [], settleFailures: 0, lockGate: null, scanFails: false, scansDone: new Set(), sabotaged: new Set(), decryptable: new Set() });
  fhe.decrypts.length = 0;
});

describe("ChainReferee", () => {
  it("pre-arms in order and maps rounds by the RoundArmed index, never twice", async () => {
    const r = ref();
    await r.begin();
    r.prearm(2); // jumping ahead must still arm 1 before 2
    r.prearm(1);
    await Promise.all([r.ensureArmed(1), r.ensureArmed(2)]);
    expect(chain.s.calls.filter((c) => c.startsWith("arm"))).toEqual(["arm:0", "arm:1", "arm:2"]);
    expect(r.log.rounds.map((x) => x.roundId)).toEqual(["1", "2", "3"]);
  });

  it("does not pre-arm past the match length", async () => {
    const r = ref();
    await r.begin();
    await r.ensureArmed(0);
    r.prearm(3);
    await new Promise((res) => setTimeout(res, 30));
    expect(chain.s.armed).toBe(1);
  });

  it("round k+1 only locks after round k settled (contract order), with settle in the background", async () => {
    const r = ref();
    await r.begin();
    await r.ensureArmed(1);
    await r.lock(0, [0, 1], [0, 0]);
    await r.reveal(0);
    void r.settle(0); // background, not awaited
    await r.lock(1, [2, 3], [1, 1]); // must wait for settle(0) or the fake contract throws
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "arm:1", "lock:1", "settle:1", "lock:2"]);
  });

  it("a failed settle is recorded and retried by the next lock", async () => {
    const r = ref();
    await r.begin();
    await r.ensureArmed(1);
    await r.lock(0, [0, 1], [0, 0]);
    await r.reveal(0);
    chain.s.settleFailures = 1;
    await expect(r.settle(0)).rejects.toThrow("rpc timeout");
    expect(r.log.rounds[0].settleError).toBe("rpc timeout");
    await r.lock(1, [0, 1], [0, 0]);
    expect(r.log.rounds[0].settleTx).toBe("0x5e");
    expect(r.log.rounds[0].settleError).toBeUndefined();
  });

  it("reveal is decrypted once and reused by settle", async () => {
    const r = ref();
    await r.begin();
    await r.lock(0, [0, 1], [0, 0]);
    expect(await r.reveal(0)).toBe(0b10n);
    await r.settle(0);
    expect(fhe.decrypts).toEqual(["0xf0"]);
    expect(r.log.rounds[0]).toMatchObject({ revealedFloor: "2", fellMaskChain: 0, lockTx: "0x10" });
  });

  it("background sabotage: a scan requested meanwhile waits for it (contract: no sabotage after a scan)", async () => {
    const r = ref();
    await r.begin();
    const sab = r.sabotage(0, [1, 2, 3]); // not awaited, like the game does
    const bits = await r.scan(0, 2);
    await sab;
    expect(bits).toBe(0b1010);
    const order = chain.s.calls.filter((c) => c.startsWith("sabotage") || c.startsWith("scan"));
    expect(order).toEqual(["sabotage:1", "scan:1:2"]);
  });

  it("sabotage goes before scans; scans log bits, failures log an error", async () => {
    const r = ref();
    await r.begin();
    await r.sabotage(0, [9, 27, 54]);
    expect(await r.scan(0, 3)).toBe(0b1010);
    chain.s.scanFails = true;
    await expect(r.scan(0, 4)).rejects.toThrow("scan reverted");
    expect(r.log.rounds[0].scans).toEqual([
      expect.objectContaining({ row: 3, bits: 0b1010 }),
      expect.objectContaining({ row: 4, error: "scan reverted" }),
    ]);
    expect(r.log.rounds[0].sabotaged).toBe(true);
  });

  it("begin only creates the match; a scan or lock during an unarmed round 1 arms it first", async () => {
    const r = ref();
    await r.begin();
    expect(chain.s.calls).toEqual(["createMatch"]);
    const bits = await r.scan(0, 2);
    expect(bits).toBe(0b1010);
    await r.lock(0, [0, 1], [0, 0]);
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "scan:1:2", "lock:1"]);
  });
  it("a createMatch that failed (RPC down) is tried again by the next call, not cached", async () => {
    const r = ref();
    chain.s.createFails = 1;
    await expect(r.begin()).rejects.toThrow("HTTP request failed");
    await r.lock(0, [0, 1], [0, 0]); // "Try again" at the buzzer
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "lock:1"]);
  });
  it("a lock requested while createMatch is still in flight waits for it", async () => {
    const r = ref();
    const begun = r.begin(); // not awaited: a prepared match taken early
    await r.lock(0, [0, 1], [0, 0]);
    await begun;
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "lock:1"]);
  });
  it("after a sabotage, reveal and settle use the floor handle from lock, not from arming", async () => {
    const r = ref();
    await r.begin();
    await r.ensureArmed(0);
    await r.sabotage(0, [1, 2, 3]);
    await r.lock(0, [0, 1], [0, 0]);
    await r.reveal(0);
    await r.settle(0);
    expect(fhe.decrypts).toEqual(["0xfs0"]);
    expect(chain.s.calls.at(-1)).toBe("settle:1");
  });
});

describe("DeferredReferee (round 1 starts before the chain is ready)", () => {
  it("queues calls until the match exists, then runs them in contract order", async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const d = new DeferredReferee(async () => (await gate, ref()), 2, 3, ["A", "B"]);
    await d.begin(); // resolves at once: play starts now
    const lock = d.lock(0, [0, 1], [0, 0]); // the buzzer came before the chain was ready
    await new Promise((res) => setTimeout(res, 20));
    expect(chain.s.calls).toEqual([]);
    expect(d.log.rounds).toEqual([]); // placeholder log until the real referee exists
    release();
    await lock;
    await d.started;
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "lock:1"]);
    expect(d.log.matchId).toBe("1");
  });

  it("reports a failed start through `started`, and later calls fail too", async () => {
    const d = new DeferredReferee(async () => {
      throw new Error("funder_empty");
    }, 2, 3, ["A", "B"]);
    await expect(d.started).rejects.toThrow("funder_empty");
    await expect(d.scan(0, 1)).rejects.toThrow("funder_empty");
  });
  it("after a failed start, the next call starts again instead of failing forever", async () => {
    chain.s.createFails = 1;
    const d = new DeferredReferee(async () => ref(), 2, 3, ["A", "B"]);
    await expect(d.started).rejects.toThrow("HTTP request failed");
    await d.lock(0, [0, 1], [0, 0]);
    expect(chain.s.calls).toEqual(["createMatch", "arm:0", "lock:1"]);
  });
});

describe("match log persistence", () => {
  it("only the active match writes the stored log; a background-prepared one never clobbers it", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null });
    const live = ref();
    live.activate();
    await live.begin();
    await live.ensureArmed(0);
    await live.lock(0, [0, 1], [0, 0]);
    const spare = ref(); // e.g. the solo match pre-created for a rematch
    await spare.begin(); // createMatch updates its log, which used to be written over the live one
    const saved = JSON.parse(store.get("trapdoor.match")!);
    expect(saved.rounds[0].lockTx).toBe("0x10"); // still the live match
    vi.unstubAllGlobals();
  });
});

