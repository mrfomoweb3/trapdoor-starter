// All SFX are synthesized with WebAudio: no asset files, no licences to track.
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;

export function unlockAudio() {
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    } catch {
      return;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}

function tone(freq: number, dur: number, type: OscillatorType = "sine", vol = 0.3, slideTo?: number, delay = 0) {
  if (!ctx || !master || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol = 0.25, lp = 1200) {
  if (!ctx || !master || muted) return;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = lp;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start();
}

export const sfx = {
  step: () => tone(180, 0.05, "triangle", 0.08),
  dash: () => noise(0.12, 0.15, 2500),
  shove: () => (tone(120, 0.15, "square", 0.2, 60), noise(0.1, 0.2, 800)),
  coin: () => (tone(988, 0.07, "square", 0.12), tone(1319, 0.12, "square", 0.12, undefined, 0.06)),
  pickup: () => tone(440, 0.25, "sawtooth", 0.12, 1320),
  scan: () => tone(660, 0.5, "sine", 0.2, 1760),
  scanResult: () => (tone(880, 0.08, "sine", 0.2), tone(1175, 0.15, "sine", 0.2, undefined, 0.09)),
  tick: () => tone(1000, 0.04, "square", 0.08),
  go: () => tone(784, 0.35, "square", 0.18),
  buzzer: () => (tone(220, 0.7, "sawtooth", 0.25), tone(233, 0.7, "sawtooth", 0.2)),
  heartbeat: () => (tone(60, 0.12, "sine", 0.5), tone(55, 0.14, "sine", 0.4, undefined, 0.18)),
  rumble: () => noise(0.5, 0.25, 300),
  drop: () => tone(500, 0.8, "triangle", 0.25, 60),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, "square", 0.15, undefined, i * 0.12)),
  deny: () => tone(150, 0.15, "square", 0.15),
  verified: () => (tone(1047, 0.1, "sine", 0.15), tone(1568, 0.2, "sine", 0.15, undefined, 0.1)),
};
