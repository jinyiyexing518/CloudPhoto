import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyDeploymentChunkFailure,
  consumeDeploymentRecoveryIntent,
  createDeploymentRecoveryCoordinator,
} from "./deploymentRecovery.ts";

const OLD_FOLDER_CHUNK = "https://cloudphotos.top/assets/FolderView-5-M83veG.js";

class MemoryStorage {
  #values = new Map();

  getItem(key) {
    return this.#values.get(key) ?? null;
  }

  setItem(key, value) {
    this.#values.set(key, String(value));
  }

  removeItem(key) {
    this.#values.delete(key);
  }
}

class FakePreloadErrorEvent extends Event {
  constructor(payload) {
    super("vite:preloadError", { cancelable: true });
    this.payload = payload;
  }
}

function createDangerousOperationGate(initialActive = false) {
  let snapshot = {
    active: initialActive,
    message: initialActive ? "上传进行中，请勿关闭页面" : "",
  };
  const listeners = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setActive(active) {
      snapshot = {
        active,
        message: active ? "上传进行中，请勿关闭页面" : "",
      };
      for (const listener of listeners) listener(snapshot);
    },
  };
}

function createFixture({
  active = false,
  online = true,
  storage = new MemoryStorage(),
  getNavigationIntent = () => ({ activeTab: "folder" }),
} = {}) {
  const target = new EventTarget();
  const gate = createDangerousOperationGate(active);
  const calls = [];
  let currentlyOnline = online;
  const coordinator = createDeploymentRecoveryCoordinator({
    target,
    storage,
    origin: "https://cloudphotos.top",
    isOnline: () => currentlyOnline,
    getDangerousOperationSnapshot: gate.getSnapshot,
    subscribeDangerousOperation: gate.subscribe,
    openCompatibility: () => calls.push("open"),
    getNavigationIntent,
  });
  return {
    calls,
    coordinator,
    gate,
    storage,
    target,
    goOffline() {
      currentlyOnline = false;
      target.dispatchEvent(new Event("offline"));
    },
    goOnline() {
      currentlyOnline = true;
      target.dispatchEvent(new Event("online"));
    },
  };
}

test("classifies only same-origin content-hashed JS/CSS deployment chunks", () => {
  assert.deepEqual(
    classifyDeploymentChunkFailure(
      new TypeError(`Failed to fetch dynamically imported module: ${OLD_FOLDER_CHUNK}`),
      "https://cloudphotos.top",
    )?.kind,
    "js",
  );
  assert.deepEqual(
    classifyDeploymentChunkFailure(
      new Error("Unable to preload CSS for /assets/AuthenticatedApp-DPp4qXy9.css"),
      "https://cloudphotos.top",
    )?.kind,
    "css",
  );

  for (const error of [
    new Error("render failed"),
    new Error("Failed to fetch https://cloudphotos.top/api/photos"),
    new Error("GET https://cloudphotos.top/api/photos 500"),
    new Error("Failed to fetch dynamically imported module: https://evil.example/assets/FolderView-5-M83veG.js"),
    new Error("Failed to fetch dynamically imported module: https://cloudphotos.top/assets/FolderView.js"),
  ]) {
    assert.equal(
      classifyDeploymentChunkFailure(error, "https://cloudphotos.top"),
      null,
    );
  }
  assert.equal(
    classifyDeploymentChunkFailure(
      new TypeError("Importing a module script failed."),
      "https://cloudphotos.top",
    ),
    null,
    "URL-less Safari errors need trusted Vite event provenance",
  );
});

test("only the original Safari import rejection qualifies for manual recovery", () => {
  const fixture = createFixture();
  const payload = new TypeError("Importing a module script failed.");
  const event = new FakePreloadErrorEvent(payload);
  fixture.target.dispatchEvent(event);

  assert.equal(event.defaultPrevented, false, "the loader must reject rather than resolve to undefined");
  assert.equal(fixture.coordinator.handleFailure(new TypeError(payload.message)), false);
  assert.equal(fixture.coordinator.handleFailure(payload), true);
  assert.equal(fixture.coordinator.getState().status, "unavailable");
  assert.deepEqual(fixture.calls, []);
});

