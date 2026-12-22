import { getDangerousOperationSnapshot } from "./dangerousOperationGate.ts";

export const PWA_UPDATE_READY_EVENT = "cloudphoto-pwa-update-ready";
export const PWA_OFFLINE_READY_EVENT = "cloudphoto-pwa-offline-ready";

export interface PwaUpdateBrowserWindow extends EventTarget, Partial<Pick<Window, "document" | "fetch" | "navigator">> {
  __CF_PWA_UPDATE_READY__?: boolean;
  __CF_UPDATE_SW__?: (reloadPage?: boolean) => Promise<void>;
  __CF_SW_REGISTRATION__?: ServiceWorkerRegistration;
  __CF_SW_CONTAINER__?: ServiceWorkerContainer;
  __CF_HARD_REFRESH__?: () => void;
}

export type PwaUpdateActivationResult =
  | "updated"
  | "offline"
  | "blocked-transferring"
  | "missing-updater"
  | "timed-out";

export type PwaUpdatePreparationResult = "ready" | "network-ready" | "missing-updater" | "timed-out" | "blocked-transferring";

export async function loadPwaUpdatePolicy() {
  try {
    return await import("./updateCheckPolicy.ts");
  } catch (error) {
    console.warn("[PWA] Update checks unavailable:", error);
    return null;
  }
}

export function markPwaUpdateReady(target: PwaUpdateBrowserWindow): void {
  target.__CF_PWA_UPDATE_READY__ = true;
  target.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
}

export function isPwaUpdateReady(target: PwaUpdateBrowserWindow): boolean {
  return target.__CF_PWA_UPDATE_READY__ === true;
}

export async function announcePwaUpdate(target: PwaUpdateBrowserWindow): Promise<void> {
  if (isPwaUpdateReady(target)) return;
  const policy = await loadPwaUpdatePolicy();
  if (policy && await policy.compareAppShell(target) === "changed" && !isPwaUpdateReady(target)) {
    markPwaUpdateReady(target);
  }
}

export async function activatePwaUpdate(
  target: PwaUpdateBrowserWindow,
): Promise<PwaUpdateActivationResult> {
  const offline = () => target.navigator?.onLine === false;
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  if (offline()) return "offline";
  const prepared = await preparePwaUpdateForRefresh(target);
  if (prepared !== "ready" && prepared !== "network-ready") return prepared;
  if (!target.__CF_HARD_REFRESH__) return "missing-updater";
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  if (offline()) return "offline";
  target.__CF_HARD_REFRESH__();
  return "updated";
}

export async function preparePwaUpdateForRefresh(
  target: PwaUpdateBrowserWindow,
): Promise<PwaUpdatePreparationResult> {
  const policy = await loadPwaUpdatePolicy();
  if (!policy) return "missing-updater";
  const result = await policy.prepareWorker(target);
  // Some mobile workers cannot finish activation until this document leaves.
  // The recovery URL bypasses the old shell, but only use it after verifying a different live entry.
  if (result === "timed-out" && await policy.compareAppShell(target) === "changed") return "network-ready";
  return result;
}
