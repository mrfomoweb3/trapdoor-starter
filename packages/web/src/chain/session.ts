import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { nonceManager, type Hex } from "viem";

const KEY = "trapdoor.sk";
let memoryKey: Hex | null = null;
let account: PrivateKeyAccount | null = null;

function load(): Hex | null {
  try {
    const k = localStorage.getItem(KEY);
    return k && /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as Hex) : memoryKey;
  } catch {
    return memoryKey;
  }
}
function save(k: Hex) {
  memoryKey = k;
  try {
    localStorage.setItem(KEY, k);
  } catch {
    /* private mode: memory only */
  }
}

/** Testnet-only throwaway key that signs every tx silently. The nonce manager lets txs overlap. */
export function getSessionAccount(): PrivateKeyAccount {
  if (account) return account;
  let k = load();
  if (!k) {
    k = generatePrivateKey();
    save(k);
  }
  account = privateKeyToAccount(k, { nonceManager });
  return account;
}

export class FundError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export async function ensureFunded(address: Hex): Promise<{ funded: boolean; hash?: Hex }> {
  let res: Response;
  try {
    res = await fetch("/api/fund", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address }),
    });
  } catch {
    throw new FundError("network");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; funded?: boolean; hash?: Hex };
  if (!res.ok) throw new FundError(body.error ?? `http_${res.status}`);
  return { funded: !!body.funded, hash: body.hash };
}
