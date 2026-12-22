import { getDangerousOperationSnapshot } from "./dangerousOperationGate.ts";
import { currentAppEntry } from "./deploymentRecovery.ts";
import type { PwaUpdateActivationResult, PwaUpdateBrowserWindow, PwaUpdatePreparationResult } from "./updatePolicy.ts";

export const PWA_UPDATE_MIN_GAP_MS = 60 * 1000;
export const PWA_STANDALONE_UPDATE_INTERVAL_MS = 5 * 60 * 1000;
export const PWA_BROWSER_UPDATE_INTERVAL_MS = 15 * 60 * 1000;

const UPDATE_ACTIVATION_TIMEOUT_MS = 1_500;

async function bounded<T>(promise: Promise<T>): Promise<T | "timed-out"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timed-out">((resolve) => {
    timer = setTimeout(() => resolve("timed-out"), UPDATE_ACTIVATION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function waitForTransition(
  target: EventTarget,
  event: string,
  ready: () => boolean,
  timeoutMs = UPDATE_ACTIVATION_TIMEOUT_MS,
): Promise<"ready" | "timed-out"> {
  return new Promise((resolve) => {
    const finish = (result: "ready" | "timed-out") => {
      clearTimeout(timeout);
      target.removeEventListener(event, listener);
      resolve(result);
    };
    const listener = () => {
      if (ready()) finish("ready");
    };
    const timeout = setTimeout(() => finish("timed-out"), timeoutMs);
    target.addEventListener(event, listener);
  });
}

export async function prepareWorker(target: PwaUpdateBrowserWindow): Promise<PwaUpdatePreparationResult> {
  const container = target.__CF_SW_CONTAINER__;
  const registration = target.__CF_SW_REGISTRATION__
    ?? (container?.controller ? await bounded(container.getRegistration()) : undefined);
  if (registration === "timed-out") return "timed-out";
  if (!registration) return "missing-updater";
  if (!registration.waiting && !registration.installing) {
    if (await bounded(registration.update()) === "timed-out") return "timed-out";
  }

  const installingWorker = registration.installing;
  if (!registration.waiting && installingWorker?.state === "installing") {
    const installResult = await waitForTransition(
      installingWorker, "statechange", () => installingWorker.state !== "installing",
    );
    if (installResult === "timed-out") return "timed-out";
  }
  const waitingWorker = registration.waiting;
  if (!waitingWorker) return "ready";
  if (!container) return "missing-updater";
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";

  // With clientsClaim disabled, a first-load tab won't get controllerchange.
  const activated = container.controller === null
    ? waitForTransition(waitingWorker, "statechange", () => waitingWorker.state === "activated")
    : waitForTransition(container, "controllerchange", () => true);
  waitingWorker.postMessage({ type: "SKIP_WAITING" });
  return activated;
}

export type AppShellStatus = "current" | { build: string } | "unknown";

/** Probe only on an update signal or explicit action, never on the login hot path. */
export async function compareAppShell(
  target: Partial<Pick<Window, "document" | "fetch" | "navigator">>,
): Promise<AppShellStatus> {
  const entry = currentAppEntry(target.document);
  if (!entry || !/^\/assets\/index-[\w-]{8,}\.js$/.test(entry)
    || !target.fetch || target.navigator?.onLine === false) return "unknown";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await target.fetch(`/index.html?__cf_reload=${Date.now()}`, {
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (response.status !== 200 || !/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      return "unknown";
    }
    const live = (await response.text()).match(
      /<script\b[^>]*\btype="module"[^>]*\bsrc="(\/assets\/index-([\w-]{8,})\.js)"/,
    );
    if (!live) return "unknown";
    return live[1] === entry ? "current" : { build: live[2] };
  } catch (error) {
    console.warn("[PWA] Cannot verify app shell:", error);
    return "unknown";
  } finally {
    clearTimeout(timeout);
  }
}

export async function openVerifiedUpdate(
  target: PwaUpdateBrowserWindow,
  navigate: (build: string) => void,
): Promise<PwaUpdateActivationResult> {
  const shell = await compareAppShell(target);
  if (typeof shell === "string") return shell;
  const offline = () => target.navigator?.onLine === false;
  if (offline()) return "offline";
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  try {
    if (await prepareWorker(target) === "blocked-transferring") return "blocked-transferring";
  } catch (error) {
    // Installed mobile workers can disappear during activation. The explicit
    // navigation bypasses that worker and was verified independently above.
    console.warn("[PWA] Using the verified network entry:", error);
  }
  if (offline()) return "offline";
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  navigate(shell.build);
  // A WebView can ignore replace(). Keep the action busy until the page
  // actually leaves; the destination independently verifies its own build.
  const leaving = await waitForTransition(target, "pagehide", () => true, 8_000);
  return leaving === "ready" ? "updated" : "timed-out";
}

type UpdateRegistration = Pick<ServiceWorkerRegistration, "update">;
type UpdateWindow = Pick<
  Window,
  "addEventListener" | "removeEventListener" | "setInterval" | "clearInterval"
> & Partial<Pick<Window, "matchMedia">>;
type UpdateDocument = Pick<
  Document,
  "addEventListener" | "removeEventListener" | "visibilityState"
>;
type UpdateNavigator = Pick<Navigator, "onLine"> & { standalone?: boolean };

interface PwaUpdateCheckOptions {
  standalone?: boolean;
  target?: UpdateWindow;
  document?: UpdateDocument;
  navigator?: UpdateNavigator;
  now?: () => number;
  onError?: (error: unknown) => void;
}

export function getPwaUpdateIntervalMs(standalone: boolean): number {
  return standalone
    ? PWA_STANDALONE_UPDATE_INTERVAL_MS
    : PWA_BROWSER_UPDATE_INTERVAL_MS;
}

export function installPwaUpdateChecks(
  registration: UpdateRegistration,
  options: PwaUpdateCheckOptions = {},
): () => void {
  const target = options.target ?? window;
  const pageDocument = options.document ?? document;
  const connection: UpdateNavigator = options.navigator ?? navigator;
  const now = options.now ?? Date.now;
  const onError = options.onError ?? ((error: unknown) => {
    console.warn("[PWA] Background update check failed:", error);
  });
  let standalone = options.standalone;
  if (standalone === undefined) {
    try {
      standalone = connection.standalone === true || target.matchMedia?.("(display-mode: standalone)")?.matches === true;
    } catch (error) {
      onError(error);
      standalone = false;
    }
  }
  let lastStartedAt = now();
  let updateInFlight = false;

  const checkForUpdates = (force = false) => {
    const currentTime = now();
    if (
      pageDocument.visibilityState !== "visible"
      || connection.onLine === false
      || updateInFlight
      || (!force && currentTime - lastStartedAt < PWA_UPDATE_MIN_GAP_MS)
    ) {
      return;
    }

    lastStartedAt = currentTime;
    updateInFlight = true;
    let update: Promise<unknown>;
    try {
      update = registration.update();
    } catch (error) {
      updateInFlight = false;
      onError(error);
      return;
    }
    void update.catch(onError).finally(() => {
      updateInFlight = false;
    });
  };

  const onVisibilityChange = () => {
    if (pageDocument.visibilityState === "visible") checkForUpdates();
  };
  const onFocus = () => checkForUpdates();
  const onOnline = () => checkForUpdates(true);
  const interval = target.setInterval(
    checkForUpdates,
    getPwaUpdateIntervalMs(standalone),
  );

  pageDocument.addEventListener("visibilitychange", onVisibilityChange);
  target.addEventListener("focus", onFocus);
  target.addEventListener("online", onOnline);

  return () => {
    target.clearInterval(interval);
    pageDocument.removeEventListener("visibilitychange", onVisibilityChange);
    target.removeEventListener("focus", onFocus);
    target.removeEventListener("online", onOnline);
  };
}
