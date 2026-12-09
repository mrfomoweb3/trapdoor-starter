import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake chain that enforces Trapdoor.sol's ordering rules, so the referee's latency tricks are
// checked against the same constraints the real contract has.
const chain = vi.hoisted(() => {
  const s = {
    armed: 0,
    settled: 0,
    calls: [] as string[],
    settleFailures: 0,
    lockGate: null as Promise<void> | null,
    scanFails: false,
    scansDone: new Set<number>(),
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  class ChainError extends Error {}
  return {
    s,
    ChainError,
    shortError: (e: unknown) => (e as Error).message,
    getSigner: async () => ({ address: "0x00000000000000000000000000000000000000aa", injected: false }),
    createMatch: async () => (s.calls.push("createMatch"), { matchId: 1n, hash: "0xc0", ms: 1 }),
    armRound: async () => {
      await tick();
      const index = s.armed++;
      s.calls.push(`arm:${index}`);
      return { roundId: BigInt(index + 1), index, floorHandle: `0xf${index}`, hash: `0xa${index}`, ms: 1, gas: 0n };
    },
    sabotage: async (roundId: bigint) => {
      if (s.scansDone.has(Number(roundId))) throw new ChainError("BadState: sabotage after scan");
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
      return { floorHandle: `0xf${Number(roundId) - 1}`, hash: "0x10", ms: 1, gas: 0n };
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
    fhe.decrypts.push(h);
    return { value: h.startsWith("0x5") ? 0b1010n : 0b10n, abi: "0xab", proof: "0xpr", ms: 1, attempts: 1 };
  },
}));

import { ChainReferee } from "../src/chain/roundFlow";

const ref = () => new ChainReferee(2, 3, ["A", "B"]);

beforeEach(() => {
  Object.assign(chain.s, { armed: 0, settled: 0, calls: [], settleFailures: 0, lockGate: null, scanFails: false, scansDone: new Set() });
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
});
