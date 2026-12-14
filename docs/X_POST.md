I built a party game where nobody knows where the trapdoors are. Not the players, not the host, not me.

It's called Trapdoor: a 1–4 player couch brawler running on @zama's FHEVM on Ethereum Sepolia.

▶️ Play (no wallet, no faucet): https://trapdoor.mrfomolabs.xyz/

How it plays:
You run, shove and grab coins on an 8×8 floor for 45 seconds. Then the buzzer goes, the floor is revealed, and anyone standing on a trapdoor drops. Five rounds. Whoever lost a round gets to secretly hide 3 extra traps in the next floor.

Why it needs FHE:
A hidden-map game needs a secret that nobody can peek at. Every usual way of keeping that secret onchain leaks:
• VRF: the random value is public as soon as it lands
• Commit-reveal: whoever commits knows the answer (on a couch, that's the host, who is also a player)
• A game server: you have to trust whoever runs it

With Fully Homomorphic Encryption the contract can compute on the floor without anyone ever being able to read it.

How it's built 🧵👇

1/ The floor
The floor is one encrypted 64-bit number (euint64), one bit per tile. The contract generates it onchain with FHE.randEuint64(). The ciphertext's ACL allows only the contract to use it, so no wallet, not even the host's session key, can decrypt it.

2/ The scanner
Twice a round a scanner spawns. Grab it and the contract masks out one row: 8 bits of the 64. It makes only that slice publicly decryptable, and Zama's KMS decrypts it. The other 56 tiles stay sealed. That's a selective reveal with no trusted party.

3/ Encrypted sabotage
The loser picks 3 tiles. The browser encrypts them with Zama's relayer SDK (euint8 inputs plus an input proof). The contract turns them into bits and ORs them into the encrypted floor. Encrypted values all look alike, so nobody can ever tell a sabotage trap from a random one. Not during the game, not after.

4/ The buzzer is a cryptographic ordering rule
When time runs out, lockRound writes every player's position onchain, and only then marks the floor publicly decryptable. The contract enforces that order, so the floor can't be read until everyone is frozen.

5/ Proof-checked, permissionless settlement
The client gets the decrypted floor plus a KMS decryption proof from the relayer and calls settleRound. The contract checks the proof with FHE.checkSignatures and then works out on its own who fell (fellMask). A forged floor reverts. A replay reverts. Anyone can settle a round, not only the host.

6/ Encrypted coin chests (ERC-7984)
The contract is also a confidential token: Trapdoor Coin (TDC), built on OpenZeppelin's ERC-7984 confidential contracts. Every floor hides a chest of 1–16 TDC, drawn with FHE.randEuint64(16) + 1. If player 1 survives, the chest is minted into an encrypted balance. Only the holder can see their total, through Zama's private user decryption (an EIP-712 signature, then the relayer re-encrypts the value for their key). Strangers and public decryption can't read it. I tested both.

7/ Making FHE feel real-time
Every step is a Sepolia transaction or a decryption, and a party round can't wait for that. So the game hides the latency:
• A throwaway session key lives in the browser and signs in the background, so there are no wallet popups
• A small Vercel function tops that key up with test ETH (origin-checked and rate-limited)
• The next round is armed onchain while the current one is being played
• Scans resolve during play
• Settlement happens after the drop animation
The only wait you feel is the buzzer, and the game stages it as suspense.

A whole 5-round match is about 15M gas, a fraction of a cent of test ETH at current Sepolia prices.

8/ Don't trust me, check it
After every round, the Verify panel shows the arm, lock and settle transactions, the revealed floor, and a check that the onchain fellMask matches who actually fell. The contract is verified on Etherscan, and getRound(roundId) shows it all.

Stack: Solidity + @fhevm/solidity, OpenZeppelin confidential-contracts (ERC-7984), Hardhat (13 contract tests on the FHEVM mock), TypeScript + Vite, three.js, viem, @zama-fhe/relayer-sdk, and Vercel. 45 web tests. CI runs everything on every push.

One honest limit: a couch shares one screen and one browser, so the TDC stash belongs to the host's account, not to each person. Per-player private balances need each player on their own device, so online play is next on the roadmap.

Built for the Zama Developer Program, Season 5: Confidential Gaming.

🎮 https://trapdoor.mrfomolabs.xyz/
📜 Contract: https://sepolia.etherscan.io/address/0x6F018aB70630d849B8CD2a738E31C01A50644e88#code
💻 Code: https://github.com/mrfomoweb3/trapdoor-starter
🎥 Video: https://x.com/xcessweb3/status/2132396450625605936

#FHE #Zama #FHEVM #ConfidentialGaming
