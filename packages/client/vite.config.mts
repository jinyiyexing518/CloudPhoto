import { build, defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import type { WorkboxPlugin } from "workbox-core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const appVersion = process.env.npm_package_version ?? "0.0.0";
const buildTime = new Date().toISOString();
const clientDir = path.dirname(fileURLToPath(import.meta.url));
const offlineShell = "index.html?__cf_offline=1";
const recoverableImport = /\/(?:components\/.*\.tsx|AuthenticatedApp\.tsx|pwa\/retryWorkspace\.ts|authenticated\.css\?inline|services\/upload(?:Api|Retry)\.ts|transfer\/uploadQueue\.ts)$/;

// Workbox serializes both hooks into sw.js. Reject old SPA fallbacks on read
// as well as on write, and bypass the HTTP cache only to repair a bad hit.
const usableAppCode = async ({ request, response, cachedResponse, state }: {
  request: Request;
  response?: Response;
  cachedResponse?: Response;
  state?: Record<string, unknown>;
}) => {
  const asset = response ?? cachedResponse;
  if (!asset) return null;
  const path = new URL(request.url).pathname;
  const type = asset.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  const validType = path.endsWith(".js")
    ? /^(application|text)\/(javascript|ecmascript|x-javascript)$/.test(type)
    : !path.endsWith(".css") || type === "text/css";
  if (asset.status === 200 && validType) return asset;
  if (cachedResponse && state) state.retryAppCode = true;
  return null;
};

type PrivateMediaCacheSnapshot = {
  generation: number;
  enabled: boolean;
  ready: boolean;
};

type PrivateMediaCachePolicy = {
  snapshot: () => PrivateMediaCacheSnapshot;
  current: (snapshot: PrivateMediaCacheSnapshot) => boolean;
  accepts: (
    response: Response,
    snapshot: PrivateMediaCacheSnapshot,
  ) => boolean;
  read: (request: Request, snapshot: PrivateMediaCacheSnapshot) => Promise<Response | null>;
  write: (
    request: Request,
    response: Response,
    snapshot: PrivateMediaCacheSnapshot,
  ) => Promise<boolean>;
};

export const privateMediaCache = {
  handlerWillStart: async ({ state }) => {
    if (state) {
      const policyKey = ["__cloudPhotoPrivate", "MediaCachePolicy"].join("");
      const policy = (
        globalThis as typeof globalThis & Record<string, unknown>
      )[policyKey] as PrivateMediaCachePolicy | undefined;
      state.cloudPhotoPrivateMediaSnapshot = policy?.snapshot() ?? {
        generation: 0,
        enabled: false,
        ready: false,
      };
    }
  },
  cachedResponseWillBeUsed: async ({ cachedResponse, state }) => {
    const policyKey = ["__cloudPhotoPrivate", "MediaCachePolicy"].join("");
    const policy = (
      globalThis as typeof globalThis & Record<string, unknown>
    )[policyKey] as PrivateMediaCachePolicy | undefined;
    const snapshot = state?.cloudPhotoPrivateMediaSnapshot as
      | PrivateMediaCacheSnapshot
      | undefined;
    return cachedResponse
      && policy
      && snapshot?.enabled === true
      && snapshot.ready === true
      && policy.current(snapshot)
      && policy.accepts(cachedResponse, snapshot)
      ? cachedResponse
      : null;
  },
  requestWillFetch: async ({ request, state }) => {
    if (
      !state
      || new URL(request.url).searchParams.get("cf_cover") !== "1"
    ) {
      return request;
    }
    const controller = new AbortController();
    const abortFromRequest = () => {
      controller.abort(request.signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    if (request.signal.aborted) {
      abortFromRequest();
    } else {
      request.signal.addEventListener("abort", abortFromRequest, { once: true });
    }
    state.cloudPhotoPrivateMediaController = controller;
    state.cloudPhotoPrivateMediaRequestSignal = request.signal;
    state.cloudPhotoPrivateMediaAbortListener = abortFromRequest;
    state.cloudPhotoPrivateMediaTimeout = globalThis.setTimeout(() => {
      request.signal.removeEventListener("abort", abortFromRequest);
      controller.abort(new DOMException("Private media request timed out", "TimeoutError"));
    }, 6_000);
    return new Request(request, { signal: controller.signal });
  },
  fetchDidSucceed: async ({ request, response, event, state }) => {
    if (state?.cloudPhotoPrivateMediaTimeout !== undefined) {
      globalThis.clearTimeout(state.cloudPhotoPrivateMediaTimeout as number);
    }
    const requestSignal = state?.cloudPhotoPrivateMediaRequestSignal as AbortSignal | undefined;
    const abortListener = state?.cloudPhotoPrivateMediaAbortListener as
      | (() => void)
      | undefined;
    if (requestSignal && abortListener) {
      requestSignal.removeEventListener("abort", abortListener);
    }
    const policyKey = ["__cloudPhotoPrivate", "MediaCachePolicy"].join("");
    const guard = globalThis as typeof globalThis & Record<string, unknown>;
    const policy = guard[policyKey] as PrivateMediaCachePolicy | undefined;
    const snapshot = state?.cloudPhotoPrivateMediaSnapshot as
      | PrivateMediaCacheSnapshot
      | undefined;
    if (
      response.status === 408
      || response.status === 429
      || response.status >= 500
    ) {
      const cached = policy && snapshot?.enabled === true && snapshot.ready === true
        ? await policy.read(request, snapshot)
        : null;
      if (cached) return cached;
      return response;
    }
    if (
      policy
      && snapshot?.enabled === true
      && snapshot.ready === true
      && response.status === 200
    ) {
      event.waitUntil(policy.write(request, response.clone(), snapshot));
    }
    return response;
  },
  fetchDidFail: async ({ state }) => {
    if (state?.cloudPhotoPrivateMediaTimeout !== undefined) {
      globalThis.clearTimeout(state.cloudPhotoPrivateMediaTimeout as number);
    }
    const requestSignal = state?.cloudPhotoPrivateMediaRequestSignal as AbortSignal | undefined;
    const abortListener = state?.cloudPhotoPrivateMediaAbortListener as
      | (() => void)
      | undefined;
    if (requestSignal && abortListener) {
      requestSignal.removeEventListener("abort", abortListener);
    }
  },
  handlerDidError: async ({ request, state, error }) => {
    const policyKey = ["__cloudPhotoPrivate", "MediaCachePolicy"].join("");
    const guard = globalThis as typeof globalThis & Record<string, unknown>;
    const policy = guard[policyKey] as PrivateMediaCachePolicy | undefined;
    const snapshot = state?.cloudPhotoPrivateMediaSnapshot as
      | PrivateMediaCacheSnapshot
      | undefined;
    const cached = policy && snapshot?.enabled === true && snapshot.ready === true
      ? await policy.read(request, snapshot)
      : null;
    if (cached) return cached;
    console.warn("[PrivateMediaCache]", {
      label: "network-and-cache-unavailable",
      source: new URL(request.url).pathname.startsWith("/media/")
        ? "media-proxy"
        : "blob-storage",
      errorType: error instanceof Error ? error.name : typeof error,
    });
    return new Response("", {
      status: 504,
      statusText: "Private media unavailable",
      headers: { "Cache-Control": "no-store" },
    });
  },
} satisfies WorkboxPlugin;

const sharedConfig = {
  resolve: {
    alias: {
      // Map @cloudphoto/algorithm to the TypeScript source so Vite
      // bundles it directly (tree-shaken, no separate build step needed).
      "@cloudphoto/algorithm": path.resolve(clientDir, "../algorithm/src/index.ts"),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
  },
};

// Compile once for both old bookmarked links and in-document startup recovery.
async function buildOnlinePage(entry: string) {
  const result = await build({
    ...sharedConfig,
    root: clientDir,
    configFile: false,
    publicDir: false,
    plugins: [react(), VitePWA({ disable: true })],
    build: {
      write: false,
      target: "es2019",
      modulePreload: false,
      cssCodeSplit: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      rollupOptions: {
        input: path.join(clientDir, "src", "main.tsx"),
        output: { format: "iife", inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(result) || !("output" in result)) throw new Error("Expected a single online bundle");
  const script = result.output.find((file) => file.type === "chunk");
  const style = result.output.find((file) => file.fileName.endsWith(".css"));
  if (result.output.length !== 2 || !script || style?.type !== "asset") {
    throw new Error("The online page requires one script and one stylesheet");
  }
  const template = await readFile(path.join(clientDir, "index.html"), "utf8");
  const head = template.slice(0, template.indexOf("</head>"));
  const css = Buffer.from(style.source).toString().replace(/<\/style/gi, "<\\/style");
  const js = script.code.replace(/<\/script/gi, "<\\/script");
  const html = `${head}<meta name="cloudphoto-entry" content="online">
    <meta name="cloudphoto-build" content="/${entry}">
    <style>${css}</style></head>
    <body><div id="root">正在打开相册…</div><script>${js}</script></body></html>`;
  const startup = `if (!window.__CF_STARTED__ && document.getElementById("boot-help")) {
    const style = document.createElement("style");
    style.textContent = ${JSON.stringify(css)};
    document.head.appendChild(style);
    const build = document.createElement("meta");
    build.name = "cloudphoto-build";
    build.content = ${JSON.stringify(`/${entry}`)};
    document.head.appendChild(build);
    ${script.code}
  }`;
  return { html, startup };
}

export default defineConfig({
  ...sharedConfig,
  plugins: [
    react(),
    {
      name: "cloudphoto-in-place-recovery",
      apply: "build",
      renderDynamicImport({ targetChunk, targetModuleId }) {
        if (!targetChunk || !targetModuleId || !recoverableImport.test(targetModuleId)) return null;
        // Keep the real import (including Vite preload and Rollup's namespace
        // selection), and retry only its bytes, never a form or API operation.
        return {
          left: "import(",
          right: `).catch(e=>window.__CF_RETRY_CHUNK__(e,${JSON.stringify(targetChunk.fileName)}))`,
        };
      },
      generateBundle: {
        order: "post",
        async handler(_, bundle) {
          const chunks = Object.values(bundle).filter(file => file.type === "chunk");
          const entry = chunks.find(chunk => chunk.isEntry && chunk.name === "index");
          const css = Object.values(bundle).find(file => /^assets\/index-[\w-]+\.css$/.test(file.fileName));
          if (!entry || css?.type !== "asset") throw new Error("Missing CloudPhoto entry for startup recovery");
          const { html, startup } = await buildOnlinePage(entry.fileName);
          this.emitFile({ type: "asset", fileName: "online.html", source: html });
          this.emitFile({ type: "asset", fileName: "recovery/start.js", source: startup });
          this.emitFile({ type: "asset", fileName: "recovery/login.css", source: css.source });

          // The entry, React, and any already-mounted workspace must be the
          // original modules, not copies with different contexts or auth state.
          for (const branch of ["workspace", "panel"]) {
            const required = new Set(chunks.filter(chunk => branch === "workspace"
              ? chunk.name === "AuthenticatedApp"
              : chunk.facadeModuleId && recoverableImport.test(chunk.facadeModuleId)));
            // Set.forEach also visits dependencies added during the traversal.
            required.forEach(chunk => {
              const mounted = chunk === entry || chunk.name === "react-vendor"
                || chunk.name === "installPrompt" || chunk.name === "privateCacheReset"
                || (branch === "panel" && chunk.name === "AuthenticatedApp");
              if (!mounted) {
                for (const file of [...chunk.imports, ...chunk.dynamicImports]) {
                  const dependency = bundle[file];
                  if (dependency?.type === "chunk") required.add(dependency);
                }
              }
              this.emitFile({
                type: "asset",
                fileName: `recovery/${branch}/${path.basename(chunk.fileName)}`,
                source: mounted ? `export * from "/${chunk.fileName}";` : chunk.code,
              });
            });
          }
        },
      },
    },
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: [
        "favicon.svg",
        "apple-touch-icon.png",
        "pwa-192x192.png",
        "pwa-512x512.png",
        "maskable-icon.png",
      ],
      manifest: {
        id: "/",
        lang: "zh-CN",
        name: "Cloud Photo",
        short_name: "CloudPhoto",
        description: "CloudPhoto 私人及群组云相册。",
        theme_color: "#0078d4",
        background_color: "#f0f2f5",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "maskable-icon.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        manifestTransforms: [async (manifest) => {
          const shell = manifest.find((entry) => entry.url === "index.html");
          if (!shell) throw new Error("Missing app shell in precache manifest");
          const bytes = await readFile(path.join(clientDir, "dist", "index.html"));
          const digest = createHash("sha256").update(bytes).digest();
          // Keep the verified offline document out of Workbox's cache-first match for /.
          shell.url = offlineShell;
          shell.revision = digest.toString("hex");
          shell.integrity = `sha256-${digest.toString("base64")}`;
          return { manifest, warnings: [] };
        }],
        importScripts: ["private-cache-fence.js"],
        globPatterns: [
          "index.html",
          "assets/index-*.{js,css}",
          "assets/react-vendor-*.js",
          "assets/privateCacheReset-*.js",
          "assets/virtual_pwa-register-*.js",
          "assets/updateCheckPolicy-*.js",
          "assets/workbox-window*.js",
        ],
        navigateFallback: null,
        skipWaiting: false,
        runtimeCaching: [
          {
            urlPattern: ({ request, url, sameOrigin }) =>
              sameOrigin && request.mode === "navigate"
              && (url.pathname === "/" || url.pathname === "/index.html")
              && !url.searchParams.has("__cf_reload"),
            handler: "NetworkOnly",
            options: {
              precacheFallback: { fallbackURL: `/${offlineShell}` },
              plugins: [{
                requestWillFetch: async ({ request, state }) => {
                  const controller = new AbortController();
                  if (state) state.homeTimeout = globalThis.setTimeout(() => controller.abort(), 4_000);
                  return new Request(request, { cache: "no-cache", signal: controller.signal });
                },
                handlerDidComplete: async ({ state }) => {
                  if (state?.homeTimeout !== undefined) globalThis.clearTimeout(state.homeTimeout as number);
                },
                fetchDidSucceed: async ({ response }) => {
                  if (response.status !== 200
                    || !/^text\/html\b/i.test(response.headers.get("content-type") ?? "")
                    || !/<script\b[^>]*src="\/assets\/index-[\w-]{8,}\.js"/.test(await response.clone().text())) {
                    throw new Error("CloudPhoto home page unavailable");
                  }
                  return response;
                },
              }],
            },
          },
          {
            urlPattern: ({ url, request, sameOrigin }) =>
              sameOrigin &&
              request.method === "GET" &&
              url.pathname.startsWith("/assets/"),
            handler: "CacheFirst" as const,
            options: {
              cacheName: "app-code-v1",
              plugins: [{
                cachedResponseWillBeUsed: usableAppCode,
                cacheWillUpdate: usableAppCode,
                requestWillFetch: async ({ request, state }) =>
                  state?.retryAppCode ? new Request(request, { cache: "reload" }) : request,
                fetchDidSucceed: async ({ request, response }) => {
                  // Retry the specific script/style, never the login or document.
                  if (request.cache !== "reload" && /\.(js|css)$/.test(new URL(request.url).pathname)
                    && (response.status >= 500 || (response.status === 200
                      && /^text\/html\b/i.test(response.headers.get("content-type") ?? "")))) {
                    return fetch(request, { cache: "reload" });
                  }
                  return response;
                },
              }],
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 30 * 24 * 60 * 60,
                purgeOnQuotaError: true,
              },
            },
          },
          {
            urlPattern: /\/api\/.*$/i,
            handler: "NetworkOnly",
          },
          {
            // Cache only verifiable image GET responses. Opaque status-0,
            // Range/HEAD probes, and original video bodies stay out of this cache.
            // Keep the SAS query in the key: a service-worker write that finishes
            // after logout then cannot satisfy another account's guessed media path.
            // The list layer reuses the same still-valid SAS URL across refreshes,
            // preserving cache hits without weakening this authorization boundary.
            urlPattern: ({ url, request }) => {
              // Workbox serializes this callback into sw.js, so it cannot close
              // over helpers imported by the Vite config.
              const isCacheablePhotoPath =
                /\.(?:bmp|gif|heic|heif|jpe?g|png|tiff?|webp)$/i.test(url.pathname);
              return request.method === "GET"
                && !request.headers.has("range")
                && (
                  url.pathname.startsWith("/media/")
                  || url.hostname.endsWith(".blob.core.windows.net")
                )
                && isCacheablePhotoPath;
            },
            handler: "NetworkOnly" as const,
            options: {
              plugins: [privateMediaCache],
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: "es2020",
    modulePreload: { polyfill: false },
    rollupOptions: {
      output: {
        manualChunks: { "react-vendor": ["react", "react-dom"] },
      },
    },
  },
  server: {
    port: 3000,
    proxy: {
      "/api": {
        target: "http://localhost:7071",
        changeOrigin: true,
      },
    },
  },
});
