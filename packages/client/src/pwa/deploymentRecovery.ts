import {
  getDangerousOperationSnapshot,
  subscribeDangerousOperation,
  type DangerousOperationSnapshot,
} from "./dangerousOperationGate.ts";

const RECOVERY_INTENT_KEY = "cf_deployment_recovery_intent_v1";
const RECOVERY_QUERY_KEY = "__cf_reload";
const ALLOWED_TABS = new Set(["timeline", "folder", "moments", "map", "capsule", "story"]);
const viteErrors = new WeakSet<Error>();

export type DeploymentRecoveryStatus =
  | "idle"
  | "blocked-operation"
  | "blocked-offline"
  | "unavailable";

export interface DeploymentRecoveryState {
  status: DeploymentRecoveryStatus;
  message: string;
}

export interface DeploymentChunkFailure {
  kind: "js" | "css";
}

interface RecoveryNavigationIntent {
  activeTab: string;
}

interface RecoveryTarget extends EventTarget {
  location?: Location;
  navigator?: Navigator;
  sessionStorage?: RecoveryStorage;
  history?: History;
  document?: Document;
  __CF_HARD_REFRESH__?: (build: string) => void;
}

type RecoveryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface CoordinatorOptions {
  target: EventTarget;
  storage: RecoveryStorage | null;
  origin: string;
  isOnline: () => boolean;
  getDangerousOperationSnapshot: () => DangerousOperationSnapshot;
  subscribeDangerousOperation: (
    listener: (snapshot: DangerousOperationSnapshot) => void,
  ) => () => void;
  openCompatibility: () => void;
  getNavigationIntent?: () => RecoveryNavigationIntent | null;
}

interface PreloadErrorEvent extends Event {
  payload?: unknown;
}

const IDLE_STATE: DeploymentRecoveryState = {
  status: "idle",
  message: "",
};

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
  const dynamicImportFailure = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i.test(message);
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

function saveIntent(storage: RecoveryStorage | null, intent: RecoveryNavigationIntent): void {
  if (!storage) return;
  try {
    storage.setItem(RECOVERY_INTENT_KEY, JSON.stringify(intent));
  } catch (error) {
    console.error("[DeploymentRecovery] Cannot persist navigation intent:", error);
  }
}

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

export function createDeploymentRecoveryCoordinator(options: CoordinatorOptions) {
  let state = IDLE_STATE;
  let disposed = false;
  const stateListeners = new Set<(next: DeploymentRecoveryState) => void>();

  const setState = (next: DeploymentRecoveryState) => {
    state = next;
    for (const listener of stateListeners) listener(next);
  };

  const updateNotice = () => {
    if (options.getDangerousOperationSnapshot().active) {
      setState({ status: "blocked-operation", message: "请等当前操作完成后再打开兼容版。" });
    } else if (!options.isOnline()) {
      setState({ status: "blocked-offline", message: "联网后可打开兼容版。" });
    } else {
      setState({ status: "unavailable", message: "部分资源未能加载，其他页面仍可使用。" });
    }
  };

  const requestManualRefresh = () => {
    if (disposed) return;
    if (options.getDangerousOperationSnapshot().active || !options.isOnline()) {
      updateNotice();
      return;
    }
    const intent = safeIntent(options.getNavigationIntent?.());
    if (intent) saveIntent(options.storage, intent);
    options.openCompatibility();
  };

  const handleFailure = (value: unknown) => {
    const failure = classifyDeploymentChunkFailure(value, options.origin);
    if (!failure) return false;
    console.error("[DeploymentRecovery] Resource unavailable:", failure.kind);
    if (options.getNavigationIntent?.()) updateNotice();
    return true;
  };

  // Preserve Safari's URL-less import provenance, but let the loader reject.
  // Neither a failed import nor a later online/idle event may navigate.
  const onPreloadError = (event: Event) => {
    const error = (event as PreloadErrorEvent).payload;
    if (error instanceof Error) viteErrors.add(error);
  };
  const onAvailabilityChange = () => {
    if (state.status !== "idle") updateNotice();
  };
  options.target.addEventListener("vite:preloadError", onPreloadError);
  options.target.addEventListener("online", onAvailabilityChange);
  options.target.addEventListener("offline", onAvailabilityChange);
  const unsubscribeDangerousOperation = options.subscribeDangerousOperation(onAvailabilityChange);

  return {
    getState: () => state,
    subscribe(listener: (next: DeploymentRecoveryState) => void) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    handleFailure,
    requestManualRefresh,
    dismiss() {
      setState(IDLE_STATE);
    },
    dispose() {
      disposed = true;
      unsubscribeDangerousOperation();
      options.target.removeEventListener("vite:preloadError", onPreloadError);
      options.target.removeEventListener("online", onAvailabilityChange);
      options.target.removeEventListener("offline", onAvailabilityChange);
      stateListeners.clear();
    },
  };
}

let navigationIntentProvider: (() => RecoveryNavigationIntent | null) | null = null;
let installedCoordinator: ReturnType<typeof createDeploymentRecoveryCoordinator> | null = null;

function hardRefreshLocation(target: RecoveryTarget, build: string): void {
  if (!target.location) return;
  const url = new URL(target.location.href);
  url.searchParams.set(RECOVERY_QUERY_KEY, `${Date.now()}`);
  url.searchParams.set("__cf_update", build);
  target.location.replace(url.toString());
}

let updateLanded: boolean | undefined;

export function currentAppEntry(doc?: Document) {
  return doc?.querySelector('script[type="module"][src]')?.getAttribute("src")
    ?? doc?.querySelector<HTMLMetaElement>('meta[name="cloudphoto-build"]')?.content;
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

function recoveryStorage(target: RecoveryTarget): RecoveryStorage | null {
  try {
    return target.sessionStorage ?? sessionStorage;
  } catch (error) {
    console.error("[DeploymentRecovery] Storage unavailable:", error);
    return null;
  }
}

export function installDeploymentRecovery(target: RecoveryTarget = window): void {
  if (installedCoordinator) return;
  clearRecoveryQuery(target);
  target.__CF_HARD_REFRESH__ = build => hardRefreshLocation(target, build);
  const storage = recoveryStorage(target);
  installedCoordinator = createDeploymentRecoveryCoordinator({
    target,
    storage,
    origin: target.location?.origin ?? window.location.origin,
    isOnline: () => target.navigator?.onLine !== false,
    getDangerousOperationSnapshot,
    subscribeDangerousOperation,
    openCompatibility: () => target.location?.assign("/online.html?__cf_reload=1"),
    getNavigationIntent: () => navigationIntentProvider?.() ?? null,
  });
}

export function setDeploymentRecoveryIntentProvider(
  provider: (() => RecoveryNavigationIntent | null) | null,
): void {
  navigationIntentProvider = provider;
  if (!provider) installedCoordinator?.dismiss();
}

export function reportLazyBoundaryFailure(error: unknown): boolean {
  return installedCoordinator?.handleFailure(error) ?? false;
}

export function requestDeploymentRefresh(): void {
  installedCoordinator?.requestManualRefresh();
}

export function getDeploymentRecoveryState(): DeploymentRecoveryState {
  return installedCoordinator?.getState() ?? IDLE_STATE;
}

export function subscribeDeploymentRecovery(
  listener: (state: DeploymentRecoveryState) => void,
): () => void {
  return installedCoordinator?.subscribe(listener) ?? (() => {});
}

export function dismissDeploymentRecovery(): void {
  installedCoordinator?.dismiss();
}
