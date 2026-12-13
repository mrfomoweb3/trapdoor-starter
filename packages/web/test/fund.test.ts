import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake Sepolia: balances per address, a send counter, and an optional failure.
const chain = vi.hoisted(() => ({ balances: new Map<string, bigint>(), sends: 0, sendDelay: 0, fail: "" as string }));

vi.mock("viem", async (orig) => {
  const real = await orig<typeof import("viem")>();
  return {
    ...real,
    createPublicClient: () => ({
      getBalance: async ({ address }: { address: string }) => chain.balances.get(address.toLowerCase()) ?? 0n,
      waitForTransactionReceipt: async () => ({ status: "success" }),
    }),
    createWalletClient: () => ({
      sendTransaction: async () => {
        if (chain.fail) throw new Error(chain.fail);
        await new Promise((r) => setTimeout(r, chain.sendDelay));
        chain.sends++;
        return "0xabc";
      },
    }),
  };
});

const { default: handler, __resetFundLimits } = await import("../api/fund");

const KEY = "0x" + "11".repeat(32);
const addr = (n: number) => "0x" + n.toString(16).padStart(40, "0");

function call(body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ code: number; body: Record<string, unknown> }>((resolve) => {
    let code = 200;
    const res = {
      status(c: number) {
        code = c;
        return res;
      },
      json(b: unknown) {
        resolve({ code, body: b as Record<string, unknown> });
      },
    };
    void handler({ method: "POST", headers: { origin: "https://trapdoor.example", host: "trapdoor.example", "x-forwarded-for": "1.2.3.4", ...headers }, body }, res);
  });
}

beforeEach(() => {
  process.env.FUNDER_PRIVATE_KEY = KEY;
  delete process.env.ALLOWED_ORIGINS;
  chain.balances.clear();
  chain.sends = 0;
  chain.sendDelay = 0;
  chain.fail = "";
  __resetFundLimits();
});

describe("/api/fund", () => {
  it("tops up an empty session key", async () => {
    const r = await call({ address: addr(1) });
    expect(r).toEqual({ code: 200, body: { funded: true, hash: "0xabc" } });
    expect(chain.sends).toBe(1);
  });

  it("does not fund an address that already has gas", async () => {
    chain.balances.set(addr(2), 10n ** 17n);
    const r = await call({ address: addr(2) });
    expect(r.body.funded).toBe(false);
    expect(chain.sends).toBe(0);
  });

  it("rejects bad input and foreign origins", async () => {
    expect((await call({ address: "nope" })).code).toBe(400);
    expect((await call({ address: addr(3) }, { origin: "https://evil.example" })).body.error).toBe("origin");
    expect((await call({ address: addr(3) }, { origin: "" })).body.error).toBe("origin");
    process.env.ALLOWED_ORIGINS = "https://evil.example";
    expect((await call({ address: addr(3) }, { origin: "https://evil.example" })).code).toBe(200);
  });

  it("limits each IP to 3 top-ups an hour, even when the requests arrive at once", async () => {
    chain.sendDelay = 20;
    const rs = await Promise.all([1, 2, 3, 4, 5].map((n) => call({ address: addr(100 + n) })));
    expect(rs.filter((r) => r.code === 200)).toHaveLength(3);
    expect(rs.filter((r) => r.code === 429)).toHaveLength(2);
    expect(chain.sends).toBe(3);
    // another IP is unaffected
    expect((await call({ address: addr(200) }, { "x-forwarded-for": "5.6.7.8" })).code).toBe(200);
  });

  it("refuses a second concurrent top-up for the same address", async () => {
    chain.sendDelay = 20;
    const [a, b] = await Promise.all([call({ address: addr(7) }), call({ address: addr(7) }, { "x-forwarded-for": "9.9.9.9" })]);
    expect([a.code, b.code].sort()).toEqual([200, 429]);
    expect(chain.sends).toBe(1);
  });

  it("reports an empty funder without leaking the RPC error", async () => {
    chain.fail = "insufficient funds for gas * price + value: https://rpc.example/SECRET";
    const r = await call({ address: addr(8) });
    expect(r).toEqual({ code: 503, body: { error: "funder_empty" } });
  });

  it("is off when no funder key is configured", async () => {
    delete process.env.FUNDER_PRIVATE_KEY;
    expect((await call({ address: addr(9) })).body.error).toBe("funder_not_configured");
  });
});

describe("normalizeKey", () => {
  it("accepts keys pasted without 0x, with quotes or whitespace; rejects anything else", async () => {
    const { normalizeKey } = await import("../api/fund");
    const hex = "ab".repeat(32);
    for (const raw of [`0x${hex}`, hex, ` ${hex}\n`, `"0x${hex}"`, `'${hex}'`]) expect(normalizeKey(raw)).toBe(`0x${hex}`);
    for (const raw of [undefined, "", "0x123", `0x${hex}00`, "zz".repeat(32)]) expect(normalizeKey(raw)).toBeNull();
  });
});
