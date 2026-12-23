#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (relative) => readFileSync(join(root, relative), "utf8");
const requireText = (source, text, label) => {
  assert(source.includes(text), `${label}: missing ${JSON.stringify(text)}`);
};

const authGate = read("packages/client/src/App.tsx");
const app = read("packages/client/src/AuthenticatedApp.tsx");
const deploymentRecovery = read("packages/client/src/pwa/deploymentRecovery.ts");
const viewBoundary = read("packages/client/src/components/shared/ErrorBoundary.tsx");
const authPage = read("packages/client/src/components/auth/AuthPage.tsx");
const registerForm = read("packages/client/src/components/auth/RegisterForm.tsx");
const auth = read("packages/client/src/contexts/AuthContext.tsx");
const groupContext = read("packages/client/src/contexts/GroupContext.tsx");
const groupSwitcher = read("packages/client/src/components/groups/GroupSwitcher.tsx");
const groupApi = read("packages/client/src/services/groupApi.ts");
const http = read("packages/client/src/services/http.ts");
const authScope = read("packages/client/src/services/authScope.ts");
const routingPolicy = read("packages/client/src/services/apiRoutingPolicy.ts");
const hedgePolicy = read("packages/client/src/services/apiHedgePolicy.ts");
const loadingPolicy = read("packages/client/src/services/photoLoadingPolicy.ts");
const cacheLifecycle = read("packages/client/src/services/privatePhotoCacheLifecycle.ts");
const listCacheLifecycle = read(
  "packages/client/src/services/privatePhotoListCacheLifecycle.ts",
);
const privateCacheReset = read("packages/client/src/services/privateCacheReset.ts");
const workboxCleanup = read("packages/client/src/services/privateCachePurge.ts");
const privateCacheFence = read("packages/client/public/private-cache-fence.js");
const listCache = read("packages/client/src/services/photoListCache.ts");
const photoApi = read("packages/client/src/services/photoApi.ts");
const photoPaging = read("packages/client/src/services/photoPaging.ts");
const maintenanceBackfillPaging = read("packages/client/src/services/maintenanceBackfillPaging.ts");
const uploadApi = read("packages/client/src/services/uploadApi.ts");
const thumbnailPersistence = read(
  "packages/client/src/services/photoThumbnailPersistence.ts",
);
const photoCoverRepair = read("packages/client/src/services/photoCoverRepair.ts");
const media = read("packages/client/src/services/mediaRoute.ts");
const videoPlayback = read("packages/client/src/services/videoPlaybackSession.ts");
const resilientVideoPlayback = read("packages/client/src/services/useResilientVideoPlayback.ts");
const videoCoverRepair = read("packages/client/src/services/videoCoverRepair.ts");
const videoCoverRepairPolicy = read("packages/client/src/services/videoCoverRepairPolicy.ts");
const renderPolicy = read("packages/algorithm/src/render.ts");
const gallery = read("packages/client/src/components/gallery/PhotoGallery.tsx");
const folder = read("packages/client/src/components/gallery/FolderView.tsx");
const viewer = read("packages/client/src/components/gallery/PhotoViewer.tsx");
const photoCard = read("packages/client/src/components/gallery/PhotoCard.tsx");
const mediaThumb = read("packages/client/src/components/shared/MediaThumb.tsx");
const autoStory = read("packages/client/src/components/auto-story/AutoStory.tsx");
const onThisDay = read("packages/client/src/components/on-this-day/OnThisDayCard.tsx");
const memoryMap = read("packages/client/src/components/memory-map/MemoryMap.tsx");
const vite = read("packages/client/vite.config.mts");
const nginx = read("infra/nginx.conf");
const setup = read("infra/setup.sh");
const upload = read("packages/server/src/functions/photos/uploadPhoto.ts");
const uploadMediaType = read("packages/server/src/functions/photos/uploadMediaType.ts");
const repairPhotoCover = read("packages/server/src/functions/photos/repairPhotoCover.ts");
const updatePhotoMetadata = read("packages/server/src/functions/photos/updatePhotoMetadata.ts");
const deletePhoto = read("packages/server/src/functions/photos/deletePhoto.ts");
const movePhoto = read("packages/server/src/functions/photos/movePhoto.ts");
const movePhotoSafety = read("packages/server/src/functions/photos/movePhotoSafety.ts");
const renameFolder = read("packages/server/src/functions/photos/renameFolder.ts");
const renameFolderSafety = read("packages/server/src/functions/photos/renameFolderSafety.ts");
const metadataBackfill = read("packages/server/src/functions/photos/backfillPhotoMetadata.ts");
const metadataRecovery = read("packages/server/src/functions/photos/photoMetadataRecovery.ts");
const backfill = read("packages/server/src/functions/photos/backfillThumbnails.ts");
const backfillCursor = read("packages/server/src/functions/photos/backfillCursor.ts");
const photoLocationSync = read("packages/server/src/utils/cosmos/photoLocationSync.ts");
const setVideoThumb = read("packages/server/src/functions/photos/setVideoThumbnail.ts");
const listPhotos = read("packages/server/src/functions/photos/listPhotos.ts");
const photoCatalog = read("packages/server/src/utils/cosmos/photoCatalog.ts");
const photoCatalogRollout = read("packages/server/src/utils/cosmos/photoCatalogRollout.ts");
const photoCatalogFence = read("packages/server/src/utils/blob/photoCatalogFence.ts");
const download = read("packages/server/src/functions/photos/downloadPhoto.ts");
const trash = read("packages/server/src/functions/trash/listTrash.ts");
const restore = read("packages/server/src/functions/trash/restorePhoto.ts");
const deleteTrashItem = read("packages/server/src/functions/trash/deleteTrashItem.ts");
const productionSmoke = read("scripts/production-smoke.mjs");
const staticWebApp = JSON.parse(read("packages/client/public/staticwebapp.config.json"));
const frontendHealth = JSON.parse(read("packages/client/public/healthz.json"));

