import { COUNTDOWN_SECONDS, MAX_COINS, PLAYER_COLORS, ROUND_SECONDS, SLOW_CHAIN_MS } from "./config";
import { loadLog, saveLog, fellMaskFor, type MatchLog } from "./chain/log";
import { PracticeReferee } from "./chain/practice";
import type { Referee } from "./chain/referee";
import { fundErrorText, type Gate } from "./gate";
import { sfx, unlockAudio } from "./game/audio";
import { botInput, botSabotageTiles, PERSONALITIES } from "./game/bots";
import { connectedPads, endTick, IDLE, read, rumble, type Device, type PlayerInput } from "./game/input";
import { stepParticles, stepPlay } from "./game/physics";
import { render, type View } from "./game/render";
import { DeferredReferee } from "./chain/deferred";
import { friendlyError, fundErrorTitle } from "./ui/errors";
import type { Renderer3D } from "./game/render3d";
import { applyFloor, pickLoser, winners } from "./game/rules";
import { SabotagePicker } from "./game/sabotage";
import { makePlayer, makeWorld, resetRound, tileCenter, tileOf, type World } from "./game/world";
import { show } from "./ui/dom";
import { renderHud } from "./ui/hud";
import { card, howTo, lobbyScreen, lookAway, matchEndScreen, modal, resultsScreen, titleScreen, type Stash } from "./ui/screens";
import { toast } from "./ui/toast";
import { verifyPanel } from "./ui/verify";

type Phase =
  | "title"
  | "how"
  | "lobby"
  | "connecting"
  | "arming"
  | "sab-look"
  | "sab-pick"
  | "sab-send"
  | "countdown"
  | "play"
  | "paused"
  | "reveal"
  | "drop"
  | "results"
  | "end"
  | "error";

type ErrorInfo = { title: string; body: string; primary: [string, () => void]; secondary?: [string, () => void] };

