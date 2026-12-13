// Drives tools/bake.html in Chrome (WebGPU) and writes public/textures/*.jpg. Needs `npm run dev` on :5173
// and puppeteer-core (PUPPETEER_CORE env = its path, or installed) plus Chrome (CHROME_PATH env).
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const req = createRequire(import.meta.url);
const puppeteer = req(process.env.PUPPETEER_CORE || "puppeteer-core");
const chrome = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const b = await puppeteer.launch({ executablePath: chrome, headless: "new", args: ["--enable-unsafe-webgpu", "--use-angle=metal", "--enable-gpu"] });
const p = await b.newPage();
p.on("pageerror", (e) => console.error("pageerror", e.message));
await p.goto(process.env.BAKE_URL || "http://localhost:5173/tools/bake.html", { waitUntil: "load" });
await p.waitForFunction(() => typeof window.__bake === "function", { timeout: 120_000 });
const out = await p.evaluate(() => window.__bake());
const dir = new URL("../public/textures/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, url] of Object.entries(out)) {
  const buf = Buffer.from(url.split(",")[1], "base64");
  writeFileSync(new URL(`${name}.jpg`, dir), buf);
  console.log(`${name}.jpg ${(buf.length / 1024).toFixed(0)} KB`);
}
await b.close();