test("a Safari import failure during authentication cannot queue a reload after sign-in", () => {
  let workspace = null;
  const fixture = createFixture({ active: true, getNavigationIntent: () => workspace });
  const payload = new TypeError("Importing a module script failed.");
  const event = new FakePreloadErrorEvent(payload);
  fixture.target.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false, "the lazy loader must receive the original rejection");
  assert.equal(classifyDeploymentChunkFailure(payload, "https://cloudphotos.top")?.kind, "js");
  workspace = { activeTab: "timeline" };
  fixture.gate.setActive(false);
  fixture.goOnline();
  assert.equal(fixture.coordinator.getState().status, "idle");
  assert.deepEqual(fixture.calls, []);
});

test("repeated JS and CSS failures stay in the document until an explicit compatibility action", () => {
  const fixture = createFixture({
    getNavigationIntent: () => ({ activeTab: "folder", workspaceId: "private" }),
  });
  for (const payload of [
    new TypeError(`Failed to fetch dynamically imported module: ${OLD_FOLDER_CHUNK}`),
    new Error("Unable to preload CSS for /assets/AuthenticatedApp-DPp4qXy9.css"),
  ]) {
    const event = new FakePreloadErrorEvent(payload);
    fixture.target.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(fixture.coordinator.handleFailure(payload), true);
    fixture.goOnline();
  }
  assert.deepEqual(fixture.calls, []);
  assert.equal(consumeDeploymentRecoveryIntent(fixture.storage), null);
  fixture.coordinator.requestManualRefresh();
  assert.deepEqual(fixture.calls, ["open"]);
  assert.equal(fixture.storage.getItem("cf_deployment_recovery_intent_v1"), '{"activeTab":"folder"}');
  assert.deepEqual(consumeDeploymentRecoveryIntent(fixture.storage), { activeTab: "folder" });
});

test("manual recovery rechecks transfers and connectivity without queuing navigation", () => {
  const fixture = createFixture({ active: true });
  fixture.coordinator.handleFailure(new TypeError(`Failed to fetch dynamically imported module: ${OLD_FOLDER_CHUNK}`));
  fixture.coordinator.requestManualRefresh();
  assert.equal(fixture.coordinator.getState().status, "blocked-operation");
  fixture.goOffline();
  fixture.gate.setActive(false);
  assert.equal(fixture.coordinator.getState().status, "blocked-offline");
  fixture.coordinator.requestManualRefresh();
  fixture.goOnline();
  assert.equal(fixture.coordinator.getState().status, "unavailable");
  assert.deepEqual(fixture.calls, []);
  fixture.coordinator.requestManualRefresh();
  assert.deepEqual(fixture.calls, ["open"]);
});

test("dismissed and disposed notices cannot trigger a deferred navigation", () => {
  const fixture = createFixture({ online: false });
  fixture.coordinator.requestManualRefresh();
  fixture.coordinator.dismiss();
  fixture.goOnline();
  assert.equal(fixture.coordinator.getState().status, "idle");
  fixture.coordinator.dispose();
  fixture.coordinator.requestManualRefresh();
  assert.deepEqual(fixture.calls, []);
});

test("a blocked session storage write does not prevent explicit recovery", () => {
  const storage = new MemoryStorage();
  storage.setItem = () => {
    throw new DOMException("Storage blocked", "SecurityError");
  };
  const fixture = createFixture({ storage });

  fixture.coordinator.handleFailure(new TypeError(`Failed to fetch dynamically imported module: ${OLD_FOLDER_CHUNK}`));
  assert.deepEqual(fixture.calls, []);
  fixture.coordinator.requestManualRefresh();
  assert.deepEqual(fixture.calls, ["open"]);
});

test("blocked sessionStorage getter fails closed before React startup", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new DOMException("Storage blocked", "SecurityError");
    },
  });
  try {
    assert.doesNotThrow(() => consumeDeploymentRecoveryIntent());
    assert.equal(consumeDeploymentRecoveryIntent(), null);
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  }
});