const ALL_DEVICES: Device[] = ["kb1", "kb2", "pad0", "pad1", "pad2", "pad3"];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Director {
  private phase: Phase = "title";
  private world: World = makeWorld([]);
  private referee: Referee | null = null;
  private round = 0;
  private roundsTotal = 5;
  private totalPlayers = 4;
  private slots: (Device | null)[] = [null, null, null, null];
  private soloKeyboard = false;
  private phaseT = 0;
  private waitSince: number | null = null;
  private dropT = -1;
  private picker: SabotagePicker | null = null;
  private saboteur = -1;
  private verifyOpen = false;
  private error: ErrorInfo | null = null;
  private gen = 0; // bumps on every new match / title: stale async continuations check it
  private buzzerAt = 0;
  private positions: number[] = [];
  private locked = false;
  private lastLog: MatchLog | null = loadLog();
  private forcePractice = false;
  private lastBeat = 0;
  /** A solo match created onchain in the background while the title screen is up (hides ~40s of setup). */
  private prepared: { ref: Referee; ready: Promise<void> } | null = null;
  private unsubReferee: (() => void) | null = null;
  /** Set once the three.js board has loaded; until then (or without WebGL) the 2D board draws. */
  renderer3d: Renderer3D | null = null;

  constructor(private canvas: HTMLCanvasElement, private gate: Gate) {
    gate.onChange(() => {
      if (gate.status === "ready") this.prepareSolo();
      // Patch only the status line: rebuilding the title panel would re-trigger the largest paint (LCP).
      const status = document.querySelector<HTMLElement>("#overlay .title .status");
      if (this.phase === "title" && status && !this.verifyOpen) status.textContent = gate.describe();
      else if (this.phase === "title" || this.phase === "connecting") this.refreshOverlay();
    });
    addEventListener("gamepadconnected", (e) => toast(`Gamepad ${(e as GamepadEvent).gamepad.index + 1} connected`, "good"));
    addEventListener("gamepaddisconnected", (e) => {
      const i = (e as GamepadEvent).gamepad.index;
      toast(`Gamepad ${i + 1} disconnected`, "bad");
      if (this.phase === "play") this.setPhase("paused");
    });
    this.setPhase("title");
  }

  get log(): MatchLog | null {
    return this.referee?.log ?? this.lastLog;
  }

  // ------------------------------------------------------------------ phases

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseT = 0;
    this.refreshOverlay();
  }

  private refreshOverlay() {
    if (this.verifyOpen) {
      show(verifyPanel(this.log, () => this.closeVerify()));
      return;
    }
    const p = this.players;
    switch (this.phase) {
      case "title":
        return show(
          titleScreen({
            status: this.gate.describe(),
            onSolo: () => this.startSolo("kb1"),
            onCouch: () => this.openLobby(),
            onHow: () => this.setPhase("how"),
            onVerify: this.lastLog ? () => this.openVerify() : null,
            stash: this.stash(),
          }),
        );
      case "how":
        return show(howTo("Press A / Enter to go back."));
      case "lobby":
        return show(
          lobbyScreen({
            slots: this.slots,
            totalPlayers: this.totalPlayers,
            rounds: this.roundsTotal,
            onPlayers: (d) => this.setTotalPlayers(this.totalPlayers + d),
            onRounds: (d) => {
              this.roundsTotal = Math.min(7, Math.max(3, this.roundsTotal + d));
              this.refreshOverlay();
            },
            onStart: () => this.startLobbyMatch(),
            onBack: () => this.toTitle(),
          }),
        );
      case "connecting":
        return show(howTo(this.gate.status === "preparing" ? "Getting the referee ready on Sepolia…" : "Setting up your match onchain…"));
      case "arming":
        return show(card("Shuffling the floor…", this.referee?.onchain ? "Generating encrypted randomness onchain. Nobody can see it." : "Practice floor (not onchain).", "small"));
      case "sab-look":
        return show(lookAway(p[this.saboteur], () => this.startPicking()));
      case "sab-pick":
        return show(
          card(
            `${p[this.saboteur].name}: hide ${3 - (this.picker?.picks.length ?? 0)} more`,
            "Move to choose a tile · A / Space places a trapdoor · B / Backspace undoes",
            "top",
          ),
        );
      case "sab-send":
        return show(
          card(
            "Mixing the floor…",
            p[this.saboteur]?.isBot ? `${p[this.saboteur].name} is plotting. Its traps get encrypted and merged.` : "Your traps are encrypted in this browser and merged into the floor.",
            "small",
          ),
        );
      case "countdown":
      case "play":
      case "reveal":
      case "drop":
        return show(null);
      case "paused":
        return show(card("Paused", "Press Start / Esc to resume.", "small"));
      case "results":
        return show(
          resultsScreen({
            round: this.round + 1,
            rounds: this.roundsTotal,
            players: p,
            verified: this.verifiedState(this.round),
            last: this.round + 1 >= this.roundsTotal,
            chest: this.chestState(this.round),
            onNext: () => this.next(),
            onVerify: () => this.openVerify(),
          }),
        );
      case "end":
        return show(
          matchEndScreen({
            players: p,
            winners: winners(p),
            stash: this.stash(),
            onAgain: () => this.rematch(),
            onTitle: () => this.toTitle(),
            onVerify: () => this.openVerify(),
          }),
        );
      case "error":
        return show(this.error ? modal(this.error) : null);
    }
  }

  // ------------------------------------------------------------------ ERC-7984 stash

  private stashState: { state: "hidden" | "loading" | "shown" | "error"; value?: bigint } = { state: "hidden" };

  /** Shown only when the chain is on: the stash lives in the contract, under this device's key. */
  private stash(): Stash {
    if (this.gate.status === "disabled") return null;
    return { ...this.stashState, onReveal: () => this.revealStash() };
  }

  private revealStash() {
    if (this.stashState.state === "loading") return;
    this.stashState = { state: "loading" };
    this.refreshOverlay();
    this.gate
      .ready()
      .then((boot) => boot.revealStash())
      .then((value) => (this.stashState = { state: "shown", value }))
      .catch((e) => {
        console.warn("[trapdoor] stash reveal failed:", e);
        this.stashState = { state: "error" };
      })
      .finally(() => {
        if (this.phase === "title" || this.phase === "end") this.refreshOverlay();
      });
  }

  /** Player 1 (the host's own player) survived an onchain round: its hidden chest is minted at settlement. */
  private chestState(i: number): "won" | "pending" | null {
    if (!this.referee?.onchain || this.players[0]?.fell) return null;
    const r = this.referee.log.rounds[i];
    if (r?.settleTx) this.stashState = { state: "hidden" }; // a new chest landed: the shown number is stale
    return r?.settleTx ? "won" : "pending";
  }

  private get players() {
    return this.world.players;
  }

  private verifiedState(i: number): "pending" | "yes" | "no" | "practice" | "error" {
    const r = this.referee?.log.rounds[i];
    if (!this.referee?.onchain) return "practice";
    if (!r) return "pending";
    if (r.settleTx && r.revealedFloor && r.positions) return fellMaskFor(BigInt(r.revealedFloor), r.positions) === r.fellMaskChain ? "yes" : "no";
    return r.settleError ? "error" : "pending";
  }

  private openVerify() {
    this.verifyOpen = true;
    this.refreshOverlay();
  }
  private closeVerify() {
    this.verifyOpen = false;
    this.refreshOverlay();
  }

  private showError(e: ErrorInfo) {
    this.error = e;
    this.waitSince = null;
    this.setPhase("error");
  }

  // ------------------------------------------------------------------ match setup

  private toTitle() {
    this.gen++;
    this.detachReferee();
    if (this.referee) this.lastLog = this.referee.log;
    this.referee = null;
    this.world = makeWorld([]);
    this.slots = [null, null, null, null];
    this.setPhase("title");
    this.prepareSolo();
  }

  private openLobby() {
    this.slots = [null, null, null, null];
    this.setPhase("lobby");
  }

  private setTotalPlayers(n: number) {
    const humans = this.slots.filter(Boolean).length;
    this.totalPlayers = Math.min(4, Math.max(2, Math.max(humans, n)));
    this.refreshOverlay();
  }

  private startSolo(device: Device) {
    unlockAudio();
    this.soloKeyboard = device === "kb1" || device === "kb2";
    this.slots = [device, null, null, null];
    this.totalPlayers = 4;
    this.roundsTotal = 5;
    void this.startMatch();
  }

  private startLobbyMatch() {
    if (!this.slots.some(Boolean)) return;
    unlockAudio();
    this.soloKeyboard = false;
    // compact humans into the first slots so onchain indices are dense
    const humans = this.slots.filter(Boolean) as Device[];
    this.totalPlayers = Math.max(this.totalPlayers, humans.length, 2);
    this.slots = [0, 1, 2, 3].map((i) => humans[i] ?? null);
    void this.startMatch();
  }

  private rematch() {
    void this.startMatch();
  }

  private buildPlayers() {
    let bot = 0;
    const players = [];
    for (let i = 0; i < this.totalPlayers; i++) {
      const d = this.slots[i];
      players.push(d ? makePlayer(i, false, d) : makePlayer(i, true, null, PERSONALITIES[bot++ % PERSONALITIES.length]));
    }
    // solo human is "You"; bots keep colour names
    if (this.soloKeyboard || players.filter((p) => !p.isBot).length === 1) players.find((p) => !p.isBot)!.name = `You (${PLAYER_COLORS[0].name})`;
    return players;
  }

  /** Solo is the judges' path: create its match and arm the first floors before anyone presses a key. */
  private prepareSolo() {
    if (this.prepared || this.forcePractice || this.gate.status !== "ready") return;
    void this.gate.ready().then((boot) => {
      if (this.prepared) return;
      const ref = boot.makeReferee(4, 5, []);
      const ready = ref.begin().then(() => ref.ensureArmed(0)).then(() => ref.prearm(1));
      this.prepared = { ref, ready };
      ready.catch(() => {
        if (this.prepared?.ref === ref) this.prepared = null; // fall back to creating one on demand
      });
    });
  }

  private takePrepared(names: string[]): { ref: Referee; ready: Promise<void> } | null {
    const p = this.prepared;
    if (!p || this.totalPlayers !== 4 || this.roundsTotal !== 5) return null;
    this.prepared = null;
    p.ref.log.playerNames = names;
    return p;
  }

  private async startMatch() {
    const g = ++this.gen;
    this.detachReferee();
    this.world = makeWorld(this.buildPlayers());
    const names = this.players.map((p) => p.name);
    const practice = this.forcePractice || this.gate.status === "disabled";

    // Onchain, round 1 starts at once: the match is created and its floor armed while it's played
    // (PRD A3: first visit → playing ≤20s). The buzzer waits for the chain if it has to.
    const ready = practice ? null : this.takePrepared(names);
    if (ready) {
      this.attachReferee(ready.ref);
      ready.ready.catch((e) => g === this.gen && this.showStartError(e));
      void this.beginRound(0);
      return;
    }

    if (practice) {
      this.attachReferee(new PracticeReferee(this.totalPlayers, this.roundsTotal, names));
      await this.referee!.begin();
      if (g === this.gen) void this.beginRound(0);
      return;
    }

    const ref = new DeferredReferee(
      async () => (await this.gate.ready()).makeReferee(this.totalPlayers, this.roundsTotal, names),
      this.totalPlayers,
      this.roundsTotal,
      names,
    );
    this.attachReferee(ref);
    ref.started.catch((e) => g === this.gen && this.showStartError(e));
    void this.beginRound(0);
  }

  /** The chain couldn't start (funding, RPC): say so now, rather than at the buzzer. */
  private showStartError(e: unknown) {
    console.warn("[trapdoor] chain start failed:", e);
    const code = (e as { code?: string })?.code ?? this.gate.error;
    const funding = this.gate.status === "failed";
    this.showError({
      title: funding ? fundErrorTitle(code ?? "") : "Couldn't start the match onchain",
      body: funding ? fundErrorText(code ?? "") : `${friendlyError(e)}. Try again, or play a practice match (not onchain).`,
      primary: [
        "Try again",
        () => {
          if (funding) this.gate.retry();
          void this.startMatch();
        },
      ],
      secondary: [
        "Practice (not onchain)",
        () => {
          this.forcePractice = true;
          void this.startMatch();
        },
      ],
    });
  }

  private attachReferee(r: Referee) {
    this.referee = r;
    this.lastLog = r.log;
    if (r.onchain) r.activate?.();
    // live badge / Verify panel updates as txs land
    this.unsubReferee = r.onChange(() => {
      if (this.verifyOpen || this.phase === "results") this.refreshOverlay();
    });
  }
  private detachReferee() {
    this.unsubReferee?.();
    this.unsubReferee = null;
  }

  // ------------------------------------------------------------------ rounds

  private async beginRound(k: number) {
    const g = this.gen;
    const ref = this.referee!;
    // last round's loser sabotages (scores still hold last round's points here)
    this.saboteur = k > 0 ? pickLoser(this.players) : -1;
    this.round = k;
    resetRound(this.world);
    this.locked = false;
    if (k === 0) {
      // Round 1 is played while its floor is minted; lock/scan wait for it, and a failure shows at the buzzer.
      ref.ensureArmed(0).catch(() => undefined);
      ref.prearm(1);
      return this.setPhase("countdown");
    }
    this.setPhase("arming");
    this.waitSince = performance.now();
    try {
      await ref.ensureArmed(k);
    } catch (e) {
      if (g !== this.gen) return;
      return this.showError({
        title: "The floor didn't arrive",
        body: `Arming round ${k + 1} failed on Sepolia (${(e as Error).message}). Try again?`,
        primary: ["Try again", () => void this.beginRound(k)],
        secondary: ["Quit to title", () => this.toTitle()],
      });
    }
    if (g !== this.gen) return;
    this.waitSince = null;
    ref.prearm(k + 1); // pre-generation: the next floor is minted while this round is played

    if (this.saboteur < 0) return this.setPhase("countdown");
    const s = this.players[this.saboteur];
    if (s.isBot) return void this.sendSabotage(botSabotageTiles());
    this.setPhase("sab-look");
  }

  private startPicking() {
    this.picker = new SabotagePicker();
    this.world.sabotagePicks = this.picker.picks;
    this.setPhase("sab-pick");
  }

  /**
   * The encrypted traps are sent in the background (encrypt + ZK proof + tx takes ~30s on Sepolia) and play
   * starts after a short beat. Scans and the lock wait for the sabotage, as the contract requires.
   */
  private async sendSabotage(tiles: [number, number, number]) {
    const g = this.gen;
    const k = this.round;
    this.picker = null;
    this.setPhase("sab-send");
    this.referee!.sabotage(k, tiles).then(
      () => {
        if (g === this.gen && this.referee?.onchain) toast("Sabotage merged into the encrypted floor ✓", "good");
      },
      (e: unknown) => {
        if (g !== this.gen) return;
        // Honest fallback: the round goes on without the extra traps rather than stalling everyone.
        toast(`Sabotage didn't reach the chain (${friendlyError(e)}). This round has no extra traps.`, "bad", 6000);
      },
    );
    await wait(1800);
    if (g !== this.gen || this.round !== k) return;
    this.setPhase("countdown");
  }

  private onScan(slot: number, row: number) {
    const g = this.gen;
    const k = this.round;
    const scan = this.world.scans.find((s) => s.row === row)!;
    sfx.scan();
    rumble(this.players[slot].device, 120, 0.4);
    this.referee!.scan(k, row).then(
      (bits) => {
        if (g !== this.gen || k !== this.round) return;
        scan.bits = bits;
        sfx.scanResult();
      },
      () => {
        if (g !== this.gen || k !== this.round) return;
        this.world.scans = this.world.scans.filter((s) => s !== scan);
        toast(`Scanner jammed on row ${row + 1}. The chain didn't answer in time.`, "bad");
      },
    );
  }

  private buzzer() {
    sfx.buzzer();
    for (const p of this.players) {
      rumble(p.device, 400, 1);
      const t = tileOf(p.x, p.y);
      const c = tileCenter(t);
      Object.assign(p, { x: c.x, y: c.y, vx: 0, vy: 0, dashT: 0 });
    }
    this.positions = this.players.map((p) => tileOf(p.x, p.y));
    this.buzzerAt = performance.now();
    this.setPhase("reveal");
    void this.revealFlow();
  }

  private async revealFlow() {
    const g = this.gen;
    const k = this.round;
    const ref = this.referee!;
    this.waitSince = performance.now();
    try {
      if (!this.locked) {
        await ref.lock(k, this.positions, this.players.map((p) => Math.min(MAX_COINS, p.coinsRound)));
        this.locked = true;
      }
      const floor = await ref.reveal(k);
      if (g !== this.gen) return;
      this.startDrop(floor);
    } catch (e) {
      if (g !== this.gen) return;
      console.warn("[trapdoor] buzzer/reveal failed:", e);
      this.showError({
        title: this.locked ? "The floor is taking its time" : "The buzzer didn't reach the chain",
        body: `${friendlyError(e)}. Your positions are ${this.locked ? "already locked onchain" : "saved"}; nothing is lost.`,
        primary: [
          "Try again",
          () => {
            this.setPhase("reveal");
            void this.revealFlow();
          },
        ],
        secondary: ["Quit to title", () => this.toTitle()],
      });
    }
  }

  private startDrop(floor: bigint) {
    this.waitSince = null;
    this.world.revealFloor = floor;
    this.world.coins = [];
    this.world.pickups = [];
    applyFloor(this.players, this.positions, floor);
    const lr = this.referee!.log.rounds[this.round];
    if (lr) {
      lr.timings.buzzerToDropMs = performance.now() - this.buzzerAt;
      if (this.referee!.onchain) saveLog(this.referee!.log);
    }
    console.info(`[trapdoor] round ${this.round + 1} buzzer→drop ${(performance.now() - this.buzzerAt).toFixed(0)} ms`);
    this.dropT = 0;
    this.setPhase("drop");
    sfx.drop();
    for (const p of this.players) if (p.fell) rumble(p.device, 600, 1);
    const k = this.round;
    const g = this.gen;
    this.referee!.settle(k).then(
      () => {
        if (g !== this.gen) return;
        if (this.referee!.onchain) {
          sfx.verified();
          toast(`Round ${k + 1} ✓ verified onchain`, "good");
        }
        this.refreshOverlay();
      },
      () => {
        if (g !== this.gen) return;
        toast(`Round ${k + 1} settlement will retry before the next buzzer.`, "bad");
      },
    );
  }

  private next() {
    if (this.round + 1 >= this.roundsTotal) {
      sfx.win();
      this.setPhase("end");
      this.prepareSolo(); // a rematch starts instantly too
    } else void this.beginRound(this.round + 1);
  }

  // ------------------------------------------------------------------ per-tick

  private inputFor(i: number): PlayerInput {
    const d = this.slots[i];
    if (!d) return IDLE;
    const a = read(d);
    if (!this.soloKeyboard) return a;
    const b = read(d === "kb1" ? "kb2" : "kb1"); // solo on keyboard: WASD and arrows both work
    return {
      x: Math.abs(a.x) >= Math.abs(b.x) ? a.x : b.x,
      y: Math.abs(a.y) >= Math.abs(b.y) ? a.y : b.y,
      dash: a.dash || b.dash,
      scan: a.scan || b.scan,
      start: a.start || b.start,
      pause: a.pause || b.pause,
      back: a.back || b.back,
      stepX: a.stepX || b.stepX,
      stepY: a.stepY || b.stepY,
    };
  }

  /** Menus accept any device. */
  private menuInputs(): { device: Device; inp: PlayerInput }[] {
    const devices = ALL_DEVICES.filter((d) => d.startsWith("kb") || connectedPads().includes(d));
    return devices.map((device) => ({ device, inp: read(device) }));
  }

  update(dt: number) {
    this.phaseT += dt;
    this.world.clock += dt;
    const menu = this.menuInputs();
    const any = (f: (i: PlayerInput) => boolean) => menu.find((m) => f(m.inp));

    if (this.verifyOpen) {
      if (any((i) => i.back || i.pause || i.start)) this.closeVerify();
      return endTick();
    }

    switch (this.phase) {
      case "title": {
        const solo = any((i) => i.dash || i.start);
        if (solo) this.startSolo(solo.device);
        else if (any((i) => i.scan)) this.openLobby();
        break;
      }
      case "how":
        if (any((i) => i.dash || i.start || i.back || i.pause)) this.setPhase("title");
        break;
      case "lobby": {
        let changed = false;
        for (const { device, inp } of menu) {
          const at = this.slots.indexOf(device);
          if (inp.dash && at < 0) {
            const free = this.slots.indexOf(null);
            if (free >= 0) {
              this.slots[free] = device;
              this.totalPlayers = Math.max(this.totalPlayers, this.slots.filter(Boolean).length, 2);
              rumble(device, 150, 0.6);
              sfx.coin();
              changed = true;
            }
          } else if (inp.back && at >= 0) {
            this.slots[at] = null;
            changed = true;
          } else if (inp.back && !this.slots.some(Boolean)) {
            return this.toTitle(), endTick();
          }
          if (inp.start && this.slots.some(Boolean)) return this.startLobbyMatch(), endTick();
        }
        if (changed) this.refreshOverlay();
        break;
      }
      case "error": {
        if (any((i) => i.dash || i.start)) this.error?.primary[1]();
        else if (any((i) => i.back) && this.error?.secondary) this.error.secondary[1]();
        break;
      }
      case "sab-look": {
        const inp = this.inputFor(this.saboteur);
        if (inp.dash || inp.start) this.startPicking();
        break;
      }
      case "sab-pick": {
        const ev = this.picker!.update(this.inputFor(this.saboteur));
        if (ev === "placed") sfx.coin();
        if (ev === "undone") sfx.deny();
        if (ev === "placed" || ev === "undone") this.refreshOverlay();
        if (this.picker!.done) void this.sendSabotage(this.picker!.tiles());
        break;
      }
      case "countdown": {
        const before = Math.ceil(COUNTDOWN_SECONDS - (this.phaseT - dt));
        const now = Math.ceil(COUNTDOWN_SECONDS - this.phaseT);
        if (now !== before && now > 0) sfx.tick();
        if (this.phaseT >= COUNTDOWN_SECONDS) {
          sfx.go();
          this.setPhase("play");
        }
        stepParticles(this.world, dt);
        break;
      }
      case "play": {
        if (this.slots.some((d, i) => d && this.inputFor(i).pause)) {
          this.setPhase("paused");
          break;
        }
        const inputs = this.players.map((p, i) => (p.isBot ? botInput(this.world, p, dt) : this.inputFor(i)));
        stepPlay(this.world, inputs, dt);
        for (const ev of this.world.events) {
          if (ev.type === "coin") sfx.coin();
          else if (ev.type === "dash") sfx.dash();
          else if (ev.type === "pickup") (sfx.pickup(), toast(`${this.players[ev.slot].name} grabbed a scanner`));
          else if (ev.type === "shove") (sfx.shove(), rumble(this.players[ev.to].device, 180, 0.9));
          else if (ev.type === "scan") this.onScan(ev.slot, ev.row);
          else if (ev.type === "scanDenied") (sfx.deny(), this.players[ev.slot].isBot || toast(ev.reason, "bad", 1500));
        }
        this.world.events = [];
        const left = ROUND_SECONDS - this.world.t;
        if (left <= 5 && Math.ceil(left) !== Math.ceil(left + dt)) sfx.tick();
        if (this.world.t >= ROUND_SECONDS) this.buzzer();
        break;
      }
      case "paused":
        if (this.slots.some((d, i) => d && (this.inputFor(i).pause || this.inputFor(i).start))) this.setPhase("play");
        break;
      case "reveal": {
        stepParticles(this.world, dt);
        if (this.world.clock - this.lastBeat > 0.8) {
          this.lastBeat = this.world.clock;
          sfx.heartbeat();
          if (Math.random() < 0.35) sfx.rumble();
          this.world.shake = Math.min(0.35, this.world.shake + 0.2);
        }
        this.world.shake = Math.max(0, this.world.shake - dt);
        break;
      }
      case "drop": {
        this.dropT += dt;
        stepParticles(this.world, dt);
        if (this.dropT >= 3.2) {
          this.dropT = -1;
          this.setPhase("results");
        }
        break;
      }
      case "results":
        if (any((i) => i.dash || i.start)) this.next();
        break;
      case "end":
        if (any((i) => i.dash || i.start)) this.rematch();
        else if (any((i) => i.back)) this.toTitle();
        break;
    }
    endTick();
  }

  draw() {
    const inGame = !["title", "how", "lobby", "connecting"].includes(this.phase);
    const view: View = {
      tremble: this.phase === "reveal",
      dropT: this.phase === "drop" ? this.dropT : this.phase === "results" || this.phase === "end" ? 10 : -1,
      cursor: this.phase === "sab-pick" && this.picker ? this.picker.cursor : null,
      picks: this.phase === "sab-pick" && this.picker ? this.picker.picks : [],
      dim: !inGame || this.phase === "sab-look" || this.phase === "paused",
      confetti: this.phase === "end",
    };
    if (this.renderer3d) this.renderer3d(this.world, view);
    else render(this.canvas, this.world, view);

    const waiting = this.waitSince !== null && performance.now() - this.waitSince > SLOW_CHAIN_MS;
    let banner = "";
    if (this.phase === "countdown") banner = String(Math.max(1, Math.ceil(COUNTDOWN_SECONDS - this.phaseT)));
    else if (this.phase === "play" && this.phaseT < 0.8) banner = "GO!";
    else if (this.phase === "reveal") banner = this.locked ? "Positions locked ✓ · decrypting the floor…" : "BUZZER! Locking positions onchain…";
    else if (this.phase === "drop" && this.dropT < 1.5) banner = "DROP!";
    else if (this.phase === "play") {
      const pending = this.world.scans.find((s) => s.bits === null);
      if (pending) banner = `Scanning row ${pending.row + 1}…`;
    }
    renderHud({
      visible: inGame && this.players.length > 0,
      round: this.round + 1,
      rounds: this.roundsTotal,
      timeLeft: this.phase === "play" || this.phase === "paused" ? ROUND_SECONDS - this.world.t : this.phase === "countdown" ? ROUND_SECONDS : null,
      banner,
      slow: waiting,
      onchain: !!this.referee?.onchain,
      players: this.players,
      onVerify: () => {
        if (this.phase === "play") this.setPhase("paused");
        this.openVerify();
      },
    });
  }
}
