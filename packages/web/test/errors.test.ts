import { describe, expect, it } from "vitest";
import { friendlyError, fundErrorTitle } from "../src/ui/errors";

describe("friendlyError", () => {
  it.each([
    ["Relayer didn't response correctly. Bad JSON.", "Zama's decryption service didn't answer"],
    ["Handle 0x51 is not allowed for public decryption", "Zama's decryption service didn't answer"],
    ["HTTP request failed.", "Couldn't reach Sepolia"],
    ["Failed to fetch", "Couldn't reach Sepolia"],
    ["The request took too long to respond.", "Couldn't reach Sepolia"],
    ["execution reverted: BadState", "The contract refused the transaction"],
    ["insufficient funds for gas", "The game's session key ran out of test gas"],
    ["???", "Something went wrong talking to the chain"],
  ])("%s", (raw, text) => expect(friendlyError(new Error(raw))).toBe(text));

  it("titles match the funding error", () => {
    expect(fundErrorTitle("network")).toBe("Couldn't reach Sepolia");
    expect(fundErrorTitle("funder_empty")).toBe("The referee is out of gas");
    expect(fundErrorTitle("rate_limited")).toBe("Too many new players right now");
  });
});
