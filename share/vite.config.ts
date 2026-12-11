import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "/",
  build: {
    outDir: "dist",
    target: ["es2021", "chrome100", "safari13"],
  },
  optimizeDeps: {
    exclude: ["@souris/collab"],
  },
  resolve: {
    dedupe: ["react", "react-dom", "yjs", "@excalidraw/excalidraw"],
  },
  server: {
    port: 5173,
    proxy: {
      "/signal": {
        target: "http://127.0.0.1:8787",
        ws: true,
        changeOrigin: false,
      },
      "/sync": {
        target: "http://127.0.0.1:8787",
        ws: true,
        changeOrigin: false,
      },
    },
  },
});
