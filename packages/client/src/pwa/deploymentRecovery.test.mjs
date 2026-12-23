import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyDeploymentChunkFailure,
  consumeDeploymentRecoveryIntent,
  consumeUpdateResult,
  installDeploymentRecovery,
  retryChunk,
} from "./deploymentRecovery.ts";
import { setDangerousOperationActivity } from "./dangerousOperationGate.ts";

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

function createFixture() {
  const target = new EventTarget();
  const calls = [];
  target.location = {
    href: "https://cloudphotos.top/",
    replace: url => calls.push(url),
    assign: url => calls.push(url),
    reload: () => calls.push("reload"),
  };
  installDeploymentRecovery(target);
  return { target, calls };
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

test("only the original Safari import rejection is classified after a preload event", () => {
  const fixture = createFixture();
  const payload = new TypeError("Importing a module script failed.");
  const event = new FakePreloadErrorEvent(payload);
  fixture.target.dispatchEvent(event);

  assert.equal(event.defaultPrevented, false, "the loader must reject rather than resolve to undefined");
  assert.equal(classifyDeploymentChunkFailure(new TypeError(payload.message), "https://cloudphotos.top"), null);
  assert.equal(classifyDeploymentChunkFailure(payload, "https://cloudphotos.top")?.kind, "js");
  assert.deepEqual(fixture.calls, []);
});

test("neither repeated resource failures nor the end of a login or transfer can navigate", () => {
  const { target, calls } = createFixture();
  for (const operation of ["auth", "upload"]) {
    setDangerousOperationActivity(operation, true, "busy");
    try {
      target.dispatchEvent(new Event("offline"));
      for (const payload of [
        new TypeError(`Failed to fetch dynamically imported module: ${OLD_FOLDER_CHUNK}`),
        new TypeError("Importing a module script failed."),
        new Error("Unable to preload CSS for /assets/AuthenticatedApp-DPp4qXy9.css"),
      ]) {
        const event = new FakePreloadErrorEvent(payload);
        target.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false);
      }
    } finally {
      setDangerousOperationActivity(operation, false, "");
    }
    target.dispatchEvent(new Event("online"));
  }
  assert.deepEqual(calls, []);
});

test("only a build-provided, hashed JavaScript filename can be retried", () => {
  const error = new TypeError("Importing a module script failed.");
  for (const filename of [
    "https://elsewhere.invalid/assets/PhotoGallery-12345678.js",
    "assets/../PhotoGallery-12345678.js", "assets/PhotoGallery.js",
    "assets/PhotoGallery-12345678.css", "assets/PhotoGallery-12345678.js?user=1",
  ]) {
    assert.throws(() => retryChunk(error, filename), reason => reason === error);
  }
});

test("a recovered startup confirms the build that ran, not the failed module tag", () => {
  const target = new EventTarget();
  const history = [];
  target.location = { href: "https://cloudphotos.top/?__cf_reload=1&__cf_update=newbuild#photo" };
  target.history = { replaceState: (state, title, url) => history.push(url) };
  target.document = {
    querySelector: selector => selector.startsWith("meta")
      ? { content: "/assets/index-newbuild.js" }
      : { getAttribute: () => "/assets/index-oldbuild.js" },
  };
  installDeploymentRecovery(target);
  assert.equal(consumeUpdateResult(), true);
  assert.equal(consumeUpdateResult(), undefined);
  assert.deepEqual(history, ["https://cloudphotos.top/#photo"]);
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
    assert.throws(() => retryChunk(payload, "assets/PhotoGallery-12345678.js"), reason => reason === payload);
  }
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
  assert.match(app, /const AuthenticatedApp = lazyView\(/);
  assert.match(app, /<ErrorBoundary label="照片空间">/);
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
  assert.match(boundary, /instanceof ViewLoadError\) this\.state\.error\.reset\(\)/);
  assert.doesNotMatch(boundary, /兼容版|location\.(?:reload|assign|replace)/);
});
