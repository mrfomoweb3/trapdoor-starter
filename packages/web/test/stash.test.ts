import { describe, expect, it, vi } from "vitest";

const calls: unknown[][] = [];
vi.mock("@zama-fhe/relayer-sdk/web", () => ({
  SepoliaConfig: {},
  initSDK: async () => undefined,
  createInstance: async () => ({
    generateKeypair: () => ({ publicKey: "pub", privateKey: "priv" }),
    createEIP712: (pk: string, contracts: string[], start: number, days: number) => ({
      domain: { name: "Decryption", chainId: 11155111 },
      types: { EIP712Domain: [], UserDecryptRequestVerification: [{ name: "publicKey", type: "bytes" }] },
      primaryType: "UserDecryptRequestVerification",
      message: { publicKey: pk, contractAddresses: contracts, startTimestamp: start, durationDays: days },
    }),
    userDecrypt: async (...args: unknown[]) => {
      calls.push(args);
      return { "0xABC": 42n };
    },
  }),
}));

import { userDecrypt64 } from "../src/chain/fhe";

describe("userDecrypt64 (private stash reveal)", () => {
  it("signs the KMS request with the holder's key and decrypts only their handle", async () => {
    const signed: Record<string, unknown>[] = [];
    const v = await userDecrypt64("0xabc", "0xC0", "0x11", async (td) => (signed.push(td), "0xsig"));
    expect(v).toBe(42n);
    expect(signed[0].primaryType).toBe("UserDecryptRequestVerification");
    expect(Object.keys(signed[0].types as object)).toEqual(["UserDecryptRequestVerification"]); // viem adds the domain type itself
    const [pairs, priv, pub, sig, contracts, user] = calls[0];
    expect(pairs).toEqual([{ handle: "0xabc", contractAddress: "0xC0" }]);
    expect([priv, pub, sig, contracts, user]).toEqual(["priv", "pub", "sig", ["0xC0"], "0x11"]);
  });
});
