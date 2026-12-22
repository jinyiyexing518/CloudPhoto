import { getDangerousOperationSnapshot } from "./dangerousOperationGate.ts";

export const PWA_UPDATE_READY_EVENT = "cloudphoto-pwa-update-ready";
export const PWA_OFFLINE_READY_EVENT = "cloudphoto-pwa-offline-ready";

export interface PwaUpdateBrowserWindow extends EventTarget, Partial<Pick<Window, "document" | "fetch" | "navigator">> {
  __CF_PWA_UPDATE_READY__?: boolean;
  __CF_SW_REGISTRATION__?: ServiceWorkerRegistration;
  __CF_SW_CONTAINER__?: ServiceWorkerContainer;
  __CF_HARD_REFRESH__?: (build: string) => void;
}

export type PwaUpdateActivationResult =
  | "updated"
  | "current"
  | "unknown"
  | "offline"
  | "blocked-transferring"
  | "missing-updater"
  | "timed-out";

export type PwaUpdatePreparationResult = "ready" | "missing-updater" | "timed-out" | "blocked-transferring";

export async function loadPwaUpdatePolicy() {
  try {
    return await import("./updateCheckPolicy.ts");
  } catch (error) {
    console.warn("[PWA] Update checks unavailable:", error);
    return null;
  }
}

export function markPwaUpdateReady(target: PwaUpdateBrowserWindow, ready = true): void {
  if (isPwaUpdateReady(target) === ready) return;
  target.__CF_PWA_UPDATE_READY__ = ready;
  target.dispatchEvent(new Event(PWA_UPDATE_READY_EVENT));
}

export function isPwaUpdateReady(target: PwaUpdateBrowserWindow): boolean {
  return target.__CF_PWA_UPDATE_READY__ === true;
}

export async function announcePwaUpdate(target: PwaUpdateBrowserWindow) {
  if (target.navigator?.onLine === false) return "offline";
  const policy = await loadPwaUpdatePolicy();
  const status = policy ? await policy.compareAppShell(target) : "unknown";
  markPwaUpdateReady(target, typeof status === "object");
  return typeof status === "object" ? "changed" : status;
}

export async function activatePwaUpdate(
  target: PwaUpdateBrowserWindow,
): Promise<PwaUpdateActivationResult> {
  if (getDangerousOperationSnapshot().active) return "blocked-transferring";
  if (target.navigator?.onLine === false) return "offline";
  const policy = await loadPwaUpdatePolicy();
  if (!policy || !target.__CF_HARD_REFRESH__) return "missing-updater";
  const result = await policy.openVerifiedUpdate(target, target.__CF_HARD_REFRESH__);
  if (result === "current" || result === "unknown") markPwaUpdateReady(target, false);
  return result;
}
