import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import test from "node:test";

const root = new URL("..", import.meta.url);
const distRoot = new URL("../packages/client/dist/", import.meta.url);
const evidenceRoot = process.env.COVER_EVIDENCE_DIR
  ? process.env.COVER_EVIDENCE_DIR
  : join(tmpdir(), "cloudphoto-cover-evidence");
const PHOTO_COUNT = 8;
const COVER_DEADLINE_MS = 6_000;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mNkYPj/n4GBgYGJAQoAHgQCAf6Y1S0AAAAASUVORK5CYII=",
  "base64",
);

function browserCandidates() {
  return [
    process.env.BROWSER_BIN,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
}

async function findBrowser() {
  for (const candidate of browserCandidates()) {
    try {
      await stat(candidate);
      return candidate;
    } catch {
      // Try the next installed browser.
    }
  }
  return null;
}

class CdpClient {
  #id = 0;
  #pending = new Map();

  constructor(url) {
    this.socket = new WebSocket(url);
  }

  async connect() {
    if (this.socket.readyState !== WebSocket.OPEN) {
      await new Promise((resolve, reject) => {
        this.socket.addEventListener("open", resolve, { once: true });
        this.socket.addEventListener("error", reject, { once: true });
      });
    }
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }

  send(method, params = {}) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }

  async screenshot(path) {
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await writeFile(path, Buffer.from(data, "base64"));
  }

  close() {
    this.socket.close();
  }
}

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

let fixtureClientBuild;

function buildFixtureClient() {
  if (fixtureClientBuild) return fixtureClientBuild;
  const buildEnvironment = {
    ...process.env,
    VITE_BLOB_MEDIA_BASE: "/media",
    VITE_MEDIA_PROXY_BASE: "/media",
  };
  const packageRunner = process.env.npm_execpath;
  const usingYarn = packageRunner && /(?:^|[\\/])yarn(?:\.js|\.cjs)?$/i.test(packageRunner);
  const command = packageRunner ? process.execPath : "yarn";
  const args = packageRunner
    ? usingYarn
      ? [packageRunner, "workspace", "cloudphoto-client", "build"]
      : [packageRunner, "--workspace", "cloudphoto-client", "run", "build"]
    : ["workspace", "cloudphoto-client", "build"];
  fixtureClientBuild = new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: buildEnvironment,
      shell: command === "yarn" && process.platform === "win32",
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Synthetic cover fixture build exited ${code}`));
    });
  });
  return fixtureClientBuild;
}

async function waitFor(predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await predicate();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for browser condition: ${String(last)}`);
}

async function launchBrowser(executable) {
  const profile = await mkdtemp(join(tmpdir(), "cloudphoto-cover-browser-"));
  const child = spawn(executable, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-crash-reporter",
    "--disable-sync",
    "--disable-gpu",
    "--window-size=1280,900",
    "about:blank",
  ], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  const endpoint = await waitFor(async () => {
    const [port, path] = (await readFile(portFile, "utf8")).split(/\r?\n/);
    return Number(port) && path ? { port: Number(port), path } : null;
  });
  const browserClient = new CdpClient(`ws://127.0.0.1:${endpoint.port}${endpoint.path}`);
  await browserClient.connect();
  return {
    port: endpoint.port,
    profile,
    child,
    browserClient,
    async dispose() {
      await browserClient.send("Browser.close").catch(() => undefined);
      browserClient.close();
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        sleep(5_000),
      ]);
      if (child.exitCode === null) {
        child.kill();
        await Promise.race([
          new Promise((resolve) => child.once("exit", resolve)),
          sleep(5_000),
        ]);
      }
      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    },
  };
}

async function openPage(browser, bootstrapSource) {
  const target = await fetch(
    `http://127.0.0.1:${browser.port}/json/new?${encodeURIComponent("about:blank")}`,
    { method: "PUT" },
  ).then((response) => response.json());
  const page = new CdpClient(target.webSocketDebuggerUrl);
  await page.connect();
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: bootstrapSource });
  return page;
}

