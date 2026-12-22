import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  activatePwaUpdate,
  isPwaUpdateReady,
  markPwaUpdateReady,
  preparePwaUpdateForRefresh,
  PWA_UPDATE_READY_EVENT,
} from "./updatePolicy.ts";
import { setDangerousOperationActivity } from "./dangerousOperationGate.ts";

class FakePwaWindow extends EventTarget {}

test("persists update-ready state even when the event fired before listeners mounted", () => {
  const fakeWindow = new FakePwaWindow();

  markPwaUpdateReady(fakeWindow);

  assert.equal(isPwaUpdateReady(fakeWindow), true);
});

test("activates service worker only on explicit user path", async () => {
  const fakeWindow = new FakePwaWindow();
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

test("a stalled updater reports timeout without refreshing the stale client", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fakeWindow = new FakePwaWindow();
  let refreshes = 0;
  fakeWindow.__CF_SW_REGISTRATION__ = {
    update: async () => new Promise(() => {}),
    installing: null,
    waiting: null,
  };
  fakeWindow.__CF_HARD_REFRESH__ = () => {
    refreshes += 1;
  };

  const result = activatePwaUpdate(fakeWindow);
  t.mock.timers.tick(6_000);
  assert.equal(await result, "timed-out");
  assert.equal(refreshes, 0);
});

test("a delayed update check can finish, but a new transfer prevents worker activation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = new FakePwaWindow();
  const update = Promise.withResolvers();
  const registration = { update: () => update.promise, waiting: null };
  target.__CF_SW_REGISTRATION__ = registration;
  target.__CF_SW_CONTAINER__ = new EventTarget();
  const result = activatePwaUpdate(target);
  t.mock.timers.tick(2_000);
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

  assert.equal(await preparePwaUpdateForRefresh(fakeWindow), "ready");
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
  assert.equal(await preparePwaUpdateForRefresh(target), "ready");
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
  assert.equal(await preparePwaUpdateForRefresh(target), "ready");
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
  assert.match(source, /import\("\.\/pwa\/updateCheckPolicy"\)/);
  assert.match(source, /installPwaUpdateChecks\(registration\)/);
  assert.doesNotMatch(source, /display-mode: standalone/);
  assert.doesNotMatch(source, /onRegisteredSW[\s\S]*registration\.update\(\)/);
  assert.match(source, /onNeedRefresh\(\)\s*\{[\s\S]*__CF_PWA_UPDATE_READY__\s*=\s*true/);
  assert.match(source, /onNeedRefresh\(\)\s*\{[\s\S]*dispatchEvent\(new Event\(PWA_UPDATE_READY_EVENT\)\)/);
  assert.doesNotMatch(source, /onNeedRefresh\(\)\s*\{[\s\S]*updateSW\(true\)/);
  assert.doesNotMatch(source, /onNeedRefresh\(\)\s*\{[\s\S]*location\.reload/);
  assert.match(source, /onNeedReload\(\)\s*\{[\s\S]*__CF_PWA_UPDATE_READY__\s*=\s*true/);
});

test("authenticated update action contract: no fallback reload", () => {
  const source = readFileSync(new URL("../AuthenticatedApp.tsx", import.meta.url), "utf8");
  assert.match(source, /activatePwaUpdate\(/);
  assert.match(source, /setDangerousOperationActivity\(/);
  assert.match(source, /disabled=\{transferring\}/);
  assert.match(source, /传输完成后更新/);
  assert.match(source, /result === "timed-out"[\s\S]*更新超时[\s\S]*return;[\s\S]*setUpdateReady\(false\)/);
  assert.doesNotMatch(source, /handleRefreshToUpdate[\s\S]*window\.location\.reload/);
});

test("logged-out install entry exposes the existing explicit update path", () => {
  const source = readFileSync(new URL("./PwaInstallEntry.tsx", import.meta.url), "utf8");
  assert.match(source, /isPwaUpdateReady\(window as PwaUpdateBrowserWindow\)/);
  assert.match(
    source,
    /addEventListener\(PWA_UPDATE_READY_EVENT[\s\S]*isPwaUpdateReady\(window as PwaUpdateBrowserWindow\)[\s\S]*setUpdateReady\(true\)/,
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