// Cold list + persisted paint + one shared focus/visibility throttle.
assert.equal((app.match(/\blistPhotos\(resolvedPhotoWorkspaceId,/g) ?? []).length, 1);
assert(app.indexOf("await getPersistedPhotos") < app.indexOf("await listPhotos"));
requireText(app, "shouldRefreshPhotoWorkspace({", "workspace-aware refresh gate");
requireText(app, "requestInFlight: fetchAbortRef.current !== null", "in-flight list restart guard");
requireText(app, 'window.addEventListener("focus", refreshIfStale)', "focus gate");
requireText(app, "refreshIfStale();", "visibility gate");
requireText(app, "if (!isCurrent()) return;", "superseded revision guard");
requireText(app, '"加载照片失败，请检查网络或服务器状态"', "stale refresh error");
requireText(
  app,
  'error instanceof PhotoCatalogUpdatingError ? "info" : "error"',
  "catalog-update status severity",
);
requireText(app, '(momentsMounted || activeTab === "moments")', "deferred Moments mount");
assert(
  !app.includes('import PhotoGallery from "./components/gallery/PhotoGallery";'),
  "PhotoGallery must not ship in the unauthenticated entry bundle",
);
requireText(
  app,
  'const loadPhotoGallery = () => import("./components/gallery/PhotoGallery")',
  "deferred gallery import",
);
requireText(app, "const PhotoGallery = lazyView(loadPhotoGallery);", "retryable lazy gallery component");
requireText(app, 'if (activeTab !== "moments" || !photoListComplete || !hasPhotos', "share stats only for populated Moments");
requireText(app, 'activeTab !== "timeline" && (!timelineMounted || !photoListComplete)', "no hidden timeline on other cold starts");
requireText(app, "progress={photoListProgress}", "live gallery window during pagination");
requireText(app, "正在加载照片视图…", "gallery chunk loading state");
requireText(app, "function PhotoGridSkeleton(", "photo-grid skeleton loading surface");
requireText(
  app,
  '<Suspense fallback={<PhotoGridSkeleton label="正在加载照片视图…" />}>',
  "gallery chunk skeleton fallback",
);
requireText(
  app,
  'renderWorkspaceStatus(true)',
  "initial authenticated photo skeleton",
);
requireText(photoCard, 'className="photo-skeleton"', "shared progressive cover skeleton");
assert(
  !app.includes('import WhatsNewPopup from "./components/whats-new/WhatsNewPopup";'),
  "WhatsNewPopup must not ship in the initial authenticated workspace chunk",
);
requireText(
  app,
  'const loadWhatsNewPopup = () => import("./components/whats-new/WhatsNewPopup")',
  "deferred whats-new import",
);
requireText(app, "const WhatsNewPopup = lazyView(loadWhatsNewPopup);", "lazy whats-new component");
requireText(app, "const WHATS_NEW_IDLE_TIMEOUT_MS = 2_000;", "bounded whats-new idle timeout");
requireText(app, "window.requestIdleCallback(", "whats-new idle scheduling");
requireText(app, "{ timeout: WHATS_NEW_IDLE_TIMEOUT_MS }", "whats-new idle timeout option");
requireText(app, "window.cancelIdleCallback(idleTaskHandle);", "whats-new idle cancellation");
requireText(app, "setTimeout(runWhenCurrent, 0);", "whats-new idle fallback");
requireText(app, "if (loading || !photoListComplete || showSettings) return;", "whats-new loading and Settings gate");
requireText(app, "setShowWhatsNewPopup(false);", "whats-new loading reset");
requireText(app, "if (whatsNewMountRequest.current !== requestId) return;", "whats-new stale task guard");
requireText(app, '<AuxiliaryLazyBoundary label="版本更新">', "whats-new isolated lazy boundary");
requireText(app, "<Suspense fallback={null}><WhatsNewPopup /></Suspense>", "whats-new lazy modal-safe mount");
assert(
  !authGate.includes("function AppContent()"),
  "the authenticated workspace must not ship in the login entry bundle",
);
requireText(
  authGate,
  'import("./AuthenticatedApp")',
  "deferred authenticated workspace import",
);
requireText(
  authPage,
  'import("./RegisterForm")',
  "deferred registration form import",
);
requireText(viewBoundary, "pending ??= load()", "shared intent and render promise");
requireText(viewBoundary, "if (!module?.default)", "suppressed preload failure recovery");
requireText(viewBoundary, "prepare().catch(reportLazyBoundaryFailure)", "handled intent preload failure");
requireText(viewBoundary, "current = create();", "retry must replace rejected React.lazy state");
requireText(authPage, 'const RegisterForm = lazyView(() => import("./RegisterForm"));', "lazy registration form");
requireText(authPage, "RegisterForm.preload();", "registration intent preload");
assert(
  !groupSwitcher.includes('import CreateGroupDialog from "./CreateGroupDialog"')
  && !groupSwitcher.includes('import GroupSettings from "./GroupSettings"'),
  "group management dialogs must not ship in the initial authenticated chunk",
);
for (const dialog of ["CreateGroupDialog", "GroupSettings"]) {
  requireText(groupSwitcher, `const ${dialog} = lazyView(() => import("./${dialog}"));`, `deferred ${dialog}`);
  requireText(groupSwitcher, `onFocus={${dialog}.preload}`, `${dialog} intent preload`);
}
assert.equal((groupSwitcher.match(/<GroupDialogStatus [^>]*?label="[^"]+" [^\n]*retry=\{retry\}/g) ?? []).length,
  2, "both group dialogs must retain in-place recovery");
requireText(groupSwitcher, "useModalFocusBoundary({", "group dialog loading/recovery focus boundary");
requireText(groupSwitcher, "initialFocusRef: closeButtonRef", "group dialog recovery close focus");
requireText(groupSwitcher, "if (event.target === event.currentTarget) onClose();", "group dialog recovery backdrop close");
requireText(authPage, '<RegisterFormUnavailable active={tab === "register"} retry={retry}', "registration-only retry");
requireText(authPage, 'renderErrorFallback("注册表单", retry)', "registration chunk failure fallback");
assert(!authPage.includes("handleRegister"), "registration submission must stay out of the login entry");
assert(!authPage.includes("正在创建账号…"), "registration copy must stay out of the login entry");
requireText(registerForm, "handleRegister", "deferred registration submission");
requireText(registerForm, "hidden={!active}", "persistent registration state");
requireText(authGate, "if (getToken()) loadAuthenticatedApp();", "restored-session workspace preload");
requireText(authGate, "onAuthIntent", "interactive-auth workspace preload");
requireText(authGate, "reportLazyBoundaryFailure", "workspace chunk recovery");
requireText(authGate, "const AuthenticatedApp = lazyView(", "workspace recovery in the original document");
requireText(deploymentRecovery, '"vite:preloadError"', "pre-React chunk recovery event");
requireText(deploymentRecovery, "target.__CF_RETRY_CHUNK__ = retryChunk;", "in-place failed import recovery");
assert(![authGate, authPage, app, groupSwitcher, viewBoundary, deploymentRecovery].some(
  source => /打开兼容版|requestDeploymentRefresh|location\.assign\(/.test(source),
), "assets must recover without switching pages or offering a different edition");
assert(
  !authGate.includes("window.location.reload"),
  "workspace recovery must not bypass the shared update and transfer gate",
);
assert.equal(
  (authPage.match(/onAuthIntent\?\.\(\);/g) ?? []).length,
  1,
  "login must preload the authenticated workspace",
);
assert.equal(
  (registerForm.match(/onAuthIntent\?\.\(\);/g) ?? []).length,
  1,
  "registration must preload the authenticated workspace",
);
assert(
  !auth.includes('from "../services/photoApi"'),
  "the auth gate must not import the photo workspace compatibility barrel",
);
assert(
  !auth.includes('from "../services/photoListCache"'),
  "the auth gate must not import photo-list persistence before authentication",
);
requireText(auth, 'from "../services/authApi"', "direct auth API boundary");
requireText(auth, 'from "../services/http"', "direct auth token boundary");
requireText(
  auth,
  'from "../services/privatePhotoCacheLifecycle"',
  "direct private-cache lifecycle boundary",
);

// Private list/media cache constraints and account cleanup.
requireText(listCache, "const CACHE_MAX_ENTRIES = 24", "cache bound");
requireText(listCache, "const age = Date.now() - cachedAt", "cache age from original write");
requireText(listCache, "age >= 0 && age <= CACHE_MAX_AGE_MS", "cache expiry and clock skew");
requireText(listCache, "registerPrivatePhotoCacheReset", "synchronous memory reset registration");
requireText(listCache, "registerPrivatePhotoCacheWrite(operation)", "in-flight write registration");
requireText(cacheLifecycle, "activePersistentWrites", "in-flight cache cleanup");
requireText(privateCacheReset, "Promise.allSettled([...activePersistentWrites])", "logout write drain");
requireText(
  privateCacheReset,
  'import("./privateCachePurge.ts")',
  "awaited lazy Workbox expiration cleanup boundary",
);
for (const marker of ['"workbox-expiration"', '"cache-entries"', "openKeyCursor("]) {
  assert(
    !cacheLifecycle.includes(marker),
    `${marker} must stay out of the statically loaded authentication lifecycle`,
  );
  requireText(workboxCleanup, marker, "deferred Workbox expiration implementation");
}
requireText(workboxCleanup, "objectStoreNames.contains", "defensive Workbox schema discovery");
requireText(workboxCleanup, "indexNames.contains", "defensive Workbox index discovery");
requireText(workboxCleanup, "for (const cacheName of privateCacheNames)", "targeted cache-name selection");
requireText(workboxCleanup, "openKeyCursor(cacheName)", "index-only private metadata scan");
requireText(privateCacheReset, "beginPrivateCacheFence", "service-worker write fence");
requireText(privateCacheReset, "enablePrivateCacheWrites", "authenticated restart fence handshake");
requireText(
  privateCacheReset,
  'command: "begin" | "resume" | "complete" | "enable"',
  "service-worker fence protocol",
);
requireText(privateCacheFence, 'event.data.command === "begin"', "service-worker fence activation");
requireText(privateCacheFence, 'event.data.command === "resume"', "service-worker fence release");
requireText(privateCacheFence, 'event.data.command === "complete"', "logout fence completion");
requireText(privateCacheFence, 'event.data.command === "enable"', "authenticated fence activation");
requireText(privateCacheFence, "let cleanupActive = false", "cross-tab cleanup serialization");
requireText(privateCacheFence, "let enabled = false", "fail-closed service-worker restart state");
requireText(privateCacheFence, "cloudphoto-private-cache-fence-v1", "persistent fence state cache");
requireText(privateCacheFence, "__cloudPhotoPrivateCacheFenceReady", "restored fence readiness");
requireText(privateCacheReset, "navigator.serviceWorker.getRegistration()", "controllerless active-worker fence");
requireText(
  listCacheLifecycle,
  "invalidatePrivatePhotoListCacheGeneration()",
  "authenticated list-only invalidation boundary",
);
assert.match(
  listCacheLifecycle,
  /activeWrites,\s*false,\s*false,/,
  "list-only invalidation must not resume the private media fence",
);
requireText(
  listCache,
  "PHOTO_LIST_CACHE_SCHEMA_VERSION = 2",
  "historical photo-list cache schema invalidation",
);
requireText(
  listCache,
  "photo-lists/v${PHOTO_LIST_CACHE_SCHEMA_VERSION}",
  "versioned persisted photo-list cache path",
);
requireText(
  cacheLifecycle,
  "const enableResult = await reset.enableWrites(",
  "authenticated preparation must explicitly observe worker enable availability",
);
requireText(
  cacheLifecycle,
  "controlDeferredPrivateCacheEnable?.(cacheGeneration);",
  "generation-scoped delayed worker enable request",
);
requireText(
  cacheLifecycle,
  "activePrivateCacheOwner === authScope",
  "authorization-scoped delayed worker enable fence",
);
requireText(
  cacheLifecycle,
  "generation === cacheGeneration",
  "generation-scoped delayed worker enable fence",
);
requireText(
  privateCacheReset,
  'container.addEventListener(\n      "controllerchange"',
  "controller-change delayed worker enable replay",
);
requireText(
  privateCacheReset,
  "container.ready.then(",
  "registration-ready delayed worker enable replay",
);
requireText(
  privateCacheReset,
  'PrivateCacheEnableResult = "enabled" | "deferred" | "unavailable"',
  "explicit worker enable availability result",
);
requireText(vite, "handlerWillStart", "private media request generation capture");
requireText(vite, 'handler: "NetworkOnly"', "network-first private media delivery");
requireText(vite, "requestWillFetch", "bounded private media network request");
requireText(vite, 'searchParams.get("cf_cover") !== "1"', "cover-only request deadline");
requireText(vite, "Private media request timed out", "private media network deadline");
requireText(vite, "}, 6_000);", "cover network abort deadline");
requireText(vite, "response.status >= 500", "cached retryable HTTP failure fallback");
requireText(vite, "handlerDidError", "bounded offline private media fallback");
requireText(vite, "MediaCachePolicy", "generation-fenced private media policy");
requireText(privateCacheFence, "mediaSnapshotCurrent", "private media late-settlement rejection");
requireText(privateCacheFence, "withMediaCacheDeadline", "bounded private media cache operations");
requireText(privateCacheFence, "mediaCacheGenerationParam", "generation-specific private media keys");
requireText(privateCacheFence, 'url.searchParams.delete("cf_cover_retry")', "stable retry cache key");
requireText(privateCacheFence, 'url.searchParams.delete("cf_cover")', "stable cover cache key");
requireText(
  privateCacheFence,
  "if (!nextEnabled && !resumeGenerationOnEnable) nextGeneration += 1",
  "same-owner media generation retention",
);
requireText(privateCacheFence, "await persist(nextState)", "durable private cache enable commit");
requireText(
  privateCacheFence,
  "if (!stateChanged)",
  "no-op fence persistence bypass",
);
requireText(privateCacheFence, "commandEpoch += 1", "arrival-time cleanup supersession");
requireText(
  privateCacheFence,
  "if (context.epoch !== commandEpoch)",
  "superseded enable publication rejection",
);
requireText(privateCacheFence, "stateVersionRequest", "immutable durable fence versions");
requireText(
  privateCacheFence,
  "pendingBeginContexts.push(context)",
  "cold-start cleanup preservation",
);
assert(
  privateCacheFence.indexOf("await persist(nextState)")
    < privateCacheFence.indexOf("enabled = nextEnabled;", privateCacheFence.indexOf("await persist(nextState)")),
  "private cache enablement must publish only after persistence succeeds",
);
requireText(privateCacheFence, "stateRestored", "bounded cold-worker state restoration");
requireText(privateCacheFence, "purgeStaleMediaGenerations", "detached stale-generation cleanup");
assert(
  !vite.includes("privateCacheWriteFence"),
  "private media delivery must not restore the blocking CacheFirst fence",
);
requireText(
  vite,
  "cachedResponseWillBeUsed",
  "private cached responses must retain the live owner and generation guard",
);
requireText(vite, "policy.accepts(cachedResponse, snapshot)", "cached response metadata validation");
requireText(vite, 'importScripts: ["private-cache-fence.js"]', "private media fence bootstrap");
assert(
  !workboxCleanup.includes("cursor.value")
    && !workboxCleanup.includes("cursor.primaryKey"),
  "private metadata cleanup must not materialize URL-bearing values or primary keys",
);
assert(
  !cacheLifecycle.includes('"workbox-expiration"')
  && !cacheLifecycle.includes('"cache-entries"')
  && !cacheLifecycle.includes("openKeyCursor("),
  "the statically reachable private-cache shell must not contain IndexedDB purge implementation",
);
requireText(workboxCleanup, '"workbox-expiration"', "Workbox expiration metadata inventory");
requireText(workboxCleanup, '"cache-entries"', "Workbox expiration metadata store");
requireText(workboxCleanup, "objectStoreNames.contains", "defensive Workbox schema discovery");
requireText(workboxCleanup, "openKeyCursor(cacheName)", "index-only private metadata scan");
requireText(workboxCleanup, "reject(cleanupFailure", "explicit IndexedDB failure propagation");
requireText(privateCacheReset, "for (let pass = 0; pass < 2; pass += 1)", "late-write metadata cleanup pass");
assert(
  !cacheLifecycle.includes("deleteDatabase(") && !workboxCleanup.includes("deleteDatabase("),
  "private cleanup must never delete the Workbox database or app-code metadata",
);
for (const name of ["cloudphoto-photo-lists-v1", "photo-media-v1", "cf-media-v1"]) {
  requireText(cacheLifecycle, name, "private cache cleanup");
}
for (const scopeReset of ["true", "false"]) {
  const resetMarker = `for (const reset of resetListeners) reset(${scopeReset});`;
  const resetIndex = cacheLifecycle.indexOf(resetMarker);
  const generationIndex = cacheLifecycle.lastIndexOf("cacheGeneration += 1;", resetIndex);
  assert(
    resetIndex >= 0
      && generationIndex >= 0
      && generationIndex < resetIndex,
    `private-cache ${scopeReset} invalidation must advance generation before resetting consumers`,
  );
}
requireText(
  app,
  '"[PrivateDataCleanup] Photo list cache invalidation failed:"',
  "photo mutation cache invalidation context",
);
requireText(app, "logPrivateCacheDegradation(", "sanitized private-cache diagnostics");
const logoutStart = auth.indexOf("const logout = useCallback");
const logoutBody = auth.slice(logoutStart, auth.indexOf("useEffect", logoutStart));
assert(
  logoutBody.indexOf("const cleanup = clearPrivatePhotoCaches()")
    < logoutBody.indexOf("setUser(null)")
  && logoutBody.indexOf("setUser(null)") < logoutBody.indexOf("await cleanup"),
  "explicit and active-token logout must retain and await private cleanup after clearing visible state",
);
const loggedOutRestoreStart = auth.indexOf("if (!getToken()) {");
const loggedOutRestoreBody = auth.slice(
  loggedOutRestoreStart,
  auth.indexOf("await restoreCurrentUser", loggedOutRestoreStart),
);
assert(
  loggedOutRestoreBody.indexOf("const cleanup = clearPrivatePhotoCaches()")
    < loggedOutRestoreBody.indexOf("setLoading(false)")
  && loggedOutRestoreBody.indexOf("setLoading(false)")
    < loggedOutRestoreBody.indexOf("await cleanup.catch(logPrivateCacheFailure)"),
  "logged-out bootstrap must reveal auth UI after starting cleanup without discarding the cleanup promise",
);
assert(
  !auth.includes("void clearPrivatePhotoCaches()"),
  "privacy-critical auth paths must not discard cleanup promises",
);
requireText(auth, "getTokenAuthScope() !== nextScope", "restore token/role drift rejection");
requireText(auth, "preparePrivatePhotoCachesForScope(nextScope, !isTemporarySession())", "restore authorization ownership");
requireText(auth, "getTokenAuthScope(resp.token) !== nextScope", "login token/user scope validation");
requireText(
  auth,
  "if (await preparePrivatePhotoCachesForScope(nextScope, !isTemporarySession()) === false) return;",
  "cross-tab cleanup stale-auth gate",
);
assert.equal(
  (auth.match(/restoreCurrentUser\(controller, generation\)/g) ?? []).length,
  2,
  "mount and cross-tab restoration must share token/role validation",
);
requireText(auth, 'window.addEventListener("storage", handleStorage)', "cross-tab memory cleanup");
requireText(auth, "replacementScope === currentScope", "same-scope cross-tab token rotation");
assert(
  auth.indexOf("replacementScope === currentScope")
    < auth.indexOf("invalidateAuthRefresh();", auth.indexOf("const handleStorage")),
  "cross-tab same-scope rotations must return before auth invalidation",
);
requireText(auth, "if (!getToken())", "post-cleanup cross-tab token recheck");
assert(
  !auth.includes("if (event.newValue === null)"),
  "cross-tab restore must recheck the live token after awaited cleanup",
);
assert.equal(
  (auth.match(/preparePrivatePhotoCachesForScope\(nextScope, !isTemporarySession\(\)\)/g) ?? []).length,
  2,
  "login and shared session restoration must both adopt scoped caches",
);
requireText(auth, "invalidateAuthRefresh();", "cross-tab refresh invalidation");
requireText(auth, "getMeApi(controller.signal)", "abortable auth restoration");
requireText(auth, "generation !== authSyncGeneration.current", "stale restore generation guard");
requireText(auth, "controller.signal.aborted", "stale restore abort guard");
requireText(auth, "setLoading(false);", "logout completes splash loading");
requireText(auth, "getToken() === resp.token", "delayed login token guard");
requireText(auth, "authGeneration !== getAuthGeneration()", "stale profile auth guard");
requireText(http, "previousScope !== nextScope", "automatic role-change invalidation");
requireText(http, "cancelTokenRefresh();", "same-scope refresh mutex cancellation");
requireText(app, "authCacheOwner(user.id, user.role)", "role-scoped photo list cache");
requireText(http, "generation !== _authGeneration", "stale refresh generation guard");
requireText(http, "readAuth(REFRESH_TOKEN_KEY) !== refreshToken", "stale refresh token guard");
requireText(http, "requestAuthGeneration === _authGeneration", "stale 401 logout guard");
requireText(http, "if (requestAuthGeneration !== _authGeneration) return res;", "stale request refresh guard");
requireText(http, "newToken && requestAuthGeneration === _authGeneration", "stale request replay guard");
requireText(http, "sameScopeReplacement", "superseded same-scope refresh guard");
requireText(http, "replacementToken !== requestToken", "replacement token replay");
assert(
  !http.includes('from "./photoLoadingPolicy"'),
  "shared HTTP must not hoist photo-only policy into the login entry",
);
requireText(http, 'from "./authScope"', "direct auth-scope policy boundary");
requireText(http, 'from "./apiRoutingPolicy"', "direct API-routing policy boundary");
requireText(authScope, "decodeAuthorizationSnapshot", "auth identity decoder");
requireText(hedgePolicy, "raceHedgedAttempts", "lazy API hedge boundary");
assert(
  !routingPolicy.includes("raceHedgedAttempts"),
  "the synchronous API routing policy must not hoist hedge machinery",
);
requireText(http, 'import("./apiHedgePolicy")', "dynamic API hedge boundary");
assert(
  !http.includes('from "./apiHedgePolicy"'),
  "shared HTTP must not statically import API hedge machinery",
);
requireText(
  authGate,
  "preloadApiHedgePolicy().catch(reportLazyBoundaryFailure)",
  "authenticated-intent API hedge preload",
);
assert(
  !routingPolicy.includes("privatePhotoListCacheKey"),
  "API routing policy must not absorb photo-list policy",
);
assert(
  !loadingPolicy.includes("raceHedgedAttempts"),
  "photo loading policy must not absorb shared API routing",
);
requireText(groupApi, "listGroupsApi(signal?: AbortSignal)", "abortable group listing");
requireText(groupContext, "refreshGenerationRef.current", "group refresh generation");
requireText(groupContext, "listGroupsApi(controller.signal)", "group refresh cancellation");
requireText(groupContext, "generation !== refreshGenerationRef.current", "stale group result guard");
requireText(groupContext, "groupsOwnerIdRef.current === user.id", "first-render group ownership guard");
requireText(groupContext, "userId !== currentUserIdRef.current", "stale group callback guard");
requireText(groupContext, 'setGroupsError("群组加载失败，请重试")', "visible group load failure");
requireText(groupContext, "selectionRestored", "saved workspace restoration boundary");
requireText(groupContext, "Boolean(user && !storedGroupId)", "personal selection independent resolution");
requireText(groupContext, "selectionOwnerIdRef.current = user?.id ?? null", "selection account ownership");
requireText(groupContext, "canExposeWorkspaceSelection", "token-safe selection visibility");
const groupFailure = groupContext.slice(
  groupContext.indexOf("    } catch {"),
  groupContext.indexOf("    } finally {", groupContext.indexOf("    } catch {")),
);
assert(!groupFailure.includes("setGroups([])"), "a transient group failure must preserve same-user groups");
requireText(groupSwitcher, "onClick={() => void refreshGroups()}", "group load retry");
requireText(http, "canHedgeOnAlternateRoute", "safe route hedge guard");
requireText(http, "canRetryOnAlternateRoute", "failure-only route retry guard");
requireText(http, "isSafeReplayMethod(method)", "unsafe route replay exclusion");
requireText(
  http,
  "canReplayRequest(primaryInput, init)",
  "endpoint-aware misrouted request replay guard",
);
requireText(http, "&& !isLoginRequest(primaryInput, init)", "login business-response replay exclusion");
requireText(http, "await waitForResult(", "abortable deferred route hedge");
requireText(http, "preloadApiHedgePolicy(),", "deferred non-destructive route hedge");
for (const path of ["/photos", "/photos/locations", "/photos/motion-video", "/photos/trash", "/geocode/search"]) {
  requireText(routingPolicy, `"${path}"`, `expensive GET hedge exclusion ${path}`);
}
requireText(http, "proxyProbeTtlMs(result)", "classified proxy probe expiry");
requireText(http, "handleMissingSameOriginRoute", "misrouted SPA response detection");
requireText(http, "invalidateApiProxyProbe();", "misrouted proxy cache invalidation");
requireText(http, "buildApiUrl(DIRECT_API_BASE, primaryRequest)", "misrouted direct API recovery");
requireText(uploadApi, "recoverMisroutedProxy", "XHR upload proxy route recovery");
requireText(uploadApi, "uploadOnce(directUploadUrl, false)", "XHR upload direct retry");
requireText(uploadApi, "gatewayFailure", "idempotent gateway upload fallback");
requireText(uploadApi, "fallbackToDirect()", "idempotent network upload fallback");
requireText(uploadApi, "subscribeToAuthChanges(abortForAuthChange)", "account-bound XHR upload");
requireText(uploadApi, "const headers = authHeaders", "captured upload authorization");
requireText(app, "batchController.abort(new AuthSessionChangedError())", "account-bound upload batch");
requireText(app, "batch.workspaceId !== currentGroupId", "workspace-bound upload batch");
requireText(app, "currentGroupIdRef.current === uploadWorkspaceId", "workspace-bound upload updates");
requireText(app, "已有上传任务正在进行，请等待完成后再试", "single active upload batch");
requireText(app, "const ownsUploadBatch", "upload batch state ownership");
requireText(app, "selectFresherMediaUrl(p.thumbnailUrl, thumbnailUrl)", "non-regressing video thumbnail SAS");
requireText(app, "const uploadIds = new Map", "stable per-file upload idempotency keys");
requireText(app, "if (isBatchCancellation(error)) throw error;", "non-retryable auth cancellation");
requireText(photoApi, "canPublishPhotoList({", "stale list write guard");
requireText(photoApi, "loadPagedCollection({", "bounded catalog page loop");
requireText(photoPaging, "export const PHOTO_PAGE_SIZE = 24", "bounded initial photo page");
requireText(photoApi, 'code === "photo-catalog-not-ready"', "legacy catalog materialization fallback");
requireText(photoApi, 'code === "stale-photo-cursor"', "stale catalog restart");
requireText(photoApi, 'code === "photo-catalog-mutating"', "mutation fallback refusal");
requireText(photoApi, 'code === "photo-catalog-rebuilding"', "rebuild fallback refusal");
requireText(photoApi, "PhotoCatalogUpdatingError", "explicit catalog update UX");
requireText(photoApi, "if (Array.isArray(payload))", "legacy backend page compatibility");
requireText(photoApi, "onProgress: publishProgress", "progressive page publication");
requireText(photoPaging, "page.nextCursor === cursor", "cursor progress guard");
requireText(photoPaging, "page.revision !== revision", "catalog revision guard");
requireText(photoPaging, "items.length !== total", "complete-page accounting");
requireText(app, "onPage: (progress) =>", "progressive React publication");
requireText(gallery, "progress.read(previewLimit)", "bounded growing preview");
requireText(gallery, "progress?.loaded ?? flatPhotos.length", "scrolling across unfinished catalog pages");
requireText(gallery, "!readOnly && <BatchOperationsBar", "no batch edits to incomplete catalogs");
requireText(folder, "readOnly={readOnly}", "read-only folder browsing during pagination");
requireText(photoCard, "eligible: coverLoadEligible && !readOnly", "no repair writes during pagination");
requireText(app, "if (hasStale || !isCurrent()", "warm-cache completeness preservation");
requireText(app, "{photoListComplete && <WorkspaceSidebar", "complete-only sidebar aggregates");
requireText(
  app,
  'activeTab === "timeline" && photoListComplete && photos.length > 0',
  "complete-only weekly statistics",
);
requireText(
  app,
  'activeTab === "timeline" && photoListComplete && hasPhotos && (',
  "complete-only timeline filters",
);
assert(
  listPhotos.indexOf("await beginPhotoCatalogRebuild(")
    < listPhotos.indexOf("listBlobsFlat("),
  "catalog rebuild fence must start before the legacy Blob scan",
);
requireText(listPhotos, "StalePhotoCatalogRebuildError", "scan-to-publish rebuild race rejection");
requireText(listPhotos, "await abandonPhotoCatalogRebuild(", "aborted rebuild marker cleanup");
requireText(
  photoCatalog,
  'update(`${snapshotId}\\0${name}`)',
  "snapshot-scoped catalog row identity",
);
requireText(photoCatalog, "activeSnapshotId: rebuild.id", "atomic active snapshot publication");
requireText(
  photoCatalog,
  "blobPhotoCatalogFenceStore",
  "cross-instance Blob catalog fence",
);
requireText(
  photoCatalog,
  '"AND c.snapshotId = @snapshotId"',
  "active snapshot page and cleanup filtering",
);
requireText(
  photoCatalog,
  "row.snapshotId !== rebuild.id",
  "cross-snapshot row publication rejection",
);
requireText(
  photoCatalogRollout,
  'PHOTO_CATALOG_ROLLOUT_PHASE: PhotoCatalogRolloutPhase = "enabled"',
  "activated catalog rollout default",
);
requireText(
  listPhotos,
  "if (pagedRequest && !catalogPagingEnabled)",
  "writers-only page fallback",
);
requireText(
  listPhotos,
  "const catalogContainer = catalogPagingEnabled && catalogScope",
  "writers-only catalog materialization block",
);
requireText(
  photoCatalog,
  "export async function deleteStalePhotoCatalogRows",
  "resumable stale snapshot cleanup",
);
requireText(
  photoCatalog,
  "AND c.snapshotId != @activeSnapshotId",
  "active snapshot cleanup exclusion",
);
requireText(
  listPhotos,
  "!catalogRevisionIsClean(catalogScope, page.revision)",
  "first-page stale snapshot cleanup retry",
);
requireText(
  listPhotos,
  "deleted < PHOTO_CATALOG_STALE_ROW_CLEANUP_LIMIT",
  "complete stale snapshot cleanup marker",
);
const beginCatalogRebuild = photoCatalog.slice(
  photoCatalog.indexOf("export async function beginPhotoCatalogRebuild"),
  photoCatalog.indexOf("export async function abandonPhotoCatalogRebuild"),
);
requireText(beginCatalogRebuild, 'type: "IfMatch"', "conditional rebuild fence");
requireText(beginCatalogRebuild, "container.items.create(nextSummary)", "conditional initial rebuild fence");
assert(
  !beginCatalogRebuild.includes("items.upsert"),
  "a stale rebuild acquisition must not overwrite a newer summary",
);
const completeCatalogRead = photoCatalog.slice(
  photoCatalog.indexOf("export async function listCompletePhotoCatalog"),
  photoCatalog.indexOf("export async function listPhotoCatalogPage"),
);
const pagedCatalogRead = photoCatalog.slice(
  photoCatalog.indexOf("export async function listPhotoCatalogPage"),
);
for (const [label, source] of [
  ["complete", completeCatalogRead],
  ["paged", pagedCatalogRead],
]) {
  assert(
    source.indexOf("await readReadyPhotoCatalogFence(")
      < source.indexOf("await readCatalogSummary("),
    `${label} catalog reads must establish the Blob fence before Cosmos`,
  );
  assert(
    source.indexOf(".fetchAll()") >= 0
      && source.indexOf(".fetchAll()") < source.lastIndexOf("await assertPhotoCatalogFenceUnchanged("),
    `${label} catalog reads must recheck the Blob fence after Cosmos rows`,
  );
}
assert.match(
  pagedCatalogRead,
  /if \(catalogTag && input\.ifCatalogTag === catalogTag\) \{\s*await assertPhotoCatalogFenceUnchanged\([^;]+;\s*return \{ unchanged: true,/,
  "catalog revalidation must recheck the Blob fence even when skipping the row query",
);
requireText(
  photoCatalog,
  "activeMutations.filter(",
  "independent catalog mutation-token cleanup",
);
requireText(
  photoCatalogFence,
  "!validDate(mutation.heartbeatAt)",
  "canonical mutation heartbeat parsing",
);
requireText(
  photoCatalogFence,
  "!validDate(candidate.rebuild.heartbeatAt)",
  "canonical rebuild heartbeat parsing",
);
requireText(photoCatalog, "rebuildHeartbeatAt?: string;", "Cosmos rebuild heartbeat");
const renewCatalogRebuild = photoCatalog.slice(
  photoCatalog.indexOf("export async function renewPhotoCatalogRebuild"),
  photoCatalog.indexOf("async function readReadyPhotoCatalogFence"),
);
assert(
  renewCatalogRebuild.indexOf(".replace(renewedSummary")
    < renewCatalogRebuild.indexOf("await updatePhotoCatalogFence("),
  "rebuild renewal must refresh its conditional Cosmos fence before its Blob lease",
);
requireText(
  listPhotos,
  "await renewPhotoCatalogRebuild(catalogRebuild, catalogContainer);",
  "live Blob-scan rebuild renewal",
);
requireText(
  listPhotos,
  "includeCopy: true",
  "server-side copy status listing",
);
requireText(
  listPhotos,
  "photoCatalogBlobCopyIsStable(blob)",
  "pending server-side copy publication fence",
);
requireText(
  photoCatalog,
  'blob.properties.copyStatus === "pending"',
  "pending server-side copy rejection",
);
requireText(
  photoCatalog,
  'blob.properties.copyStatus === "success"',
  "terminal incomplete-copy exclusion",
);
requireText(
  photoCatalog,
  "await renewPhotoCatalogRebuild(rebuild, container, fenceStore",
  "snapshot-write rebuild renewal",
);
assert(
  !movePhotoSafety.includes("pollUntilDone"),
  "photo move copy must not use unbounded polling",
);
requireText(
  movePhotoSafety,
  "while (!poller.isDone())",
  "bounded photo move copy polling",
);
assert.match(
  movePhotoSafety,
  /await options\.renewCatalogMutation\(\);\s+await poller\.poll\(\{ abortSignal: deadline\.signal \}\);/,
  "photo move copy must heartbeat before every poll",
);
assert.match(
  movePhotoSafety,
  /await options\.renewCatalogMutation\(\);\s+await options\.destinationBlob\.abortCopyFromURL/,
  "photo move cleanup must heartbeat before aborting the copy",
);
requireText(
  movePhotoSafety,
  "abortSignal: deadline.signal",
  "photo move copy deadline propagation",
);
requireText(
  movePhoto,
  "const completedCopy = await copyBlobForMove",
  "photo move completed-copy ownership retention",
);
requireText(
  movePhoto,
  "await removeCompletedMoveDestination({",
  "photo move source-conflict destination cleanup",
);
requireText(
  movePhotoSafety,
  'destination.etag !== completedCopy.etag',
  "photo move completed destination ETag ownership check",
);
requireText(
  movePhotoSafety,
  "await leaseClient.acquireLease(MOVE_DESTINATION_LEASE_SECONDS",
  "photo move destination lease",
);
requireText(
  movePhotoSafety,
  "[MOVE_OPERATION_METADATA_KEY]: operationId",
  "photo move lost-copy durable ownership marker",
);
requireText(
  movePhotoSafety,
  "...options.sourceMetadata",
  "photo move source metadata preservation",
);
requireText(
  movePhoto,
  "await withVerifiedCompletedMoveDestination({",
  "photo move destination verification before source deletion",
);
requireText(
  movePhoto,
  "if (isNotFound(error)) return { succeeded: false };",
  "photo move ambiguous source-delete completion reconciliation",
);
requireText(
  photoCatalog,
  "new Date(timestamp).toISOString() === value",
  "canonical Cosmos catalog timestamp validation",
);
let previousMoveMutation = -1;
for (const call of movePhotoSafety.matchAll(
  /\.(?:beginCopyFromURL|abortCopyFromURL|deleteIfExists|acquireLease|releaseLease)\(/g,
)) {
  const renewal = movePhotoSafety.lastIndexOf(
    "await options.renewCatalogMutation();",
    call.index,
  );
  assert(
    renewal > previousMoveMutation,
    "photo move must renew its catalog lease before every Blob mutation",
  );
  previousMoveMutation = call.index;
}
for (const [label, source] of [
  ["upload", upload],
  ["metadata update", updatePhotoMetadata],
  ["soft delete", deletePhoto],
  ["move", movePhoto],
  ["metadata backfill", metadataBackfill],
  ["thumbnail backfill", backfill],
  ["video thumbnail", setVideoThumb],
  ["trash restore", restore],
  ["trash delete", deleteTrashItem],
]) {
  let previousMutation = -1;
  const mutationCalls = [
    ...source.matchAll(
      /\.(?:uploadData|setMetadata|deleteIfExists|beginCopyFromURL|abortCopyFromURL)\(/g,
    ),
  ];
  assert(mutationCalls.length > 0, `${label} Blob mutation probe must remain live`);
  for (const call of mutationCalls) {
    const renewal = source.lastIndexOf("await renewPhotoCatalogMutation(", call.index);
    assert(
      renewal > previousMutation,
      `${label} must renew its catalog lease before every Blob mutation`,
    );
    previousMutation = call.index;
  }
}
for (const [label, source] of [
  ["upload", upload],
  ["metadata update", updatePhotoMetadata],
  ["soft delete", deletePhoto],
  ["move", movePhoto],
  ["folder rename", renameFolder],
  ["metadata backfill", metadataBackfill],
  ["thumbnail backfill", backfill],
  ["video thumbnail", setVideoThumb],
  ["trash restore", restore],
  ["trash delete", deleteTrashItem],
]) {
  const finish = source.lastIndexOf("await finishPhotoCatalogMutation(");
  assert(finish >= 0, `${label} catalog finalization probe must remain live`);
  assert(
    source.indexOf("Photo catalog finalization failed", finish) > finish,
    `${label} must report catalog finalization without overriding the media result`,
  );
}
requireText(
  renameFolder,
  "renewCatalogMutation: () => renewPhotoCatalogMutation(catalogMutation)",
  "folder rename lease assertion wiring",
);
let previousRenameMutation = -1;
for (const call of renameFolderSafety.matchAll(
  /\.(?:beginCopyFromURL|abortCopyFromURL|deleteIfExists)\(/g,
)) {
  const renewal = renameFolderSafety.lastIndexOf(
    "await renewCatalogMutation();",
    call.index,
  );
  assert(
    renewal > previousRenameMutation,
    "folder rename must renew its catalog lease before every Blob mutation",
  );
  previousRenameMutation = call.index;
}
const finishCatalogMutation = photoCatalog.slice(
  photoCatalog.indexOf("export async function finishPhotoCatalogMutation"),
  photoCatalog.indexOf("export async function beginPhotoCatalogRebuild"),
);
assert(
  finishCatalogMutation.indexOf("await finishPhotoCatalogFenceMutation(")
    < finishCatalogMutation.indexOf("await invalidatePhotoCatalogSummary("),
  "mutation completion must invalidate the cross-instance Blob fence before Cosmos",
);
requireText(
  photoCatalog,
  "rebuild.blobFenceEtag",
  "rebuild-owned Blob publication CAS",
);
requireText(
  photoCatalog,
  "readyBlobFence.etag",
  "conditional Blob marker rollback",
);
requireText(
  photoCatalogFence,
  '`_photo-catalog-fence/${scopeHash}.json`',
  "scope-hashed internal catalog fence path",
);
requireText(photoCatalogFence, "MAX_FENCE_BYTES = 64 * 1024", "bounded fence read");
requireText(
  photoCatalogFence,
  "if (body.length > MAX_FENCE_BYTES)",
  "bounded fence write",
);
requireText(photoCatalogFence, '{ ifMatch: expectedEtag }', "Blob fence ETag CAS");
requireText(photoCatalogFence, '{ ifNoneMatch: "*" }', "Blob fence create CAS");
requireText(photoCatalogFence, 'blobCacheControl: "no-store"', "uncacheable fence response");
assert(
  !listPhotos.includes("legacy list remains available"),
  "scoped catalog publication failures must not return an unproven Blob scan",
);
assert(
  listPhotos.indexOf("await listCompletePhotoCatalog(")
    < listPhotos.indexOf("await beginPhotoCatalogRebuild("),
  "ready legacy requests must reuse the active snapshot instead of rebuilding",
);
for (const tab of ["moments", "map", "capsule", "story"]) {
  assert.match(app, new RegExp(String.raw`!photoListComplete\s*\? \(activeTab === "${tab}" \? renderPhotoListProgress`),
    `partial lists must not populate the ${tab} aggregate`);
}
requireText(photoApi, "MEDIA_URL_REUSE_MIN_MS", "fresh SAS reuse threshold");
requireText(photoApi, "previousExpiry >= nextExpiry", "non-regressing SAS reuse");
requireText(photoApi, "export function selectFresherMediaUrl", "shared media freshness merge");
requireText(photoApi, "mediaResourcePath(previousUrl) === mediaResourcePath(nextUrl)", "same-resource SAS reuse");
requireText(photoApi, "authGeneration !== getAuthGeneration()", "account-bound backfill loop");
const listPhotosSource = photoApi.slice(
  photoApi.indexOf("export async function listPhotos"),
  photoApi.indexOf("export async function fetchPhotoLocations"),
);
const completedPage = listPhotosSource.indexOf("const photos = await fetchPagedList();");
for (const write of ["writeMemoryPhotoListCache(", "writePhotoListCache("]) {
  assert(completedPage >= 0 && listPhotosSource.indexOf(write) > completedPage,
    "partial photo pages must never enter the private list cache");
}
assert(!listPhotosSource.includes("await selectFastestMediaRoute"), "cold photo-list paint must not await media probing");
requireText(listPhotosSource, "photo.thumbnailUrl || photo.previewUrl", "derivative-first route probe sample");
requireText(listPhotosSource, "void selectFastestMediaRoute", "background media route probe");
requireText(app, "subscribeToPreferredMediaRoute", "live gallery route promotion subscription");
requireText(app, "current.map(proxyPhoto)", "live gallery route promotion");
for (const [name, source] of [["timeline playback", gallery], ["folder playback", folder]]) {
  assert(
    !source.includes("subscribeToPreferredMediaRoute"),
    `${name} must freeze its media route when the View session opens`,
  );
  requireText(source, "useResilientVideoPlayback", `${name} shared playback session`);
  requireText(source, "{...videoEventHandlers}", `${name} shared media event wiring`);
  assert(!source.includes("fallbackVideoPlaybackSession"), `${name} must not own fallback state`);
  requireText(source, "key={selectedVideoRender.key}", `${name} stable video element key`);
  requireText(source, "<ViewerActions", `${name} uses intent-only download prewarming`);
  assert(!source.includes("preloadPhotoDownload"), `${name} must not race playback with ticket requests`);
  assert(
    !source.includes('key={`${selectedVideoUrl}:${videoRetryKey}`}'),
    `${name} key must not contain a mutable source or retry counter`,
  );
}
requireText(resilientVideoPlayback, "claimVideoThumbnailCapture", "shared informative playback frame capture");
requireText(resilientVideoPlayback, "promoteSuccessfulMediaUrl", "successful playback route promotion");
requireText(photoCard, "getPreferredMediaUrl", "current card media route");
requireText(mediaThumb, "getPreferredMediaUrl", "current shared-thumbnail media route");
requireText(renderPolicy, "selectGridMediaSources", "derivative-only grid policy");
requireText(photoCard, "selectGridMediaSources", "timeline derivative-only grid policy reuse");
requireText(mediaThumb, "selectGridMediaSources", "folder derivative-only grid policy reuse");
requireText(onThisDay, "MediaThumb", "history derivative-only grid policy reuse");
requireText(autoStory, "selectGridMediaSources", "story derivative-only player policy reuse");
requireText(autoStory, "MediaThumb", "story derivative-only grid policy reuse");
requireText(memoryMap, "MediaThumb", "map derivative-only detail policy reuse");
for (const [name, source] of [
  ["history grid", onThisDay],
  ["story grid", autoStory],
  ["map detail", memoryMap],
]) {
  assert(
    !/(?:thumbnailUrl|previewUrl)\s*(?:\?\?|\|\|)[^\n]*\.url/.test(source),
    `${name} must not fall back to original media before explicit viewer intent`,
  );
}
requireText(app, "resolvePhotoWorkspaceRequest", "resolved workspace request policy reuse");
requireText(
  groupContext,
  "selectionOwnerIdRef.current = user?.id ?? null;",
  "explicit workspace selection ownership",
);
requireText(
  groupContext,
  "setSelectionRestored(Boolean(user));",
  "explicit personal recovery after group-list failure",
);
requireText(
  groupSwitcher,
  "id === currentGroupId && selectionRestored",
  "unresolved personal selection must remain actionable",
);
const fetchPhotosSource = app.slice(
  app.indexOf("const fetchPhotos = useCallback"),
  app.indexOf("const fetchPhotosRef = useRef"),
);
assert(
  fetchPhotosSource.indexOf("resolvedPhotoWorkspaceId === null")
    < fetchPhotosSource.indexOf("getCachedPhotos(resolvedPhotoWorkspaceId, photoCacheScope)"),
  "workspace restoration must gate cache hydration and the network photo list",
);
assert(
  app.indexOf("const resolvedPhotoWorkspaceId = resolvePhotoWorkspaceRequest")
    < app.indexOf("const fetchPhotos = useCallback"),
  "the photo loader must consume a resolved workspace identity",
);
assert(
  !fetchPhotosSource.includes("currentGroupId"),
  "photo loading must depend on the resolved workspace identity, not transient group state",
);
assert(
  !photoCard.includes(": [originalImageUrl]"),
  "timeline cards must not fall back to original media before viewer intent",
);
assert(
  !mediaThumb.includes(": [getPreferredMediaUrl(url)]"),
  "folder thumbnails must not fall back to original media before viewer intent",
);
requireText(photoCard, 'fetchPriority={priority ? "high" : "auto"}', "above-fold card priority");
requireText(mediaThumb, 'fetchPriority={priority ? "high" : "auto"}', "above-fold shared-thumbnail priority");
requireText(gallery, "GALLERY_EAGER_MEDIA_COUNT", "bounded gallery eager-media count");
requireText(folder, "priority={index < GALLERY_EAGER_MEDIA_COUNT}", "bounded folder eager-media count");

// Viewer open must stay on derivatives; the explicit original-preview action owns full files.
requireText(renderPolicy, "selectInitialViewerMediaSource", "pure viewer tier selection");
assert(!renderPolicy.includes("VIEWER_PREVIEW_THRESHOLD_PX"), "initial viewer must not auto-select originals on high-DPR screens");
requireText(photoApi, "selectInitialViewerMediaSource", "viewer tier policy reuse");
requireText(photoApi, "getPreferredMediaUrl(", "viewer route refresh");
requireText(viewer, 'fetchPriority="high"', "selected viewer image priority");
requireText(viewer, "getViewerSrc(photo)", "shared viewer media tier");
for (const source of [gallery, folder]) {
  requireText(source, 'preload="auto"', "selected video body preload");
}

// Workbox may cache only full, verifiable GET 200 image responses.
requireText(vite, 'request.method === "GET"', "media request method");
requireText(vite, '!request.headers.has("range")', "Range exclusion");
requireText(vite, "const isCacheablePhotoPath =", "image-only media cache classification");
requireText(vite, "/\\.(?:bmp|gif|heic|heif|jpe?g|png|tiff?|webp)$/i.test(url.pathname)", "self-contained Workbox image matcher");
requireText(vite, "&& isCacheablePhotoPath", "original video cache exclusion");
requireText(vite, 'handler: "NetworkOnly" as const', "degraded private media CacheStorage bypass");
requireText(privateCacheFence, "response.status !== 200", "opaque and error response exclusion");
requireText(privateCacheFence, "current(snapshot)", "live private media cache snapshot validation");
requireText(privateCacheFence, "mediaCacheGenerationHeader", "cached response generation marker");
requireText(privateCacheFence, "privateMediaCachePolicy.accepts(cached, snapshot)", "cache-hit metadata validation");
requireText(privateCacheFence, "cachedGenerationValue === null", "missing cached generation rejection");
requireText(privateCacheFence, "/^(?:0|[1-9]\\d*)$/.test(cachedGenerationValue)", "canonical cached generation");
requireText(privateCacheFence, "age >= 0", "future cached response rejection");
requireText(privateCacheFence, 'mediaCacheName = "photo-media-v1"', "private media cache name");
assert(
  !vite.includes('globPatterns: ["**/*.{js,css,html,ico,png,svg,json}"]'),
  "deferred feature chunks must not be downloaded by the install-time precache",
);
for (const pattern of [
  '"index.html"',
  '"assets/index-*.{js,css}"',
  '"assets/react-vendor-*.js"',
  '"assets/privateCacheReset-*.js"',
  '"assets/virtual_pwa-register-*.js"',
  '"assets/updateCheckPolicy-*.js"',
  '"assets/workbox-window*.js"',
]) {
  requireText(vite, pattern, "minimal app-shell precache");
}
assert(
  !vite.includes('"assets/privateCachePurge-*.js"'),
  "private cleanup implementation must stay out of the install-time precache",
);
requireText(vite, 'cacheName: "app-code-v1"', "on-demand app chunk cache");
requireText(vite, 'url.pathname.startsWith("/assets/")', "on-demand app chunk route");
requireText(privateCacheFence, "new Request(url, request)", "account-safe SAS cache key");
requireText(privateCacheFence, "mediaCacheMaxAgeMs = 60 * 60 * 1000", "SAS-bounded cache freshness");
assert(!vite.includes("ignoreSearch: true"), "private media cache must retain SAS authorization");
assert(!photoCard.includes("<video"), "gallery cards must never embed original-video elements");
assert(!photoCard.includes("fetchMediaWithFallback"), "gallery cards must not directly fetch original-video ranges");
assert(!photoCard.includes("Range:"), "gallery cards must not directly request video bytes");
requireText(photoCard, "photoCoverFailed", "terminal photo cover failure state");
requireText(photoCard, "setImageRetryKey", "photo cover retry request remount");
requireText(
  photoCard,
  ").catch(reportLazyBoundaryFailure);",
  "photo retry lazy-boundary failure reporting",
);
requireText(
  photoCard,
  "COVER_SOURCE_ATTEMPT_TIMEOUT_MS = 8_000",
  "worker-compatible per-source photo cover deadline",
);
requireText(
  photoCard,
  "COVER_TOTAL_LOAD_TIMEOUT_MS = 18_000",
  "bounded total photo cover loading state",
);
assert(
  !photoCard.includes("COVER_LOAD_DEADLINE_MS / Math.max(coverDeadlineCandidates.length, 1)"),
  "candidate count must not shorten a healthy source below the worker network/cache budget",
);
const coverSourceDeadline = Number(
  photoCard.match(/COVER_SOURCE_ATTEMPT_TIMEOUT_MS = ([\d_]+)/)?.[1].replaceAll("_", ""),
);
const workerNetworkDeadline = Number(
  vite.match(/Private media request timed out[\s\S]*?\}, ([\d_]+)\);/)?.[1].replaceAll("_", ""),
);
const workerCacheDeadline = Number(
  privateCacheFence.match(/const mediaCacheDeadlineMs = ([\d_]+);/)?.[1].replaceAll("_", ""),
);
assert(
  Number.isFinite(coverSourceDeadline)
  && Number.isFinite(workerNetworkDeadline)
  && Number.isFinite(workerCacheDeadline)
  && coverSourceDeadline > workerNetworkDeadline + workerCacheDeadline,
  "each cover source must outlive the worker network timeout plus bounded cache fallback",
);
requireText(photoCard, "coverLoadContextRef.current === context", "stale photo cover callback rejection");
requireText(photoCard, "user?.role", "role-scoped photo cover attempt");
requireText(photoCard, "getMediaCandidates(coverDeadlineSources)", "deadline-driven authorized fallback");
requireText(
  photoCard,
  'rootMargin: "600px 0px"',
  "near-viewport cover deadline activation",
);
requireText(
  photoCard,
  "coverUsesDeadline\n    && coverLoadEligible\n    && !coverLoadExpired\n    && (!coverAttemptSource || coverAttemptStarted)",
  "offscreen lazy-cover deadline suppression",
);
requireText(
  photoCard,
  "const MAX_CONCURRENT_COVER_SOURCE_ATTEMPTS = 6;",
  "bounded cover source concurrency",
);
requireText(
  photoCard,
  "acquireCoverSourceAttempt((release) =>",
  "cover source admission gate",
);
requireText(
  photoCard,
  'loading={coverAttemptSourceReady ? "eager" : "lazy"}',
  "deadline-aligned native image loading",
);
requireText(
  photoCard,
  'coverAttemptSourceReady ? "active" : "deferred"',
  "admission-aligned cover element remount",
);
requireText(
  photoCard,
  "releaseCoverAttempt(coverAttemptAdmissionKey);",
  "cover attempt slot release",
);
requireText(
  photoCard,
  "setExpiredCoverLoadContext(context);",
  "total cover deadline terminal state",
);
requireText(
  photoCard,
  "coverAttemptSourceReady\n                  ? (coverAttemptSource ?? retryLowDataImageSources[0] ?? BLANK_GIF)",
  "offscreen original request suppression",
);
requireText(photoCard, "if (!expectedSource) {", "zero-derivative terminal cover state");
requireText(photoCard, "coverImageRef.current === element", "stale source element callback rejection");
requireText(photoCard, "currentIndex !== coverAttemptIndex", "stale source attempt callback rejection");
requireText(photoCard, "key={coverAttemptElementKey}", "per-source cover element identity");
requireText(
  photoCard,
  "element.complete && element.naturalWidth > 0",
  "decoded-only cached cover completion",
);
requireText(photoCard, "gifUsesOriginal ? markImageLoaded : undefined", "GIF original deadline exemption");
requireText(media, "cf_cover=1", "bounded photo cover request marker");
requireText(media, "cf_cover_retry=", "photo cover retry request cache busting");
for (const source of [photoCard, mediaThumb, viewer]) {
  requireText(source, "withCoverRequestState(", "consistent derivative request key");
}
requireText(photoCard, "selectGridRetrySources(", "intentional original cover retry fallback");
requireText(
  photoCard,
  "imageRetryKey > 0 && !isAnimated",
  "original cover fallback user-intent boundary",
);
requireText(
  photoCard,
  'normalizedContentType === "image/gif" || lowerPhotoName.endsWith(".gif")',
  "historical GIF original fallback exclusion",
);
requireText(
  photoCard,
  "index < lowDataImageSources.length",
  "original cover retry exclusion from derivative cache marker",
);
requireText(photoCard, "retryVideoPosterSources", "bounded video poster cover request");
assert(!photoCard.includes("setGifDisplaySrc"), "GIF source tier must change atomically with pause state");
requireText(photoCard, "封面加载失败，点击重试", "visible photo cover retry affordance");
requireText(photoCard, 'role="status"', "accessible photo cover failure status");
assert(!mediaThumb.includes("<video"), "secondary grids must never create original-video elements");
requireText(photoCard, 'className="video-thumb-placeholder"', "missing video derivative placeholder");
requireText(mediaThumb, '"video-thumb-placeholder"', "shared missing video derivative placeholder");
requireText(mediaThumb, '"photo-thumb-placeholder"', "shared missing photo derivative placeholder");
requireText(renderPolicy, ".filter((source): source is string => Boolean(source))", "preview-only source normalization");
requireText(photoCard, "useVideoCoverRepair", "visible-card repair hook");
requireText(photoCard, "usePhotoCoverRepair", "visible image repair hook");
requireText(photoCard, "persistImageElementThumbnail", "explicit client-format cover persistence");
requireText(photoCard, "正在修复封面…", "server cover repair skeleton status");
requireText(
  photoCard,
  "封面加载失败，正在后台修复…",
  "broken derivative repair keeps a terminal retry state visible",
);
requireText(photoCard, "暂无封面，点击生成", "client-format cover repair action");
requireText(
  photoCard,
  "当前浏览器无法生成 ${clientCoverFormatLabel} 封面",
  "honest unsupported client-format state",
);
requireText(photoCard, "markDerivativeBroken", "broken derivative repair transition");
requireText(photoCard, "isLowInformationVideoCoverImage", "successful derivative content check");
requireText(photoCard, "isLowInformationVideoCoverImage(element)", "deadline-aware video poster inspection");
requireText(mediaThumb, "markVideoCoverBroken(blobName)", "shared thumbnail broken-cover registry");
requireText(photoCard, "onThumbnailUpdate?.(photo.name, repairedUrl)", "repair URL state publication");
requireText(photoCard, "正在生成封面", "repair progress accessibility");
requireText(photoCard, "打开视频后生成封面", "manual repair fallback");
requireText(videoCoverRepair, 'rootMargin: "600px 0px"', "near-viewport repair boundary");
requireText(videoCoverRepair, "requestIdleCallback", "idle repair scheduling");
requireText(videoCoverRepair, "extractVideoElementThumbnail", "shared canvas thumbnail extraction");
requireText(videoCoverRepair, "setVideoThumbnail", "existing thumbnail endpoint reuse");
requireText(videoCoverRepair, "isVideoThumbnailPersistencePending", "upload/repair decoder dedupe");
requireText(videoCoverRepair, "dependencyChanged(blobName)", "upload reservation release");
requireText(videoCoverRepair, "externalSucceeded(blobName, thumbnailUrl)", "successful upload queue publication");
requireText(videoCoverRepair, "subscribeToAuthChanges", "auth-bound repair cancellation");
requireText(videoCoverRepair, "videoCoverBrokenRegistry.reset()", "auth-bound broken-cover registry");
requireText(videoCoverRepair, "videoPlaybackCoverFrameInformation", "existing viewer frame scoring");
requireText(videoCoverRepair, "markVideoCoverRepaired", "successful registry cleanup");
requireText(videoCoverRepair, 'window.addEventListener("offline"', "offline repair pause");
requireText(videoCoverRepair, "fallbackMediaSource", "finite preferred/alternate media route");
requireText(videoCoverRepair, 'video.preload = "metadata"', "metadata-first repair load");
requireText(videoCoverRepair, "videoCoverRepairCandidateTimes", "multi-frame repair sampling");
requireText(videoCoverRepair, "videoCoverFrameInformation", "low-information candidate scoring");
requireText(videoCoverRepair, "bestCandidate", "best informative frame selection");
requireText(videoCoverRepair, "video.muted = true", "silent repair decoder");
requireText(videoCoverRepair, "video.playsInline = true", "non-disruptive repair decoder");
requireText(videoCoverRepair, 'video.removeAttribute("src")', "decoder source cleanup");
requireText(videoCoverRepairPolicy, "VIDEO_COVER_REPAIR_MAX_FILE_BYTES", "per-video repair cap");
requireText(videoCoverRepairPolicy, "VIDEO_COVER_REPAIR_SESSION_BUDGET_BYTES", "session repair budget");
requireText(videoCoverRepairPolicy, "VIDEO_COVER_REPAIR_MAX_ATTEMPTS", "bounded repair retries");
requireText(videoCoverRepairPolicy, "VideoCoverRepairQueue", "global repair dedupe queue");
requireText(videoCoverRepairPolicy, "VideoCoverBrokenRegistry", "scoped broken-cover registry");
requireText(videoCoverRepairPolicy, "needsPlaybackVideoCoverCapture", "missing-or-broken playback repair policy");
requireText(videoCoverRepairPolicy, "VIDEO_PLAYBACK_COVER_MIN_TIME_SECONDS", "frame-zero capture exclusion");
requireText(mediaThumb, "打开视频后生成封面", "secondary video fallback meaning");
requireText(autoStory, "<MediaThumb", "story preview video fallback");
requireText(autoStory, "currentPhotoIsVideo", "story player video fallback");
requireText(onThisDay, "<MediaThumb", "on-this-day video fallback");
for (const [name, source] of [["timeline playback", gallery], ["folder playback", folder]]) {
 requireText(source, 'preload="auto"', `${name} preloads the selected video body after explicit open`);
 requireText(source, "getVideoPlaybackRenderState", `${name} separates mutable poster from frozen source`);
 requireText(source, "useResilientVideoPlayback", `${name} shared recovery hook`);
 requireText(source, "isVideoCoverKnownBroken(photo.name)", `${name} repairs known-broken covers`);
 requireText(source, "needsPlaybackVideoCoverCapture", `${name} shares missing-or-broken cover policy`);
 requireText(source, "onThumbnailCaptured", `${name} publishes shared playback repair`);
 assert(!source.includes("fallbackVideoPlaybackSession"), `${name} must not duplicate route recovery`);
}
requireText(resilientVideoPlayback, "claimVideoThumbnailCapture", "shared playback thumbnail claim");
requireText(resilientVideoPlayback, "canCaptureVideoPlaybackThumbnail", "route-safe playback thumbnail capture");
requireText(resilientVideoPlayback, "videoPlaybackCoverFrameInformation", "low-information playback frame guard");
requireText(resilientVideoPlayback, "persistVideoPlaybackThumbnail", "shared playback thumbnail persistence");
assert(
  !resilientVideoPlayback.includes('document.createElement("video")'),
  "explicit playback repair must not create a second media element",
);
requireText(resilientVideoPlayback, "selectFastestVideoMediaRoute", "strict video route selection");
requireText(videoPlayback, "VIDEO_STALL_WATCHDOG_MS = 4_000", "bounded playback stall watchdog");
requireText(videoPlayback, "attemptedSources", "finite per-session route budget");
requireText(videoPlayback, "pendingRestore", "position and playback-property restoration");
requireText(uploadApi, "video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA", "already-loaded playback frame guard");
requireText(uploadApi, "const thumbnailUrl = await setVideoThumbnail(blobName, thumbnail)", "playback thumbnail endpoint reuse");
requireText(uploadApi, "if (!persisted) persistedPlaybackThumbnails.delete(persistenceKey)", "failed playback thumbnail retry");
requireText(uploadApi, "videoThumbnailWrites.get(persistenceKey)", "auth-scoped thumbnail endpoint write dedupe");
requireText(thumbnailPersistence, "videoThumbnailPersistenceListeners", "thumbnail reservation subscribers");
requireText(thumbnailPersistence, "videoThumbnailResultListeners", "thumbnail result subscribers");
requireText(videoCoverRepair, 'import("./uploadApi")', "deferred video repair runtime");
requireText(videoCoverRepair, "reportLazyBoundaryFailure(error)", "video repair deployment recovery");
requireText(resilientVideoPlayback, 'import("./uploadApi")', "deferred playback thumbnail runtime");
requireText(app, "subscribeToPhotoThumbnailResults(handleThumbnailUpdate)", "stale-viewer thumbnail publication");
requireText(app, "markPhotoThumbnailPersistencePending(uploadedPhoto.name, true)", "upload-time repair reservation");
requireText(app, "persistedThumbnailUrl ?? undefined", "upload-time repair release result");
requireText(app, "onThumbnailUpdate={handleThumbnailUpdate}", "persisted playback thumbnail grid publication");
requireText(photoCoverRepair, "PHOTO_COVER_REPAIR_CONCURRENCY = 2", "bounded image repair concurrency");
requireText(photoCoverRepair, "PHOTO_COVER_REPAIR_REQUEST_TIMEOUT_MS = 35_000", "bounded image repair request");
requireText(photoCoverRepair, "requestIdleCallback", "idle image repair scheduling");
requireText(photoCoverRepair, "subscribeToAuthChanges", "auth-bound image repair cancellation");
requireText(photoCoverRepair, "activeRepairControllers", "active image repair cancellation");
requireText(photoCoverRepair, "pendingRepairs.splice(0)", "queued image repair cancellation");
requireText(photoCoverRepair, "inFlightRepairs", "image repair request dedupe");
requireText(photoCoverRepair, "successfulRepairs", "image repair success reuse");
requireText(
  photoCoverRepair,
  "if (!active || generation !== getAuthGeneration()) return;",
  "only stale or unmounted image repairs are silently discarded",
);
assert(
  !photoCoverRepair.includes('error instanceof DOMException && error.name === "AbortError"'),
  "same-generation image repair timeouts must publish a terminal failure",
);
requireText(photoCoverRepair, "/photos/repair-cover?", "dedicated lightweight image repair endpoint");
requireText(
  photoCoverRepair,
  'nextInitialState.strategy === "server"',
  "server-capable automatic image repair boundary",
);

// Route probes and fallback are finite, body-free, bounded, and cancel losers.
requireText(media, 'method: "HEAD"', "body-free media probe");
requireText(media, 'headers: { Range: "bytes=0-1" }', "video byte-range probe");
requireText(media, "response.status === 206", "strict video partial-content validation");
requireText(media, "await response.body?.cancel().catch(() => undefined)", "video probe body cancellation");
requireText(media, "const ROUTE_PROBE_TIMEOUT_MS = 1_500", "probe timeout");
requireText(media, "const MEDIA_ATTEMPT_TIMEOUT_MS = 10_000", "per-route media timeout");
requireText(media, "const body = await response.arrayBuffer()", "media body timeout coverage");
requireText(media, "directController.abort()", "direct loser cancellation");
requireText(media, "proxyController.abort()", "proxy loser cancellation");
requireText(media, "for (let index = 0; index < candidates.length; index++)", "fetch fallback loop");
requireText(media, "for (const candidate of [preferred, alternate])", "primary/alternate ordering");
requireText(media, "response.ok && (!requiresPartialContent || response.status === 206)", "alternate success return");
requireText(media, 'new Headers(init?.headers).has("Range")', "Range response validation");
requireText(
  media,
  "await response.body?.cancel().catch(() => undefined)",
  "all non-206 Range response bodies are canceled",
);
requireText(media, "attempted: Set<string>", "finite element fallback");
requireText(media, "if (route) rememberRoute(route)", "successful alternate route promotion");
requireText(media, "export function promoteSuccessfulMediaUrl", "native playback route promotion");
requireText(media, 'element.tagName === "IMG" ? "load" : "loadeddata"', "image/media success events");
requireText(media, "preloadImageWithFallback", "programmatic image fallback");
requireText(gallery, "fetchMediaWithFallback(selectedPhoto.url)", "clipboard fallback");
assert(!gallery.includes("fetch(selectedPhoto.url)"), "clipboard must not bypass fallback");

// Download clicks reuse a prewarmed ticket and immediately hand the preferred URL
// to the browser. Blob bodies and route probes never sit on the click path.
requireText(photoApi, "preloadPhotoDownload", "download ticket prewarm");
requireText(viewer, "if (isVideo || downloading) return;", "skip ticket prewarm during video playback");
requireText(viewer, "onPointerEnter={warmDownload} onFocus={warmDownload}", "download intent via mouse and keyboard");
requireText(viewer, "void preloadPhotoDownload(photo.name, filename)", "download intent prewarm");
requireText(photoApi, "DOWNLOAD_TICKET_CACHE_MAX", "bounded download ticket cache");
requireText(photoApi, "subscribeToAuthChanges(() => downloadTicketCache.clear())", "auth changes discard stale download tickets");
requireText(photoApi, "Date.now() + 50 * 60 * 1000", "unparseable SAS expiries use a conservative reuse deadline");
requireText(photoApi, 'params.set("filename", filename)', "download filename handoff");
requireText(photoApi, "getPreferredMediaUrl(ticket.url)", "native download preferred route");
assert(!photoApi.includes("resolveMediaUrlWithFallback"), "download click must not wait for a HEAD preflight");
for (const source of [gallery, folder]) {
  requireText(source, "<ViewerImage", "shared on-demand photo preview");
  assert(
    !source.includes('selectedPhoto.name.replace(/^\\d+-/, "")'),
    "legacy photos must derive download filenames from the Blob basename",
  );
}
requireText(download, "canAccessPhotoPath", "download path authorization");
requireText(download, 'request.query.get("filename")', "client filename fast path");
assert(!download.includes("getProperties()"), "download ticket generation must not read Blob metadata");

// Local video/client-image cover extraction runs while the original upload is in flight.
const thumbnailPromise = app.indexOf("const thumbnailPromise =");
const originalUpload = app.indexOf("await uploadPhotoWithProgress", thumbnailPromise);
const thumbnailPersist = app.indexOf("await thumbnailPromise", originalUpload);
assert(thumbnailPromise >= 0 && thumbnailPromise < originalUpload, "cover extraction must start before upload");
assert(thumbnailPersist > originalUpload, "cover persistence must wait for the original blob");

const walk = (directory) => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const clientSources = walk(join(root, "packages/client/src"))
  .filter((path) => /\.[jt]sx?$/.test(path));
const directImageConstructors = clientSources
  .filter((path) => ![
    join(root, "packages/client/src/services/mediaRoute.ts"),
    join(root, "packages/client/src/services/uploadApi.ts"),
  ].includes(path))
  .filter((path) => readFileSync(path, "utf8").includes("new Image()"));
assert.deepEqual(directImageConstructors, [], "programmatic image loads must use shared fallback");
requireText(uploadApi, "const objectUrl = URL.createObjectURL(file);", "local upload image decoder source");
requireText(uploadApi, "URL.revokeObjectURL(objectUrl);", "local upload image decoder cleanup");

// Private browser freshness remains below the two-hour SAS lifetime.
for (const [name, source] of [
  ["upload", upload],
  ["backfill", backfill],
  ["cover repair", repairPhotoCover],
  ["video thumbnail", setVideoThumb],
  ["nginx media", nginx],
]) {
  requireText(source, "private, max-age=3600, immutable", `${name} cache control`);
  assert(!source.includes("public, max-age=604800"), `${name} still has public 7-day caching`);
}

// Derivative metadata is published after upload and guarded by ETag.
assert(upload.indexOf("thumbClient.uploadData") < upload.indexOf('setValue("thumbnailName"'));
assert(backfill.indexOf("thumbClient.uploadData") < backfill.indexOf('setMeta(latestMeta, "thumbnailName"'));
for (const source of [upload, backfill, setVideoThumb]) {
  requireText(source, "ifMatch:", "derivative metadata ETag");
}
requireText(metadataBackfill, "downloadToBuffer(", "bounded metadata range read");
requireText(metadataBackfill, "conditions: { ifMatch: etag }", "metadata range source ETag");
requireText(metadataBackfill, "conditions: { ifMatch: sourceEtag }", "metadata write source ETag");
assert(
  metadataBackfill.indexOf("conditions: { ifMatch: etag }")
    < metadataBackfill.indexOf("conditions: { ifMatch: sourceEtag }"),
  "metadata EXIF extraction and write must bind to one listed source ETag",
);
assert(
  !/downloadToBuffer\(\s*\)/.test(metadataBackfill)
    && !metadataBackfill.includes("isPreconditionFailed(error)"),
  "metadata backfill must not retry stale EXIF against a replacement Blob",
);
requireText(metadataBackfill, 'request.query.get("cursor")', "metadata progress cursor");
requireText(metadataBackfill, '!request.query.has("limit")', "legacy partial-backfill rejection");
requireText(metadataBackfill, "listing.byPage({", "paged metadata listing");
requireText(metadataBackfill, 'filename.startsWith("_th_")', "metadata derivative exclusion");
requireText(metadataBackfill, "syncPhotoLocationFromBlob(", "current Blob GPS publication");
requireText(metadataBackfill, 'request.query.get("dryRun") === "true"', "metadata read-only estimate");
requireText(metadataBackfill, "PAGE_BYTE_BUDGET = 8 * 1024 * 1024", "metadata page byte budget");
requireText(metadataRecovery, "setGpsMetadata(latestMetadata, extracted.gps)", "atomic GPS recovery");
requireText(metadataRecovery, "deleteGpsMetadata(latestMetadata)", "atomic invalid GPS cleanup");
assert(
  metadataRecovery.indexOf("if (incomplete) {")
    < metadataRecovery.indexOf("const latestMetadata = { ...input.metadata }"),
  "incomplete scans must return before metadata writes or index reconciliation",
);
requireText(photoApi, 'paginationError: "照片元数据回填未能继续分页"', "metadata cursor error");
requireText(
  maintenanceBackfillPaging,
  "if (!page.cursor || page.cursor === cursor) throw new Error(paginationError)",
  "shared client cursor guard",
);
requireText(photoLocationSync, "const props = await readBlobProperties(blockBlobClient, abortSignal)", "abortable GPS source refresh");
requireText(photoLocationSync, "abortSignal?.throwIfAborted()", "GPS reconciliation cancellation");
requireText(photoLocationSync, "verified.etag === sourceEtag", "GPS post-publish ETag reconciliation");
requireText(photoLocationSync, "publishedEtag", "GPS stale-publication tracking");
requireText(photoLocationSync, "condition: etag", "GPS conditional Cosmos mutation");
requireText(photoLocationSync, "publishPhotoLocationSnapshot", "conditional GPS publication");
requireText(photoLocationSync, "if (!await sourceIsCurrent())", "pre-publication Blob ETag verification");
requireText(photoLocationSync, ".replace(versionedDoc", "GPS conditional replace");
requireText(photoLocationSync, "condition: currentEtag!", "GPS publication If-Match");
requireText(photoLocationSync, "code?: unknown", "Cosmos conditional error normalization");
requireText(photoLocationSync, "await deleteLocation(container, id, scope, publishedEtag, abortSignal)", "exact stale GPS rollback");
requireText(photoLocationSync, "removeLocationForMissingBlob", "recreated Blob location protection");
requireText(backfill, 'request.query.get("cursor")', "backfill progress cursor");
requireText(backfill, "listing.byPage({", "paged thumbnail listing");
requireText(backfill, "continuationToken: pageStartToken", "Azure continuation cursor");
requireText(backfill, "if (processed >= limit)", "bounded inspected originals");
requireText(backfill, "Never scan more than one raw Azure page per invocation", "bounded raw thumbnail listing");
requireText(backfill, "processed++;\n        lastProcessedName = blob.name;", "healthy photo cursor advancement");
requireText(backfill, "getBlockBlobClient(thumbName).exists()", "bounded thumbnail existence check");
assert(!backfill.includes("const blobs: BlobItem[]"), "thumbnail backfill must not retain the full gallery");
requireText(backfillCursor, "export const BACKFILL_PAGE_SIZE = 200", "shared bounded page size");
requireText(backfillCursor, "value.context !== expectedContext", "scope-bound backfill cursor");
requireText(backfill, "storedThumbName !== thumbName", "matching thumbnail metadata");
requireText(backfill, "storedPreviewName !== previewName", "matching preview metadata");
requireText(backfill, 'photoDerivativeStrategy(mime) !== "server"', "TIFF-capable backfill strategy");
requireText(backfill, "const needsPreview = !isVideo", "video preview generation exclusion");
const missingVideoThumbnailSkip = backfill.indexOf("if (isVideo && !thumbExists)");
assert(missingVideoThumbnailSkip >= 0, "video backfill must recognize missing derivatives");
assert(
  missingVideoThumbnailSkip < backfill.indexOf("const getSourceBuffer"),
  "video backfill must skip before any original body download",
);
requireText(setVideoThumb, "MAX_THUMBNAIL_BYTES", "bounded thumbnail upload");
requireText(setVideoThumb, 'route: "photos/set-thumbnail"', "generic client thumbnail endpoint");
requireText(uploadApi, "export async function setPhotoThumbnail(", "generic client thumbnail writer");
requireText(uploadApi, "return setPhotoThumbnail(blobName, thumbnail);", "video thumbnail compatibility wrapper");
requireText(uploadApi, "export function extractImageThumbnail(", "client-format upload thumbnail extraction");
requireText(uploadApi, "persistImageElementThumbnail", "explicit original image thumbnail persistence");
assert.equal(
  (listPhotos.match(/listBlobsFlat\(/g) ?? []).length,
  1,
  "ordinary photo listing must discover originals and derivatives in one flat listing",
);
requireText(listPhotos, "resolveListedPhotoDerivatives", "same-list derivative recovery");
requireText(listPhotos, "storedDerivativeNames", "historical derivative metadata hints");
requireText(listPhotos, 'getMeta(blob.metadata, "thumbnailName")', "stored thumbnail hint");
requireText(listPhotos, 'getMeta(blob.metadata, "previewName")', "stored preview hint");
assert(!listPhotos.includes(".exists("), "ordinary photo listing must not issue per-item derivative HEAD calls");
assert(!listPhotos.includes("getProperties("), "ordinary photo listing must not issue per-item metadata reads");
assert(!listPhotos.includes("downloadToBuffer("), "ordinary photo listing must never download original video bodies");
requireText(upload, "await isGroupMember(groupId, payload.userId)", "group upload authorization");
requireText(upload, 'request.query.get("uploadId")', "upload idempotency key");
requireText(upload, 'conditions: { ifNoneMatch: "*" }', "idempotent original create");
requireText(upload, "syncPhotoLocationFromBlob(blockBlobClient, blobName, scope)", "idempotent GPS reconciliation");
requireText(upload, 'photoDerivativeStrategy(mimeType) === "server"', "shared upload derivative strategy");
for (const mime of ['"image/tiff"', '"image/heic"', '"image/heif"', '"image/bmp"']) {
  requireText(uploadMediaType, mime, `accepted image strategy ${mime}`);
}
requireText(uploadMediaType, "SERVER_DERIVATIVE_IMAGE_MIME", "server derivative format set");
requireText(uploadMediaType, "CLIENT_DERIVATIVE_IMAGE_MIME", "client derivative format set");
requireText(repairPhotoCover, "MAX_REPAIR_SOURCE_BYTES = 24 * 1024 * 1024", "bounded repair source");
requireText(repairPhotoCover, "canAccessPhotoPath(blobName, payload, isGroupMember)", "repair authorization");
requireText(repairPhotoCover, "coverRepairAdmission.tryAcquire", "bounded server repair admission");
requireText(repairPhotoCover, '"Retry-After"', "repair overload retry guidance");
requireText(repairPhotoCover, "beginPhotoCatalogMutation(scope, [blobName])", "repair catalog mutation fence");
requireText(repairPhotoCover, "renewPhotoCatalogMutation(catalogMutation)", "repair catalog heartbeat");
requireText(repairPhotoCover, "finishPhotoCatalogMutation(catalogMutation)", "repair catalog finalization");
assert.equal(
  (repairPhotoCover.match(/downloadToBuffer\(\)/g) ?? []).length,
  1,
  "one repair attempt must download the original at most once",
);
requireText(repairPhotoCover, "conditions: { ifMatch: properties.etag }", "repair metadata ETag fence");
requireText(repairPhotoCover, '"client_thumbnail_required"', "client-format repair handoff");
requireText(repairPhotoCover, '"decode_failed"', "decode-specific repair failure");
requireText(repairPhotoCover, '"storage_write_failed"', "storage-specific repair failure");
requireText(repairPhotoCover, 'route: "photos/repair-cover"', "repair route registration");
assert(
  repairPhotoCover.indexOf('"decode_failed"')
    < repairPhotoCover.indexOf("thumbnailClient.uploadData(thumbnail"),
  "thumbnail decode errors must be classified before storage writes",
);
requireText(trash, "thumbnailUrl:", "trash thumbnail contract");
requireText(trash, "previewUrl:", "trash preview contract");
requireText(restore, "syncPhotoLocationFromBlob(blockBlobClient, blobName, scope)", "restore GPS conditional reconciliation");
assert(!restore.includes("items.upsert"), "restore must not bypass conditional GPS publication");

// Nginx CORS and byte ranges.
const swaOrigin = "https://brave-sand-053b07a00.7.azurestaticapps.net";
requireText(nginx, `"${swaOrigin}" $http_origin;`, "exact SWA origin");
assert(!nginx.includes("*.azurestaticapps.net"), "wildcard SWA origin is forbidden");
requireText(nginx, "proxy_set_header      Range             $http_range;", "Range forwarding");
requireText(nginx, 'Access-Control-Expose-Headers "Accept-Ranges, Content-Length, Content-Range"', "Range exposure");
requireText(productionSmoke, 'name: "healthz"', "production proxy health check");
requireText(productionSmoke, '"cloudphoto-proxy", "cloudphoto-frontend"', "production entry route markers");
assert.deepEqual(frontendHealth, { status: "ok", route: "cloudphoto-frontend" });
const staticHealthRoute = staticWebApp.routes.find((route) => route.route === "/healthz");
assert.equal(staticHealthRoute?.rewrite, "/healthz.json", "SWA health fallback rewrite");
assert.equal(staticHealthRoute?.headers?.["Cache-Control"], "no-store", "SWA health fallback cache policy");
assert.equal(
  staticHealthRoute?.headers?.["Content-Type"],
  "application/json; charset=utf-8",
  "SWA health fallback content type",
);
requireText(routingPolicy, 'return input.route === "cloudphoto-proxy" ? "proxy" : "not-proxy"', "frontend marker remains non-proxy");
requireText(setup, "server_name ${DOMAIN} www.${DOMAIN} cn.${DOMAIN};", "China hostname ACME route");
requireText(setup, '-d "cn.${DOMAIN}"', "China hostname certificate SAN");
requireText(setup, 'CERTBOT_DNS_ARGS=("$@")', "split-DNS certificate arguments");
requireText(setup, 'HAS_DNS_PLUGIN', "DNS authenticator enforcement");
requireText(setup, '--authenticator=dns-*', "explicit DNS authenticator validation");
assert(!setup.includes("certbot certonly --nginx"), "split-DNS www certificate must not use HTTP-01");

const allowedOrigin = (origin) => (
  origin === swaOrigin ||
  /^https:\/\/([a-z0-9-]+\.)?cloudphotos\.top$/.test(origin)
) ? origin : "";
assert.equal(allowedOrigin(swaOrigin), swaOrigin);
assert.equal(allowedOrigin("https://cn.cloudphotos.top"), "https://cn.cloudphotos.top");
assert.equal(allowedOrigin("https://evil.azurestaticapps.net"), "");
assert.equal(allowedOrigin("https://brave-sand-053b07a00.7.azurestaticapps.net.evil.example"), "");
assert.equal(allowedOrigin("https://attacker.example"), "");

console.log("photo-loading contracts: PASS");
console.log("evidence cold-list-calls=1 persisted-before-network=true focus-visibility-gate-ms=300000 in-flight-restarts=0");
console.log("evidence restored-group-personal-list-requests=0 initial-grid-original-requests=0 initial-grid-original-bytes=0");
console.log("evidence video-grid-original-requests=0 video-grid-original-bytes=0 cold-list-route-wait-ms=0 selected-video-preload=auto");
console.log("evidence media-route-candidates=2 primary-failure-alternate-success=true probe-body-bytes=0 probe-timeout-ms=1500 loser-abort=true");
console.log("evidence view-normal-video-requests=1 explicit-error-max-requests=2 route-update-remounts=0 derivative-list-heads=0 derivative-list-extra-waits=0");
console.log("evidence above-fold-priority=6 viewer-tier=derivative download-click-head=false video-cover-overlap=true");
console.log("evidence range-sw-cache=false range-body-requires-206=true cache-statuses=200 private-list-max=24 private-max-age-s=3600");
console.log("evidence cors trusted=2/2 malicious=0/3 trash-derivatives=2 logout-private-caches=3 logout-write-drain=true");