function jwt(userId, role = "viewer") {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({ userId, role })}.signature`;
}

function userForToken(authorization) {
  const token = authorization?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (typeof payload.userId !== "string") return null;
    return {
      id: payload.userId,
      username: payload.userId,
      email: `${payload.userId}@synthetic.invalid`,
      displayName: payload.userId,
      role: payload.role === "admin" ? "admin" : "viewer",
    };
  } catch {
    return null;
  }
}

function photosFor(
  userId,
  includeDerivatives = true,
  contentTypeValue = "image/jpeg",
  count = PHOTO_COUNT,
) {
  const extension = contentTypeValue === "image/heic"
    ? "heic"
    : contentTypeValue === "image/heif"
      ? "heif"
      : contentTypeValue === "image/bmp"
        ? "bmp"
        : contentTypeValue === "image/tiff"
          ? "tiff"
          : "jpg";
  return Array.from({ length: count }, (_, index) => ({
    name: `personal/${userId}/_/photo-${index + 1}.${extension}`,
    originalName: `photo-${index + 1}.${extension}`,
    url: `/media/${userId}/original-${index + 1}.${extension}?sig=${userId}`,
    ...(includeDerivatives
      ? {
          thumbnailUrl: `/media/${userId}/thumb-${index + 1}.png?sig=${userId}`,
          previewUrl: `/media/${userId}/preview-${index + 1}.png?sig=${userId}`,
        }
      : {}),
    size: 1024,
    lastModified: "2026-08-12T08:00:00.000Z",
    createdAt: "2026-08-12T08:00:00.000Z",
    contentType: contentTypeValue,
  }));
}

function contentType(pathname) {
  switch (extname(pathname)) {
    case ".css": return "text/css";
    case ".html": return "text/html";
    case ".js": return "text/javascript";
    case ".json": return "application/json";
    case ".svg": return "image/svg+xml";
    case ".png": return "image/png";
    default: return "application/octet-stream";
  }
}

async function createFixtureServer({
  fenceMode = "pending",
  initialMediaMode = "success",
  includeDerivatives = true,
  initialPhotoListDelayMs = 0,
  entryGate,
  coverRepairMode = "success",
  coverRepairDelayMs = 0,
  photoContentType = "image/jpeg",
  photoCount = PHOTO_COUNT,
  catalog,
  beforePhotoPage,
  legacyTail,
  legacyDirect = false,
  recentChanges = [],
  firstPhotoMetadata,
  metadataGate,
  stalePrecacheHtml = false,
  failWorkspaceOnce = false,
  failWorkspaceScriptOnce = false,
  failCacheSupport = false,
} = {}) {
  let mediaMode = initialMediaMode;
  let photoListDelayMs = initialPhotoListDelayMs;
  let serveStaleHtml = stalePrecacheHtml;
  let stuckUpdate = false;
  let shellUnavailable = false;
  const stalledMediaResponses = new Set();
  const stats = {
    logins: 0,
    documents: 0,
    repairs: [],
    authenticatedGroupReads: 0,
    recoveryNavigations: 0,
    workspaceFailures: 0,
    supportFailures: 0,
    updateChecks: 0,
    changeRequests: 0,
    apiPhotos: 0,
    catalogPages: [],
    shareLists: 0,
    downloadTickets: 0,
    metadataWrites: 0,
    staleIndexHits: 0,
    coverRepairs: [],
    activeCoverRepairs: 0,
    maxActiveCoverRepairs: 0,
    persistedThumbnails: [],
    media: [],
  };
  const fenceScript = fenceMode === "pending" ? `
    (() => {
      let generation = 0;
      let enabled = false;
      let ready = false;
      let releaseFence;
      const stats = { reads: 0, writes: 0 };
      const fenceReady = new Promise((resolve) => {
        releaseFence = resolve;
      });
      const publish = () => {
        self.__cloudPhotoPrivateCacheGeneration = generation;
        self.__cloudPhotoPrivateCacheEnabled = enabled;
      };
      publish();
      self.__cloudPhotoPrivateCacheFenceReady = fenceReady;
      self.__cloudPhotoPrivateMediaCachePolicy = {
        snapshot: () => ({ generation, enabled, ready }),
        async read() {
          stats.reads += 1;
          return null;
        },
        async write() {
          stats.writes += 1;
          return false;
        },
        async cleanup() {
          return true;
        },
      };
      const reply = (event, body) => {
        try {
          event.ports[0]?.postMessage(body);
        } catch {
          // The synthetic page may have navigated after requesting the state.
        }
      };
      let commandChain = self.__cloudPhotoPrivateCacheFenceReady;
      self.addEventListener("message", (event) => {
        if (event.data?.type === "cover-fixture-control") {
          if (event.data.command === "release") {
            generation = 99;
            enabled = true;
            ready = true;
            publish();
            releaseFence();
          }
          reply(event, { generation, enabled, ready, ...stats });
          return;
        }
        if (event.data?.type !== "cloudphoto-private-cache-fence") return;
        commandChain = commandChain.then(() => {
          reply(event, { ok: false, generation });
        });
        event.waitUntil(commandChain);
      });
    })();
  ` : `
    (() => {
      const generation = 0;
      const enabled = false;
      const ready = true;
      const stats = { reads: 0, writes: 0 };
      const cacheStorage = { open: 0, match: 0, put: 0 };
      const mediaCacheName = "photo-media-v1";
      const originalOpen = CacheStorage.prototype.open;
      const originalStorageMatch = CacheStorage.prototype.match;
      const originalMatch = Cache.prototype.match;
      const originalPut = Cache.prototype.put;
      let cacheAuditArmed = false;
      let staleSeeded = false;
      const staleCacheReady = (async () => {
        const cache = await originalOpen.call(self.caches, mediaCacheName);
        const staleRequest = new Request(new URL(
          "/media/owner-a/thumb-1.png?sig=owner-a&cf_cover=1",
          self.location.origin,
        ));
        const staleBytes = Uint8Array.from(
          atob(${JSON.stringify(PNG.toString("base64"))}),
          (character) => character.charCodeAt(0),
        );
        await originalPut.call(
          cache,
          staleRequest,
          new Response(staleBytes, {
            status: 200,
            headers: {
              "content-type": "image/png",
              "x-cloudphoto-private-cache-generation": "999",
              "x-cloudphoto-private-cached-at": String(Date.now()),
            },
          }),
        );
        staleSeeded = Boolean(await originalMatch.call(cache, staleRequest));
      })();
      Object.defineProperty(CacheStorage.prototype, "open", {
        configurable: true,
        value(name) {
          if (cacheAuditArmed && name === mediaCacheName) cacheStorage.open += 1;
          return originalOpen.call(this, name);
        },
      });
      Object.defineProperty(Cache.prototype, "match", {
        configurable: true,
        value(request, options) {
          const url = new URL(
            typeof request === "string" ? request : request.url,
            self.location.origin,
          );
          if (cacheAuditArmed && url.pathname.startsWith("/media/")) {
            cacheStorage.match += 1;
          }
          return originalMatch.call(this, request, options);
        },
      });
      Object.defineProperty(CacheStorage.prototype, "match", {
        configurable: true,
        value(request, options) {
          const url = new URL(
            typeof request === "string" ? request : request.url,
            self.location.origin,
          );
          if (cacheAuditArmed && url.pathname.startsWith("/media/")) {
            cacheStorage.match += 1;
          }
          return originalStorageMatch.call(this, request, options);
        },
      });
      Object.defineProperty(Cache.prototype, "put", {
        configurable: true,
        value(request, response) {
          const url = new URL(
            typeof request === "string" ? request : request.url,
            self.location.origin,
          );
          if (cacheAuditArmed && url.pathname.startsWith("/media/")) {
            cacheStorage.put += 1;
          }
          return originalPut.call(this, request, response);
        },
      });
      self.__cloudPhotoPrivateCacheGeneration = generation;
      self.__cloudPhotoPrivateCacheEnabled = enabled;
      self.__cloudPhotoPrivateCacheFenceReady = Promise.resolve();
      self.__cloudPhotoPrivateMediaCachePolicy = {
        snapshot: () => ({ generation, enabled, ready }),
        async read() {
          stats.reads += 1;
          return null;
        },
        async write() {
          stats.writes += 1;
          return false;
        },
        async cleanup() {
          return true;
        },
      };
      self.addEventListener("message", (event) => {
        if (event.data?.type === "cover-fixture-control") {
          const respond = async () => {
            await staleCacheReady;
            if (event.data.command === "arm-cache-audit") {
              cacheStorage.open = 0;
              cacheStorage.match = 0;
              cacheStorage.put = 0;
              cacheAuditArmed = true;
            }
            try {
              event.ports[0]?.postMessage({
                generation,
                enabled,
                ready,
                staleSeeded,
                cacheStorage,
                ...stats,
              });
            } catch {
              // The synthetic page may have navigated after requesting the state.
            }
          };
          event.waitUntil(respond());
          return;
        }
        if (event.data?.type !== "cloudphoto-private-cache-fence") return;
        try {
          event.ports[0]?.postMessage({ ok: false, generation });
        } catch {
          // The synthetic page may have navigated after requesting the state.
        }
        event.waitUntil(Promise.resolve());
      });
    })();
  `;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.headers["sec-fetch-dest"] === "document") stats.documents++;
    if (url.pathname.startsWith("/recovery/")) stats.repairs.push(url.pathname);
    if (entryGate && /^\/assets\/index-[\w-]+\.js$/.test(url.pathname)) await entryGate;
    if (url.pathname === "/" && url.searchParams.has("__cf_reload")) stats.recoveryNavigations++;
    if (shellUnavailable && (url.pathname === "/" || url.pathname === "/index.html")) {
      response.writeHead(503, { "content-type": "text/html", "cache-control": "no-store" });
      response.end("<title>Temporarily offline</title>");
      return;
    }
    if (stuckUpdate && url.pathname === "/sw.js") {
      response.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      response.end(`self.addEventListener("message", e => {
        if (e.data?.type === "SKIP_WAITING") e.source.postMessage("fixture-still-waiting");
      })`);
      return;
    }
    if (failCacheSupport && stats.recoveryNavigations < 2 && /^\/assets\/privateCachePurge-.*\.js$/.test(url.pathname)) {
      stats.supportFailures++;
      response.writeHead(503, { "cache-control": "no-store" });
      response.end("temporarily unavailable");
      return;
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      stats.logins++;
      let body = "";
      for await (const chunk of request) body += chunk;
      const fields = JSON.parse(body);
      if (fields.username !== "mobile-login" || fields.password !== "mobile-login") {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Wrong or missing fixture fields" }));
        return;
      }
      if (failWorkspaceOnce) await sleep(600);
      const token = jwt("mobile-login");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ token, user: userForToken(token) }));
      return;
    }
    if (failWorkspaceOnce && !stats.workspaceFailures && /^\/assets\/AuthenticatedApp-.*\.css$/.test(url.pathname)) {
      stats.workspaceFailures++;
      response.writeHead(200, {
        "content-type": "text/html", "cache-control": "no-store", "x-content-type-options": "nosniff",
      });
      response.end("<!doctype html><title>Wrong shell</title>");
      return;
    }
    if (failWorkspaceScriptOnce && !stats.workspaceFailures && /^\/assets\/AuthenticatedApp-.*\.js$/.test(url.pathname)) {
      stats.workspaceFailures++;
      response.writeHead(503, { "cache-control": "no-store" });
      response.end("temporarily unavailable");
      return;
    }
    if (url.pathname === "/private-cache-fence.js" && fenceMode !== "real") {
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": "text/javascript",
      });
      response.end(fenceScript);
      return;
    }
    if (url.pathname === "/api/auth/me") {
      const user = userForToken(request.headers.authorization);
      response.writeHead(user ? 200 : 401, { "content-type": "application/json" });
      response.end(JSON.stringify(user ?? { error: "Unauthorized" }));
      return;
    }
    if (url.pathname === "/api/groups") {
      if (userForToken(request.headers.authorization)) stats.authenticatedGroupReads++;
      response.writeHead(200, { "content-type": "application/json" });
      response.end("[]");
      return;
    }
    if (url.pathname === "/api/changelogs") {
      stats.changeRequests++;
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(recentChanges));
      return;
    }
    if (url.pathname === "/api/photos") {
      stats.apiPhotos += 1;
      const user = userForToken(request.headers.authorization);
      if (beforePhotoPage) await beforePhotoPage(Number(url.searchParams.get("cursor")));
      if (photoListDelayMs > 0) await sleep(photoListDelayMs);
      const photos = user ? photosFor(user.id, includeDerivatives, photoContentType, photoCount) : [];
      if (photos.length && firstPhotoMetadata) Object.assign(photos[0], firstPhotoMetadata);
      if (legacyTail && user) {
        if (!legacyDirect && url.searchParams.has("limit")) {
          response.writeHead(409, { "content-type": "application/json" });
          response.end(JSON.stringify({ code: "photo-catalog-not-ready" }));
          return;
        }
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.write(JSON.stringify(photos.slice(0, 24)).slice(0, -1) + ",");
        await legacyTail;
        response.end(JSON.stringify(photos.slice(24)).slice(1));
        return;
      }
      response.writeHead(user ? 200 : 401, { "content-type": "application/json" });
      if (catalog && user) {
        const limit = Number(url.searchParams.get("limit"));
        const start = Number(url.searchParams.get("cursor"));
        const end = Math.min(start + limit, photos.length);
        const tag = createHash("sha256").update(`${user.id}:${user.role}:${catalog.revision}`).digest("base64url");
        const conditional = url.searchParams.get("ifCatalogTag");
        const version = { catalogTag: tag, revision: catalog.revision, total: photos.length };
        const unchanged = !start && conditional === tag;
        const items = photos.slice(start, end);
        const expiry = encodeURIComponent(new Date(Date.now() + 7_200_000).toISOString());
        for (const photo of items) {
          photo.blobEtag = `etag-${catalog.revision}`;
          for (const field of ["url", "thumbnailUrl", "previewUrl"]) {
            photo[field] += `-${stats.apiPhotos}&se=${expiry}`;
          }
        }
        if (end === photos.length && catalog.shortLivedVoice) {
          const soon = encodeURIComponent(new Date(Date.now() + 60_000).toISOString());
          items.at(-1).voiceMemoUrl = `/media/memo.webm?sig=fixture&se=${soon}`;
        }
        const body = JSON.stringify(unchanged
          ? { ...version, unchanged: true }
          : { ...version, items, nextCursor: end === photos.length ? null : String(end), done: end === photos.length });
        stats.catalogPages.push({ limit, conditional: !!conditional, unchanged, bytes: Buffer.byteLength(body) });
        response.end(body);
        return;
      }
      response.end(JSON.stringify(user ? photos : { error: "Unauthorized" }));
      return;
    }
    if (url.pathname === "/api/photos/metadata" && request.method === "PATCH") {
      stats.metadataWrites++;
      request.resume();
      if (metadataGate) await metadataGate;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ success: true }));
      return;
    }
    if (url.pathname === "/api/photos/share/links") stats.shareLists += 1;
    if (url.pathname === "/api/photos/download") {
      stats.downloadTickets += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ url: "/media/download.jpg", filename: url.searchParams.get("filename") }));
      return;
    }
    if (url.pathname === "/api/photos/repair-cover") {
      const user = userForToken(request.headers.authorization);
      const blobName = url.searchParams.get("blobName") ?? "";
      stats.coverRepairs.push({
        blobName,
        force: url.searchParams.get("force"),
        userId: user?.id ?? null,
      });
      if (!user) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (coverRepairMode !== "success") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Cover repair unavailable" }));
        return;
      }
      stats.activeCoverRepairs += 1;
      stats.maxActiveCoverRepairs = Math.max(
        stats.maxActiveCoverRepairs,
        stats.activeCoverRepairs,
      );
      try {
        if (coverRepairDelayMs > 0) await sleep(coverRepairDelayMs);
        const match = blobName.match(/photo-(\d+)\.[^.]+$/);
        const index = match?.[1] ?? "1";
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          thumbnailUrl: `/media/${user.id}/repaired-thumb-${index}.png?sig=${user.id}`,
          previewUrl: `/media/${user.id}/repaired-preview-${index}.png?sig=${user.id}`,
        }));
      } finally {
        stats.activeCoverRepairs -= 1;
      }
      return;
    }
    if (url.pathname === "/api/photos/set-thumbnail") {
      const user = userForToken(request.headers.authorization);
      const blobName = url.searchParams.get("blobName") ?? "";
      if (!user) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      for await (const _chunk of request) {
        // Consume the bounded synthetic WebP body before replying.
      }
      stats.persistedThumbnails.push({ blobName, userId: user.id });
      const match = blobName.match(/photo-(\d+)\.[^.]+$/);
      const index = match?.[1] ?? "1";
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        thumbnailUrl: `/media/${user.id}/client-thumb-${index}.png?sig=${user.id}`,
      }));
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("[]");
      return;
    }
    if (url.pathname.startsWith("/media/")) {
      stats.media.push({ mode: mediaMode, path: url.pathname, search: url.search });
      if (
        mediaMode === "stall"
        || (mediaMode === "stall-thumbnail" && url.pathname.endsWith("/thumb-1.png"))
      ) {
        stalledMediaResponses.add(response);
        response.once("close", () => stalledMediaResponses.delete(response));
        response.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "image/png",
        });
        response.flushHeaders();
      } else if (mediaMode === "failure") {
        response.writeHead(503, { "cache-control": "no-store" });
        response.end();
      } else {
        response.writeHead(200, {
          "cache-control": "no-store",
          "content-type": "image/png",
        });
        if (mediaMode === "slow-success") await sleep(4_500);
        response.end(PNG);
      }
      return;
    }
    if (url.pathname === "/precache-probe.html") {
      response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
      response.end("<!doctype html><title>Precache integrity probe</title>");
      return;
    }
    const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    try {
      if (stuckUpdate && relativePath === "assets/index-next2026.js") {
        const html = await readFile(new URL("index.html", distRoot), "utf8");
        const entry = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)[1];
        response.writeHead(200, { "content-type": "text/javascript" });
        response.end(`import ${JSON.stringify(entry)};`);
        return;
      }
      let body = await readFile(new URL(relativePath, distRoot));
      if (stuckUpdate && relativePath === "index.html") {
        if (url.pathname === "/index.html") stats.updateChecks++;
        body = Buffer.from(body.toString().replace(/index-[\w-]+\.js/g, "index-next2026.js"));
      }
      if (relativePath === "index.html" && serveStaleHtml) {
        stats.staleIndexHits += 1;
        body = Buffer.from(body.toString().replace(/index-[\w-]+\.js/g, "index-stale.js"));
      }
      response.writeHead(200, {
        "cache-control": relativePath === "sw.js" ? "no-store" : "no-cache",
        "content-type": contentType(relativePath),
        ...(relativePath === "sw.js" ? { "service-worker-allowed": "/" } : {}),
      });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    stats,
    publishStuckUpdate() {
      stuckUpdate = true;
    },
    setShellUnavailable(value) {
      shellUnavailable = value;
    },
    setMediaMode(next) {
      mediaMode = next;
    },
    setPhotoListDelay(next) {
      photoListDelayMs = next;
    },
    setStalePrecacheHtml(next) {
      serveStaleHtml = next;
    },
    releaseStalledMedia() {
      for (const response of stalledMediaResponses) response.destroy();
      stalledMediaResponses.clear();
    },
    async close() {
      this.releaseStalledMedia();
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}

function bootstrapSource(token) {
  return `
    (() => {
      if (!location.origin.startsWith("http://127.0.0.1:")) return;
      const activeToken = sessionStorage.getItem("__cover_test_token")
        ?? ${JSON.stringify(token)};
      if (activeToken) localStorage.setItem("cloudphoto_token", activeToken);
      else localStorage.removeItem("cloudphoto_token");
      localStorage.removeItem("cloudphoto_private_cache_owner_v1");
      localStorage.removeItem("cloudphoto_private_cleanup_v2");
      window.__coverProbe = { cacheDeletes: 0, indexedDbOpens: 0 };
      const originalDelete = CacheStorage.prototype.delete;
      CacheStorage.prototype.delete = function(name) {
        window.__coverProbe.cacheDeletes += 1;
        if (name === "photo-media-v1" || name === "cf-media-v1") {
          return Promise.reject(new Error("Synthetic private cache deletion rejection"));
        }
        return originalDelete.call(this, name);
      };
      const originalOpen = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function(name, ...args) {
        window.__coverProbe.indexedDbOpens += 1;
        if (name === "workbox-expiration") return {};
        return originalOpen.call(this, name, ...args);
      };
    })();
  `;
}

async function setViewport(page, width, height, mobile) {
  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
}

let navigationSequence = 0;

async function navigate(page, url) {
  const target = new URL(url);
  target.searchParams.set("cover_fixture_navigation", String(++navigationSequence));
  await page.send("Page.navigate", { url: target.href });
  await waitFor(() => page.evaluate(
    `location.href === ${JSON.stringify(target.href)} && document.readyState !== "loading"`,
  ));
}

async function waitForCards(page) {
  await waitFor(() => page.evaluate(
    `document.querySelectorAll(".photo-card .photo-thumbnail img").length >= ${PHOTO_COUNT}`,
  ), 20_000);
}

async function waitForServiceWorker(page) {
  await waitFor(() => page.evaluate(
    `navigator.serviceWorker.ready.then(() => true)`,
  ), 15_000);
}

async function ensureServiceWorkerControl(page, origin) {
  await waitForServiceWorker(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await page.evaluate("navigator.serviceWorker.controller !== null")) return;
    await navigate(page, origin);
  }
  throw new Error("Synthetic fixture page never became service-worker controlled");
}

async function fenceControl(page, command = "stats") {
  return page.evaluate(`new Promise((resolve, reject) => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) {
      reject(new Error("No service-worker controller"));
      return;
    }
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      reject(new Error("Fence control timed out"));
    }, 2000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(data);
    };
    controller.postMessage(
      { type: "cover-fixture-control", command: ${JSON.stringify(command)} },
      [channel.port2],
    );
  })`);
}

async function coverState(page) {
  return page.evaluate(`(() => {
    const cards = [...document.querySelectorAll(".photo-card")].slice(0, ${PHOTO_COUNT});
    const images = cards.map((card) => card.querySelector(".photo-thumbnail img"));
    return {
      cardCount: cards.length,
      loading: cards.filter((card) => card.querySelector(".photo-skeleton, .img-loading")).length,
      errors: cards.filter((card) => card.querySelector(".photo-thumb-error")).length,
      loaded: cards.filter((card, index) =>
        !card.querySelector(".photo-thumb-error")
        && images[index]?.complete
        && images[index].naturalWidth > 0
      ).length,
      imagePaths: images.map((image) => {
        if (!image?.src) return null;
        const url = new URL(image.src);
        return url.pathname;
      }),
      cacheCalls: window.__coverProbe ?? null,
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    };
  })()`);
}

test("app-shell precache rejects stale HTML and recovers from an old poisoned cache key", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify precache integrity");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "disabled", stalePrecacheHtml: true });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  const install = `new Promise(async (resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Worker install timed out")), 10000);
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      const worker = registration.installing || registration.waiting || registration.active;
      if (!worker) throw new Error("Missing registered worker");
      const observe = () => {
        if (worker.state === "activated" || worker.state === "redundant") {
          clearTimeout(timeout);
          resolve(worker.state);
        }
      };
      worker.addEventListener("statechange", observe);
      observe();
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  })`;
  try {
    await navigate(page, `${fixture.origin}/precache-probe.html`);
    assert.equal(await page.evaluate(install), "redundant",
      "a new worker must reject old HTML served during a rolling deployment");
    assert.ok(fixture.stats.staleIndexHits > 0, "the install must actually request stale HTML");
    fixture.setStalePrecacheHtml(false);
    const html = await readFile(new URL("index.html", distRoot));
    const legacyRevision = createHash("md5").update(html).digest("hex");
    await page.evaluate(`(async () => {
      const cache = await caches.open("workbox-precache-v2-" + location.origin + "/");
      await cache.put("/index.html?__WB_REVISION__=${legacyRevision}",
        new Response("<!doctype html><title>Old poisoned shell</title>"));
    })()`);
    assert.equal(await page.evaluate(install), "activated",
      "a clean server response must recover without reusing the old cache key");
    const cachedHtml = await page.evaluate(`(async () => {
      const cache = await caches.open("workbox-precache-v2-" + location.origin + "/");
      const keys = await cache.keys();
      const key = keys.find(key => new URL(key.url).pathname === "/index.html");
      return key ? (await cache.match(key)).text() : null;
    })()`);
    assert.equal(cachedHtml, html.toString(), "the active shell must match this build exactly");
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

async function submitMobileLogin(page) {
  await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
  await page.evaluate(`(() => {
    for (const id of ["login-username", "login-password"]) {
      const input = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "mobile-login");
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    document.querySelector("#login-panel form").requestSubmit();
  })()`);
}

async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("mobile login uses the visibly autofilled fields even without input or change events", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    for (const path of ["/", "/online.html"]) {
      await navigate(page, fixture.origin + path);
      await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
      await page.evaluate(`(() => {
        window.originalLoginDocument = true;
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        const username = document.querySelector("#login-username");
        const password = document.querySelector("#login-password");
        const submit = document.querySelector("#login-panel .auth-submit");
        if (location.pathname !== "/") {
          set.call(username, "outdated");
          username.dispatchEvent(new InputEvent("input", { bubbles: true }));
        } else {
          submit.click();
        }
        set.call(username, "  mobile-login  ");
        set.call(password, "mobile-login");
        document.querySelector(".auth-password-toggle")?.click();
        submit.click();
      })()`);
      await waitFor(() => page.evaluate('!!document.querySelector(".auth-error,.error-boundary-card,.photo-card")'));
      assert.equal(await page.evaluate('document.querySelector(".auth-error,.error-boundary-card")?.innerText ?? ""'), "");
      await waitForCards(page);
      assert.equal(await page.evaluate("window.originalLoginDocument"), true);
      await page.evaluate('document.querySelector("#user-menu-trigger").click()');
      await waitFor(() => page.evaluate('!!document.querySelector(".user-menu-item--danger")'));
      await page.evaluate('document.querySelector(".user-menu-item--danger").click()');
      await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
    }
    assert.equal(fixture.stats.logins, 2);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a rejected phone sign-in preserves the filled fields and a corrected password can be submitted", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
    await page.evaluate(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(document.querySelector("#login-username"), "mobile-login");
      set.call(document.querySelector("#login-password"), " mobile-login ");
      document.querySelector("#login-panel form").requestSubmit();
    })()`);
    await waitFor(() => page.evaluate('!!document.querySelector(".auth-error")'));
    assert.equal(await page.evaluate(`document.querySelector("#login-username").value === "mobile-login"
      && document.querySelector("#login-password").value === " mobile-login "`), true);
    await page.evaluate(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(document.querySelector("#login-password"), "mobile-login");
      document.querySelector("#login-panel form").requestSubmit();
    })()`);
    await waitForCards(page);
    assert.equal(fixture.stats.logins, 2);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("refused input focus or a failed sign-in UI still leaves a working phone login and registration", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  try {
    for (const fault of ["focus", "svg", "render"]) {
      const page = await openPage(browser, `
        const fault = ${JSON.stringify(fault)};
        if (fault === "focus") {
          HTMLInputElement.prototype.focus = () => { throw new DOMException("Focus denied", "NotAllowedError"); };
        } else if (fault === "svg") {
          const create = Document.prototype.createElementNS;
          Document.prototype.createElementNS = function(namespace, tag, ...args) {
            if (tag === "svg") throw new DOMException("Not supported", "NotSupportedError");
            return create.call(this, namespace, tag, ...args);
          };
        } else {
          const set = Element.prototype.setAttribute;
          Element.prototype.setAttribute = function(key, value) {
            if (key === "class" && value === "auth-brand") throw new Error("Brand unavailable");
            return set.call(this, key, value);
          };
        }
      `);
      try {
        await setViewport(page, 390, 844, true);
        await navigate(page, fixture.origin);
        await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form,.error-boundary-card")'));
        await sleep(350);
        assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "", fault);
        assert.equal(await page.evaluate('!!document.querySelector(".auth-basic")'), fault === "render");
        await page.evaluate('document.querySelector("#register-tab").click()');
        await waitFor(() => page.evaluate('!!document.querySelector("#register-panel input[type=email]")'));
        await page.evaluate('document.querySelector("#login-tab").click()');
        await submitMobileLogin(page);
        await waitFor(() => page.evaluate('!!document.querySelector(".error-boundary-card,.photo-card")'));
        assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "", fault);
        await waitForCards(page);
        await page.evaluate('document.querySelector("#user-menu-trigger").click()');
        await waitFor(() => page.evaluate('!!document.querySelector(".user-menu-item--danger")'));
        await page.evaluate('document.querySelector(".user-menu-item--danger").click()');
        await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
      } finally {
        page.close();
      }
    }
    assert.equal(fixture.stats.logins, 3);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    await browser.dispose();
    await fixture.close();
  }
});

for (const fault of ["install module", "display mode", "preferences", "preload API", "login stylesheet", "workspace stylesheet", "all chunks after startup"]) {
  test(`the original home page opens the photo workspace even with broken ${fault}`, async () => {
    const executable = await findBrowser();
    assert.ok(executable);
    await buildFixtureClient();
    const fixture = await createFixtureServer({ fenceMode: "real" });
    const browser = await launchBrowser(executable);
    const page = await openPage(browser, `
      const fault = ${JSON.stringify(fault)};
      if (fault === "preload API") delete Promise.allSettled;
      if (fault.includes("stylesheet") || fault === "all chunks after startup") delete Navigator.prototype.serviceWorker;
      if (fault === "display mode") {
        window.matchMedia = () => { throw new DOMException("Display mode restricted", "SecurityError"); };
      }
      if (fault === "preferences") {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function(key) {
          if (key.startsWith("cf_")) throw new Error("Storage not supported");
          return read.call(this, key);
        };
      }
    `);
    try {
      await setViewport(page, 390, 844, true);
      if (fault === "install module") {
        await page.send("Network.setBlockedURLs", { urls: ["*/assets/usePwaInstall-*.js", "*/assets/installPrompt-*.js"] });
      }
      if (fault === "workspace stylesheet") {
        await page.send("Network.setBlockedURLs", { urls: ["*/assets/AuthenticatedApp-*.css*"] });
      }
      if (fault === "login stylesheet") {
        await page.send("Network.setBlockedURLs", { urls: ["*/assets/index-*.css*"] });
      }
      await page.send("Page.navigate", { url: fixture.origin + "/" });
      if (fault === "all chunks after startup") {
        await waitFor(() => page.evaluate('!!document.querySelector("#login-username")'));
        await page.send("Network.setBlockedURLs", { urls: ["*/assets/*"] });
      }
      if (fault === "login stylesheet") {
        await waitFor(() => page.evaluate(`getComputedStyle(document.querySelector(".auth-shell")).display === "grid"`));
        assert.deepEqual(fixture.stats.repairs, ["/recovery/login.css"]);
      }
      await submitMobileLogin(page);
      await waitFor(() => page.evaluate('!!document.querySelector(".error-boundary-card,.photo-card")'));
      assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
      await waitForCards(page);
      assert.equal(await page.evaluate("location.href"), fixture.origin + "/");
      assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".photo-grid")).display'), "grid");
      assert.equal(fixture.stats.logins, 1);
      assert.equal(fixture.stats.recoveryNavigations, 0);
      assert.equal(fixture.stats.apiPhotos, 1);
    } finally {
      page.close();
      await browser.dispose();
      await fixture.close();
    }
  });
}

test("mobile login survives a bad workspace stylesheet without reloading or resubmitting credentials", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify mobile login");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real", failWorkspaceOnce: true });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    Object.defineProperty(navigator, "standalone", { value: true });
    if (location.search.includes("__cf_reload")) sessionStorage.setItem("recovered", "yes");
  `);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    await waitFor(() => page.evaluate("!!window.__CF_SW_REGISTRATION__"));
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate(`!!document.querySelector(".photo-thumbnail .img-loaded, .error-boundary-card")
      || sessionStorage.getItem("recovered") === "yes"`));
    const result = await page.evaluate(`({
      gallery: !!document.querySelector(".photo-thumbnail .img-loaded"),
      styled: getComputedStyle(document.querySelector(".photo-grid") || document.body).display === "grid",
      prompt: document.body.innerText.includes("刷新新版"),
      queryRemoved: !location.search.includes("__cf_reload"),
      recovered: sessionStorage.getItem("recovered"),
    })`);
    assert.equal(fixture.stats.workspaceFailures, 1);
    assert.equal(fixture.stats.logins, 1);
    assert.deepEqual(result, { gallery: true, styled: true, prompt: false, queryRemoved: true, recovered: null });
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("mobile login never reloads for a background cache failure even with per-document storage", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ failCacheSupport: true });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    delete Navigator.prototype.serviceWorker;
    if (location.origin === ${JSON.stringify(fixture.origin)}) sessionStorage.removeItem("cf_deployment_recovery_v1");
  `);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitFor(() => fixture.stats.supportFailures > 0);
    await waitFor(() => page.evaluate('!!document.querySelector("#login-username")'));
    await sleep(500);
    assert.equal(fixture.stats.recoveryNavigations, 0, "optional startup code must never navigate away from login");
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(fixture.stats.recoveryNavigations, 0);
    assert.equal(await page.evaluate('document.body.innerText.includes("刷新新版")'), false);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a delayed but healthy login entry never suggests a different page or downloads a second app", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const gate = Promise.withResolvers();
  const fixture = await createFixtureServer({ entryGate: gate.promise });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await page.send("Page.navigate", { url: fixture.origin + "/" });
    await waitFor(() => page.evaluate('!!document.querySelector("#boot-help")'));
    await sleep(4_500);
    assert.equal(await page.evaluate('document.body.innerText.includes("兼容版")'), false);
    assert.equal(await page.evaluate('!!document.querySelector("#boot-help a")'), false);
    gate.resolve();
    await waitFor(() => page.evaluate('!!document.querySelector("#login-username")'));
    assert.equal(fixture.stats.documents, 1);
    assert.deepEqual(fixture.stats.repairs, []);
  } finally {
    gate.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a stalled login script cannot replace the form or replay login when it eventually arrives", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const gate = Promise.withResolvers();
  const fixture = await createFixtureServer({ fenceMode: "real", entryGate: gate.promise });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await page.send("Page.navigate", { url: fixture.origin + "/" });
    await waitFor(() => page.evaluate('!!document.querySelector("#login-username")'));
    assert.deepEqual(fixture.stats.repairs, ["/recovery/start.js"]);
    await page.evaluate('window.originalField = document.querySelector("#login-username"); window.originalField.value = "kept"');
    gate.resolve();
    await waitFor(() => page.evaluate('document.readyState === "complete"'));
    assert.equal(await page.evaluate('window.originalField.isConnected && document.querySelector("#login-username").value === "kept"'), true);
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(fixture.stats.documents, 1);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(fixture.stats.apiPhotos, 1);
  } finally {
    gate.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("an offline startup stops and retry starts the same document once connectivity returns", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 320, 640, true);
    await page.send("Network.setBlockedURLs", { urls: ["*/assets/*", "*/recovery/*"] });
    await page.send("Page.navigate", { url: fixture.origin + "/" });
    await waitFor(() => page.evaluate('!!document.querySelector("#boot-help button:not([hidden])")'));
    assert.equal(await page.evaluate('document.querySelector("#boot-help button").innerText'), "重试");
    assert.equal(await page.evaluate('document.body.innerText.includes("兼容版")'), false);
    await page.send("Network.setBlockedURLs", { urls: ["*/assets/*"] });
    await page.evaluate('document.querySelector("#boot-help button").click()');
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(fixture.stats.documents, 1);
    assert.equal(fixture.stats.logins, 1);
    assert.deepEqual(fixture.stats.repairs, ["/recovery/start.js"]);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("registration retries the failed module in place without clearing the login fields", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    const blocked = "*/assets/RegisterForm-*.js*";
    await setViewport(page, 390, 844, true);
    await page.send("Network.setBlockedURLs", { urls: [blocked, "*/recovery/panel/RegisterForm-*.js*"] });
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector("#register-tab")'));
    await page.evaluate(`document.querySelector("#login-username").value = "kept";
      document.querySelector("#register-tab").click()`);
    await waitFor(() => page.evaluate('!!document.querySelector("#register-panel .error-boundary-retry")'));
    assert.equal(await page.evaluate('document.querySelector("#register-panel .error-boundary-retry").innerText'), "重试");
    await page.send("Network.setBlockedURLs", { urls: [blocked] });
    await page.evaluate('document.querySelector("#register-panel .error-boundary-retry").click()');
    await waitFor(() => page.evaluate('!!document.querySelector("#register-username")'));
    await page.evaluate('document.querySelector("#login-tab").click()');
    assert.equal(await page.evaluate('document.querySelector("#login-username").value'), "kept");
    assert.equal(fixture.stats.documents, 1);
    assert.equal(fixture.stats.logins, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

async function verifyTemporaryLoginRepair(asset) {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    delete Navigator.prototype.serviceWorker;
    for (const key of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, key, { get() { throw new DOMException("Storage blocked", "SecurityError"); } });
    }
  `);
  try {
    await setViewport(page, 390, 844, true);
    await page.send("Network.setBlockedURLs", { urls: [`*/assets/${asset}-*.js*`] });
    await page.send("Page.navigate", { url: fixture.origin + "/" });
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".error-boundary-card,.photo-card")'));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    await waitForCards(page);
    assert.ok(fixture.stats.repairs.some(file => file.includes(`/${asset}-`)), `unexercised repair for ${asset}`);
    assert.equal(await page.evaluate("location.href"), fixture.origin + "/");
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".photo-grid")).display'), "grid");
    await page.evaluate('document.querySelector("#workspace-tab-folder").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".folder-card-open")'));
    await page.evaluate('document.querySelector(".folder-card-open").click()');
    await waitFor(() => page.evaluate('!!document.querySelector("#workspace-tabpanel-folder .photo-card .img-loaded")'));
    assert.equal(fixture.stats.logins, 1);
    assert.equal(fixture.stats.documents, 1);
    assert.equal(fixture.stats.apiPhotos, 1);
    assert.equal(await page.evaluate('caches.has("cloudphoto-photo-lists-v1")'), false);
    assert.equal(await page.evaluate('document.body.innerText.includes("兼容版")'), false);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
}

