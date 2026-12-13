import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { mockServer } from "./dev/server";

const web = resolve(import.meta.dirname, "src/renderer/src");

export default defineConfig({
  root: resolve(import.meta.dirname, "src/renderer"),
  clearScreen: false,
  plugins: [react(), tailwindcss(), mockServer()],
  server: { host: "127.0.0.1", port: 1420, strictPort: true, fs: { allow: [import.meta.dirname] } },
  build: { target: ["safari16", "chrome105"], outDir: resolve(import.meta.dirname, "dist"), emptyOutDir: true },
  resolve: {
    alias: [
      { find: "@shared", replacement: resolve(import.meta.dirname, "src/shared") },
      { find: "next/link", replacement: resolve(web, "shims/next-link.tsx") },
      { find: "next/navigation", replacement: resolve(web, "shims/next-navigation.ts") },
      { find: "@privy-io/react-auth/solana", replacement: resolve(web, "shims/privy-solana.ts") },
      { find: "@privy-io/react-auth", replacement: resolve(web, "shims/privy.ts") },
      { find: /^@\/harness\//, replacement: resolve(import.meta.dirname, "src/shared/harness") + "/" },
      { find: /^@\//, replacement: web + "/" },
    ],
  },
});