test("blocked storage removal cannot escape recovery intent consumption", () => {
  const blocked = {
    getItem() {
      throw new DOMException("Storage blocked", "SecurityError");
    },
    removeItem() {
      throw new DOMException("Storage blocked", "SecurityError");
    },
  };
  assert.doesNotThrow(() => consumeDeploymentRecoveryIntent(blocked));
  assert.equal(consumeDeploymentRecoveryIntent(blocked), null);
});

test("recovery intent restores only an allowlisted tab and never stores workspace or tokens", () => {
  const storage = new MemoryStorage();
  storage.setItem("cf_deployment_recovery_intent_v1", JSON.stringify({
    activeTab: "timeline",
    workspaceId: "private-group-id",
    sas: "sig=secret",
  }));

  assert.deepEqual(consumeDeploymentRecoveryIntent(storage), { activeTab: "timeline" });
  assert.equal(storage.getItem("cf_deployment_recovery_intent_v1"), null);

  storage.setItem("cf_deployment_recovery_intent_v1", JSON.stringify({
    activeTab: "https://cloudphotos.top/assets/FolderView-5-M83veG.js",
  }));
  assert.equal(consumeDeploymentRecoveryIntent(storage), null);
});

test("untrusted business and API failures are not prevented or reloaded", () => {
  const fixture = createFixture();
  for (const payload of [
    new Error("组件渲染失败"),
    new Error("GET https://cloudphotos.top/api/photos 500"),
    new TypeError("Failed to fetch"),
  ]) {
    const event = new FakePreloadErrorEvent(payload);
    fixture.target.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(fixture.coordinator.handleFailure(payload), false);
  }
  assert.equal(fixture.coordinator.getState().status, "idle");
  assert.deepEqual(fixture.calls, []);
});

test("startup and panel contracts install recovery before React and isolate lazy tabs", () => {
  const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const authenticated = readFileSync(new URL("../AuthenticatedApp.tsx", import.meta.url), "utf8");
  const boundary = readFileSync(new URL("../components/shared/ErrorBoundary.tsx", import.meta.url), "utf8");

  assert.ok(
    main.indexOf("installDeploymentRecovery(") < main.indexOf("ReactDOM.createRoot("),
    "Vite preload recovery must be installed before React starts",
  );
  assert.match(app, /reportLazyBoundaryFailure/);
  assert.match(app, /label="照片空间"[\s\S]*recovery/);
  assert.match(app, /<ErrorBoundary fallback=\{<BasicAuthPage onAuthIntent=\{beginAuthIntent\}/);
  assert.match(authenticated, /key=\{`timeline:/);
  assert.match(authenticated, /key=\{`folder:/);
  assert.match(authenticated, /key=\{`map:/);
  for (const panel of ["timeline", "moments", "folder"]) {
    assert.match(
      authenticated,
      new RegExp(
        `workspaceTabPanelId\\("${panel}"\\)[\\s\\S]*?hidden=\\{activeTab !== "${panel}"\\}[\\s\\S]*?<ErrorBoundary[\\s\\S]*?key=\\{\\\`${panel}:`,
      ),
      `${panel} visibility wrapper must also hide its boundary fallback`,
    );
  }
  for (const label of ["管理员设置", "设置", "邀请", "版本更新"]) {
    assert.match(
      authenticated,
      new RegExp(`<AuxiliaryLazyBoundary label="${label}">[\\s\\S]*?<Suspense`),
      `${label} lazy failure must not unmount the authenticated shell`,
    );
  }
  assert.doesNotMatch(authenticated, /<ErrorBoundary label="main">/);
  for (const activity of [
    "uploadProgress !== null",
    "downloading",
    "deleteProgress !== null",
    'voiceTransferState !== "idle"',
    "activeBatchMutation !== null",
    "isTrashMutationActive(trashMutation)",
    "isMaintenanceTaskActive(maintenanceTask)",
    "folderRenameOperation !== null",
  ]) {
    assert.ok(authenticated.includes(activity), `shared dangerous-operation fact must include ${activity}`);
  }
  assert.doesNotMatch(boundary, /\{error\.message\s*\|\|/);
  assert.match(boundary, /aria-live=/);
  assert.match(boundary, /打开兼容版/);
});
