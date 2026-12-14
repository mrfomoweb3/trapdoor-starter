/**
 * POST /api/fund { address } — tops a player's session key up to 0.01 Sepolia ETH (a full match costs ~0.00002 ETH at 0.001 gwei) so the game
 * never shows a wallet. The funder key is a dedicated testnet-only key in server env.
 */
import { createWalletClient, createPublicClient, http, parseEther, isAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const TARGET = parseEther("0.01");
const HOUR = 3_600_000;
/** Override with FUND_MAX_PER_IP_PER_HOUR (e.g. for a playtest where everyone shares one network). */
const maxPerIp = () => Number(process.env.FUND_MAX_PER_IP_PER_HOUR) || 3;
/** Per serverless instance. With no shared store this is best effort, so also keep the funder balance small. */
const MAX_PER_INSTANCE_PER_HOUR = 40;
const hits = new Map<string, number[]>();
let instanceHits: number[] = [];
const inFlight = new Set<string>();

/** Test hook: forget all rate-limit state. */
export function __resetFundLimits() {
  hits.clear();
  instanceHits = [];
  inFlight.clear();
}

/** Only the game's own pages may ask for gas: same host, or an origin listed in ALLOWED_ORIGINS. */
function originAllowed(headers: Req["headers"]) {
  const origin = typeof headers.origin === "string" ? headers.origin : "";
  if (!origin) return false; // browsers always send Origin on a cross-site or same-site POST with JSON
  const allowed = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  if (allowed.includes(origin)) return true;
  const host = typeof headers.host === "string" ? headers.host : "";
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status(code: number): Res; json(data: unknown): void };

export default async function handler(req: Req, res: Res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const address = (req.body as { address?: unknown } | undefined)?.address;
  if (typeof address !== "string" || !isAddress(address)) return res.status(400).json({ error: "bad_address" });
  if (!originAllowed(req.headers)) return res.status(403).json({ error: "origin" });

  const funderKey = normalizeKey(process.env.FUNDER_PRIVATE_KEY);
  if (!funderKey) return res.status(503).json({ error: "funder_not_configured" });

  const fwd = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(fwd) ? fwd[0] : fwd ?? "").split(",")[0].trim() || "unknown";
  const key = address.toLowerCase();
  if (inFlight.has(key)) return res.status(429).json({ error: "rate_limited" });
  inFlight.add(key);

  try {
    const transport = http(process.env.SEPOLIA_RPC_URL || undefined);
    const pub = createPublicClient({ chain: sepolia, transport });
    const bal = await pub.getBalance({ address });
    if (bal >= TARGET / 2n) return res.status(200).json({ funded: false, balance: bal.toString() });
    // check and reserve in one synchronous step on the live state (after the await above), so parallel
    // requests can't all pass the check
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < HOUR);
    instanceHits = instanceHits.filter((t) => now - t < HOUR);
    if (recent.length >= maxPerIp() || instanceHits.length >= MAX_PER_INSTANCE_PER_HOUR) {
      return res.status(429).json({ error: "rate_limited" });
    }
    recent.push(now);
    hits.set(ip, recent);
    instanceHits.push(now);

    const account = privateKeyToAccount(funderKey as Hex);
    const wallet = createWalletClient({ account, chain: sepolia, transport });
    const hash = await wallet.sendTransaction({ to: address, value: TARGET - bal });
    await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
    return res.status(200).json({ funded: true, hash });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Never echo internals that could include RPC URLs with keys.
    const empty = /insufficient funds/i.test(msg);
    return res.status(empty ? 503 : 502).json({ error: empty ? "funder_empty" : "rpc_error" });
  } finally {
    inFlight.delete(key);
  }
}

/** Hosting dashboards make it easy to paste a key without 0x, with quotes or with a trailing newline. */
export function normalizeKey(raw: string | undefined): `0x${string}` | null {
  const k = (raw ?? "").trim().replace(/^["']|["']$/g, "").trim();
  const hex = k.startsWith("0x") || k.startsWith("0X") ? k.slice(2) : k;
  return /^[0-9a-fA-F]{64}$/.test(hex) ? `0x${hex}` : null;
}
