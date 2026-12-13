// Drives tools/postcard.html in Chrome (WebGPU) and saves docs/media/postcard-<shot>.png.
// Needs `npm run dev` on :5173, puppeteer-core (PUPPETEER_CORE env or installed) and Chrome (CHROME_PATH env).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const req = createRequire(import.meta.url);
const puppeteer = req(process.env.PUPPETEER_CORE || "puppeteer-core");
const chrome = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const shots = process.argv.slice(2).length ? process.argv.slice(2) : ["drop", "city"];
const dir = fileURLToPath(new URL("../../../docs/media/", import.meta.url));
mkdirSync(dir, { recursive: true });
for (const shot of shots) {
  const b = await puppeteer.launch({ executablePath: chrome, headless: "new", protocolTimeout: 900_000, args: ["--enable-unsafe-webgpu", "--use-angle=metal", "--enable-gpu"] });
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  p.on("pageerror", (e) => console.error("pageerror", e.message));
  p.on("console", (m) => m.type() === "error" && console.error("console", m.text().slice(0, 300)));
  await p.goto(process.env.POSTCARD_URL || "http://localhost:5173/tools/postcard.html", { waitUntil: "load" });
  await p.waitForFunction(() => typeof window.__shoot === "function", { timeout: 120_000 });
  const r = await p.evaluate((s) => window.__shoot(s), shot);
  await p.evaluate(() => { document.getElementById("status").style.display = "none"; });
  const el = await p.$("#out");
  await el.screenshot({ path: `${dir}postcard-${shot}.png` });
  console.log(`postcard-${shot}.png ${r.w}x${r.h} in ${(r.ms / 1000).toFixed(0)}s`);
  await b.close();
}
