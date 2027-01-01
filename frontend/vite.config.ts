/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { type Plugin, defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { SCHEMA_IMAGE_CACHE } from "./src/catalog/schemaImageCache.ts";

/**
 * MediaPipe's pose library posts usage metrics to Google. Its address becomes an empty one, and the
 * build stops if the library changes in a way this no longer catches.
 */
const METRICS = "https://odml.pa.googleapis.com/v1/log";
function noMetrics(): Plugin {
  return {
    name: "no-metrics",
    enforce: "pre",
    transform(code, id) {
      if (!/tasks-vision[\\/]vision_bundle/.test(id)) return;
      if (code.split(METRICS).length !== 2) this.error("MediaPipe's metrics address moved: check where it reports to");
      return { code: code.replace(METRICS, "data:,"), map: null };
    },
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk" && file.code.includes("odml")) this.error(`${file.fileName} still reports to Google`);
      }
    },
  };
}

export default defineConfig({
  // The pose model, served like any other file.
  assetsInclude: ["**/*.task"],
  // Left as it is in development too, so `noMetrics` sees it.
  optimizeDeps: { exclude: ["@mediapipe/tasks-vision"] },
  // The pose model's thread is built apart, and must not report to Google either.
  worker: { format: "es", plugins: () => [noMetrics()] },
  plugins: [
    noMetrics(),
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
            // The pose model (rep quality): large, so kept from its first use on, not installed
            // with the app. Its names change with its content.
            urlPattern: /\/assets\/[^/]+\.(?:wasm|task)$/,
            handler: "CacheFirst",
            options: { cacheName: "pose-model", expiration: { maxEntries: 4 }, cacheableResponse: { statuses: [200] } },
          },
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
