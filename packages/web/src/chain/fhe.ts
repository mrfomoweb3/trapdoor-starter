// Lazy-loaded after the title screen (the SDK pulls in large WASM blobs).
import { initSDK, createInstance, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import { toHex, type Hex } from "viem";
import { RPC_URL, RELAYER_API_KEY } from "../config";

let instance: Promise<FhevmInstance> | null = null;

export function getFhe(): Promise<FhevmInstance> {
  if (!instance) {
    instance = (async () => {
      await initSDK({ thread: 0 }); // single-threaded => no COOP/COEP headers needed
      return createInstance({
        ...SepoliaConfig,
        network: RPC_URL,
        ...(RELAYER_API_KEY ? { auth: { __type: "ApiKeyHeader" as const, value: RELAYER_API_KEY } } : {}),
      });
    })();
    instance.catch(() => {
      instance = null; // allow a retry after a failed init
    });
  }
  return instance;
}

/** Encrypt 3 tile indices (0..63) for `sabotage`. Bound to (contract, session address) = msg.sender. */
export async function encryptSabotage(contract: Hex, user: Hex, tiles: readonly [number, number, number]) {
  const fhe = await getFhe();
  const enc = await fhe.createEncryptedInput(contract, user).add8(tiles[0]).add8(tiles[1]).add8(tiles[2]).encrypt();
  return {
    handles: enc.handles.map((h) => toHex(h)) as [Hex, Hex, Hex],
    proof: toHex(enc.inputProof),
  };
}

export type Decrypted = { value: bigint; abi: Hex; proof: Hex; ms: number; attempts: number };

/** Public decrypt with retry: the coprocessor/KMS needs a few seconds after the tx is mined. */
export async function publicDecryptWithRetry(handle: Hex, timeoutMs = 120_000, signal?: AbortSignal): Promise<Decrypted> {
  const t0 = performance.now();
  let delay = 1500;
  let attempts = 0;
  for (;;) {
    attempts++;
    if (signal?.aborted) throw new Error("aborted");
    try {
      const fhe = await getFhe(); // inside the loop: a failed SDK init (relayer/key server down) is retried too
      const r = await fhe.publicDecrypt([handle]);
      const key = (Object.keys(r.clearValues).find((k) => k.toLowerCase() === handle.toLowerCase()) ?? handle) as Hex;
      return { value: BigInt(r.clearValues[key] as bigint), abi: r.abiEncodedClearValues, proof: r.decryptionProof, ms: performance.now() - t0, attempts };
    } catch (e) {
      if (performance.now() - t0 > timeoutMs) throw e;
      await new Promise((res) => setTimeout(res, delay));
      delay = Math.min(delay * 1.5, 6000);
    }
  }
}
