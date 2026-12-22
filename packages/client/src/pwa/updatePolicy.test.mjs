import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  activatePwaUpdate,
  announcePwaUpdate,
  isPwaUpdateReady,
  markPwaUpdateReady,
  PWA_UPDATE_READY_EVENT,
} from "./updatePolicy.ts";
import { prepareWorker } from "./updateCheckPolicy.ts";
import { setDangerousOperationActivity } from "./dangerousOperationGate.ts";

class FakePwaWindow extends EventTarget {}

test("persists update-ready state even when the event fired before listeners mounted", () => {
  const fakeWindow = new FakePwaWindow();

  markPwaUpdateReady(fakeWindow);

  assert.equal(isPwaUpdateReady(fakeWindow), true);
});

test("activates service worker only on explicit user path", async () => {
  const fakeWindow = shellWindow("/assets/index-newbuild.js");
  const calls = [];
  fakeWindow.__CF_SW_REGISTRATION__ = {
    update: async () => {
      calls.push("update");
    },
    installing: null,
    waiting: null,
  };
  fakeWindow.__CF_HARD_REFRESH__ = () => {
    calls.push("refresh");
    queueMicrotask(() => fakeWindow.dispatchEvent(new Event("pagehide")));
  };

  setDangerousOperationActivity("test", true, "uploading");
  assert.equal(await activatePwaUpdate(fakeWindow), "blocked-transferring");
  assert.deepEqual(calls, []);

  setDangerousOperationActivity("test", false, "");
  assert.equal(await activatePwaUpdate(fakeWindow), "updated");
  assert.deepEqual(calls, ["update", "refresh"]);
});

test("returns missing-updater when updater is unavailable", async () => {
  const fakeWindow = new FakePwaWindow();
  assert.equal(await activatePwaUpdate(fakeWindow), "missing-updater");
});

test("worker preparation has a short deadline and never navigates on its own", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fakeWindow = new FakePwaWindow();
  let refreshes = 0;
  const started = Promise.withResolvers();
  fakeWindow.__CF_SW_REGISTRATION__ = {
    update: async () => {
      started.resolve();
      return new Promise(() => {});
    },
    installing: null,
    waiting: null,
  };
  fakeWindow.__CF_HARD_REFRESH__ = () => {
    refreshes += 1;
  };

  const result = prepareWorker(fakeWindow);
  await started.promise;
  t.mock.timers.tick(1_500);
  assert.equal(await result, "timed-out");
  assert.equal(refreshes, 0);
});

test("a delayed update check can finish, but a new transfer prevents worker activation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = shellWindow("/assets/index-newbuild.js");
  target.__CF_HARD_REFRESH__ = () => assert.fail("active transfer");
  const update = Promise.withResolvers();
  const started = Promise.withResolvers();
  const registration = { update: () => { started.resolve(); return update.promise; }, waiting: null };
  target.__CF_SW_REGISTRATION__ = registration;
  target.__CF_SW_CONTAINER__ = new EventTarget();
  const result = activatePwaUpdate(target);
  await started.promise;
  t.mock.timers.tick(1_000);
  registration.waiting = { postMessage: () => assert.fail("active transfer") };
  setDangerousOperationActivity("during-update", true, "uploading");
  try {
    update.resolve();
    assert.equal(await result, "blocked-transferring");
  } finally {
    setDangerousOperationActivity("during-update", false, "");
  }
});

test("activates an already waiting worker without another network update check", async () => {
  const fakeWindow = new FakePwaWindow();
  const serviceWorkerContainer = new EventTarget();
  const messages = [];
  let checks = 0;
  const waitingWorker = {
    postMessage(message) {
      messages.push(message);
      queueMicrotask(() => {
        serviceWorkerContainer.dispatchEvent(new Event("controllerchange"));
      });
    },
  };
  fakeWindow.__CF_SW_CONTAINER__ = serviceWorkerContainer;
  fakeWindow.__CF_SW_REGISTRATION__ = {
    update: async () => { checks++; },
    installing: null,
    waiting: waitingWorker,
  };

  assert.equal(await prepareWorker(fakeWindow), "ready");
  assert.deepEqual(messages, [{ type: "SKIP_WAITING" }]);
  assert.equal(checks, 0);
});

