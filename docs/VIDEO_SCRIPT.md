# Trapdoor demo video: recording plan and script

Rule: a real person, with no AI video or voice. You record the screen and speak yourself. Say the lines in your own words; they're a guide, not something to read word for word.

## Setup (10 minutes)

- **Recorder:** press Cmd+Shift+5 → "Record Entire Screen" → Options → Microphone: your mic. QuickTime and OBS also work. A webcam bubble in a corner is a plus (Photo Booth or OBS), because judges want to see a real person.
- **Browser:** Chrome, full screen (Ctrl+Cmd+F), zoom 100%. Close other tabs and turn on Do Not Disturb.
- **Open https://trapdoor.mrfomolabs.xyz/ in an incognito window** so you start like a brand-new visitor.
- **Controls:**
  - Move with WASD.
  - Dash or shove with Space.
  - A / Enter confirms, B / Backspace goes back.
  - With a gamepad, use the stick and the A button.
- **Practice once.** Play one match before you record, so you know where things are. Round 1 can take 30–40 s after the buzzer, so plan to talk during it.
- **Keep an Etherscan tab ready but hidden:** https://sepolia.etherscan.io/address/0x67D39E4af78adceAcdB3619De926365583243ba6

Simplest way to make it: one continuous take of a solo match, talking as you play, trimmed to 3:00. If live talking is hard, record the gameplay first, then record your voice while you watch it back. That's still you.

## Shot plan and script (about 3:00)

| Time | On screen | What you say (your own words) |
|---|---|---|
| 0:00–0:15 | Your face (webcam), then the title screen | "Hi, I'm ___. This is Trapdoor, a party brawler where the floor is full of trapdoors, and nobody knows where they are. Not me, not the players, not even someone reading the blockchain." |
| 0:15–0:30 | Press A / Enter on Solo. Note: no wallet popup | "No wallet, no sign-up. I open the link, press A, and I'm in a real match on Sepolia. The game sets up a small session key and gets it test gas in the background." |
| 0:30–1:00 | Round 1: run around, grab coins, shove a bot | "Each round is 45 seconds. Grab coins, shove people off the good tiles. The trapdoors were made onchain with Zama's encrypted randomness, so the contract itself holds a floor it can't read." |
| 1:00–1:20 | Pick up a scanner → "Scanning row N…" → the row lights up | "Scanners reveal one row, just eight tiles. That's a selective decrypt: the rest of the floor stays encrypted. No trusted server is hiding the answer." |
| 1:20–1:50 | Buzzer → "Locking positions onchain…" → "Decrypting the floor…" → DROP | "At the buzzer everyone freezes. Our positions are locked onchain first, and only then can the floor be decrypted. So nobody can move after seeing it, not even me." *(Round 1 can be slow. Keep talking: "this is a real Sepolia transaction plus a decryption by Zama's KMS.")* |
| 1:50–2:15 | Results → "Verify this round" → the Verify panel; click a tx so it opens on Etherscan | "Every round settles with a KMS proof that the contract checks. Fake the result and the transaction reverts. Here's the settle transaction on Etherscan. Anyone can check it." |
| 2:15–2:40 | Next round → sabotage screen (if you're the saboteur, place 3 tiles; if a bot is, show its "plotting" card) | "Lose a round and you get revenge: you secretly add three trapdoors. They're encrypted in your browser and merged into the floor, so nobody can tell your traps from the random ones." |
| 2:40–3:00 | Back to your face, or a DROP moment | "Fun up front, provable fairness underneath. It's playable right now, with solo mode and bots for judges, and couch mode for up to four gamepads. Trapdoor. The link is below." |

## Before you upload

- Trim to 3:00 or less: in QuickTime, Edit → Trim.
- Upload to YouTube as **Unlisted**, or to Loom. Open the link in incognito to check that it plays.
- Paste the link into `docs/SUBMISSION.md` (Video) and the README.

## If something goes wrong while recording

- **A "Couldn't reach Sepolia" or "Zama's decryption service didn't answer" screen:** keep recording. Say "that's the testnet being slow; it tells you plainly and lets you retry," then press Try again. That shows good error handling.
- **Round 1 is slow:** that's the first-time download of Zama's encryption keys. Later rounds are faster.
