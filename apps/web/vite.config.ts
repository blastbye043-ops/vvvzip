import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

export default defineConfig(async ({ command }) => {
  const isBuild = command === "build";

  // PORT defaults to 3000 when not set (build / preview / non-Replit envs).
  // In dev on Replit, PORT is always injected by the platform.
  const rawPort = process.env.PORT;
  let port = 3000;

  if (rawPort) {
    const parsed = Number(rawPort);
    if (Number.isNaN(parsed) || parsed <= 0) {
      throw new Error(`Invalid PORT value: "${rawPort}"`);
    }
    port = parsed;
  } else if (command === "serve" && process.env.REPL_ID !== undefined) {
    // On Replit, the dev server must have PORT set — throw so the problem is obvious.
    throw new Error(
      "PORT environment variable is required but was not provided.",
    );
  }

  // BASE_PATH defaults to "/" for production builds (e.g. Vercel root deployment)
  const basePath = process.env.BASE_PATH ?? "/";

  // In local dev the frontend (this Vite server) and the API server run on
  // two different ports (e.g. 25301 and 8080). Since VITE_API_URL is usually
  // left unset for same-origin deployments, relative "/api/*" calls would
  // otherwise hit this Vite server itself and 404. Proxy them to the API
  // server so "paste a link -> get info -> download" works out of the box
  // locally, without requiring VITE_API_URL to be configured.
  // Override the target with API_PROXY_TARGET if the API server runs on a
  // different host/port.
  const apiProxyTarget = process.env.API_PROXY_TARGET || "http://localhost:8080";

  // Dev-only plugins (Replit-specific)
  const replitDevPlugins =
    !isBuild && process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, ".."),
            }),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : [];

  return {
    base: basePath,
    plugins: [
      react(),
      tailwindcss(),
      // Only load Replit runtime error overlay in dev mode
      ...(!isBuild ? [runtimeErrorOverlay()] : []),
      ...replitDevPlugins,
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "src"),
      },
      dedupe: ["react", "react-dom"],
    },
    root: path.resolve(import.meta.dirname),
    build: {
      outDir: path.resolve(import.meta.dirname, "dist/public"),
      emptyOutDir: true,
    },
    server: {
      port,
      strictPort: true,
      host: "0.0.0.0",
      allowedHosts: true,
      fs: {
        strict: true,
      },
      // Only proxy when the app is configured for same-origin API calls
      // (no VITE_API_URL). If VITE_API_URL is set, the client talks to it
      // directly and no proxy is needed.
      proxy: process.env.VITE_API_URL
        ? undefined
        : {
            "/api": {
              target: apiProxyTarget,
              changeOrigin: true,
            },
          },
    },
    preview: {
      port,
      host: "0.0.0.0",
      allowedHosts: true,
    },
  };
});
