// Plain-language failure text. Raw SDK/RPC messages ("Relayer didn't response correctly. Bad JSON.")
// mean nothing to a player; the detail still goes to the console and the match log for debugging.

export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (/relayer|bad json|public ?decrypt|decryption|kms|crs|public ?key/i.test(raw)) return "Zama's decryption service didn't answer";
  if (/user rejected|denied/i.test(raw)) return "The wallet request was declined";
  if (/insufficient funds/i.test(raw)) return "The game's session key ran out of test gas";
  if (/http request failed|failed to fetch|network|timed? ?out|took too long|econn|503|502|504/i.test(raw)) return "Couldn't reach Sepolia";
  if (/revert|badstate/i.test(raw)) return "The contract refused the transaction";
  return "Something went wrong talking to the chain";
}

/** Title for the "couldn't start onchain" screen, matching the funding error code. */
export function fundErrorTitle(code: string): string {
  if (code === "rate_limited") return "Too many new players right now";
  if (code === "origin") return "This copy can't get test gas";
  if (code === "network" || code === "rpc_error") return "Couldn't reach Sepolia";
  return "The referee is out of gas";
}
