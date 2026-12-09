/**
 * POST /api/fund { address } — tops a player's session key up to 0.05 Sepolia ETH so the game
 * never shows a wallet. The funder key is a dedicated testnet-only key in server env.
 */
import { createWalletClient, createPublicClient, http, parseEther, isAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const TARGET = parseEther("0.05");
const MAX_PER_IP_PER_HOUR = 3;
const hits = new Map<string, number[]>(); // per-instance best effort; swap for Vercel KV if abused

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status(code: number): Res; json(data: unknown): void };

export default async function handler(req: Req, res: Res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const address = (req.body as { address?: unknown } | undefined)?.address;
  if (typeof address !== "string" || !isAddress(address)) return res.status(400).json({ error: "bad_address" });

  const funderKey = process.env.FUNDER_PRIVATE_KEY;
  if (!funderKey || !/^0x[0-9a-fA-F]{64}$/.test(funderKey)) return res.status(503).json({ error: "funder_not_configured" });

  const fwd = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(fwd) ? fwd[0] : fwd ?? "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);

  try {
    const transport = http(process.env.SEPOLIA_RPC_URL || undefined);
    const pub = createPublicClient({ chain: sepolia, transport });
    const bal = await pub.getBalance({ address });
    if (bal >= TARGET / 2n) return res.status(200).json({ funded: false, balance: bal.toString() });
    if (recent.length >= MAX_PER_IP_PER_HOUR) return res.status(429).json({ error: "rate_limited" });

    const account = privateKeyToAccount(funderKey as Hex);
    const wallet = createWalletClient({ account, chain: sepolia, transport });
    const hash = await wallet.sendTransaction({ to: address, value: TARGET - bal });
    recent.push(now);
    hits.set(ip, recent);
    await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
    return res.status(200).json({ funded: true, hash });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Never echo internals that could include RPC URLs with keys.
    const empty = /insufficient funds/i.test(msg);
    return res.status(empty ? 503 : 502).json({ error: empty ? "funder_empty" : "rpc_error" });
  }
}
