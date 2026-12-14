import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

const host = process.env.TAURI_DEV_HOST;
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      "@souris/collab/room": path.resolve(rootDir, "packages/collab/src/room.ts"),
      "@souris/collab/presence": path.resolve(
        rootDir,
        "packages/collab/src/presence.ts",
      ),
      "@souris/collab/session": path.resolve(rootDir, "packages/collab/src/session.ts"),
      "@souris/collab/relay": path.resolve(rootDir, "packages/collab/src/relay.ts"),
      "@souris/collab/excalidraw": path.resolve(
        rootDir,
        "packages/collab/src/excalidraw.ts",
      ),
      "@souris/collab": path.resolve(rootDir, "packages/collab/src/index.ts"),
      "@": path.resolve(rootDir, "src"),
    },
  },
  clearScreen: false,
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "i18next",
      "react-i18next",
      "lucide-react",
      "@excalidraw/excalidraw",
      "@xyflow/react",
      "@milkdown/crepe",
      "yjs",
      "y-protocols/awareness",
    ],
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: ["es2021", "chrome100", "safari13"],
    minify: process.env.TAURI_ENV_DEBUG ? false : "esbuild",
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup/localstorage-shim.ts", "./tests/setup/setup.ts"],
    css: true,
    include: [
      "tests/unit/**/*.test.{ts,tsx}",
      "packages/collab/tests/**/*.test.ts",
      "share/tests/**/*.test.{ts,tsx}",
      "infra/cloudflare/test/**/*.test.ts",
    ],
    // Playwright owns tests/e2e. Vitest's default glob would otherwise collect
    // the Playwright specs and fail on their test API.
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
    // Prevent memory spikes on developer machines and CI: two workers are
    // enough for this suite and avoid freezing low-memory systems.
    maxWorkers: 2,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.d.ts", "src/main.tsx"],
    },
  },
});
