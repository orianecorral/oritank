/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { SCHEMA_IMAGE_CACHE } from "./src/catalog/schemaImageCache.ts";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false, // registered in main.tsx
      includeAssets: ["icons/apple-touch-icon.png"],
      manifest: {
        name: "oritank",
        short_name: "oritank",
        description: "Carnet d'entraînement de streetlifting et de powerlifting",
        lang: "fr",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#000000",
        theme_color: "#000000",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Precache the app shell; any page opens offline. Data is never cached here:
        // the sync layer owns it, and /api must always hit the network. The one runtime
        // cache holds Exercise Schema images from wger.de and upload.wikimedia.org.
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            ...SCHEMA_IMAGE_CACHE,
            options: {
              ...SCHEMA_IMAGE_CACHE.options,
              cacheableResponse: { statuses: [...SCHEMA_IMAGE_CACHE.options.cacheableResponse.statuses] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    proxy: { "/api": "http://127.0.0.1:8000" },
    // Shared test vectors live in ../shared.
    fs: { allow: [".."] },
  },
  preview: {
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // The full run with coverage loads every core; slow UI suites must not fail on time alone.
    testTimeout: 20000,
  },
});