test("early mobile recovery finds the controlling registration before idle PWA setup", async () => {
  const target = new FakePwaWindow();
  const container = new EventTarget();
  target.__CF_SW_CONTAINER__ = container;
  container.controller = {};
  let checks = 0;
  container.getRegistration = async () => ({
    update: async () => { checks++; }, installing: null, waiting: null,
  });
  assert.equal(await prepareWorker(target), "ready");
  assert.equal(checks, 1);
});

test("an uncontrolled tab can finish a waiting update without clientsClaim", async () => {
  const target = new FakePwaWindow();
  const container = new EventTarget();
  container.controller = null;
  target.__CF_SW_CONTAINER__ = container;
  const waiting = new EventTarget();
  waiting.state = "installed";
  waiting.postMessage = () => {
    waiting.state = "activated";
    waiting.dispatchEvent(new Event("statechange"));
  };
  target.__CF_SW_REGISTRATION__ = {
    update: async () => {}, installing: null, waiting,
  };
  assert.equal(await prepareWorker(target), "ready");
});

function shellWindow(entry) {
  const target = new FakePwaWindow();
  target.document = { querySelector: () => ({ getAttribute: () => "/assets/index-oldbuild.js" }) };
  target.navigator = { onLine: true };
  target.fetch = async (url, options) => {
    assert.match(url, /^\/index\.html\?__cf_reload=\d+$/);
    assert.equal(options.cache, "no-store");
    assert.equal(options.mode, "same-origin");
    return new Response(`<script type="module" crossorigin src="${entry}"></script>`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  };
  return target;
}

test("a waiting worker only announces an update if the page is not already current", async () => {
  const current = shellWindow("/assets/index-oldbuild.js");
  await announcePwaUpdate(current);
  assert.equal(isPwaUpdateReady(current), false);
  const unverified = shellWindow("/index.html");
  await announcePwaUpdate(unverified);
  assert.equal(isPwaUpdateReady(unverified), false, "a failed version check is not an update");
  const changed = shellWindow("/assets/index-newbuild.js");
  let events = 0;
  changed.addEventListener(PWA_UPDATE_READY_EVENT, () => { events++; });
  await announcePwaUpdate(changed);
  await announcePwaUpdate(changed);
  assert.equal(events, 1);
  changed.fetch = current.fetch;
  await announcePwaUpdate(changed);
  assert.equal(isPwaUpdateReady(changed), false);
  assert.equal(events, 2, "the existing menu must be notified when the new build is no longer available");
});

test("a stale ready flag is cleared on click without reloading the same build", async () => {
  const target = shellWindow("/assets/index-oldbuild.js");
  markPwaUpdateReady(target);
  target.__CF_HARD_REFRESH__ = () => assert.fail("must not reload the same entry");
  target.__CF_SW_REGISTRATION__ = { update: async () => {}, waiting: null };
  assert.equal(await activatePwaUpdate(target), "current");
  assert.equal(isPwaUpdateReady(target), false);
});

test("an explicit update still opens a verified newer app when the old registration cannot update", async () => {
  const target = shellWindow("/assets/index-newbuild.js");
  target.__CF_SW_REGISTRATION__ = { update: async () => { throw new Error("Registration unavailable"); } };
  const opened = [];
  target.__CF_HARD_REFRESH__ = build => {
    opened.push(build);
    queueMicrotask(() => target.dispatchEvent(new Event("pagehide")));
  };
  assert.equal(await activatePwaUpdate(target), "updated");
  assert.deepEqual(opened, ["newbuild"]);
});

test("a phone that ignores the requested navigation reports a timeout, not success", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = shellWindow("/assets/index-newbuild.js");
  const requested = Promise.withResolvers();
  target.__CF_HARD_REFRESH__ = requested.resolve;
  const result = activatePwaUpdate(target);
  assert.equal(await requested.promise, "newbuild");
  t.mock.timers.tick(8_000);
  assert.equal(await result, "timed-out");
});

