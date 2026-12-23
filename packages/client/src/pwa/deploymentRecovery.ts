const RECOVERY_INTENT_KEY = "cf_deployment_recovery_intent_v1";
const RECOVERY_QUERY_KEY = "__cf_reload";
const ALLOWED_TABS = new Set(["timeline", "folder", "moments", "map", "capsule", "story"]);
const viteErrors = new WeakSet<Error>();
const importFailure = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i;

export interface DeploymentChunkFailure {
  kind: "js" | "css";
}

interface RecoveryNavigationIntent {
  activeTab: string;
}

interface RecoveryTarget extends EventTarget {
  location?: Location;
  history?: History;
  document?: Document;
  __CF_HARD_REFRESH__?: (build: string) => void;
  __CF_RETRY_CHUNK__?: typeof retryChunk;
}

interface PreloadErrorEvent extends Event {
  payload?: unknown;
}

function errorText(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

function candidateUrls(value: unknown, message: string): string[] {
  const candidates: string[] = [];
  if (value && typeof value === "object") {
    for (const key of ["url", "request", "href"] as const) {
      const candidate = (value as Record<string, unknown>)[key];
      if (typeof candidate === "string") candidates.push(candidate);
    }
  }
  candidates.push(...message.match(/https?:\/\/[^\s"'<>]+|\/assets\/[^\s"'<>]+/g) ?? []);
  return candidates.map((candidate) => candidate.replace(/[),.;:]+$/, ""));
}

export function classifyDeploymentChunkFailure(
  value: unknown,
  origin: string,
): DeploymentChunkFailure | null {
  const message = errorText(value);
  const dynamicImportFailure = importFailure.test(message);
  const cssPreloadFailure = /unable to preload css|failed to preload css/i.test(message);
  if (!dynamicImportFailure && !cssPreloadFailure) return null;

  for (const candidate of candidateUrls(value, message)) {
    let url: URL;
    try {
      url = new URL(candidate, origin);
    } catch {
      continue;
    }
    if (url.origin !== origin || !url.pathname.startsWith("/assets/")) continue;
    const pathSegments = url.pathname.split("/");
    const fileName = pathSegments[pathSegments.length - 1] ?? "";
    // Optional helpers have their own fallback and must never navigate the page.
    if (/^(PwaInstallEntry|privateCachePurge|apiHedgePolicy|updateCheckPolicy)-/.test(fileName)) continue;
    const match = fileName.match(/-([A-Za-z0-9_-]{8,})\.(js|css)$/);
    if (!match) continue;
    const kind = match[2] as "js" | "css";
    if ((dynamicImportFailure && kind !== "js") || (cssPreloadFailure && kind !== "css")) {
      continue;
    }
    return { kind };
  }
  if (
    value instanceof Error && viteErrors.has(value)
    && /^importing a module script failed\.?$/i.test(message.trim())
  ) {
    return { kind: "js" };
  }
  return null;
}

function safeIntent(intent: RecoveryNavigationIntent | null | undefined): RecoveryNavigationIntent | null {
  if (!intent || !ALLOWED_TABS.has(intent.activeTab)) return null;
  return { activeTab: intent.activeTab };
}

// Older open tabs can still hand off their selected tab to this build.
export function consumeDeploymentRecoveryIntent(
  storage?: Pick<Storage, "getItem" | "removeItem">,
): RecoveryNavigationIntent | null {
  try {
    storage ??= sessionStorage;
    const parsed = JSON.parse(
      storage.getItem(RECOVERY_INTENT_KEY) ?? "null",
    ) as RecoveryNavigationIntent | null;
    storage.removeItem(RECOVERY_INTENT_KEY);
    return safeIntent(parsed);
  } catch (error) {
    try {
      storage?.removeItem(RECOVERY_INTENT_KEY);
    } catch {
      // The caller already receives a fail-closed null intent.
    }
    console.error("[DeploymentRecovery] Cannot restore navigation intent:", error);
    return null;
  }
}

export function retryChunk(error: unknown, file: string) {
  // The path comes exclusively from the build, not the exception. Use a
  // separate module URL because browsers cache rejected imports by URL.
  if (!/^assets\/[\w.-]+-[\w-]{8,}\.js$/.test(file)
    || !(error instanceof TypeError)
    || !importFailure.test(error.message)) {
    throw error;
  }
  const branch = file.startsWith("assets/AuthenticatedApp-") ? "workspace" : "panel";
  const path = `/recovery/${branch}/${file.slice("assets/".length)}`;
  return import(/* @vite-ignore */ path);
}

function hardRefreshLocation(target: RecoveryTarget, build: string): void {
  if (!target.location) return;
  const url = new URL(target.location.href);
  url.searchParams.set(RECOVERY_QUERY_KEY, `${Date.now()}`);
  url.searchParams.set("__cf_update", build);
  target.location.replace(url.toString());
}

let updateLanded: boolean | undefined;

export function currentAppEntry(doc?: Document) {
  return doc?.querySelector<HTMLMetaElement>('meta[name="cloudphoto-build"]')?.content
    ?? doc?.querySelector('script[type="module"][src]')?.getAttribute("src");
}

export function consumeUpdateResult(): boolean | undefined {
  const result = updateLanded;
  updateLanded = undefined;
  return result;
}

function clearRecoveryQuery(target: RecoveryTarget): void {
  if (!target.location || !target.history) return;
  const url = new URL(target.location.href);
  if (!url.searchParams.has(RECOVERY_QUERY_KEY)) return;
  url.searchParams.delete(RECOVERY_QUERY_KEY);
  const expected = url.searchParams.get("__cf_update");
  if (expected) {
    url.searchParams.delete("__cf_update");
    updateLanded = currentAppEntry(target.document) === `/assets/index-${expected}.js`;
  }
  try {
    target.history.replaceState(target.history.state, "", url.toString());
  } catch {
    console.warn("[DeploymentRecovery] Cannot remove the recovery parameter");
  }
}

export function installDeploymentRecovery(target: RecoveryTarget = window): void {
  if (target.__CF_RETRY_CHUNK__) return;
  clearRecoveryQuery(target);
  target.__CF_HARD_REFRESH__ = build => hardRefreshLocation(target, build);
  target.__CF_RETRY_CHUNK__ = retryChunk;
  target.addEventListener("vite:preloadError", (event) => {
    const error = (event as PreloadErrorEvent).payload;
    if (error instanceof Error) viteErrors.add(error);
  });
}

export function reportLazyBoundaryFailure(error: unknown): boolean {
  const failure = classifyDeploymentChunkFailure(error, location.origin);
  console.error("[DeploymentRecovery] Resource unavailable:", failure?.kind ?? "module");
  return !!failure;
}
