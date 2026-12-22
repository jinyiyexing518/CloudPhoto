import { getDangerousOperationSnapshot } from "./dangerousOperationGate.ts";

export const PWA_UPDATE_READY_EVENT = "cloudphoto-pwa-update-ready";
export const PWA_OFFLINE_READY_EVENT = "cloudphoto-pwa-offline-ready";

export interface PwaUpdateBrowserWindow extends EventTarget {
  __CF_PWA_UPDATE_READY__?: boolean;
  __CF_UPDATE_SW__?: (reloadPage?: boolean) => Promise<void>;
  __CF_SW_REGISTRATION__?: ServiceWorkerRegistration;
  __CF_SW_CONTAINER__?: ServiceWorkerContainer;
  __CF_HARD_REFRESH__?: () => void;
}

export type PwaUpdateActivationResult =
  | "updated"
  | "blocked-transferring"
  | "missing-updater"
  | "timed-out";

export type PwaUpdatePreparationResult = "ready" | "missing-updater" | "timed-out" | "blocked-transferring";

// A browser can delay update() for over 1.5s immediately after registration.
const UPDATE_ACTIVATION_TIMEOUT_MS = 6_000;

function bounded<T>(promise: Promise<T>): Promise<T | "timed-out"> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => resolve("timed-out"), UPDATE_ACTIVATION_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function waitForTransition(
  target: EventTarget,
  event: string,
  ready: () => boolean,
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
    const timeout = setTimeout(() => finish("timed-out"), UPDATE_ACTIVATION_TIMEOUT_MS);
    target.addEventListener(event, listener);
  });
}

export function markPwaUpdateReady(target: PwaUpdateBrowserWindow): void {
  target.__CF_PWA_UPDATE_READY__ = true;
  target.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
}

export function isPwaUpdateReady(target: PwaUpdateBrowserWindow): boolean {
  return target.__CF_PWA_UPDATE_READY__ === true;
}

export async function activatePwaUpdate(
  target: PwaUpdateBrowserWindow,
): Promise<PwaUpdateActivationResult> {
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  const prepared = await preparePwaUpdateForRefresh(target);
  if (prepared !== "ready") return prepared;
  if (!target.__CF_HARD_REFRESH__) return "missing-updater";
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  target.__CF_HARD_REFRESH__();
  return "updated";
}

export async function preparePwaUpdateForRefresh(
  target: PwaUpdateBrowserWindow,
): Promise<PwaUpdatePreparationResult> {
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
