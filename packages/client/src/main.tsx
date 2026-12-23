import React from "react";
import ReactDOM from "react-dom/client";
import App, { preloadSavedWorkspace } from "./App";
import "./index.css";
import { installDeploymentRecovery } from "./pwa/deploymentRecovery";
import {
  announcePwaUpdate,
  loadPwaUpdatePolicy,
  PWA_OFFLINE_READY_EVENT,
  type PwaUpdateBrowserWindow,
} from "./pwa/updatePolicy";

const PWA_REGISTRATION_IDLE_TIMEOUT_MS = 2_000;

const installWindow = window as Window & PwaUpdateBrowserWindow & {
  __CF_PWA__?: Event;
  __CF_PWA_INSTALLED__?: boolean;
  __CF_STARTED__?: boolean;
};

let disposePwaUpdateChecks: (() => void) | undefined;

const registerPwa = async () => {
  if (!installWindow.__CF_SW_CONTAINER__) return;
  // Browser and installed sessions share the same small app-shell precache.
  // Feature chunks and authorization-bound media are cached only after first use.
  const { registerSW } = await import("virtual:pwa-register");
  const notifyUpdate = () => void announcePwaUpdate(installWindow);
  registerSW({
    immediate: true,
    onRegisteredSW(_, registration) {
      if (!registration) return;
      installWindow.__CF_SW_REGISTRATION__ = registration;
      void loadPwaUpdatePolicy().then((policy) => {
        if (!policy) return;
        disposePwaUpdateChecks?.();
        disposePwaUpdateChecks = policy.installPwaUpdateChecks(registration);
      });
    },
    onNeedRefresh: notifyUpdate,
    onNeedReload: notifyUpdate,
    onOfflineReady() {
      window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT));
    },
  });
};

const schedulePwaRegistration = () => {
  const register = () => void registerPwa().catch((error) => console.warn("[PWA] Registration failed:", error));
  const startRegistration = () => {
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(register, { timeout: PWA_REGISTRATION_IDLE_TIMEOUT_MS });
      return;
    }
    window.setTimeout(register, 0);
  };

  if (document.readyState === "complete") startRegistration();
  else window.addEventListener("load", startRegistration, { once: true });
};

// A slow module may finish after the self-contained startup script. Only the
// first entry owns React, auth restoration, and browser listeners.
if (!installWindow.__CF_STARTED__) {
  try {
    installWindow.__CF_SW_CONTAINER__ = navigator.serviceWorker;
  } catch {
    console.warn("[PWA] Service worker access is restricted");
  }
  installDeploymentRecovery(installWindow);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installWindow.__CF_PWA__ = event;
  });
  window.addEventListener("appinstalled", () => {
    installWindow.__CF_PWA_INSTALLED__ = true;
  });

  preloadSavedWorkspace();
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
  installWindow.__CF_STARTED__ = true;

  if (!document.querySelector('meta[name="cloudphoto-build"]')) schedulePwaRegistration();
}