test("worker timeouts only allow a verified, distinct same-origin entry through the transfer gate", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [entry, busy, expected] of [
    ["/assets/index-newbuild.js", false, "updated"],
    ["/assets/index-oldbuild.js", false, "current"],
    ["https://elsewhere.invalid/assets/index-newbuild.js", false, "unknown"],
    ["/assets/index-newbuild.js", true, "blocked-transferring"],
  ]) {
    const target = shellWindow(entry);
    const notified = Promise.withResolvers();
    let refreshes = 0;
    target.__CF_SW_CONTAINER__ = new EventTarget();
    const shouldPrepare = expected !== "current" && expected !== "unknown";
    target.__CF_SW_REGISTRATION__ = { waiting: { postMessage: shouldPrepare ? notified.resolve : assert.fail } };
    target.__CF_HARD_REFRESH__ = () => {
      refreshes++;
      queueMicrotask(() => target.dispatchEvent(new Event("pagehide")));
    };
    const result = activatePwaUpdate(target);
    if (shouldPrepare) await notified.promise;
    if (busy) setDangerousOperationActivity("auth", true, "verifying");
    try {
      t.mock.timers.tick(1_500);
      assert.equal(await result, expected);
      assert.equal(refreshes, expected === "updated" ? 1 : 0);
    } finally {
      setDangerousOperationActivity("auth", false, "");
    }
  }
});

test("offline update requests never activate a worker or start a network navigation", async () => {
  const target = shellWindow("/assets/index-newbuild.js");
  target.navigator.onLine = false;
  target.__CF_SW_REGISTRATION__ = { waiting: { postMessage: assert.fail } };
  target.__CF_HARD_REFRESH__ = assert.fail;
  assert.equal(await activatePwaUpdate(target), "offline");
});

test("broadcasts update-ready event", () => {
  const fakeWindow = new FakePwaWindow();
  let notified = 0;
  fakeWindow.addEventListener(PWA_UPDATE_READY_EVENT, () => {
    notified += 1;
  });

  markPwaUpdateReady(fakeWindow);

  assert.equal(notified, 1);
});

test("main.tsx onNeedRefresh contract: no immediate activation or reload", () => {
  const source = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  const renderIndex = source.indexOf("ReactDOM.createRoot");
  const scheduleIndex = source.lastIndexOf("schedulePwaRegistration();");
  assert.ok(renderIndex >= 0 && scheduleIndex > renderIndex);
  assert.match(source, /requestIdleCallback\([\s\S]*PWA_REGISTRATION_IDLE_TIMEOUT_MS/);
  assert.match(source, /loadPwaUpdatePolicy\(\)\.then/);
  assert.match(readFileSync(new URL("./updatePolicy.ts", import.meta.url), "utf8"), /import\("\.\/updateCheckPolicy\.ts"\)/);
  assert.match(source, /installPwaUpdateChecks\(registration\)/);
  assert.doesNotMatch(source, /display-mode: standalone/);
  assert.doesNotMatch(source, /onRegisteredSW[\s\S]*registration\.update\(\)/);
  assert.match(source, /const notifyUpdate = \(\) => void announcePwaUpdate\(installWindow\)/);
  assert.match(source, /onNeedRefresh: notifyUpdate/);
  assert.match(source, /onNeedReload: notifyUpdate/);
  assert.doesNotMatch(source, /updateSW\(true\)|location\.(reload|replace)|activatePwaUpdate\(/);
});

test("authenticated update action contract: no fallback reload", () => {
  const source = readFileSync(new URL("../AuthenticatedApp.tsx", import.meta.url), "utf8");
  assert.match(source, /activatePwaUpdate\(/);
  assert.match(source, /setDangerousOperationActivity\(/);
  assert.match(source, /disabled=\{transferring \|\| updatingApp\}/);
  assert.match(source, /传输完成后更新/);
  assert.doesNotMatch(source, /pwa-update-banner/);
  assert.match(source, /app-update-action[\s\S]*立即更新[\s\S]*检查更新/);
  assert.doesNotMatch(source, /handleRefreshToUpdate[\s\S]*window\.location\.reload/);
});

test("logged-out install entry exposes the existing explicit update path", () => {
  const source = readFileSync(new URL("./PwaInstallEntry.tsx", import.meta.url), "utf8");
  assert.match(source, /isPwaUpdateReady\(window as PwaUpdateBrowserWindow\)/);
  assert.match(
    source,
    /setUpdateReady\(isPwaUpdateReady\([\s\S]*addEventListener\(PWA_UPDATE_READY_EVENT[\s\S]*onUpdateReady\(\)/,
  );
  assert.match(source, /removeEventListener\(PWA_UPDATE_READY_EVENT/);
  assert.match(source, /activatePwaUpdate\(window as PwaUpdateBrowserWindow\)/);
  assert.match(source, /立即更新/);
  assert.match(source, /更新服务暂不可用/);
  assert.match(source, /更新超时/);
  assert.match(source, /更新失败/);
  assert.match(source, /安装应用/);
  assert.doesNotMatch(source, /window\.location\.reload/);
});
