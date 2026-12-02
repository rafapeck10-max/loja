// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig, type LovableViteTanstackOptions } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  vite: {
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.mobi-local-preview/**"] },
    },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  nitro: {
    vercel: {
      functions: {
        regions: ["gru1"],
      },
    },
    routeRules: {
      "/banners/**": {
        headers: { "cache-control": "public, max-age=604800, stale-while-revalidate=86400" },
      },
      "/mobi-logo-approved.png": {
        headers: { "cache-control": "public, max-age=604800, stale-while-revalidate=86400" },
      },
      "/mobi-icon.png": {
        headers: { "cache-control": "public, max-age=604800, stale-while-revalidate=86400" },
      },
      "/apple-touch-icon.png": {
        headers: { "cache-control": "public, max-age=604800, stale-while-revalidate=86400" },
      },
    },
  } as LovableViteTanstackOptions["nitro"],
});
