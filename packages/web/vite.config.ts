import { defineConfig, loadEnv, type Plugin } from "vite";

/**
 * Serves api/fund.ts during `npm run dev`, so local play uses the same funder as Vercel.
 * Server-only env (FUNDER_PRIVATE_KEY, SEPOLIA_RPC_URL) is read here and never bundled.
 */
function devFundApi(): Plugin {
  return {
    name: "trapdoor-dev-fund-api",
    apply: "serve",
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), "");
      for (const k of ["FUNDER_PRIVATE_KEY", "SEPOLIA_RPC_URL"]) if (env[k] && !process.env[k]) process.env[k] = env[k];
      server.middlewares.use("/api/fund", async (req, res) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        let body: unknown = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          /* handler rejects it */
        }
        const mod = await server.ssrLoadModule("/api/fund.ts");
        const shim = {
          status(code: number) {
            res.statusCode = code;
            return shim;
          },
          json(data: unknown) {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify(data));
          },
        };
        await mod.default({ method: req.method, headers: req.headers, body }, shim);
      });
    },
  };
}

export default defineConfig({
  plugins: [devFundApi()],
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ["@zama-fhe/relayer-sdk"] },
});
