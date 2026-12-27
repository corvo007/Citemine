import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { ProxyOptions } from "vite";

const daemon = `http://127.0.0.1:${process.env.CITEMINE_PORT ?? 3000}`;

/**
 * The daemon accepts writes only from a local origin. A page this dev server served, opened from another
 * device (a Tailscale name or IP), sends its own origin; when that is the host it asked this server by, the
 * request is the page's own, so it reaches the daemon as local. Any other origin (another site) passes
 * through unchanged and the daemon refuses it.
 */
const toDaemon: ProxyOptions = {
  target: daemon,
  changeOrigin: true,
  configure: (proxy) => {
    proxy.on("proxyReq", (proxyReq, req) => {
      const origin = req.headers.origin;
      if (origin != null && URL.canParse(origin) && new URL(origin).host === req.headers.host) {
        proxyReq.setHeader("origin", daemon);
      }
    });
  },
};

export default defineConfig({
  plugins: [tailwindcss(), react()],
  // Maps for crash reports only in release CI (SENTRY_AUTH_TOKEN): not referenced from the bundles, and
  // uploaded then deleted by the build's last step (scripts/sourcemaps.mjs).
  build: { sourcemap: (process.env.SENTRY_AUTH_TOKEN ?? "").trim() !== "" ? "hidden" : false },
  css: {
    // Tailwind's dev CSS nests @media inside a class's rule, and WebKit (iOS Safari) does not restyle when
    // such a class is added later: a toggled `max-md:` class never applied on a phone opening the dev
    // server. Lightning CSS flattens it as the build does, for the Safari the build targets (16.4).
    transformer: "lightningcss",
    lightningcss: { targets: { safari: (16 << 16) | (4 << 8) } },
  },
  resolve: {
    alias: {
      "@/Types": fileURLToPath(new URL("../src/Types", import.meta.url)),
      "@backend/Lib": fileURLToPath(new URL("../src/Lib", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    // Opened from another of the user's devices by its Tailscale name (MagicDNS), not only by IP.
    allowedHosts: [".ts.net"],
    proxy: {
      "/api": toDaemon,
      "/health": toDaemon,
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/Test/Setup.ts"],
  },
});
