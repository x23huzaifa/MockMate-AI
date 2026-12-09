import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Folder restructure (Dec 2026): this file lives in frontend/.
// frontendDir = frontend/, projectRoot = the main MockMate folder.
const frontendDir = fileURLToPath(new URL(".", import.meta.url));
const projectRoot = fileURLToPath(new URL("..", import.meta.url));

// In development, Express (backend/server/_core/index.ts, port 3100) mounts
// Vite as middleware, so the standalone Vite dev server below is only a
// fallback and is normally never started. `vite build` emits the client to
// dist/ in the project root (the server serves it from there in production).
export default defineConfig({
  root: frontendDir,
  publicDir: "public",
  plugins: [react()],
  build: {
    outDir: `${projectRoot}dist`,
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // React + router in their own long-cached chunk (guide D-6).
        manualChunks(id) {
          if (/node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "react-vendor";
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    // frontend/ code also imports ../shared (Urdu script helper).
    fs: { allow: [projectRoot] },
  },
});
