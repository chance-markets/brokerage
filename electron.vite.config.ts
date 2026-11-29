import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

const web = resolve(import.meta.dirname, "src/renderer/src");

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve(import.meta.dirname, "src/shared") } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve(import.meta.dirname, "src/shared") } },
    // A sandboxed window only runs a CommonJS preload.
    build: { rollupOptions: { external: ["electron"], output: { format: "cjs", entryFileNames: "[name].cjs" } } },
  },
  renderer: {
    root: resolve(import.meta.dirname, "src/renderer"),
    plugins: [react(), tailwindcss()],
    resolve: {
      // Order matters: the more specific names first.
      alias: [
        { find: "@shared", replacement: resolve(import.meta.dirname, "src/shared") },
        // Brokerage's screens come over as they are; these stand in for the Next.js pieces they use, and for Privy's
        // browser-wallet hooks (no browser wallet reaches this window).
        { find: "next/link", replacement: resolve(web, "shims/next-link.tsx") },
        { find: "next/navigation", replacement: resolve(web, "shims/next-navigation.ts") },
        { find: "@privy-io/react-auth/solana", replacement: resolve(web, "shims/privy-solana.ts") },
        { find: "@privy-io/react-auth", replacement: resolve(web, "shims/privy.ts") },
        // The portable harness core is shared with the main process.
        { find: /^@\/harness\//, replacement: `${resolve(import.meta.dirname, "src/shared/harness")}/` },
        { find: /^@\//, replacement: `${web}/` },
      ],
    },
  },
});
