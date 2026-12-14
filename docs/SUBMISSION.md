# Trapdoor: Zama Developer Program, Season 5 submission pack

Copy-paste source for the submission form. Fields marked **TODO** need a value only you can provide.

| Field | Value |
|---|---|
| Project name | Trapdoor |
| Team | **TODO** |
| Live URL | https://trapdoor.mrfomolabs.xyz/ |
| GitHub repo (public) | https://github.com/mrfomoweb3/trapdoor-starter (make public before submitting) |
| Contract (Sepolia, verified) | `0x6F018aB70630d849B8CD2a738E31C01A50644e88` [verified source](https://sepolia.etherscan.io/address/0x6F018aB70630d849B8CD2a738E31C01A50644e88#code) |
| Video (3 min, real person) | https://x.com/xcessweb3/status/2132396450625605936 |
| X post URL | **TODO** |

## Short description (≤280 characters)

> Trapdoor is a real-time couch party brawler on Zama FHEVM. The floor's trapdoors are encrypted onchain, so nobody can see them. Scan one row, sabotage your friends in secret, and every round is settled with a KMS proof on Sepolia. No wallet popups. Grab a gamepad.

## Long description

Up to four players run, shove and grab coins on an 8×8 floor for 45 seconds, using gamepads or a keyboard, with bots filling empty seats. At the buzzer everyone freezes, the floor is revealed, and whoever is standing on a trapdoor drops.

The trapdoors are generated onchain with `FHE.randEuint64()` and stay encrypted. Nobody can read them: not the players, not the host, not the developer, not a block explorer. The game is built so the chain is a referee nobody can bribe, while play itself stays at 60 fps in the browser:

- **Scanners.** A scanner pickup reveals one row (8 of the 64 encrypted bits) and nothing else.
- **Sabotage.** The previous round's loser secretly picks three tiles. They are encrypted in the browser and OR-ed into the encrypted floor, so nobody can tell sabotage from random traps.
- **Buzzer.** Player positions are locked onchain before the floor can be decrypted. The contract enforces that order.
- **Settlement.** Anyone can settle a round with the KMS decryption proof. The contract checks it with `FHE.checkSignatures` and computes who fell, so a faked result reverts.
- **Coin chests (ERC-7984).** Every floor also hides an encrypted chest of 1–16 Trapdoor Coin. If player 1 survives, it is minted into the host's confidential TDC balance. Nobody can see a chest's amount, and only the holder can decrypt their balance, through Zama's private user decryption ("Reveal privately" in the game).

There is no wallet prompt. A session key lives in the browser and is topped up with test ETH by a small serverless funder. FHE latency is hidden behind the game: the next floor is armed during the current round, sabotage encrypts during the countdown, and settlement runs in the background.

## How FHE is used

| Mechanic | Why commit-reveal, VRF or a server can't do it |
|---|---|
| Hidden floor | VRF output is public as soon as it is delivered. Commit-reveal means the committer knows the floor. A server means you trust the server. With FHE, nobody knows it. |
| Sabotage merge | The loser's secret tiles are OR-ed into the encrypted floor. Nobody can tell which traps are random and which are sabotage. |
| Row scan | Reveals 8 bits of an encrypted 64-bit floor and nothing else: a selective reveal without a trusted party. |
| Buzzer | Positions are committed before the floor becomes decryptable, enforced onchain. |
| Settlement | Anyone can settle with a KMS proof (`FHE.checkSignatures`). The contract computes who fell. |
| Coin chests | ERC-7984 confidential token: chest amounts stay encrypted, and the balance can be decrypted only by its holder (user decryption). On a public chain, everyone would see what everyone won. |

## How fairness is verifiable

In-game, the **Verify** panel lists every round of the current match:

- The arm, sabotage, scan, lock and settle transactions, linked to Sepolia Etherscan. Sabotage shows only "sabotaged: yes/no"; the tiles stay secret forever.
- The revealed floor as an 8×8 grid with player positions overlaid. The fallers are recomputed in the browser from the onchain `revealedFloor` and shown to match the onchain `fellMask`.
- A "check it yourself" snippet for `getRound(roundId)` on Etherscan's Read Contract tab. `settleRound` would have reverted if the floor didn't match the KMS proof.

Measured on Sepolia (5 full rounds, public RPC): buzzer → drop p50 18.7 s, p90 23.4 s.

## X post

Under 280 characters (the link counts as 23):

> The floor has trapdoors. Nobody knows where. Not you, not me, not Etherscan. 🕳️
>
> Trapdoor: a couch party brawler with a floor encrypted by @zama_fhe FHEVM. Scan a row, sabotage friends in secret, every round settled with a KMS proof.
>
> No wallet: <url>
> #ZamaDeveloperProgram

Attach `docs/media/postcard-drop.png` or `docs/media/postcard-city.png`. These are path-traced stills of the real game scene, staged for the image, not gameplay captures. Use a screen recording for gameplay.