for (const asset of ["AuthenticatedApp", "PhotoGallery", "usePhotoLocationAddress"]) {
  test(`a blocked ${asset} loads in place after temporary mobile login without replacing the session`,
    () => verifyTemporaryLoginRepair(asset));
}

test("a blocked first script starts a styled login and gallery without leaving the original address", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer();
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 320, 640, true);
    await page.send("Network.setBlockedURLs", { urls: ["*/assets/*"] });
    const original = fixture.origin + "/?from=mobile#photos";
    await page.send("Page.navigate", { url: original });
    await waitFor(() => page.evaluate('!!document.querySelector("#login-username,#boot-help a")'));
    assert.equal(await page.evaluate('!!document.querySelector("#login-username")'), true, "entry repair must not require a click");
    assert.equal(await page.evaluate('document.body.innerText.includes("兼容版")'), false);
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(await page.evaluate("location.href"), original);
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".photo-grid")).display'), "grid");
    assert.equal(fixture.stats.documents, 1);
    assert.equal(fixture.stats.repairs.filter(file => file.endsWith("/start.js")).length, 1);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(await page.evaluate("!!window.__CF_SW_REGISTRATION__"), false);
    assert.equal(await page.evaluate('document.documentElement.scrollWidth > innerWidth'), false);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("blocked phone storage allows a temporary login, folder access and logout without persisting photos", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    for (const key of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, key, { get() { throw new DOMException("Storage blocked", "SecurityError"); } });
    }
  `);
  try {
    await setViewport(page, 390, 844, true);
    for (const path of ["/", "/online.html"]) {
      await navigate(page, fixture.origin + path);
      if (path === "/") await ensureServiceWorkerControl(page, fixture.origin);
      else assert.equal(await page.evaluate(`document.querySelector('meta[name="cloudphoto-entry"]')?.content`),
        "online", "an installed worker must not return its cached shell for the compatibility page");
      await waitFor(() => page.evaluate('document.querySelector(".auth-panel-header")?.innerText.includes("仅在当前页面有效")'));
      await submitMobileLogin(page);
      await waitForCards(page);
      await page.evaluate('document.getElementById("workspace-tab-folder").click()');
      await waitFor(() => page.evaluate('!!document.querySelector(".folder-card-open")'));
      await page.evaluate('document.querySelector(".folder-card-open").click()');
      await waitFor(() => page.evaluate('!!document.querySelector("#workspace-tabpanel-folder .photo-card")'));
      assert.equal(await page.evaluate('caches.has("cloudphoto-photo-lists-v1")'), false);
      assert.equal(await page.evaluate(`caches.has("photo-media-v1").then(async present =>
        present ? (await (await caches.open("photo-media-v1")).keys()).length : 0)`), 0);
      assert.equal(await page.evaluate('!!document.querySelector(".error-boundary-card,.deployment-recovery-notice")'), false);
      await page.evaluate('document.querySelector("#user-menu-trigger").click()');
      await waitFor(() => page.evaluate('!!document.querySelector(".user-menu-item--danger")'));
      await page.evaluate('document.querySelector(".user-menu-item--danger").click()');
      await waitFor(() => page.evaluate('!!document.querySelector("#login-panel form")'));
    }
    assert.equal(fixture.stats.logins, 2);
    assert.equal(fixture.stats.authenticatedGroupReads, 2);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("an installed phone opens the live root without replacing another tab and can still open the offline shell", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const first = await openPage(browser, "");
  const next = await openPage(browser, "");
  const entry = 'document.querySelector("script[type=module]")?.getAttribute("src")';
  try {
    await setViewport(next, 390, 844, true);
    await navigate(first, fixture.origin);
    await ensureServiceWorkerControl(first, fixture.origin);
    await waitFor(() => first.evaluate('!!document.querySelector("#login-username")'));
    const installed = await first.evaluate(entry);
    await first.evaluate('document.querySelector("#login-username").value = "pending-input"');
    fixture.publishStuckUpdate();
    await first.evaluate('navigator.serviceWorker.getRegistration().then(reg => reg.update()).then(() => true)');
    await waitFor(() => first.evaluate('navigator.serviceWorker.getRegistration().then(reg => !!reg.waiting)'));

    await next.send("Page.navigate", { url: fixture.origin + "/" });
    await waitFor(() => next.evaluate('!!document.querySelector("#login-username")'));
    assert.equal(await next.evaluate(entry), "/assets/index-next2026.js", "root must not be pinned to an old worker");
    assert.equal(await next.evaluate("location.href"), fixture.origin + "/");
    assert.equal(await first.evaluate('document.querySelector("#login-username").value'), "pending-input");
    assert.equal(await first.evaluate(entry), installed);

    fixture.setShellUnavailable(true);
    await next.send("Page.navigate", { url: fixture.origin + "/?offline-probe=1" });
    await waitFor(() => next.evaluate('location.search === "?offline-probe=1" && !!document.querySelector("#login-username")'));
    assert.equal(await next.evaluate(entry), installed);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    first.close();
    next.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a temporary workspace script failure is repaired without a document reload or another login", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real", failWorkspaceScriptOnce: true });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".error-boundary-card,.photo-card")'));
    assert.equal(fixture.stats.workspaceFailures, 1);
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    await waitForCards(page);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(fixture.stats.recoveryNavigations, 0);
    assert.equal(await page.evaluate("location.pathname"), "/");
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("one explicit update can leave a stuck worker and the current login stops offering the same update", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    navigator.serviceWorker.addEventListener("message", event => {
      if (event.data === "fixture-still-waiting") window.waitingMessage = true;
    });
  `);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    await waitFor(() => page.evaluate("!!window.__CF_SW_REGISTRATION__"));
    fixture.publishStuckUpdate();
    await page.evaluate("window.__CF_SW_REGISTRATION__.update().then(() => true)");
    const updateButton = '[aria-label="立即更新应用"]';
    await waitFor(() => page.evaluate(`!!document.querySelector('${updateButton}')`));
    assert.equal(fixture.stats.recoveryNavigations, 0, "discovering an update must never reload a form");
    await page.evaluate(`document.querySelector('${updateButton}').click()`);
    await waitFor(() => page.evaluate("window.waitingMessage === true"));
    await waitFor(() => page.evaluate(`!!document.querySelector(".auth-error")
      || (document.querySelector('script[type=module]')?.src.endsWith("/index-next2026.js")
        && !!window.__CF_SW_REGISTRATION__ && !!document.querySelector(".auth-install-button"))`));
    assert.equal(await page.evaluate('document.querySelector(".auth-error")?.innerText ?? ""'), "");
    await waitFor(() => page.evaluate('document.body.innerText.includes("已更新到最新版本")'));
    assert.equal(fixture.stats.recoveryNavigations, 1);
    await waitFor(() => fixture.stats.updateChecks >= 2);
    assert.equal(await page.evaluate(`!!document.querySelector('${updateButton}')`), false);
    assert.equal(await page.evaluate('/__cf_(reload|update)/.test(location.search)'), false);
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(await page.evaluate('!!document.querySelector(".pwa-update-banner,.deployment-recovery-notice")'), false);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("signed-in updates stay in the menu, report progress and confirm a real version change once", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({
    fenceMode: "real",
    recentChanges: [{ id: "latest", date: "2026-12-22", title: "图库更新", desc: "浏览照片" }],
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    await submitMobileLogin(page);
    await waitForCards(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".whats-new-close")'));
    await page.evaluate('document.querySelector(".whats-new-close").click()');
    await waitFor(() => page.evaluate('!document.querySelector(".whats-new-popup")'));
    await waitFor(() => page.evaluate("!!window.__CF_SW_REGISTRATION__"));
    await tap(page, "#user-menu-trigger");
    await waitFor(() => page.evaluate('document.querySelector(".app-update-action")?.innerText.includes("检查更新")'));
    await tap(page, ".app-update-action");
    await waitFor(() => page.evaluate('document.body.innerText.includes("已是最新版本")'));
    assert.equal(fixture.stats.recoveryNavigations, 0);
    fixture.publishStuckUpdate();
    await page.evaluate("window.__CF_SW_REGISTRATION__.update().then(() => true)");
    await waitFor(() => page.evaluate('document.querySelector(".app-update-action")?.innerText.includes("立即更新")'));
    assert.equal(await page.evaluate('!!document.querySelector(".pwa-update-banner")'), false);
    await page.evaluate(`window.addEventListener("pagehide", () => {
      sessionStorage.setItem("busyAtNavigation", String(document.querySelector(".app-update-action")?.disabled));
    }, { once: true })`);
    await tap(page, ".app-update-action");
    await waitFor(() => page.evaluate('document.querySelector(".app-update-action:disabled")?.innerText.includes("正在更新")'));
    await waitFor(() => page.evaluate('document.querySelector("script[type=module]")?.src.endsWith("/index-next2026.js")'));
    await waitForCards(page);
    assert.equal(await page.evaluate('sessionStorage.getItem("busyAtNavigation")'), "true");
    await waitFor(() => page.evaluate('document.body.innerText.includes("已更新到最新版本")'));
    assert.equal(await page.evaluate('/__cf_(reload|update)/.test(location.search)'), false);
    await waitFor(() => fixture.stats.changeRequests >= 2);
    assert.equal(await page.evaluate('localStorage.getItem("cf_whats_new_seen")'), "latest");
    await tap(page, "#user-menu-trigger");
    await waitFor(() => page.evaluate('document.querySelector(".app-update-action")?.innerText.includes("检查更新")'));
    assert.equal(await page.evaluate('!!document.querySelector(".whats-new-popup,.pwa-update-banner")'), false);
    assert.equal(fixture.stats.recoveryNavigations, 1);
    assert.equal(fixture.stats.logins, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("the self-contained compatibility page can check the installed build without a worker", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin + "/online.html");
    await submitMobileLogin(page);
    await waitForCards(page);
    await page.evaluate('document.querySelector("#user-menu-trigger").click()');
    await page.evaluate('document.querySelector(".app-update-action").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".toast-container")?.innerText.includes("已是最新版本")'));
    assert.equal(await page.evaluate('!!window.__CF_SW_REGISTRATION__'), false);
    assert.equal(fixture.stats.recoveryNavigations, 0);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("mobile login replaces invalid cached workspace code instead of repeatedly offering a refresh", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required for app-code cache recovery");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    const workspace = (await readdir(new URL("assets/", distRoot))).find(name => /^AuthenticatedApp-.*\.js$/.test(name));
    assert.ok(workspace);
    const asset = JSON.stringify(`/assets/${workspace}`);
    await page.evaluate(`(async () => {
      const cache = await caches.open("app-code-v1");
      await cache.put(${asset}, new Response("<!doctype html><title>Wrong shell</title>",
        { headers: { "Content-Type": "text/html" } }));
    })()`);
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".photo-thumbnail .img-loaded, .error-boundary-card")'));
    await mkdir(evidenceRoot, { recursive: true });
    await page.screenshot(join(evidenceRoot, "mobile-login-cache.png"));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    await waitFor(() => page.evaluate(`caches.open("app-code-v1").then(c => c.match(${asset}))
      .then(r => r?.headers.get("content-type")?.includes("javascript"))`));
    await navigate(page, fixture.origin);
    await waitForCards(page);
    assert.equal(await page.evaluate('document.body.innerText.includes("刷新新版")'), false);
    assert.equal(fixture.stats.logins, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a missing optional install entry leaves the mobile login form and its current document intact", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required for signed-out recovery");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await page.send("Network.setBlockedURLs", { urls: ["*/assets/PwaInstallEntry-*.js"] });
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate(`document.body.innerText.includes("浏览器菜单安装")
      || !!document.querySelector(".error-boundary-card")`));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    assert.equal(fixture.stats.recoveryNavigations, 0);
    await submitMobileLogin(page);
    await waitForCards(page);
    assert.equal(fixture.stats.logins, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("mobile webviews without optional listeners or AbortSignal helpers can open the gallery", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required for reduced mobile API coverage");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real", photoCount: 30 });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query.includes("display-mode") ? { matches: true } : match(query);
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g" } });
    delete AbortSignal.prototype.throwIfAborted;
    delete window.IntersectionObserver;
  `);
  try {
    await setViewport(page, 360, 780, true);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector(".auth-install-button, .error-boundary-card")'));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".photo-thumbnail .img-loaded, .error-boundary-card")'));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-card")?.innerText ?? ""'), "");
    await waitForCards(page);
    assert.equal(await page.evaluate('document.querySelectorAll(".photo-card").length'), 24);
    await page.evaluate('document.querySelector(".timeline-more-wrap button").click()');
    await waitFor(() => page.evaluate('document.querySelectorAll(".photo-card").length === 30'));
    assert.equal(fixture.stats.recoveryNavigations, 0);
    assert.equal(fixture.stats.apiPhotos, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("ordinary mobile workspace errors offer an in-place retry, not a version update", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify the workspace error boundary");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "real" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(key, value) {
      if (key === "data-workspace-policy") throw new Error("Temporary render error");
      return set.call(this, key, value);
    };
    window.restoreRender = () => { Element.prototype.setAttribute = set; };
  `);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".error-boundary-retry")'));
    assert.equal(await page.evaluate('document.querySelector(".error-boundary-retry").textContent'), "重试");
    await page.evaluate('window.restoreRender(); document.querySelector(".error-boundary-retry").click()');
    await waitForCards(page);
    assert.equal(fixture.stats.recoveryNavigations, 0);
    assert.equal(fixture.stats.logins, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a slow catalog lets you browse the second batch before the final response, without collapsing the grid", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const second = Promise.withResolvers();
  const last = Promise.withResolvers();
  const fixture = await createFixtureServer({
    fenceMode: "real", catalog: { revision: 1 }, photoCount: 224,
    beforePhotoPage: cursor => cursor === 24 ? second.promise : cursor === 124 ? last.promise : undefined,
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  const count = () => page.evaluate('document.querySelectorAll("#workspace-tabpanel-timeline .photo-card").length');
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await submitMobileLogin(page);
    await waitFor(() => fixture.stats.apiPhotos === 2);
    await waitFor(() => page.evaluate('!!document.querySelector(".photo-card .img-loaded")'));
    assert.equal(await count(), 24, "the first page must render actual photo cards");
    assert.equal(await page.evaluate('!!document.querySelector(".batch-select-btn,.quick-date-chips,.weekly-summary-card,.photo-card-controls button:enabled")'), false);
    await page.evaluate(`window.firstCover = document.querySelector(".photo-card .img-loaded");
      document.querySelector(".photo-card-primary").click()`);
    await waitFor(() => page.evaluate('!!document.querySelector(".modal-content img")'));
    assert.equal(await page.evaluate('!!document.querySelector(".modal-rename-btn,.modal-action-btn--danger")'), false);
    second.resolve();
    await waitFor(() => fixture.stats.apiPhotos === 3);
    await waitFor(() => page.evaluate('document.querySelector(".photo-page-progress")?.innerText.includes("124")'));
    await waitFor(async () => await count() === 48);
    assert.equal(await page.evaluate('!!document.querySelector(".modal-content")'), true);
    await page.evaluate('document.querySelector(".modal-close").click()');
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    await waitFor(async () => await count() > 48);
    assert.ok(await count() < 124, "DOM and image loads must remain windowed");
    assert.equal(await page.evaluate('window.firstCover.isConnected'), true);
    assert.equal(await page.evaluate('caches.open("cloudphoto-photo-lists-v1").then(c => c.keys()).then(k => k.length)'), 0);
    await page.evaluate('document.querySelectorAll(".photo-card-primary")[24].click()');
    await waitFor(() => page.evaluate('document.querySelector(".modal-content")?.ariaLabel?.includes("photo-25.jpg")'));
    last.resolve();
    await waitFor(() => page.evaluate('!!document.querySelector(".batch-select-btn")'));
    assert.ok(await count() > 24);
    assert.equal(await page.evaluate('document.querySelector(".modal-content")?.ariaLabel?.includes("photo-25.jpg")'), true);
    assert.equal(await page.evaluate('window.firstCover.isConnected'), true);
    assert.equal(await page.evaluate('!!document.querySelector(".photo-page-progress")'), false);
    assert.deepEqual(fixture.stats.catalogPages.map(p => p.limit), [24, 100, 100]);
    assert.equal(fixture.stats.logins, 1);
    assert.equal(fixture.stats.media.some(r => r.path.includes("/original-")), false);
  } finally {
    second.resolve();
    last.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("folders show real photos while an unpaged library is still arriving, without enabling incomplete edits", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const tail = Promise.withResolvers();
  const fixture = await createFixtureServer({
    fenceMode: "real", photoCount: 125, legacyTail: tail.promise,
    firstPhotoMetadata: { folder: "Trips/Mountains" },
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    if (location.origin === ${JSON.stringify(fixture.origin)}) {
      localStorage.setItem("cloudphoto_token", ${JSON.stringify(jwt("legacy-folder", "admin"))});
      localStorage.setItem("cf_tab_legacy-folder", "folder");
    }
  `);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector(".folder-card-open")'));
    assert.equal(await page.evaluate('document.querySelector(".photo-page-progress").innerText.includes("24 张")'), true);
    assert.equal(await page.evaluate('!!document.querySelector(".folder-new-btn,.folder-card-delete-btn,.folder-card-rename-btn")'), false);
    assert.deepEqual(await page.evaluate('Array.from(document.querySelectorAll(".folder-card-open"), b => b.ariaLabel)'),
      ["打开文件夹 (未分类)，已加载 23 张照片", "打开文件夹 Trips，已加载 1 张照片"]);
    await page.evaluate('document.querySelectorAll(".folder-card-open")[1].click()');
    await waitFor(() => page.evaluate('document.querySelector(".folder-card-name")?.innerText === "Mountains"'));
    await page.evaluate('document.querySelector(".folder-breadcrumb-btn").click()');
    await waitFor(() => page.evaluate('document.querySelectorAll(".folder-card-open").length === 2'));
    await page.evaluate('document.querySelector(".folder-card-open").click()');
    await waitForCards(page);
    assert.equal(await page.evaluate('!!document.querySelector(".batch-select-btn,.folder-upload-card,.photo-card-controls button:enabled")'), false);
    await page.evaluate('document.querySelector(".photo-card-primary").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".modal-content")'));
    assert.equal(await page.evaluate('!!document.querySelector(".modal-rename-btn,.modal-action-btn--danger")'), false);
    tail.resolve();
    await waitFor(() => page.evaluate('!!document.querySelector(".folder-upload-card")'));
    assert.equal(await page.evaluate('!!document.querySelector(".modal-content .modal-rename-btn")'), true);
    assert.equal(await page.evaluate('document.querySelector(".photo-count").innerText.includes("125")'), true);
    assert.equal(await page.evaluate('document.querySelector(".modal-nav-counter").innerText.includes("124")'), true);
    assert.equal(fixture.stats.apiPhotos, 2, "one paged attempt and one streamed legacy response");
  } finally {
    tail.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("an older server ignoring limit can paint the first photos before its array ends", async () => {
  const executable = await findBrowser();
  assert.ok(executable);
  await buildFixtureClient();
  const tail = Promise.withResolvers();
  const fixture = await createFixtureServer({
    fenceMode: "real", photoCount: 125, legacyDirect: true, legacyTail: tail.promise,
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, "");
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await submitMobileLogin(page);
    await waitFor(() => page.evaluate('!!document.querySelector(".photo-card .img-loaded")'));
    assert.equal(await page.evaluate('document.querySelectorAll(".photo-card").length'), 24);
    assert.equal(await page.evaluate('!!document.querySelector(".batch-select-btn")'), false);
    tail.resolve();
    await waitFor(() => page.evaluate('document.querySelector(".photo-count")?.innerText.includes("125")'));
    assert.equal(fixture.stats.apiPhotos, 1);
  } finally {
    tail.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a warm catalog validates once without re-signing or replacing cached covers", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify catalog revalidation");
  await buildFixtureClient();
  const catalog = { revision: 7 };
  const metadata = { originalName: "summer.jpg" };
  const fixture = await createFixtureServer({
    fenceMode: "real", catalog, photoCount: 224, firstPhotoMetadata: metadata,
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    if (location.origin === ${JSON.stringify(fixture.origin)}) {
      localStorage.setItem("cloudphoto_token", ${JSON.stringify(jwt("catalog-owner"))});
    }
  `);
  const readCache = () => page.evaluate(`(async () => {
    const cache = await caches.open("cloudphoto-photo-lists-v1");
    const [key] = await cache.keys();
    if (!key) return null;
    const response = await cache.match(key);
    const rows = await response.json();
    return { count: rows.length, first: rows[0].originalName, at: response.headers.get("x-cloudphoto-cached-at") };
  })()`);
  try {
    await setViewport(page, 390, 740, true);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('document.querySelector(".photo-count")?.textContent.startsWith("224 张")'));
    await waitFor(async () => (await readCache())?.count === 224);
    const cached = await readCache();
    const cold = fixture.stats.catalogPages.splice(0);
    await waitForServiceWorker(page);
    fixture.setPhotoListDelay(250);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector(".photo-thumbnail .img-loaded")'));
    await waitFor(() => fixture.stats.catalogPages.length > 0);
    await waitFor(() => page.evaluate(`performance.getEntriesByType("resource")
      .some(r => new URL(r.name).pathname === "/api/photos" && r.responseStatus === 200)`));
    const warm = fixture.stats.catalogPages.splice(0);
    assert.deepEqual(cold.map(p => p.limit), [24, 100, 100], "only the initial paint needs a small batch");
    assert.equal(warm.length, 1);
    assert.ok(warm[0].unchanged && warm[0].bytes < 160, "warm repeat must not receive photo rows");
    assert.deepEqual(await readCache(), cached, "validation must not extend the cache lifetime");
    assert.equal(await page.evaluate(`(() => {
      const loads = performance.getEntriesByType("resource")
        .map(r => new URL(r.name)).filter(u => u.searchParams.has("cf_cover"));
      return loads.length - new Set(loads.map(u => u.pathname)).size;
    })()`), 0, "no second cover request for a new signature");
    assert.equal(await page.evaluate(`document.body.innerText.includes("加载照片失败")`), false);

    catalog.revision++;
    catalog.shortLivedVoice = true;
    metadata.originalName = "autumn.jpg";
    await navigate(page, fixture.origin);
    await waitFor(async () => (await readCache())?.first === "autumn.jpg");
    const changed = fixture.stats.catalogPages.splice(0);
    assert.deepEqual(changed.map(p => p.conditional), [true, false, false]);
    assert.equal(await page.evaluate('document.querySelector(".photo-name").textContent'), "autumn.jpg");
    await navigate(page, fixture.origin);
    await waitFor(() => fixture.stats.catalogPages.length === 3);
    assert.equal(fixture.stats.catalogPages[0].conditional, false,
      "a near-expiry voice URL on the last page must force fresh media URLs");
    console.log("catalog transfer", { cold: cold.reduce((sum, p) => sum + p.bytes, 0), warm: warm[0].bytes });
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("expanding a large folder mounts a bounded window while select all covers the entire folder", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required for the folder render window");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "disabled", photoCount: 224 });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("big-folder")) + `
    localStorage.setItem("cf_tab_big-folder", "folder");
  `);
  const count = () => page.evaluate('document.querySelectorAll("#workspace-tabpanel-folder .photo-card").length');
  try {
    // Six previews fit without a scrollbar here. Expanding on selection would change the column count.
    await setViewport(page, 1280, 1220, false);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector(".folder-card-open")'));
    await page.evaluate('document.querySelector(".folder-card-open").click()');
    await waitFor(async () => (await count()) === 6);
    const cardSizes = () => page.evaluate(`Array.from(document.querySelectorAll(".folder-section-grid .photo-card"))
      .slice(0, 6).map(c => [c.offsetWidth, c.offsetHeight])`);
    const initialSizes = await cardSizes();
    await page.evaluate('document.querySelector(".gallery-batch-toolbar--folder .batch-select-btn").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".batch-count")'));
    assert.deepEqual(await cardSizes(), initialSizes, "entering batch mode must not resize folder cards");
    await setViewport(page, 390, 740, true);
    await page.evaluate(`Array.from(document.querySelectorAll(".batch-select-btn")).find(b => b.textContent === "全选").click()`);
    await waitFor(() => page.evaluate('document.querySelector(".batch-count")?.textContent.includes("224 张")'));
    assert.equal(await count(), 6, "selecting all must not mount additional cards");
    await page.evaluate('document.querySelector(".folder-show-more-btn").click()');
    await waitFor(async () => (await count()) > 6);
    assert.equal(await count(), 24);
    await page.evaluate('document.querySelector(".folder-show-more-btn").scrollIntoView()');
    await waitFor(async () => (await count()) > 24);
    assert.equal(await count(), 48);
    assert.equal(await page.evaluate('document.querySelectorAll(".photo-card-primary[aria-pressed=true]").length'), 48);
    assert.ok(fixture.stats.media.length < 48);
    assert.equal(fixture.stats.apiPhotos, 1);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a restored folder root loads no hidden timeline, covers or share stats", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify workspace requests");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ fenceMode: "disabled" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("folder-owner")) + `
    localStorage.setItem("cf_tab_folder-owner", "folder");
  `);
  try {
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector("#workspace-tabpanel-folder:not([hidden]) .folder-card-open")'));
    const loaded = await page.evaluate(`({
      hiddenCards: document.querySelectorAll("[hidden] .photo-card").length,
      scripts: performance.getEntriesByType("resource").map(r => new URL(r.name).pathname)
        .filter(path => /\\/(PhotoGallery|LocationSearchPanel|geocode|FilterBar)-/.test(path)),
    })`);
    assert.deepEqual({ ...loaded, media: fixture.stats.media.length, shareLists: fixture.stats.shareLists },
      { hiddenCards: 0, scripts: [], media: 0, shareLists: 0 });
    await page.evaluate('document.getElementById("workspace-tab-timeline").click()');
    await waitForCards(page);
    assert.equal(fixture.stats.shareLists, 0);
    await page.evaluate('document.getElementById("workspace-tab-moments").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".moments-card .photo-card")'));
    await waitFor(() => fixture.stats.shareLists > 0);
    assert.equal(fixture.stats.shareLists, 1, "share metrics and sidebar must share one read");
    await page.evaluate('document.getElementById("workspace-tab-timeline").click()');
    await waitFor(() => page.evaluate('!!document.querySelector("#workspace-tabpanel-timeline:not([hidden]) .photo-card")'));
    assert.equal(fixture.stats.apiPhotos, 1, "navigating cached views must not reload the catalog");
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("viewing one photo only requests its own preview until download intent", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify viewer traffic");
  await buildFixtureClient();
  const metadata = Promise.withResolvers();
  const fixture = await createFixtureServer({ fenceMode: "disabled", metadataGate: metadata.promise });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("viewer-owner")));
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate(`document.querySelectorAll(".photo-thumbnail .img-loaded").length === ${PHOTO_COUNT}`));
    const start = fixture.stats.media.length;
    await page.evaluate('document.querySelectorAll(".photo-card-primary")[1].click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".modal-image--fadein")'));
    await sleep(400); // Covers the former 250ms automatic ticket warmup.
    const requests = fixture.stats.media.slice(start).map(({ path }) => path);
    assert.deepEqual({ requests, tickets: fixture.stats.downloadTickets },
      { requests: ["/media/viewer-owner/preview-2.png"], tickets: 0 });
    assert.equal(await page.evaluate(`(() => {
      const download = Array.from(document.querySelectorAll(".modal-action-btn"))
        .find(button => button.textContent.includes("下载"));
      download.focus();
      return document.activeElement === download;
    })()`), true);
    await waitFor(() => fixture.stats.downloadTickets > 0, 3000);
    await page.evaluate('document.querySelector(".modal-action-btn[aria-pressed]").click()');
    await waitFor(() => fixture.stats.metadataWrites === 1);
    await page.evaluate('document.querySelector(".modal-nav--next").click()');
    await waitFor(() => page.evaluate('document.querySelector(".modal-image--fadein")?.src.includes("preview-3.png")'));
    metadata.resolve();
    await waitFor(() => page.evaluate(`performance.getEntriesByType("resource")
      .some(r => new URL(r.name).pathname === "/api/photos/metadata" && r.responseStatus === 200)`));
    await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    const viewer = await page.evaluate(`({
      title: document.querySelector(".modal-filename-text")?.textContent,
      favorite: document.querySelector(".modal-action-btn[aria-pressed]")?.ariaPressed,
      error: document.querySelector('[role="alert"]')?.textContent,
      panel: document.querySelector('[role="tabpanel"]:not([hidden])')?.id,
      dialogs: [...document.querySelectorAll('[aria-modal="true"]')].map(d => d.className),
      messages: [...document.querySelectorAll('.toast-message')].map(e => e.textContent),
    })`);
    assert.equal(viewer.title, "photo-3.jpg",
      `a delayed favorite response must keep the current photo: ${JSON.stringify(viewer)}`);
    assert.equal(viewer.favorite, "false");
    assert.equal(await page.evaluate(`document.querySelectorAll(".favorite-btn[aria-pressed=true]").length`), 1);
    assert.equal(fixture.stats.downloadTickets, 1);
    assert.ok(!fixture.stats.media.some(({ path }) => path.includes("original-")));
  } finally {
    metadata.resolve();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("batch selection keeps cards, covers and visible action icons in place across galleries", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to measure batch selection");
  await buildFixtureClient();
  const firstPhotoMetadata = { contentType: "image/gif", isAnimated: true, favorite: true, subject: "旅行", createdBy: "tester" };
  const fixture = await createFixtureServer({ fenceMode: "real", firstPhotoMetadata });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, `
    if (location.origin === ${JSON.stringify(fixture.origin)}) {
      localStorage.setItem("cloudphoto_token", ${JSON.stringify(jwt("batch-layout"))});
    }
  `);
  const active = '[role="tabpanel"]:not([hidden])';
  const click = selector => page.evaluate(`document.querySelector('${active} ${selector}').click()`);
  const tapFooter = () => tap(page, `${active} .delete-btn`);
  const measure = () => page.evaluate(`(() => {
    const panel = document.querySelector('${active}');
    const bounds = el => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return [left, top + scrollY, width, height];
    };
    return [...panel.querySelectorAll(".photo-card")].slice(0, 6).map(card => {
      const controls = card.querySelector(".photo-card-controls");
      const actions = [...controls.querySelectorAll("button")].map(button => {
        const icon = button.querySelector("svg");
        return {
          name: button.classList[0], button: bounds(button), icon: icon && bounds(icon),
          visible: icon?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ?? false,
        };
      });
      return {
        layout: [card, card.querySelector(".photo-thumbnail"), card.querySelector(".photo-info"), controls].map(bounds),
        actions,
      };
    });
  })()`);
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    for (const tab of ["timeline", "folder", "moments"]) {
      await page.evaluate(`document.getElementById("workspace-tab-${tab}").click()`);
      if (tab === "folder") {
        await waitFor(() => page.evaluate('!!document.querySelector(".folder-card-open")'));
        await click(".folder-card-open");
      }
      await waitFor(async () => (await measure()).length >= 2);
      for (const width of [390, 320, 1024]) {
        await setViewport(page, width, 900, width < 600);
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: width < 600 });
        await page.evaluate("window.scrollTo(0, 0)");
        const before = await measure();
        const toolbar = ".gallery-batch-toolbar .batch-select-btn";
        await click(toolbar);
        await waitFor(() => page.evaluate(`!!document.querySelector('${active} .photo-card-primary[aria-pressed=false]')`));
        const entered = await measure();
        await click(".photo-card-primary");
        await waitFor(() => page.evaluate(`!!document.querySelector('${active} .photo-card-primary[aria-pressed=true]')`));
        const selected = await measure();
        if (width === 390) {
          await mkdir(evidenceRoot, { recursive: true });
          await page.screenshot(join(evidenceRoot, `batch-${tab}.png`));
        }
        const label = `${tab} ${width}px`;
        for (const card of before) {
          const actions = card.actions.filter(action => action.visible).map(action => action.name);
          assert.ok(actions.includes("favorite-btn") && actions.includes("delete-btn"), label);
          if (tab === "folder") assert.ok(actions.includes("move-btn"), label);
        }
        assert.deepEqual(entered, before, `${label}: entering selection must preserve each card`);
        assert.deepEqual(selected, before, `${label}: selecting a photo must not move the grid`);
        assert.equal(await page.evaluate(`(() => {
          const card = document.querySelector('${active} .photo-card');
          const r = card.getBoundingClientRect();
          const cover = card.querySelector(".photo-thumbnail").getBoundingClientRect();
          const badge = card.querySelector(".photo-select-badge--on")?.getBoundingClientRect();
          return document.elementFromPoint(r.left + r.width / 2, r.bottom - 18)?.closest(".photo-card-primary")
            === card.querySelector(".photo-card-primary")
            && !document.querySelector('${active} .photo-card-controls button:enabled')
            && badge?.top >= cover.top && badge.right <= cover.right && badge.left > cover.left + cover.width / 2
            && document.documentElement.scrollWidth <= innerWidth;
        })()`), true, `${label}: the footer selects, never runs a single-photo action`);
        if (width < 600) {
          await tapFooter();
          await waitFor(() => page.evaluate(`!document.querySelector('${active} .photo-card-primary[aria-pressed=true]')`));
          await page.evaluate('document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).forEach(a => a.finish())');
          assert.deepEqual(await measure(), before, `${label}: tapping the footer must not shift a photo`);
          assert.equal(await page.evaluate('!!document.querySelector(".confirm-dialog, .modal-overlay")'), false);
        }
        await click(toolbar);
        await waitFor(() => page.evaluate(`!!document.querySelector('${active} .photo-card .delete-btn:enabled')`));
        assert.deepEqual(await measure(), before, `${label}: leaving selection must preserve each card`);
      }
    }

    const anniversary = new Date();
    anniversary.setFullYear(anniversary.getFullYear() - 4);
    firstPhotoMetadata.createdAt = anniversary.toISOString();
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector("#workspace-tab-timeline")'));
    await page.evaluate('document.getElementById("workspace-tab-timeline").click()');
    await waitFor(() => page.evaluate('!!document.querySelector(".insight-strip .photo-card")'));
    const memories = await measure();
    await click(".gallery-batch-toolbar .batch-select-btn");
    await waitFor(() => page.evaluate('!!document.querySelector(".date-group .photo-card-primary[aria-pressed]")'));
    assert.deepEqual(await measure(), memories, "historical photos must not disappear and shift the timeline");
    await click(".insight-strip .photo-card-primary");
    await waitFor(() => page.evaluate('!!document.querySelector(".insight-strip .photo-card-primary[aria-pressed=true]")'));
    assert.equal(await page.evaluate('document.querySelectorAll(".date-group .photo-card-primary[aria-pressed=true]").length'), 1);
    assert.match(await page.evaluate('document.querySelector(".batch-count").textContent'), /已选 1 张/);
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("responsive galleries fill their container without clipping cards", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify responsive galleries");
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    firstPhotoMetadata: {
      originalName: "长文件名-20261222-very-long-unbroken-filename-from-a-mobile-camera.jpg",
      subject: "海边的日落和远处的山脊".repeat(6),
      createdBy: "very-long-display-name-without-spaces",
    },
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("layout-owner")));
  const observations = [];
  try {
    await navigate(page, fixture.origin);
    await waitForCards(page);
    for (const tab of ["timeline", "folder"]) {
      await page.evaluate(`document.getElementById("workspace-tab-${tab}").click()`);
      if (tab === "folder") {
        await waitFor(() => page.evaluate(
          '!!document.querySelector("#workspace-tabpanel-folder .folder-card-open, #workspace-tabpanel-folder .photo-card")',
        ));
        await page.evaluate(
          'document.querySelector("#workspace-tabpanel-folder .folder-card-open")?.click()',
        );
      }
      await waitFor(() => page.evaluate(
        `document.querySelector("#workspace-tabpanel-${tab} .photo-grid .photo-card") !== null`,
      ));
      for (const width of [280, 320, 390, 600, 768, 900, 1024, 1280, 1440]) {
        await setViewport(page, width, 1000, width <= 600);
        const geometry = await page.evaluate(`(() => {
          const grid = document.querySelector("#workspace-tabpanel-${tab} .photo-grid");
          window.scrollTo(0, 0);
          const style = getComputedStyle(grid);
          const bounds = grid.getBoundingClientRect();
          const cards = [...grid.querySelectorAll(".photo-card")];
          const rect = (element) => {
            const r = element.getBoundingClientRect();
            return { left: r.left, right: r.right, width: r.width, height: r.height };
          };
          return {
            columns: style.gridTemplateColumns.split(" ").map(Number.parseFloat),
            contentWidth: bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
            gap: parseFloat(style.columnGap),
            grid: rect(grid),
            cards: cards.map(rect),
            covers: cards.map(card => rect(card.querySelector(".photo-thumbnail"))),
            overflow: cards.some(card => card.scrollWidth > card.clientWidth + 1),
            rootOverflow: document.documentElement.scrollWidth > innerWidth + 1,
          };
        })()`);
        observations.push({ tab, width, columns: geometry.columns.length, cards: geometry.cards.length });
        assert.ok(geometry.cards.length > 0 && geometry.grid.width > 0, `${tab} must be visible`);
        const occupied = geometry.columns.reduce((sum, column) => sum + column, 0)
          + (geometry.columns.length - 1) * geometry.gap;
        assert.ok(Math.abs(occupied - geometry.contentWidth) <= 2,
          `${tab} at ${width}px must use the full grid width, not fixed-width tracks`);
        assert.equal(geometry.overflow, false, `${tab} at ${width}px must contain card metadata`);
        assert.equal(geometry.rootOverflow, false, `${tab} at ${width}px must not widen the page`);
        if (width >= 320 && width <= 600) assert.equal(geometry.columns.length, 2);
        if (width < 320) assert.equal(geometry.columns.length, 1);
        for (const [index, cover] of geometry.covers.entries()) {
          assert.ok(Math.abs(cover.width - cover.height) <= 1,
            `${tab} at ${width}px must keep a square cover before and after load`);
          assert.ok(Math.abs(cover.width - geometry.cards[index].width) <= 1,
            `${tab} at ${width}px must fill each card with its cover`);
        }
        if ([390, 768, 1440].includes(width)) {
          await page.screenshot(join(evidenceRoot, `gallery-${tab}-${width}.png`));
        }
      }
      await page.evaluate(`document.querySelector("#workspace-tabpanel-${tab} .photo-card-primary").click()`);
      await waitFor(() => page.evaluate('!!document.querySelector(".modal-rename-btn svg")'));
      for (const [width, height] of [[1280, 844], [768, 844], [600, 320], [390, 844], [320, 640]]) {
        await setViewport(page, width, height, width <= 600);
        await page.evaluate('document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).forEach(a => a.finish())');
        const errors = await page.evaluate(`(() => {
          const pane = document.querySelector(".modal-image-pane").getBoundingClientRect();
          const buttons = [...document.querySelectorAll(".modal-close, .modal-fullscreen-btn, .modal-nav")];
          const outside = buttons.filter(button => {
            const box = button.getBoundingClientRect();
            return box.left < pane.left || box.right > pane.right || box.top < pane.top || box.bottom > pane.bottom
              || buttons.some(other => {
                const r = other.getBoundingClientRect();
                return button !== other && box.left < r.right && r.left < box.right && box.top < r.bottom && r.top < box.bottom;
              });
          });
          const clipped = [...document.querySelectorAll(".modal-content, .modal-info, .modal-info-row, .modal-detail-grid")]
            .filter(el => el.scrollWidth > el.clientWidth + 1);
          return [...outside, ...clipped].map(el => el.className);
        })()`);
        if (width === 1280 || width === 390) {
          await page.screenshot(join(evidenceRoot, `viewer-${tab}-${width}.png`));
        }
        assert.deepEqual(errors, [], `${tab} ${width}px: avoid overlapping or clipping controls`);
      }
      assert.equal(await page.evaluate(`(() => {
        const icons = [...document.querySelectorAll(".modal-rename-btn svg, .modal-edit-btn svg")];
        return icons.length >= 3 && icons.every(icon =>
          icon.getAttribute("aria-hidden") === "true" && icon.getAttribute("stroke") === "currentColor");
      })()`), true, `${tab} edit actions must use the shared decorative SVG`);
      await page.evaluate('document.querySelector(".modal-rename-btn").click()');
      await waitFor(() => page.evaluate('!!document.querySelector(".modal-subject-input")'));
      assert.equal(await page.evaluate(`document.querySelector(".modal-info").scrollWidth
        <= document.querySelector(".modal-info").clientWidth + 1`), true, "rename must fit a 320px phone");
      await page.evaluate('document.querySelector("[aria-label=\\"取消重命名\\"]").click()');
      if (tab === "timeline") {
        assert.equal(await page.evaluate(`performance.getEntriesByType("resource")
          .some(r => /\\/(geocode|LocationSearchPanel)-/.test(r.name))`), false,
          "a preview without GPS should not load geocoding or search code");
      }
      await page.evaluate(`document.querySelector('[aria-label="添加位置"]').click()`);
      await waitFor(() => page.evaluate('!!document.querySelector(".location-search-input")'));
      assert.equal(await page.evaluate(`(() => {
        const input = document.querySelector(".location-search-input");
        return input.clientWidth > 0 && input.getBoundingClientRect().right
          <= input.closest(".location-search-panel").getBoundingClientRect().right;
      })()`), true, "lazy location search must remain usable on a phone");
      await page.evaluate(`document.querySelector('[aria-label="关闭位置搜索"]').click()`);
      await page.evaluate('document.querySelector(".modal-close").click()');
    }
    await page.evaluate('document.getElementById("workspace-tab-timeline").click()');
    await setViewport(page, 768, 900, false);
    const densityColumns = [];
    for (const label of ["小缩略图", "中缩略图", "大缩略图"]) {
      await page.evaluate('document.querySelector(".workspace-fab-pill").click()');
      await waitFor(() => page.evaluate('!!document.querySelector(".workspace-sidebar--open")'));
      await waitFor(() => page.evaluate(`!!document.querySelector('[aria-label="${label}"]')`));
      await page.evaluate(`document.querySelector('[aria-label="${label}"]').click()`);
      await page.evaluate('document.querySelector(".workspace-sidebar-close").click()');
      densityColumns.push(await page.evaluate(
        'getComputedStyle(document.querySelector("#workspace-tabpanel-timeline .photo-grid")).gridTemplateColumns.split(" ").length',
      ));
    }
    assert.ok(densityColumns[0] > densityColumns[1] && densityColumns[1] > densityColumns[2],
      `tablet size controls must change density, got ${densityColumns}`);
    await page.evaluate('document.getElementById("workspace-tab-folder").click()');
    await setViewport(page, 1024, 900, false);
    await page.evaluate(`(() => {
      let activated = 0;
      const activate = (rules) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule && rule.conditionText.includes("display-mode: standalone")) {
            rule.media.mediaText = "all";
            activated += 1;
          } else if (rule.cssRules) activate(rule.cssRules);
        }
      };
      for (const sheet of document.styleSheets) activate(sheet.cssRules);
      if (!activated) throw new Error("No standalone stylesheet rules found");
    })()`);
    const standaloneColumns = await page.evaluate(
      'getComputedStyle(document.querySelector("#workspace-tabpanel-folder .photo-grid")).gridTemplateColumns.split(" ").length',
    );
    assert.ok(standaloneColumns >= 3, "tablet PWA must not force a two-column phone layout");
    console.log(JSON.stringify({ responsiveGallery: observations, densityColumns, standaloneColumns }));
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("empty personal workspace exposes its first upload in the folder panel", async () => {
  const executable = await findBrowser();
  assert.ok(executable, "Chromium is required to verify first upload");
  await buildFixtureClient();
  const fixture = await createFixtureServer({ photoCount: 0, fenceMode: "disabled" });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("new-layout-owner")));
  try {
    await navigate(page, fixture.origin);
    await waitFor(() => page.evaluate('!!document.querySelector(".empty-gallery-btn")'));
    assert.equal(await page.evaluate(`performance.getEntriesByType("resource")
      .some(r => /\\/(PhotoGallery|LocationSearchPanel|FilterBar)-/.test(r.name))`), false,
      "an empty workspace must not download the gallery or its editing tools");
    await page.evaluate('document.querySelector(".empty-gallery-btn").click()');
    await waitFor(() => page.evaluate(
      '!!document.querySelector("#workspace-tabpanel-folder input[type=file]")',
    ), 8_000);
    assert.equal(await page.evaluate(
      'document.querySelector("#workspace-tabpanel-folder").hidden',
    ), false);
    assert.equal(await page.evaluate(`(() => {
      const button = document.querySelector("#workspace-tabpanel-folder .folder-upload-card");
      const input = document.querySelector("#workspace-tabpanel-folder input[type=file]");
      let clicks = 0;
      input.addEventListener("click", event => { clicks++; event.preventDefault(); });
      button.focus();
      button.click();
      return button instanceof HTMLButtonElement && document.activeElement === button && clicks === 1;
    })()`), true, "the upload tile must be a keyboard-operable button with one file picker");
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("pending worker readiness cannot block authorized cover network delivery", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    coverRepairMode: "failure",
  });
  const browser = await launchBrowser(executable);
  const ownerAToken = jwt("owner-a");
  const ownerBToken = jwt("owner-b");
  const page = await openPage(browser, bootstrapSource(ownerAToken));
  const observations = [];
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await ensureServiceWorkerControl(page, fixture.origin);

    const mediaBeforeControl = fixture.stats.media.length;
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await sleep(COVER_DEADLINE_MS);
    const mobile = await coverState(page);
    mobile.mediaRequests = fixture.stats.media.length - mediaBeforeControl;
    observations.push({ viewport: "390x844", ...mobile });
    await page.screenshot(join(evidenceRoot, "photo-covers-mobile.png"));
    console.log(JSON.stringify({
      redPath: "pending-worker-readiness",
      mediaRequests: mobile.mediaRequests,
      state: mobile,
    }, null, 2));
    assert.equal(mobile.loading, 0, "pending worker readiness must not retain mobile skeletons");
    assert.equal(mobile.loaded, PHOTO_COUNT, "pending worker readiness must still reach mobile media");

    await setViewport(page, 1280, 900, false);
    const mediaBeforeDesktop = fixture.stats.media.length;
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await sleep(COVER_DEADLINE_MS);
    const desktop = await coverState(page);
    desktop.mediaRequests = fixture.stats.media.length - mediaBeforeDesktop;
    observations.push({ viewport: "1280x900", ...desktop });
    await page.screenshot(join(evidenceRoot, "photo-covers-desktop.png"));

    fixture.setMediaMode("failure");
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await sleep(COVER_DEADLINE_MS);
    const failed = await coverState(page);
    observations.push({ phase: "network-failure", ...failed });
    await page.screenshot(join(evidenceRoot, "photo-covers-network-failure.png"));

    fixture.setMediaMode("success");
    if (failed.errors > 0) {
      await page.evaluate(`document.querySelector(".photo-thumb-error")?.closest(".photo-card-primary")?.click()`);
      try {
        await waitFor(async () => (await coverState(page)).loaded > 0, 10_000);
      } catch (error) {
        console.error(JSON.stringify({
          retryState: await coverState(page),
          recentMediaRequests: fixture.stats.media.slice(-20),
        }, null, 2));
        throw error;
      }
    }
    const retried = await coverState(page);
    observations.push({ phase: "retry", ...retried });

    fixture.setMediaMode("stall");
    await navigate(page, fixture.origin);
    await waitForCards(page);
    try {
      await waitFor(async () => {
        const state = await coverState(page);
        return state.errors === PHOTO_COUNT && state.loading === 0;
      }, 20_000);
    } catch (error) {
      console.error(JSON.stringify({
        redPath: "stalled-response-body",
        state: await coverState(page),
        recentMediaRequests: fixture.stats.media.slice(-40),
      }, null, 2));
      throw error;
    }
    const stalled = await coverState(page);
    observations.push({ phase: "stalled-response-body", ...stalled });

    fixture.releaseStalledMedia();
    fixture.setMediaMode("success");
    await page.evaluate(`(() => {
      const oldValue = localStorage.getItem("cloudphoto_token");
      localStorage.removeItem("cloudphoto_token");
      window.dispatchEvent(new StorageEvent("storage", {
        key: "cloudphoto_token",
        oldValue,
        newValue: null,
      }));
    })()`);
    await waitFor(() => page.evaluate(`document.querySelector(".auth-page") !== null`), 10_000);
    assert.equal(await page.evaluate(`(() => {
      const form = document.querySelector("#login-panel .auth-submit");
      return getComputedStyle(document.querySelector(".auth-shell")).display === "grid"
        && form.getBoundingClientRect().height >= 44
        && document.documentElement.scrollWidth <= window.innerWidth;
    })()`), true, "logout must keep the original login styles after workspace CSS loads");
    await page.evaluate(
      `sessionStorage.setItem("__cover_test_token", ${JSON.stringify(ownerBToken)})`,
    );
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await sleep(COVER_DEADLINE_MS);
    const switched = await coverState(page);
    observations.push({ phase: "logout-login-scope-switch", ...switched });
    const beforeLateFence = await fenceControl(page);
    const afterLateFence = await fenceControl(page, "release");
    await sleep(250);
    const settledLateFence = await fenceControl(page);
    observations.push({
      phase: "late-fence-settlement",
      before: beforeLateFence,
      released: afterLateFence,
      settled: settledLateFence,
    });

    console.log(JSON.stringify({
      apiPhotoRequests: fixture.stats.apiPhotos,
      mediaRequests: fixture.stats.media,
      observations,
    }, null, 2));

    for (const observation of observations.filter((item) => item.viewport)) {
      assert.equal(observation.cardCount, PHOTO_COUNT);
      assert.equal(observation.loading, 0, `${observation.viewport} covers exceeded the wall-clock loading bound`);
      assert.equal(observation.errors, 0, `${observation.viewport} successful network covers must not fail`);
      assert.equal(observation.loaded, PHOTO_COUNT, `${observation.viewport} network covers must render`);
      assert.ok(observation.mediaRequests >= PHOTO_COUNT, `${observation.viewport} must reach the media network`);
    }
    assert.equal(failed.loading, 0, "failed media requests must leave the loading state");
    assert.equal(failed.errors, PHOTO_COUNT, "failed media requests must expose a terminal retry state");
    assert.ok(retried.loaded > 0, "retrying a terminal cover error must issue a fresh successful request");
    assert.equal(stalled.loading, 0, "stalled media response bodies must leave loading within the request deadline");
    assert.equal(stalled.errors, PHOTO_COUNT, "stalled media response bodies must expose the retry state");
    assert.equal(switched.loading, 0, "logout/login scope changes must not revive the old loading state");
    assert.equal(switched.errors, 0, "the replacement scope must render its successful covers");
    assert.equal(switched.cardCount, PHOTO_COUNT, "the replacement scope must publish its photo cards");
    assert.ok(
      switched.imagePaths.every((source) => source?.includes("/media/owner-b/")),
      "the replacement scope must never reuse owner-a cover URLs",
    );
    assert.equal(
      settledLateFence.writes,
      beforeLateFence.writes,
      "late fence settlement must not authorize writes for expired requests",
    );
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a legacy photo without derivatives self-repairs without downloading the original", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    initialMediaMode: "success",
    includeDerivatives: false,
    coverRepairDelayMs: 120,
  });
  const browser = await launchBrowser(executable);
  const ownerToken = jwt("owner-a");
  const page = await openPage(browser, bootstrapSource(null));
  try {
    await setViewport(page, 1280, 900, false);
    await navigate(page, fixture.origin);
    await ensureServiceWorkerControl(page, fixture.origin);
    await page.evaluate(
      `sessionStorage.setItem("__cover_test_token", ${JSON.stringify(ownerToken)})`,
    );
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await waitFor(async () => {
      const state = await coverState(page);
      return state.loaded === PHOTO_COUNT
        && state.loading === 0
        && state.errors === 0
        && state.imagePaths.every((source) => source?.includes("/repaired-thumb-"));
    }, 15_000);
    const after = await coverState(page);
    await page.screenshot(join(evidenceRoot, "photo-covers-missing-derivatives-repaired.png"));

    assert.equal(after.loaded, PHOTO_COUNT);
    assert.equal(after.errors, 0);
    assert.ok(
      after.imagePaths.every((source) => source?.includes("/repaired-thumb-")),
      `missing derivatives must render the repaired thumbnail: ${JSON.stringify(after.imagePaths)}`,
    );
    assert.equal(
      fixture.stats.coverRepairs.length,
      PHOTO_COUNT,
      `each missing derivative must issue exactly one bounded repair request: ${JSON.stringify(fixture.stats.coverRepairs)}`,
    );
    assert.ok(
      fixture.stats.coverRepairs.every(({ blobName, userId }) =>
        blobName.startsWith("personal/owner-a/")
        && userId === "owner-a"),
      "cover repair requests must stay inside the authenticated photo scope",
    );
    assert.ok(
      fixture.stats.maxActiveCoverRepairs <= 2,
      "automatic cover repair must keep a bounded global concurrency",
    );
    assert.ok(
      fixture.stats.media.every(({ path }) =>
        path.includes("/repaired-thumb-")
        && !path.includes("/original-")),
      "automatic repair must never download original media into the passive grid",
    );
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a client-decodable HEIC original persists a WebP cover only after explicit intent", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    initialMediaMode: "success",
    includeDerivatives: false,
    photoContentType: "image/heic",
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("owner-a")));
  try {
    await setViewport(page, 1280, 900, false);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await ensureServiceWorkerControl(page, fixture.origin);
    assert.equal(
      await waitFor(() => page.evaluate(
        `document.querySelectorAll(".photo-thumb-client-repair").length`,
      )),
      PHOTO_COUNT,
      "client-only formats must show an honest generation action instead of an error loop",
    );
    assert.equal(fixture.stats.coverRepairs.length, 0);
    assert.equal(fixture.stats.media.length, 0, "passive HEIC cards must not download originals");

    await page.evaluate(`(() => {
      for (const action of document.querySelectorAll(".photo-card-primary")) {
        action.click();
      }
    })()`);
    await waitFor(async () => {
      const state = await coverState(page);
      return state.loaded === PHOTO_COUNT
        && state.errors === 0
        && state.imagePaths.every((source) => source?.includes("/client-thumb-"));
    }, 20_000);
    await page.screenshot(join(evidenceRoot, "photo-covers-heic-client-repaired.png"));

    const originalRequests = fixture.stats.media.filter(({ path }) =>
      path.includes("/original-"));
    assert.equal(originalRequests.length, PHOTO_COUNT);
    assert.ok(
      originalRequests.every(({ search }) =>
        search.includes("cf_cover_retry=1")
        && !search.includes("cf_cover=1")),
      "HEIC originals must remain explicit-retry traffic outside the derivative cache policy",
    );
    assert.equal(fixture.stats.persistedThumbnails.length, PHOTO_COUNT);
    assert.ok(
      fixture.stats.persistedThumbnails.every(({ blobName, userId }) =>
        blobName.startsWith("personal/owner-a/")
        && userId === "owner-a"),
      "client-generated covers must persist only inside the authenticated scope",
    );
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("initial catalog and lazy gallery waits render cover skeleton grids", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    initialPhotoListDelayMs: 1_200,
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("owner-a")));
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    const skeletonCount = await waitFor(() => page.evaluate(
      `document.querySelectorAll(".photo-grid-skeleton-card").length`,
    ), 10_000);
    await page.screenshot(join(evidenceRoot, "photo-catalog-skeleton-mobile.png"));
    assert.equal(skeletonCount, PHOTO_COUNT);

    await waitForCards(page);
    await waitFor(async () => (await coverState(page)).loaded === PHOTO_COUNT);
    assert.equal(
      await page.evaluate(`document.querySelectorAll(".photo-grid-skeleton-card").length`),
      0,
      "catalog skeleton cards must leave the accessibility and visual tree after content arrives",
    );
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("a slow successful cover keeps a full worker-compatible source budget", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    initialMediaMode: "success",
    coverRepairMode: "failure",
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("owner-a")));
  try {
    await setViewport(page, 1280, 1400, false);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await ensureServiceWorkerControl(page, fixture.origin);
    await waitFor(async () => (await coverState(page)).loaded === PHOTO_COUNT);

    fixture.setMediaMode("slow-success");
    const mediaBeforeSlowSuccess = fixture.stats.media.length;
    await navigate(page, fixture.origin);
    await waitForCards(page);
    assert.equal(
      await waitFor(() => page.evaluate(
        `document.querySelectorAll(".photo-card .photo-skeleton").length`,
      ), 3_000),
      PHOTO_COUNT,
      "slow cover requests must render a visible skeleton for every pending card",
    );
    await page.screenshot(join(evidenceRoot, "photo-covers-slow-success-loading.png"));
    await waitFor(async () => {
      const state = await coverState(page);
      return state.loaded === PHOTO_COUNT && state.loading === 0 && state.errors === 0;
    }, 12_000);
    const slowSuccess = await coverState(page);
    const requests = fixture.stats.media.slice(mediaBeforeSlowSuccess);
    await page.screenshot(join(evidenceRoot, "photo-covers-slow-success.png"));
    if (!requests.every(({ path }) => path.includes("/thumb-"))) {
      console.error(JSON.stringify({ slowSuccess, requests }, null, 2));
    }

    assert.equal(slowSuccess.loaded, PHOTO_COUNT);
    assert.equal(slowSuccess.errors, 0);
    assert.equal(
      await page.evaluate(`document.querySelectorAll(".photo-card .photo-skeleton").length`),
      0,
      "cover skeletons must disappear after decoded images render",
    );
    assert.ok(
      requests.every(({ path }) => path.includes("/thumb-")),
      "slow successful thumbnails must not waste preview or alternate-route traffic",
    );
    assert.equal(
      new Set(requests.map(({ path }) => path)).size,
      PHOTO_COUNT,
      "every slow thumbnail must finish without advancing to another source tier",
    );
    assert.ok(
      requests.length <= PHOTO_COUNT + 2,
      "browser navigation races may refetch at most two lazy thumbnails",
    );
  } finally {
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});

test("disabled cache plus a stalled authorized source advances then terminates", async (t) => {
  const executable = await findBrowser();
  if (!executable) {
    t.skip("No Chromium browser is installed");
    return;
  }
  await buildFixtureClient();
  await mkdir(evidenceRoot, { recursive: true });
  const fixture = await createFixtureServer({
    fenceMode: "disabled",
    initialMediaMode: "success",
  });
  const browser = await launchBrowser(executable);
  const page = await openPage(browser, bootstrapSource(jwt("owner-a")));
  try {
    await setViewport(page, 390, 844, true);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    await ensureServiceWorkerControl(page, fixture.origin);
    const cacheAudit = await fenceControl(page, "arm-cache-audit");
    assert.equal(cacheAudit.staleSeeded, true, "the degraded path must be tested with stale private bytes");
    fixture.setMediaMode("stall-thumbnail");
    const mediaBeforeFallback = fixture.stats.media.length;
    await navigate(page, fixture.origin);
    try {
      await waitFor(() => page.evaluate(
        `document.querySelectorAll(".photo-card").length >= ${PHOTO_COUNT}`,
      ), 12_000);
      await waitFor(async () => {
        const state = await coverState(page);
        return state.loaded === PHOTO_COUNT && state.loading === 0 && state.errors === 0;
      }, 12_000);
    } catch (error) {
      const cacheStats = await fenceControl(page).catch((controlError) => ({
        controlError: controlError.message,
      }));
      console.error(JSON.stringify({
        redPath: "disabled-cache-stalled-authorized-source",
        state: await coverState(page),
        mediaRequests: fixture.stats.media.slice(mediaBeforeFallback),
        cacheStats,
      }, null, 2));
      throw error;
    }
    const fallback = await coverState(page);
    fallback.mediaRequests = fixture.stats.media.length - mediaBeforeFallback;
    await page.screenshot(join(evidenceRoot, "photo-covers-source-fallback.png"));
    assert.equal(fallback.loaded, PHOTO_COUNT);
    assert.equal(fallback.errors, 0);
    assert.equal(fallback.mediaRequests, 9, "disabled cache mode must reach all authorized media requests");
    assert.ok(
      fixture.stats.media.slice(mediaBeforeFallback).some(
        ({ path }) => path.includes("/preview-"),
      ),
      "a stalled thumbnail must advance to an existing authorized preview",
    );

    fixture.setMediaMode("stall");
    await setViewport(page, 1280, 900, false);
    await navigate(page, fixture.origin);
    await waitForCards(page);
    try {
      await waitFor(async () => {
        const state = await coverState(page);
        return state.errors === PHOTO_COUNT && state.loading === 0;
      }, 22_000);
    } catch (error) {
      console.error(JSON.stringify({
        redPath: "disabled-cache-stalled-terminal",
        state: await coverState(page),
        recentMediaRequests: fixture.stats.media.slice(-40),
        cacheStats: await fenceControl(page).catch((controlError) => ({
          controlError: controlError.message,
        })),
      }, null, 2));
      throw error;
    }
    const terminal = await coverState(page);
    await page.screenshot(join(evidenceRoot, "photo-covers-source-terminal.png"));
    const cacheStats = await fenceControl(page);
    console.log(JSON.stringify({
      redPath: "disabled-cache-stalled-authorized-source",
      fallback,
      terminal,
      cacheStats,
    }, null, 2));
    assert.equal(terminal.errors, PHOTO_COUNT);
    assert.equal(terminal.loading, 0);
    assert.equal(cacheStats.reads, 0, "disabled cache mode must bypass private cache reads");
    assert.equal(cacheStats.writes, 0, "disabled cache mode must bypass private cache writes");
    assert.deepEqual(
      cacheStats.cacheStorage,
      { open: 0, match: 0, put: 0 },
      "disabled cache mode must bypass photo-media-v1 CacheStorage completely",
    );
  } finally {
    fixture.releaseStalledMedia();
    page.close();
    await browser.dispose();
    await fixture.close();
  }
});
