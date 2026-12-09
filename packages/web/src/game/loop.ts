const STEP = 1 / 60;

/** Fixed 60 Hz update, rAF render. Long stalls (tab hidden) are clamped instead of spiralling. */
export function startLoop(update: (dt: number) => void, draw: () => void) {
  let last = performance.now();
  let acc = 0;
  const frame = (now: number) => {
    acc += Math.min(0.25, (now - last) / 1000);
    last = now;
    while (acc >= STEP) {
      update(STEP);
      acc -= STEP;
    }
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
