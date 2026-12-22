import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import "./authenticated.css";
import { listPhotos, getCachedPhotos, getPersistedPhotos, deletePhoto, movePhotoToFolder, renameFolderApi, setPhotoFavorite, listManagedShareLinks, getAuthGeneration, subscribeToAuthChanges, selectFresherMediaUrl, proxyPhoto, authCacheOwner, isAuthorizationDriftError, PhotoCatalogUpdatingError, PHOTO_PAGE_SIZE, Photo, ManagedShareLink } from "./services/photoApi";
import { invalidatePhotoListCaches } from "./services/photoListCache";
import { readPreference, writePreference } from "./services/workspacePreferences";
import { PHOTO_WORKSPACE_POLICY_MARKER, privatePhotoListCacheKey, resolvePhotoWorkspaceRequest, shouldRefreshPhotoWorkspace } from "./services/photoLoadingPolicy";
import {
  fallbackMediaSource,
  subscribeToPreferredMediaRoute,
  withCoverRequestState,
} from "./services/mediaRoute";
import { isPhotoBlobInWorkspace } from "./services/videoCoverRepairPolicy";
import { hasOpenAriaModal, isGlobalShortcutEligible } from "./keyboard/globalShortcutEligibility";
import {
  readPrivateMomentInsights,
  readPrivateMomentsDiagnostics,
} from "./services/privateMomentsStore";
import {
  registerPrivatePhotoCacheReset,
} from "./services/privatePhotoCacheLifecycle";
import {
  claimPrivateCacheDegradationNotice,
  logPrivateCacheDegradation,
} from "./services/privateCacheDegradationNotice";
import {
  markPhotoThumbnailPersistencePending,
  subscribeToPhotoThumbnailResults,
} from "./services/photoThumbnailPersistence";
import { AuthSessionChangedError } from "./services/uploadSession";
import { classifyGlobalFileIntent } from "./keyboard/globalFileIntentEligibility";
import {
  detectUploadMediaType,
  isImageUploadType,
  isVideoUploadType,
  mergeUploadedPhoto,
  normalizeExifGps,
  photoDerivativeStrategy,
} from "./uploadLocation";
import { applyAuthoritativeGpsUpdate } from "./photoGpsState";
import {
  WORKSPACE_TAB_ORDER,
  activateWorkspaceTabWithFocus,
  focusWorkspacePanel,
  getWorkspaceTabFromKey,
  isWorkspaceTab,
  workspaceTabId,
  workspaceTabPanelId,
  type ViewTab,
} from "./keyboard/workspaceTabs";
import { getHeaderVisibilityAction } from "./headerAutoHide";
import {
  formatPhotoDateTimeSeconds,
  getFirstLocalCalendarDateKey,
  getLocalCalendarDateKey,
} from "./utils/dateFormat";
import { scorePhotoImportance, MOMENTS_MAX_PHOTOS } from "@cloudphoto/algorithm";
const loadPhotoGallery = () => import("./components/gallery/PhotoGallery");
const PhotoGallery = lazy(loadPhotoGallery);
const FolderView = lazy(() => import("./components/gallery/FolderView"));
const loadWhatsNewPopup = () => import("./components/whats-new/WhatsNewPopup");
const WhatsNewPopup = lazy(loadWhatsNewPopup);
const loadShortcutsHelpDialog = () => import("./components/auth/ShortcutsHelpDialog");
const ShortcutsHelpDialog = lazy(loadShortcutsHelpDialog);
const loadInstallGuideDialog = () => import("./components/auth/InstallGuideDialog");
const InstallGuideDialog = lazy(loadInstallGuideDialog);
const loadUploadWorkflow = () => Promise.all([
  import("./services/uploadApi"),
  import("./transfer/uploadQueue"),
  import("./services/uploadRetry"),
]);
import { countActiveFilters, emptyFilter, type FilterState, type GridSize } from "./components/gallery/filterState";
import GroupSwitcher from "./components/groups/GroupSwitcher";
import WorkspaceFab from "./components/home/floating/WorkspaceFab";
import WorkspaceSidebar from "./components/home/WorkspaceSidebar";
const SettingsDialog = lazy(() => import("./components/settings/SettingsDialog"));
import { useAuth } from "./contexts/AuthContext";
import { GroupProvider, useGroup } from "./contexts/GroupContext";
import { useToast } from "./contexts/ToastContext";
import OnThisDayCard from "./components/on-this-day/OnThisDayCard";
import ErrorBoundary from "./components/shared/ErrorBoundary";
import PhotoIcon from "./components/shared/PhotoIcon";
import { focusMenuItem, handleMenuKeyDown } from "./components/shared/menuKeyboard";
import DeploymentRecoveryNotice from "./components/shared/DeploymentRecoveryNotice";
import { isScrollableModalTouchTarget, restoreFocus } from "./components/shared/modalFocus";
import { getPwaInstallGuidance } from "./pwa/installPrompt";
import { usePwaInstall } from "./pwa/usePwaInstall";
import {
  activatePwaUpdate,
  isPwaUpdateReady,
  PWA_OFFLINE_READY_EVENT,
  PWA_UPDATE_READY_EVENT,
  type PwaUpdateBrowserWindow,
} from "./pwa/updatePolicy";
import {
  consumeDeploymentRecoveryIntent,
  reportLazyBoundaryFailure,
  setDeploymentRecoveryIntentProvider,
} from "./pwa/deploymentRecovery";
import {
  hasDangerousOperation,
  setDangerousOperationActivity,
} from "./pwa/dangerousOperationGate";
import {
  createInitialVoiceTransferStates,
  getActiveVoiceTransferState,
  setVoiceTransferState,
  type VoiceTransferSource,
  type VoiceTransferState,
} from "./transfer/voiceTransferState";
import {
  createInitialBatchMutationStates,
  getActiveBatchMutation,
  getBatchMutationLabel,
  getBatchMutationPercent,
  reduceBatchMutationEvent,
  type BatchMutationEvent,
  type BatchMutationSource,
} from "./transfer/batchMutationState";
import {
  getMaintenanceBannerText,
  getMaintenanceGuardMessage,
  isMaintenanceTaskActive,
  reduceMaintenanceTaskEvent,
  type MaintenanceTaskEvent,
  type MaintenanceTaskState,
} from "./transfer/maintenanceTaskState";
import {
  getTrashMutationBannerText,
  getTrashMutationGuardMessage,
  getTrashMutationPercent,
  isTrashMutationActive,
  reduceTrashMutationEvent,
  type TrashMutationEvent,
  type TrashMutationState,
} from "./transfer/trashMutationState";
import {
  abortFolderRenameForWorkspaceDrift,
  beginFolderRename,
  createFolderRenameOperation,
  finishFolderRename,
  reduceFolderRenameEvent,
  FolderRenameWorkspaceChangedError,
  type FolderRenameGate,
  type FolderRenameOperation,
} from "./transfer/folderRenameState";
import {
  type UploadAggregateProgress,
} from "./transfer/uploadQueue";
import { getUploadProgressPercent } from "./transfer/uploadProgress";
import type { UploadRequestError } from "./services/uploadRetry";
import { hasValidGps } from "./utils/gpsCoordinates";
const MemoryMap = lazy(() => import("./components/memory-map/MemoryMap"));
const TimeCapsule = lazy(() => import("./components/time-capsule/TimeCapsule"));
const AutoStory = lazy(() => import("./components/auto-story/AutoStory"));
const AddAdminDialog = lazy(() => import("./components/auth/AddAdminDialog"));
const InviteAcceptPage = lazy(() => import("./components/invites/InviteAcceptPage"));

const SUPER_ADMIN = "zhangchi";
const INSTALL_BANNER_DISMISSED_KEY = "cf_install_banner_dismissed";
const WHATS_NEW_IDLE_TIMEOUT_MS = 2_000;
const USER_MENU_TRIGGER_ID = "user-menu-trigger";
const USER_MENU_ID = "user-menu";
let folderRenameSequence = 0;
const deploymentRecoveryIntent = consumeDeploymentRecoveryIntent();

function scheduleIdleMount(task: () => void) {
  let idleTaskHandle: number | null = null;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let cancelled = false;

  const runWhenCurrent = () => {
    if (cancelled) return;
    cancelled = true;
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }

    task();
  };

  if (typeof window.requestIdleCallback === "function") {
    idleTaskHandle = window.requestIdleCallback(() => {
      runWhenCurrent();
    }, { timeout: WHATS_NEW_IDLE_TIMEOUT_MS });
  } else {
    timeoutHandle = setTimeout(runWhenCurrent, 0);
  }

  return () => {
    if (cancelled) return;
    cancelled = true;
    if (idleTaskHandle !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleTaskHandle);
    }
    if (timeoutHandle) clearTimeout(timeoutHandle);
  };
}

function AuxiliaryLazyBoundary({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ErrorBoundary label={label} recovery>
      {children}
    </ErrorBoundary>
  );
}

class UploadWorkspaceChangedError extends Error {
  constructor() {
    super("空间已切换，上传已停止");
    this.name = "UploadWorkspaceChangedError";
  }
}

// ─── Video metadata extraction (MP4 / MOV / 3GP) ────────────────────────────
// Parses binary MP4 container to extract creation time (mvhd box) and GPS
// coordinates (©xyz atom inside udta box). Reads only the first 8 MB so
// large video files are handled efficiently.
async function extractVideoMetadata(file: File): Promise<{ takenAt?: string; gpsLat?: string; gpsLon?: string }> {
  try {
    const ab = await file.slice(0, Math.min(file.size, 8 * 1024 * 1024)).arrayBuffer();
    const u8 = new Uint8Array(ab);
    const dv = new DataView(ab);
    let pos = 0;
    while (pos + 8 <= u8.length) {
      const boxSize = dv.getUint32(pos);
      const type = String.fromCharCode(u8[pos+4], u8[pos+5], u8[pos+6], u8[pos+7]);
      if (boxSize === 1 || boxSize < 8) break; // 64-bit or corrupt
      if (type === "moov") return _parseMoovBox(dv, u8, pos + 8, Math.min(pos + boxSize, u8.length));
      pos += boxSize;
    }
  } catch { /* best-effort */ }
  return {};
}

function _parseMoovBox(dv: DataView, u8: Uint8Array, start: number, end: number) {
  let takenAt: string | undefined;
  let gpsLat: string | undefined;
  let gpsLon: string | undefined;
  let pos = start;
  while (pos + 8 <= end) {
    const boxSize = dv.getUint32(pos);
    if (boxSize < 8 || pos + boxSize > end) break;
    const type = String.fromCharCode(u8[pos+4], u8[pos+5], u8[pos+6], u8[pos+7]);
    if (type === "mvhd" && !takenAt) {
      // QuickTime epoch is 1904-01-01; offset to Unix epoch = 2082844800 s
      const QT = 2082844800;
      const ver = u8[pos + 8];
      const qtSec = ver === 1
        ? dv.getUint32(pos + 12) * 4294967296 + dv.getUint32(pos + 16)
        : dv.getUint32(pos + 12);
      const d = new Date((qtSec - QT) * 1000);
      if (!isNaN(d.getTime()) && d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
        const p = (n: number) => String(n).padStart(2, "0");
        takenAt = `${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
      }
    }
    if (type === "udta") {
      // Search for ©xyz atom (0xa9 0x78 0x79 0x7a) inside udta
      let p2 = pos + 8;
      while (p2 + 8 <= pos + boxSize) {
        const s2 = dv.getUint32(p2);
        if (s2 < 8 || p2 + s2 > pos + boxSize) break;
        if (u8[p2+4] === 0xa9 && u8[p2+5] === 0x78 && u8[p2+6] === 0x79 && u8[p2+7] === 0x7a && p2 + 12 < p2 + s2) {
          // data: 2-byte length + 2-byte language + ISO-6709 GPS string
          const str = new TextDecoder("utf-8", { fatal: false }).decode(u8.slice(p2 + 12, p2 + s2));
          const m = str.match(/([+-]\d+\.?\d*)([+-]\d+\.?\d*)/);
          if (m) {
            const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
            if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) { gpsLat = String(lat); gpsLon = String(lon); }
          }
        }
        p2 += s2;
      }
    }
    pos += boxSize;
  }
  return { takenAt, gpsLat, gpsLon };
}
// ────────────────────────────────────────────────────────────────────────────

// Computed once at module load — avoids recalculating on every render
type SettingsEntryTab = "profile" | "security" | "trash" | "diagnostics" | "app";
type SettingsFocusTarget = "overview" | "managed-shares" | "diagnostics";
type QuickDateFilter = "today" | "last7Days" | "thisWeek" | "thisMonth";

const QUICK_DATE_FILTER_OPTIONS: ReadonlyArray<{ key: QuickDateFilter; label: string; title: string }> = [
  { key: "today", label: "今天", title: "今天（本地自然日）" },
  { key: "last7Days", label: "近 7 天", title: "近7天（含今天）" },
  { key: "thisWeek", label: "本周", title: "本周（周一至周日）" },
  { key: "thisMonth", label: "本月", title: "本月（月初至月末）" },
];

function getPhotoUploadDateKey(photo: Photo) {
  return getFirstLocalCalendarDateKey(photo.createdAt, photo.lastModified);
}

function getPhotoSortDateKey(photo: Photo, sortKey: "taken" | "uploaded") {
  return sortKey === "uploaded"
    ? getPhotoUploadDateKey(photo)
    : getFirstLocalCalendarDateKey(photo.takenAt, photo.createdAt, photo.lastModified);
}

function getPhotoUploadTimestamp(photo: Photo) {
  for (const value of [photo.createdAt, photo.lastModified]) {
    if (!value) continue;
    const timestamp = new Date(value).getTime();
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return 0;
}

function latestPhoto(photos: Photo[], matches?: (photo: Photo) => boolean) {
  let latest: Photo | undefined;
  let latestTime = -Infinity;
  for (const photo of photos) {
    if (matches && !matches(photo)) continue;
    const time = getPhotoUploadTimestamp(photo);
    if (time > latestTime) {
      latest = photo;
      latestTime = time;
    }
  }
  return latest;
}

function getQuickDateRanges(referenceDate = new Date()): Record<QuickDateFilter, { dateFrom: string; dateTo: string }> {
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const mondayOffset = (today.getDay() + 6) % 7;

  return {
    today: {
      dateFrom: getLocalCalendarDateKey(today),
      dateTo: getLocalCalendarDateKey(today),
    },
    last7Days: {
      dateFrom: getLocalCalendarDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)),
      dateTo: getLocalCalendarDateKey(today),
    },
    thisWeek: {
      dateFrom: getLocalCalendarDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset)),
      dateTo: getLocalCalendarDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 6 - mondayOffset)),
    },
    thisMonth: {
      dateFrom: getLocalCalendarDateKey(new Date(today.getFullYear(), today.getMonth(), 1)),
      dateTo: getLocalCalendarDateKey(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
    },
  };
}

function ProgressivePhotoPreviewImage({
  photo,
  priority,
}: {
  photo: Photo;
  priority: boolean;
}) {
  const sources = [photo.thumbnailUrl, photo.previewUrl].map(url => url && withCoverRequestState(url));
  const source = sources.find((candidate): candidate is string => !!candidate);
  const sourceKey = sources.filter(Boolean).join("\n");
  const [failedSourceKey, setFailedSourceKey] = useState<string | null>(null);
  const [loadedSourceKey, setLoadedSourceKey] = useState<string | null>(null);

  if (!source || failedSourceKey === sourceKey) {
    return (
      <span className="photo-page-preview-placeholder" aria-label="照片缩略图生成中">
        <PhotoIcon name="image" />
      </span>
    );
  }

  return (
    <>
      {loadedSourceKey !== sourceKey && (
        <span className="photo-page-preview-skeleton" aria-hidden="true" />
      )}
      <img
        className={loadedSourceKey === sourceKey
          ? "photo-page-preview-image photo-page-preview-image--loaded"
          : "photo-page-preview-image photo-page-preview-image--loading"}
        src={source}
        alt={photo.originalName ?? "照片"}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        onLoad={() => setLoadedSourceKey(sourceKey)}
        onError={(event) => {
          setLoadedSourceKey(null);
          if (!fallbackMediaSource(event.currentTarget, sources)) {
            setFailedSourceKey(sourceKey);
          }
        }}
      />
    </>
  );
}

const PHOTO_GRID_SKELETON_COUNT = 8;

function PhotoGridSkeleton({ label = "正在加载照片封面…" }: { label?: string }) {
  return (
    <section className="photo-grid-loading" role="status" aria-live="polite" aria-busy="true">
      <span className="photo-grid-loading-label">{label}</span>
      <div className="photo-grid photo-grid--skeleton" aria-hidden="true">
        {Array.from({ length: PHOTO_GRID_SKELETON_COUNT }, (_, index) => (
          <div className="photo-grid-skeleton-card" key={index}>
            <span className="photo-grid-skeleton-cover" />
            <span className="photo-grid-skeleton-copy">
              <span className="photo-grid-skeleton-line photo-grid-skeleton-line--primary" />
              <span className="photo-grid-skeleton-line photo-grid-skeleton-line--secondary" />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function ProgressivePhotoPreview({
  photos,
  loaded,
  total,
}: {
  photos: Photo[];
  loaded: number;
  total: number;
}) {
  return (
    <section className="photo-page-preview" aria-busy="true" aria-live="polite">
      <div className="photo-page-progress" role="status">
        <span className="loading-spinner" aria-hidden="true" />
        <span>已加载 {loaded} / {total} 张，正在继续加载完整图库…</span>
      </div>
      <div className="photo-page-preview-grid" aria-label="已加载的照片预览">
        {photos.slice(0, PHOTO_PAGE_SIZE).map((photo, index) => (
          <figure className="photo-page-preview-card" key={photo.name}>
            <ProgressivePhotoPreviewImage photo={photo} priority={index < 6} />
          </figure>
        ))}
      </div>
    </section>
  );
}

interface HomeDiagnosticsSnapshot {
  localMomentsCount: number;
  persistenceStatus: "unknown" | "local-only" | "server-synced" | "server-unavailable";
  persistenceUpdatedAt?: string;
}

function AppContent() {
  const { user, logout, temporary } = useAuth();
  const photoCacheScope = user ? authCacheOwner(user.id, user.role) : "";
  const { currentGroupId, groups, groupsLoaded, selectionRestored } = useGroup();
  const resolvedPhotoWorkspaceId = resolvePhotoWorkspaceRequest({
    groupsLoaded,
    selectionRestored,
    groupId: currentGroupId,
  });
  const resolvedPhotoWorkspaceKey = resolvedPhotoWorkspaceId === null
    ? null
    : privatePhotoListCacheKey(resolvedPhotoWorkspaceId, photoCacheScope);
  const currentGroupIdRef = useRef(currentGroupId);
  currentGroupIdRef.current = currentGroupId;
  const resolvedPhotoWorkspaceIdRef = useRef(resolvedPhotoWorkspaceId);
  resolvedPhotoWorkspaceIdRef.current = resolvedPhotoWorkspaceId;
  const showToast = useToast();
  useEffect(() => {
    if (temporary) showToast("临时登录：关闭或刷新此页面后需重新登录。", "info");
  }, [showToast, temporary]);
  const reportPrivateCacheDegradation = useCallback((error: unknown) => {
    logPrivateCacheDegradation(
      "[PrivateDataCleanup] Cache preparation deferred:",
      error,
    );
    if (!temporary && claimPrivateCacheDegradationNotice()) {
      showToast("本地私有缓存暂不可用；在线内容可继续使用，下次打开时将重试", "info");
    }
  }, [showToast, temporary]);
  useEffect(() => {
    const target = window as Window & { __CF_CACHE_ERROR__?: unknown };
    const notify = () => {
      const error = target.__CF_CACHE_ERROR__;
      if (!error) return;
      delete target.__CF_CACHE_ERROR__;
      reportPrivateCacheDegradation(error);
    };
    notify();
    window.addEventListener("cf-private-cache-error", notify);
    return () => window.removeEventListener("cf-private-cache-error", notify);
  }, [reportPrivateCacheDegradation]);
  const [showAddAdmin, setShowAddAdmin] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const settingsRestoreFocusRef = useRef<HTMLElement | null>(null);
  const sidebarRestoreFocusRef = useRef<HTMLElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsEntryTab>("profile");
  const [settingsFocusTarget, setSettingsFocusTarget] = useState<SettingsFocusTarget>("overview");
  const [settingsFocusItemId, setSettingsFocusItemId] = useState<string | undefined>(undefined);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [updateReady, setUpdateReady] = useState<boolean>(() => isPwaUpdateReady(window as PwaUpdateBrowserWindow));
  const [updatingApp, setUpdatingApp] = useState(false);
  const [installBannerDismissed, setInstallBannerDismissed] = useState<boolean>(() => readPreference(INSTALL_BANNER_DISMISSED_KEY) === "1");
  const pwaInstall = usePwaInstall();
  const canInstall = pwaInstall.mode === "native";
  const isStandalone = pwaInstall.mode === "installed";
  const previousInstallMode = useRef(pwaInstall.mode);

  // Location banner: shown briefly when entering a group or personal space
  const [locationBanner, setLocationBanner] = useState<string | null>(null);
  const [locationIndexRevision, setLocationIndexRevision] = useState(0);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewTabsRef = useRef<HTMLDivElement | null>(null);
  const viewTabsShellRef = useRef<HTMLDivElement | null>(null);
  const [viewTabsShowLeft, setViewTabsShowLeft] = useState(false);
  const [viewTabsShowRight, setViewTabsShowRight] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const scrollHideRef = useRef(0);
  const revealHeader = useCallback(() => setHeaderHidden(false), []);
  const handleNavigationFocusCapture = useCallback((event: ReactFocusEvent<HTMLElement>) => {
    const target = event.target;
    revealHeader();
    if (!(target instanceof HTMLElement)) return;
    window.requestAnimationFrame(() => {
      if (!target.isConnected || document.activeElement !== target) return;
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }, [revealHeader]);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [userMenuDialogActive, setUserMenuDialogActive] = useState(false);
  const userMenuDialogReleaseFrameRef = useRef<number | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const userAvatarButtonRef = useRef<HTMLButtonElement | null>(null);
  const userMenuPopupRef = useRef<HTMLDivElement | null>(null);
  const closeUserMenu = useCallback((restoreFocus: boolean) => {
    setUserMenuOpen(false);
    if (restoreFocus) userAvatarButtonRef.current?.focus();
  }, []);
  const lockHeaderForUserMenuDialog = useCallback(() => {
    if (userMenuDialogReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(userMenuDialogReleaseFrameRef.current);
      userMenuDialogReleaseFrameRef.current = null;
    }
    revealHeader();
    setUserMenuDialogActive(true);
  }, [revealHeader]);
  const releaseUserMenuDialogLock = useCallback(() => {
    if (userMenuDialogReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(userMenuDialogReleaseFrameRef.current);
    }
    userMenuDialogReleaseFrameRef.current = window.requestAnimationFrame(() => {
      revealHeader();
      setUserMenuDialogActive(false);
      userMenuDialogReleaseFrameRef.current = null;
    });
  }, [revealHeader]);
  const openShortcutsFromUserMenu = () => {
    closeUserMenu(true);
    lockHeaderForUserMenuDialog();
    setShowShortcutsHelp(true);
  };
  const openAddAdminFromUserMenu = () => {
    closeUserMenu(true);
    lockHeaderForUserMenuDialog();
    setShowAddAdmin(true);
  };
  useEffect(() => {
    if (
      !userMenuDialogActive
      || showAddAdmin
      || showShortcutsHelp
      || showInstallGuide
      || showSettings
    ) {
      return;
    }
    releaseUserMenuDialogLock();
  }, [
    releaseUserMenuDialogLock,
    showAddAdmin,
    showInstallGuide,
    showSettings,
    showShortcutsHelp,
    userMenuDialogActive,
  ]);

  useEffect(() => () => {
    if (userMenuDialogReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(userMenuDialogReleaseFrameRef.current);
    }
  }, []);

  const headerInteractionActive = sidebarOpen
    || showAddAdmin
    || showShortcutsHelp
    || showSettings
    || showInstallGuide
    || userMenuOpen
    || groupMenuOpen
    || userMenuDialogActive
    || groupDialogOpen;

  useEffect(() => {
    if (headerInteractionActive) revealHeader();
  }, [headerInteractionActive, revealHeader]);

  useEffect(() => {
    const handleModalFocusIn = () => {
      if (hasOpenAriaModal(document)) revealHeader();
    };
    document.addEventListener("focusin", handleModalFocusIn, true);
    return () => document.removeEventListener("focusin", handleModalFocusIn, true);
  }, [revealHeader]);

  const lastVisibleGroup = useRef<string | null>(null);
  useEffect(() => {
    if (!groupsLoaded || !selectionRestored) return;
    const previous = lastVisibleGroup.current;
    lastVisibleGroup.current = currentGroupId;
    if (previous === null || previous === currentGroupId) return;
    const group = groups.find((g) => g.id === currentGroupId);
    const label = currentGroupId === "" ? "个人空间" : group?.name ?? "群组";
    setLocationBanner(label);
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    bannerTimer.current = setTimeout(() => setLocationBanner(null), 2200);
    return () => { if (bannerTimer.current) clearTimeout(bannerTimer.current); };
  }, [currentGroupId, groupsLoaded, selectionRestored]);

  useEffect(() => {
    const onUpdateReady = () => {
      setUpdateReady(true);
    };
    const onOfflineReady = () => showToast("已启用离线基础访问", "success");

    window.addEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady as EventListener);
    window.addEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady as EventListener);
    if (isPwaUpdateReady(window as PwaUpdateBrowserWindow)) setUpdateReady(true);

    return () => {
      window.removeEventListener(PWA_UPDATE_READY_EVENT, onUpdateReady as EventListener);
      window.removeEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady as EventListener);
    };
  }, [showToast]);

  useEffect(() => {
    if (previousInstallMode.current !== "installed" && pwaInstall.mode === "installed") {
      showToast("Cloud Photo 已安装到设备", "success");
    }
    previousInstallMode.current = pwaInstall.mode;
  }, [pwaInstall.mode, showToast]);

  // Invite token from URL ?invite=<token>
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    const p = new URLSearchParams(window.location.search);
    return p.get("invite");
  });
  const dismissInvite = () => {
    setInviteToken(null);
    // Remove ?invite= from URL without reload
    const url = new URL(window.location.href);
    url.searchParams.delete("invite");
    window.history.replaceState({}, "", url.toString());
  };

  // Persist active tab per user across refreshes
  const tabKey = `cf_tab_${user?.username ?? "guest"}`;
  const [activeTab, setActiveTab] = useState<ViewTab>(() => {
    if (deploymentRecoveryIntent?.activeTab) {
      return deploymentRecoveryIntent.activeTab as ViewTab;
    }
    const stored = readPreference(tabKey);
    return isWorkspaceTab(stored) ? stored : "timeline";
  });
  const [photos, setPhotos] = useState<Photo[]>([]);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [photosGroupId, setPhotosGroupId] = useState<string | null>(resolvedPhotoWorkspaceId);
  const [loading, setLoading] = useState(true);
  const [photoListComplete, setPhotoListComplete] = useState(false);
  const [photoListProgress, setPhotoListProgress] = useState({ loaded: 0, total: 0 });
  const [showWhatsNewPopup, setShowWhatsNewPopup] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<(UploadAggregateProgress & {
    folder: string;
    currentFile?: string;
  }) | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [voiceTransferStates, setVoiceTransferStates] = useState(createInitialVoiceTransferStates);
  const [batchMutationStates, setBatchMutationStates] = useState(createInitialBatchMutationStates);
  const [maintenanceTask, setMaintenanceTask] = useState<MaintenanceTaskState | null>(null);
  const [trashMutation, setTrashMutation] = useState<TrashMutationState | null>(null);
  const [folderRenameOperation, setFolderRenameOperation] = useState<FolderRenameOperation | null>(null);
  const [filters, setFilters] = useState<FilterState>(emptyFilter);
  const [filterResetVersion, setFilterResetVersion] = useState(0);
  const [momentsShareViews, setMomentsShareViews] = useState<Record<string, number>>({});
  const [momentsDisplayCount, setMomentsDisplayCount] = useState<number | null>(null);
  const [managedShareLinks, setManagedShareLinks] = useState<ManagedShareLink[]>([]);
  const [homeDiagnostics, setHomeDiagnostics] = useState<HomeDiagnosticsSnapshot>({
    localMomentsCount: 0,
    persistenceStatus: "unknown",
  });
  const [timelineFocusPhotoName, setTimelineFocusPhotoName] = useState<string | null>(null);
  const [timelineFocusRequestKey, setTimelineFocusRequestKey] = useState(0);
  const scrollLockYRef = useRef(0);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const lastPhotoRefreshRef = useRef<number>(0);
  const lastPhotoRefreshWorkspaceRef = useRef<string | null>(null);
  const focusClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const installGuideRestoreFocusRef = useRef<HTMLElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [timelineMounted, setTimelineMounted] = useState(false);
  const [folderMounted, setFolderMounted] = useState(false);
  const [momentsMounted, setMomentsMounted] = useState(false);
  const [dragFileCount, setDragFileCount] = useState(0);
  const whatsNewMountRequest = useRef(0);
  const cancelIdleWhatsNewMount = useRef<(() => void) | null>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const [uploadTotalSize, setUploadTotalSize] = useState<string | null>(null);
  const [uploadPaused, setUploadPaused] = useState(false);
  const [uploadSpeed, setUploadSpeed] = useState("");
  const pausedRef = useRef(false);
  const uploadResumeWaitersRef = useRef(new Set<() => void>());
  const uploadBatchRef = useRef<{
    controller: AbortController;
    workspaceId: string;
  } | null>(null);
  const folderRenameGate = useRef<FolderRenameGate>({ current: null }).current;
  const speedRef = useRef({
    ts: 0,
    transferredBytes: 0,
    emaBytesPerSecond: 0,
  });
  const [weeklyCardExpanded, setWeeklyCardExpanded] = useState(false);
  const [photoSortAsc, setPhotoSortAsc] = useState(false);
  const [photoSortKey, setPhotoSortKey] = useState<"taken" | "uploaded">("taken");
  const [gridSize, setGridSize] = useState<GridSize>(() => {
    const size = readPreference("cf_grid_size");
    return size === "sm" || size === "lg" ? size : "md";
  });
  const handleGridSizeChange = (size: GridSize) => { setGridSize(size); writePreference("cf_grid_size", size); };
  const uploadToFolderRef = useRef<((files: FileList, folder: string, subject?: string) => Promise<void>) | null>(null);
  const refreshAfterBatchMutationRef = useRef(false);
  const voiceTransferState = getActiveVoiceTransferState(voiceTransferStates);
  const activeBatchMutation = getActiveBatchMutation(batchMutationStates);
  const batchMutationActiveRef = useRef(false);
  batchMutationActiveRef.current = activeBatchMutation !== null;
  const transferring = hasDangerousOperation({
    upload: uploadProgress !== null,
    download: downloading,
    deletion: deleteProgress !== null,
    voice: voiceTransferState !== "idle",
    batchMutation: activeBatchMutation !== null,
    trashMutation: isTrashMutationActive(trashMutation),
    maintenance: isMaintenanceTaskActive(maintenanceTask),
    folderRename: folderRenameOperation !== null,
  });

  const handleVoiceStateChange = useCallback((source: VoiceTransferSource, state: VoiceTransferState) => {
    setVoiceTransferStates((current) => setVoiceTransferState(current, source, state));
  }, []);
  const handleTimelineVoiceStateChange = useCallback(
    (state: VoiceTransferState) => handleVoiceStateChange("timeline", state),
    [handleVoiceStateChange],
  );
  const handleMomentsVoiceStateChange = useCallback(
    (state: VoiceTransferState) => handleVoiceStateChange("moments", state),
    [handleVoiceStateChange],
  );
  const handleFolderVoiceStateChange = useCallback(
    (state: VoiceTransferState) => handleVoiceStateChange("folder", state),
    [handleVoiceStateChange],
  );
  const handleBatchMutationChange = useCallback((source: BatchMutationSource, event: BatchMutationEvent) => {
    setBatchMutationStates((current) => reduceBatchMutationEvent(current, source, event));
  }, []);
  const handleTimelineBatchMutationChange = useCallback(
    (event: BatchMutationEvent) => handleBatchMutationChange("timeline", event),
    [handleBatchMutationChange],
  );
  const handleMomentsBatchMutationChange = useCallback(
    (event: BatchMutationEvent) => handleBatchMutationChange("moments", event),
    [handleBatchMutationChange],
  );
  const handleFolderBatchMutationChange = useCallback(
    (event: BatchMutationEvent) => handleBatchMutationChange("folder", event),
    [handleBatchMutationChange],
  );
  const handleMaintenanceStateChange = useCallback((event: MaintenanceTaskEvent) => {
    setMaintenanceTask((current) => reduceMaintenanceTaskEvent(current, event));
  }, []);
  const handleTrashMutationStateChange = useCallback((event: TrashMutationEvent) => {
    setTrashMutation((current) => reduceTrashMutationEvent(current, event));
  }, []);
  const transferGuardMessage = isTrashMutationActive(trashMutation) && trashMutation
    ? getTrashMutationGuardMessage(trashMutation)
    : voiceTransferState === "recording"
    ? "录音中，请先结束录音"
    : voiceTransferState === "uploading"
      ? "语音备注上传中，请勿离开当前页面"
      : isMaintenanceTaskActive(maintenanceTask) && maintenanceTask
        ? getMaintenanceGuardMessage(maintenanceTask)
        : activeBatchMutation
        ? `${getBatchMutationLabel(activeBatchMutation.kind)}进行中（${activeBatchMutation.done}/${activeBatchMutation.total}），请勿离开当前页面`
        : folderRenameOperation
          ? `正在重命名文件夹 ${folderRenameOperation.oldLabel} → ${folderRenameOperation.newLabel}，请勿离开当前页面`
        : "传输进行中，请稍候";
  const transferringRef = useRef(false);
  const transferGuardMessageRef = useRef(transferGuardMessage);
  const activeTabRef = useRef(activeTab);
  transferringRef.current = transferring;
  transferGuardMessageRef.current = transferGuardMessage;
  activeTabRef.current = activeTab;
  useLayoutEffect(() => {
    setDangerousOperationActivity(
      "authenticated-app",
      transferring,
      transferGuardMessage,
    );
  }, [transferGuardMessage, transferring]);
  useEffect(() => () => {
    setDangerousOperationActivity("authenticated-app", false, "");
  }, []);
  useLayoutEffect(() => {
    setDeploymentRecoveryIntentProvider(() => ({ activeTab }));
    return () => setDeploymentRecoveryIntentProvider(null);
  }, [activeTab]);
  const blockIfTransferring = useCallback(() => {
    if (!transferring) return false;
    showToast(transferGuardMessage, "info");
    return true;
  }, [showToast, transferGuardMessage, transferring]);

  const handleGroupSwitch = useCallback((nextGroupId: string) => {
    if (nextGroupId === currentGroupId) return true;
    if (blockIfTransferring()) return false;
    return true;
  }, [blockIfTransferring, currentGroupId]);

  useEffect(() => {
    const batch = uploadBatchRef.current;
    if (
      batch
      && batch.workspaceId !== currentGroupId
      && !batch.controller.signal.aborted
    ) {
      batch.controller.abort(new UploadWorkspaceChangedError());
    }
  }, [currentGroupId]);

  useEffect(() => {
    const workspaceId = currentGroupId || "personal";
    if (abortFolderRenameForWorkspaceDrift(folderRenameGate, workspaceId)) {
      const operationId = folderRenameGate.current?.operationId;
      if (operationId) {
        setFolderRenameOperation((current) => reduceFolderRenameEvent(current, {
          type: "phase",
          operationId,
          phase: "reconciling",
        }));
      }
    }
  }, [currentGroupId, folderRenameGate]);

  useEffect(() => () => {
    uploadBatchRef.current?.controller.abort(
      new DOMException("页面已关闭，上传已停止", "AbortError"),
    );
    folderRenameGate.current?.controller.abort(
      new DOMException("页面已关闭，已停止等待文件夹重命名结果", "AbortError"),
    );
  }, []);

  const closeWorkspaceSidebar = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const resetFilters = useCallback((nextFilters: FilterState = emptyFilter) => {
    setFilters(nextFilters);
    setFilterResetVersion((current) => current + 1);
  }, []);

  const openWorkspaceSidebar = useCallback((trigger: HTMLButtonElement) => {
    if (!photoListComplete) {
      showToast("完整图库仍在加载，请稍候", "info");
      return;
    }
    sidebarRestoreFocusRef.current = trigger;
    setSidebarOpen(true);
  }, [photoListComplete, showToast]);

  const switchTab = useCallback((tab: ViewTab) => {
    if (tab === activeTabRef.current) return true;
    if (blockIfTransferring()) return false;
    setActiveTab(tab);
    writePreference(tabKey, tab);
    window.scrollTo({ top: 0, behavior: "smooth" });
    // Close sidebar when switching to folder view
    if (tab === "folder") closeWorkspaceSidebar();
    return true;
  }, [blockIfTransferring, closeWorkspaceSidebar, tabKey]);

  const focusWorkspaceTab = (tab: ViewTab) => {
    const tabElement = document.getElementById(workspaceTabId(tab));
    tabElement?.focus({ preventScroll: true });
    tabElement?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  };

  const activateWorkspaceTab = (tab: ViewTab) => {
    if (hasOpenAriaModal(document)) return false;
    return activateWorkspaceTabWithFocus(activeTab, tab, switchTab, focusWorkspaceTab);
  };

  const handleWorkspaceTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    tab: ViewTab,
  ) => {
    if (hasOpenAriaModal(document)) return;
    const targetTab = getWorkspaceTabFromKey(tab, event.key);
    if (!targetTab) return;
    revealHeader();
    event.preventDefault();
    activateWorkspaceTab(targetTab);
  };

  const handleSkipToWorkspacePanel = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (sidebarOpen || hasOpenAriaModal(document)) return;
    const panel = document.getElementById(workspaceTabPanelId(activeTab));
    focusWorkspacePanel(panel);
  };

  useEffect(() => {
    if (activeTab === "timeline" || activeTab === "moments") {
      // Only auto-open on explicit switch (not from persisted localStorage restore)
    }
  // intentionally empty — auto-open was removed to avoid jarring on load
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-hide header + tab bar: hide on scroll-down, reveal on scroll-up
  useEffect(() => {
    function handleScrollHide() {
      const y = window.scrollY;
      const delta = y - scrollHideRef.current;
      scrollHideRef.current = y;
      const action = getHeaderVisibilityAction({
        scrollY: y,
        delta,
        sidebarOpen,
        navigationFocusWithin: Boolean(
          headerRef.current?.contains(document.activeElement)
          || viewTabsShellRef.current?.contains(document.activeElement),
        ),
        headerMenuOpen: userMenuOpen || groupMenuOpen,
        headerDialogActive: userMenuDialogActive
          || groupDialogOpen
          || hasOpenAriaModal(document),
      });
      if (action === "hide") {
        setHeaderHidden(true);
      } else if (action === "reveal") {
        revealHeader();
      }
    }
    window.addEventListener("scroll", handleScrollHide, { passive: true });
    return () => window.removeEventListener("scroll", handleScrollHide);
  }, [
    groupDialogOpen,
    groupMenuOpen,
    revealHeader,
    sidebarOpen,
    userMenuDialogActive,
    userMenuOpen,
  ]);

  useEffect(() => {
    whatsNewMountRequest.current += 1;
    const requestId = whatsNewMountRequest.current;
    cancelIdleWhatsNewMount.current?.();
    cancelIdleWhatsNewMount.current = null;
    setShowWhatsNewPopup(false);
    if (loading || showSettings) return;

    cancelIdleWhatsNewMount.current = scheduleIdleMount(() => {
      if (whatsNewMountRequest.current !== requestId) return;
      setShowWhatsNewPopup(true);
    });

    return () => {
      cancelIdleWhatsNewMount.current?.();
      cancelIdleWhatsNewMount.current = null;
    };
  }, [loading, showSettings]);
  // Always show header when sidebar opens
  useEffect(() => { if (sidebarOpen) revealHeader(); }, [revealHeader, sidebarOpen]);
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        closeUserMenu(false);
      }
    }
    if (userMenuOpen) document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [closeUserMenu, userMenuOpen]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const frame = window.requestAnimationFrame(() => {
      focusMenuItem(userMenuPopupRef.current, "first");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [userMenuOpen]);

  useEffect(() => {
    if (!sidebarOpen || activeTab === "folder") return;
    scrollLockYRef.current = window.scrollY;
    // Desktop: overflow:hidden prevents wheel/keyboard scroll.
    // iOS Safari: position:fixed on body breaks overflow:scroll in fixed children (the sidebar),
    // so we suppress scroll via touchmove instead.
    document.body.style.overflow = "hidden";
    const preventBodyScroll = (e: TouchEvent) => {
      const activeModalLayer = document.querySelector('[data-modal-layer]:not([inert])');
      const target = e.target instanceof Element ? e.target : null;
      if (activeModalLayer && isScrollableModalTouchTarget(target, activeModalLayer)) return;
      e.preventDefault();
    };
    document.addEventListener("touchmove", preventBodyScroll, { passive: false });
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("touchmove", preventBodyScroll);
      window.scrollTo({ top: scrollLockYRef.current, behavior: "auto" });
    };
  }, [activeTab, sidebarOpen]);

  const activeFiltersCount = countActiveFilters(filters);
  const filteredPhotos = useMemo(() => {
    if (!photoListComplete || !activeFiltersCount) return photos;
    const name = filters.name.toLowerCase();
    const subject = filters.subject.toLowerCase();
    return photos.filter((p) => {
      if (name && !(p.originalName || p.name.replace(/^\d+-/, "")).toLowerCase().includes(name)) return false;
      if (subject && !(p.subject ?? "").toLowerCase().includes(subject)) return false;
      if (filters.uploader && p.createdBy !== filters.uploader) return false;
      if (filters.dateFrom || filters.dateTo) {
        const dateKey = getPhotoSortDateKey(p, photoSortKey);
        if (!dateKey || (filters.dateFrom && dateKey < filters.dateFrom) || (filters.dateTo && dateKey > filters.dateTo)) return false;
      }
      if (filters.favoriteOnly && !p.favorite) return false;
      if (filters.missingSubjectOnly && Boolean(p.subject?.trim())) return false;
      if (filters.uncategorizedOnly && Boolean((p.folder ?? "").trim())) return false;
      if (filters.noGpsOnly && hasValidGps(p.gpsLat, p.gpsLon)) return false;
      if (filters.folder && (p.folder ?? "").trim() !== filters.folder) return false;
      return true;
    });
  }, [photos, filters, photoSortKey, photoListComplete, activeFiltersCount]);

  const greetingText = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return "夜深了";
    if (h < 12) return "早上好";
    if (h < 18) return "下午好";
    return "晚上好";
  }, []);

  // Do not rescan every growing partial page for controls that need a complete catalog.
  const { uploaders, subjects, availableFolders, weeklyStats, todayCount, recentUploads,
    missingSubjectCount, uncategorizedCount, locationCount, storageUsed } = useMemo(() => {
    const { today, thisWeek, last7Days } = getQuickDateRanges();
    const folders = new Set<string>();
    const creators = new Set<string>();
    const topics = new Set<string>();
    const recentUploads: Photo[] = [];
    const weeklyStats = { thisWeek: 0, favorites: 0 };
    let todayCount = 0;
    let missingSubjectCount = 0;
    let uncategorizedCount = 0;
    let locationCount = 0;
    let bytes = 0;
    for (const photo of photoListComplete ? photos : []) {
      const key = getPhotoUploadDateKey(photo);
      if (key === today.dateFrom) todayCount++;
      if (key >= thisWeek.dateFrom && key <= thisWeek.dateTo) weeklyStats.thisWeek++;
      if (key >= last7Days.dateFrom && key <= last7Days.dateTo) recentUploads.push(photo);
      if (photo.favorite) weeklyStats.favorites++;
      if (photo.createdBy) creators.add(photo.createdBy);
      if (photo.subject) topics.add(photo.subject);
      if (!photo.subject?.trim()) missingSubjectCount++;
      const folder = photo.folder?.trim();
      if (folder) folders.add(folder);
      else uncategorizedCount++;
      if (hasValidGps(photo.gpsLat, photo.gpsLon)) locationCount++;
      bytes += photo.size ?? 0;
    }
    const storageUsed = bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB`
      : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    return {
      uploaders: [...creators].sort(), subjects: [...topics].sort(), availableFolders: [...folders].sort(),
      weeklyStats, todayCount, recentUploads, missingSubjectCount, uncategorizedCount, locationCount, storageUsed,
    };
  }, [photoListComplete, photos]);
  const folderCount = availableFolders.length;
  const needsMoments = momentsMounted || activeTab === "moments";
  const importantPhotos = useMemo(() => {
    if (!needsMoments || !photoListComplete) return [];
    return photos
      .map((p) => ({ p, score: scorePhotoImportance(p) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MOMENTS_MAX_PHOTOS)
      .map((x) => x.p);
  }, [photos, needsMoments, photoListComplete]);

  useEffect(() => {
    const updateViewTabAffordance = () => {
      const node = viewTabsRef.current;
      if (!node) return;
      const canScroll = node.scrollWidth > node.clientWidth + 8;
      setViewTabsShowLeft(canScroll && node.scrollLeft > 8);
      setViewTabsShowRight(canScroll && node.scrollLeft + node.clientWidth < node.scrollWidth - 8);
    };

    updateViewTabAffordance();
    window.addEventListener("resize", updateViewTabAffordance);
    return () => window.removeEventListener("resize", updateViewTabAffordance);
  }, [activeTab, filteredPhotos.length, folderCount, momentsDisplayCount, locationCount]);

  // Mount expensive panels on first visit, then retain their local UI state.
  const hasPhotos = photos.length > 0;
  useEffect(() => {
    if (photoListComplete && photosGroupId === resolvedPhotoWorkspaceId) {
      if (activeTab === "folder") setFolderMounted(true);
      if (activeTab === "timeline" && hasPhotos) setTimelineMounted(true);
      if (activeTab === "moments" && hasPhotos) setMomentsMounted(true);
    } else if (hasPhotos && !photoListComplete && (activeTab === "timeline" || activeTab === "moments")) {
      // The tab boundary owns the action if the actual render also fails.
      void loadPhotoGallery().catch(() => console.warn("[Gallery] Preload failed"));
    }
  }, [activeTab, hasPhotos, photoListComplete, photosGroupId, resolvedPhotoWorkspaceId]);

  const workspaceTabDetails: Record<ViewTab, {
    label: string;
    count: number | null;
    filterActive?: boolean;
  }> = {
    timeline: {
      label: "时间线",
      count: photoListComplete ? filteredPhotos.length : null,
      filterActive: photoListComplete && activeFiltersCount > 0,
    },
    folder: { label: "文件夹", count: photoListComplete ? folderCount : null },
    moments: {
      label: "重要片段",
      count: photoListComplete
        ? momentsDisplayCount ?? Math.min(photos.length, 20)
        : null,
    },
    map: {
      label: "记忆地图",
      count: locationCount || null,
    },
    capsule: { label: "时光胶囊", count: null },
    story: { label: "自动故事", count: null },
  };

  const quickDateRanges = getQuickDateRanges();
  const activeQuickDateFilter = QUICK_DATE_FILTER_OPTIONS.find(({ key }) => {
    const range = quickDateRanges[key];
    return filters.dateFrom === range.dateFrom && filters.dateTo === range.dateTo;
  })?.key ?? null;

  const toggleQuickDateFilter = useCallback((period: QuickDateFilter) => {
    setFilters((current) => {
      const range = getQuickDateRanges()[period];
      const isActive = current.dateFrom === range.dateFrom && current.dateTo === range.dateTo;
      return {
        ...current,
        dateFrom: isActive ? "" : range.dateFrom,
        dateTo: isActive ? "" : range.dateTo,
      };
    });
  }, []);

  const showTodayUploads = useCallback(() => {
    setPhotoSortKey("uploaded");
    toggleQuickDateFilter("today");
  }, [toggleQuickDateFilter]);

  const latestUploadText = useMemo(() => {
    const photo = sidebarOpen && photoListComplete ? latestPhoto(photos) : null;
    if (!photo) return "暂无上传记录";
    const timestamp = getPhotoUploadTimestamp(photo);
    return timestamp ? (formatPhotoDateTimeSeconds(timestamp) || "暂无上传时间") : "暂无上传时间";
  }, [photos, sidebarOpen, photoListComplete]);

  const shareSummary = useMemo(() => {
    const now = Date.now();
    const twoDaysMs = 48 * 60 * 60 * 1000;
    let active = 0;
    let expiring = 0;
    let views = 0;
    let top: ManagedShareLink | undefined;
    for (const link of managedShareLinks) {
      views += link.viewCount ?? 0;
      if (!top || (link.viewCount ?? 0) > (top.viewCount ?? 0)) top = link;
      if (link.status !== "active") continue;
      active++;
      const remaining = new Date(link.expiresAt).getTime() - now;
      if (remaining > 0 && remaining <= twoDaysMs) expiring++;
    }
    return { active, expiring, views, top: top?.displayName ?? null };
  }, [managedShareLinks]);

  const momentsStats = useMemo(() => {
    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const favoriteCount = importantPhotos.filter((p) => !!p.favorite).length;
    const withSubjectCount = importantPhotos.filter((p) => !!p.subject).length;
    const recentCount = importantPhotos.filter((p) => {
      const ts = new Date(p.createdAt ?? p.lastModified ?? 0).getTime();
      return Number.isFinite(ts) && now - ts <= thirtyDaysMs;
    }).length;
    return {
      total: importantPhotos.length,
      favoriteCount,
      withSubjectCount,
      recentCount,
      filteredTotal: filteredPhotos.length,
    };
  }, [importantPhotos, filteredPhotos.length]);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const photoStateRevisionRef = useRef(0);
  const mutatePhotos = useCallback((updater: (previous: Photo[]) => Photo[]) => {
    photoStateRevisionRef.current += 1;
    fetchAbortRef.current?.abort();
    void invalidatePhotoListCaches().catch((error) => {
      logPrivateCacheDegradation(
        "[PrivateDataCleanup] Photo list cache invalidation failed:",
        error,
      );
    });
    setPhotos(updater);
  }, []);

  useEffect(() => {
    photoStateRevisionRef.current += 1;
    fetchAbortRef.current?.abort();
    setPhotos([]);
    setPhotosGroupId(resolvedPhotoWorkspaceId);
    setPhotoListComplete(false);
    setPhotoListProgress({ loaded: 0, total: 0 });
    setSidebarOpen(false);
    setTimelineMounted(false);
    setFolderMounted(false);
    setMomentsMounted(false);
    setManagedShareLinks([]);
    setMomentsShareViews({});
    setMomentsDisplayCount(null);
  }, [photoCacheScope, resolvedPhotoWorkspaceId]);

  useEffect(() => subscribeToPreferredMediaRoute(() => {
    setPhotos((current) => current.map(proxyPhoto));
  }), []);

  const fetchPhotos = useCallback(async () => {
    if (batchMutationActiveRef.current) return;
    if (resolvedPhotoWorkspaceId === null || !resolvedPhotoWorkspaceKey) return;
    // Cancel any in-flight page sequence before starting another workspace refresh.
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const stateRevision = photoStateRevisionRef.current;
    const isCurrent = () => (
      !controller.signal.aborted
      && photoStateRevisionRef.current === stateRevision
    );
    let stale = getCachedPhotos(resolvedPhotoWorkspaceId, photoCacheScope);
    let hasStale = stale !== null && stale.length > 0;
    if (hasStale && isCurrent()) {
      setPhotos(stale!);
      setPhotosGroupId(resolvedPhotoWorkspaceId);
      setPhotoListComplete(true);
      setPhotoListProgress({ loaded: stale!.length, total: stale!.length });
      setLoading(false);
    } else {
      setLoading(true);
    }
    setLoadError(false);

    try {
      // The memory cache disappears on reload. Restore the recent user-scoped
      // Cache Storage entry first so the gallery can paint while Azure refreshes.
      if (!hasStale) {
        stale = await getPersistedPhotos(resolvedPhotoWorkspaceId, photoCacheScope, isCurrent);
        if (!isCurrent()) return;
        hasStale = stale !== null && stale.length > 0;
        if (hasStale) {
          setPhotos(stale!);
          setPhotosGroupId(resolvedPhotoWorkspaceId);
          setPhotoListComplete(true);
          setPhotoListProgress({ loaded: stale!.length, total: stale!.length });
          setLoading(false);
        }
      }

      const data = await listPhotos(resolvedPhotoWorkspaceId, {
        cacheScope: photoCacheScope,
        signal: controller.signal,
        isCurrent,
        onPage: (progress) => {
          if (!isCurrent()) return;
          setPhotoListProgress({ loaded: progress.loaded, total: progress.total });
          if (!hasStale || progress.complete) {
            setPhotos(progress.photos);
            setPhotosGroupId(resolvedPhotoWorkspaceId);
          }
          setPhotoListComplete(progress.complete || hasStale);
          if (progress.loaded > 0 || progress.complete) setLoading(false);
        },
      });
      if (!isCurrent()) return;
      setPhotos(data);
      setPhotosGroupId(resolvedPhotoWorkspaceId);
      setPhotoListComplete(true);
      setPhotoListProgress({ loaded: data.length, total: data.length });
      lastPhotoRefreshRef.current = Date.now();
      lastPhotoRefreshWorkspaceRef.current = resolvedPhotoWorkspaceKey;
    } catch (error) {
      // Superseded group/focus loads are intentionally aborted and must not
      // surface a false network error regardless of the transport's error type.
      if (controller.signal.aborted) return;
      if (isAuthorizationDriftError(error)) {
        setPhotos([]);
        setPhotosGroupId(resolvedPhotoWorkspaceId);
        setPhotoListComplete(false);
        setPhotoListProgress({ loaded: 0, total: 0 });
        return;
      }
      // Always show the error — even when stale data is shown the user needs to
      // know the refresh failed (otherwise they'd silently see outdated photos).
      showToast(
        error instanceof PhotoCatalogUpdatingError
          ? "图库正在更新，请稍后重试"
          : "加载照片失败，请检查网络或服务器状态",
        error instanceof PhotoCatalogUpdatingError ? "info" : "error",
      );
      if (!hasStale) setLoadError(true);
    } finally {
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
        setLoading(false);
      }
    }
  }, [photoCacheScope, resolvedPhotoWorkspaceId, resolvedPhotoWorkspaceKey, showToast]);
  const fetchPhotosRef = useRef(fetchPhotos);
  fetchPhotosRef.current = fetchPhotos;

  useEffect(() => {
    void fetchPhotos();
    return () => fetchAbortRef.current?.abort();
  }, [fetchPhotos]);

  useEffect(() => {
    if (activeBatchMutation || !refreshAfterBatchMutationRef.current) return;
    refreshAfterBatchMutationRef.current = false;
    void fetchPhotos();
  }, [activeBatchMutation, fetchPhotos]);

  // Browsers commonly emit both visibilitychange and focus when returning to
  // the app. Both events share one gate so they cannot launch duplicate page
  // sequences.
  useEffect(() => {
    let wasHidden = false;
    const refreshIfStale = () => {
      if (shouldRefreshPhotoWorkspace({
        currentWorkspaceKey: resolvedPhotoWorkspaceKey,
        lastWorkspaceKey: lastPhotoRefreshWorkspaceRef.current,
        lastRefreshAt: lastPhotoRefreshRef.current,
        requestInFlight: fetchAbortRef.current !== null,
      })) {
        void fetchPhotos();
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        wasHidden = true;
      } else if (wasHidden) {
        wasHidden = false;
        refreshIfStale();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refreshIfStale);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refreshIfStale);
    };
  }, [fetchPhotos, resolvedPhotoWorkspaceKey]);

  // Reset all active filters when the user switches groups (B5 / F9)
  useLayoutEffect(() => { resetFilters(); }, [currentGroupId, resetFilters]);

  useEffect(() => {
    if (activeTab !== "moments" || !photoListComplete || !hasPhotos || !resolvedPhotoWorkspaceKey
      || photosGroupId !== resolvedPhotoWorkspaceId) return;
    const controller = new AbortController();
    const generation = getAuthGeneration();
    const isCurrent = () => !controller.signal.aborted && generation === getAuthGeneration();
    const loadManagedShareSummary = async () => {
      try {
        const links = await listManagedShareLinks({ signal: controller.signal });
        if (!isCurrent()) return;
        const counts: Record<string, number> = {};
        for (const { blobName } of links) {
          if (blobName) counts[blobName] = (counts[blobName] ?? 0) + 1;
        }
        setManagedShareLinks(links);
        setMomentsShareViews(counts);
      } catch {
        if (!isCurrent()) return;
        showToast("分享统计暂时不可用，请稍后重新打开重要片段", "info");
      }
    };
    void loadManagedShareSummary();
    return () => controller.abort();
  }, [activeTab, photoListComplete, hasPhotos, photosGroupId, resolvedPhotoWorkspaceId, resolvedPhotoWorkspaceKey, showToast]);

  useEffect(() => {
    const loadHomeDiagnostics = () => {
      const moments = readPrivateMomentInsights(resolvedPhotoWorkspaceId);
      const diagnostics = readPrivateMomentsDiagnostics(resolvedPhotoWorkspaceId);

      setHomeDiagnostics({
        localMomentsCount: Object.keys(moments).length,
        persistenceStatus: diagnostics.status,
        persistenceUpdatedAt: diagnostics.updatedAt,
      });
    };

    loadHomeDiagnostics();
    const unregisterReset = registerPrivatePhotoCacheReset((scopeReset) => {
      if (!scopeReset) return;
      setHomeDiagnostics({
        localMomentsCount: 0,
        persistenceStatus: "unknown",
      });
    });
    window.addEventListener("storage", loadHomeDiagnostics);
    window.addEventListener("focus", loadHomeDiagnostics);
    return () => {
      unregisterReset();
      window.removeEventListener("storage", loadHomeDiagnostics);
      window.removeEventListener("focus", loadHomeDiagnostics);
    };
  }, [photoCacheScope, resolvedPhotoWorkspaceId]);

  useEffect(() => {
    if (!transferring) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [transferring]);

  // Auto-clear focus highlight 2.2 s after it is set (animation is 1.6 s)
  useEffect(() => {
    if (!timelineFocusPhotoName) return;
    if (focusClearTimerRef.current) clearTimeout(focusClearTimerRef.current);
    focusClearTimerRef.current = setTimeout(() => setTimelineFocusPhotoName(null), 2200);
    return () => {
      if (focusClearTimerRef.current) clearTimeout(focusClearTimerRef.current);
    };
  }, [timelineFocusPhotoName]);

  // Scroll-to-top button visibility + reading progress (direct DOM, no setState)
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setShowScrollTop(y > 500);
      if (progressBarRef.current) {
        const docHeight = document.documentElement.scrollHeight - window.innerHeight;
        const progress = docHeight > 0 ? Math.min(100, (y / docHeight) * 100) : 0;
        progressBarRef.current.style.width = `${progress}%`;
        progressBarRef.current.style.opacity = progress > 0 ? "1" : "0";
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Keyboard shortcuts: R=refresh, ?=help, 1/2/3=tabs, S=sidebar, Backspace=clear, Esc=close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isGlobalShortcutEligible(e, document)) return;
      if ((e.key === "r" || e.key === "R") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (blockIfTransferring()) return;
        void fetchPhotos();
      }
      if (e.key === "?" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setShowShortcutsHelp((v) => !v);
      }
      if (e.key === "1" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("timeline");
      }
      if (e.key === "2" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("folder");
      }
      if (e.key === "3" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("moments");
      }
      if (e.key === "4" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("map");
      }
      if (e.key === "5" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("capsule");
      }
      if (e.key === "6" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchTab("story");
      }
      if ((e.key === "s" || e.key === "S") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (activeTabRef.current === "folder") return;
        e.preventDefault();
        setSidebarOpen((isOpen) => {
          if (!isOpen) {
            sidebarRestoreFocusRef.current = document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          }
          return !isOpen;
        });
      }
      if ((e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (activeFiltersCount > 0) {
          e.preventDefault();
          resetFilters();
          window.scrollTo({ top: 0, behavior: "smooth" });
          showToast("已清空所有筛选", "success");
        }
      }
      if (e.key === "Escape") {
        setSidebarOpen(false);
        setShowShortcutsHelp(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFiltersCount, blockIfTransferring, fetchPhotos, showToast, transferring]);

  // Global drag-over: desktop-only (only attach on non-touch devices)
  useEffect(() => {
    // Skip on touch-primary devices to avoid interfering with touch scroll
    if (!window.matchMedia || window.matchMedia("(hover: none)").matches) return;
    let enterCount = 0;
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      const dragDecision = classifyGlobalFileIntent({
        hasFileIntent: true,
        target: e.target,
        modalRoot: document,
        transferring: transferringRef.current,
        ignoreInteractiveTarget: false,
      });
      if (dragDecision !== "accept") {
        e.stopPropagation();
        enterCount = 0;
        setIsDragOver(false);
        setDragFileCount(0);
        return;
      }
      enterCount++;
      setIsDragOver(true);
      setDragFileCount(e.dataTransfer.items ? Array.from(e.dataTransfer.items).filter((i) => i.kind === "file").length : 0);
    };
    const onDragLeave = () => {
      enterCount = Math.max(0, enterCount - 1);
      if (enterCount === 0) setIsDragOver(false);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      const dragDecision = classifyGlobalFileIntent({
        hasFileIntent: true,
        target: e.target,
        modalRoot: document,
        transferring: transferringRef.current,
        ignoreInteractiveTarget: false,
      });
      if (dragDecision !== "accept") {
        e.stopPropagation();
        enterCount = 0;
        setIsDragOver(false);
        setDragFileCount(0);
      }
    };
    const onDrop = (e: DragEvent) => {
      const hasFiles = Boolean(e.dataTransfer?.types.includes("Files") || e.dataTransfer?.files.length);
      if (!hasFiles) return;
      e.preventDefault();
      enterCount = 0;
      setIsDragOver(false);
      setDragFileCount(0);
      const dropDecision = classifyGlobalFileIntent({
        hasFileIntent: true,
        target: e.target,
        modalRoot: document,
        transferring: transferringRef.current,
        ignoreInteractiveTarget: false,
      });
      if (dropDecision === "ignore-editor-or-modal") {
        showToast("请先关闭弹窗，再拖入文件", "info");
      } else if (dropDecision === "block-transfer") {
        showToast(transferGuardMessageRef.current, "info");
      }
      if (dropDecision !== "accept") {
        e.stopPropagation();
        return;
      }
      if (!e.dataTransfer?.files.length) return;
      if (activeTabRef.current !== "folder") {
        if (switchTab("folder")) {
          showToast("已切换到文件夹视图，选择文件夹后上传", "success");
        }
      }
    };
    window.addEventListener("dragenter", onDragEnter, true);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("drop", onDrop, true);
    return () => {
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("drop", onDrop, true);
    };
  }, [showToast, switchTab]);

  // Global paste: Ctrl+V image upload (screenshots, etc.)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!e.clipboardData) return;
      const items = Array.from(e.clipboardData.items);
      const imageItem = items.find((item) => item.type.startsWith("image/"));
      if (!imageItem) return;
      const blob = imageItem.getAsFile();
      if (!blob) return;
      const pasteDecision = classifyGlobalFileIntent({
        hasFileIntent: true,
        target: document.activeElement,
        modalRoot: document,
        transferring: transferringRef.current,
        ignoreInteractiveTarget: true,
      });
      if (pasteDecision === "ignore-editor-or-modal") return;
      if (pasteDecision === "block-transfer") {
        e.preventDefault();
        showToast(transferGuardMessageRef.current, "info");
        return;
      }
      if (pasteDecision !== "accept") return;
      e.preventDefault();
      const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const ext = imageItem.type.split("/")[1] ?? "png";
      const file = new File([blob], `paste-${ts}.${ext}`, { type: imageItem.type });
      const dt = new DataTransfer();
      dt.items.add(file);
      void uploadToFolderRef.current?.(dt.files, "");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [showToast]);

  const handleUploadToFolder = async (files: FileList, folder: string, subject?: string) => {
    if (batchMutationActiveRef.current) {
      showToast(transferGuardMessage, "info");
      return;
    }
    const uploadWorkflowPromise = loadUploadWorkflow().catch((error: unknown) => {
      reportLazyBoundaryFailure(error);
      return null;
    });
    const IMAGE_MAX = 20 * 1024 * 1024;   // 20 MB
    const VIDEO_MAX = 200 * 1024 * 1024;  // 200 MB

    const formatSpeed = (bps: number) => {
      if (bps >= 1024 * 1024) return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
      if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
      return `${Math.round(bps)} B/s`;
    };
    const fileArray = Array.from(files);
    const detectedTypes = new Map(
      await Promise.all(fileArray.map(async (file) => [file, await detectUploadMediaType(file)] as const)),
    );
    const invalidType = fileArray.filter((file) => detectedTypes.get(file) === null);
    const oversized = fileArray.filter((f) => {
      const detectedType = detectedTypes.get(f) ?? null;
      if (!detectedType) return false;
      return f.size > (isVideoUploadType(detectedType) ? VIDEO_MAX : IMAGE_MAX);
    });
    if (invalidType.length > 0 || oversized.length > 0) {
      const msgs: string[] = [];
      if (invalidType.length) msgs.push(`不支持的文件类型: ${invalidType.map((f) => f.name).join(", ")}`);
      if (oversized.length) msgs.push(`文件过大(图片>20MB,视频>200MB): ${oversized.map((f) => f.name).join(", ")}`);
      showToast(msgs.join("; "), "error");
    }
    const valid = fileArray.filter((f) => {
      const detectedType = detectedTypes.get(f) ?? null;
      if (!detectedType) return false;
      return f.size <= (isVideoUploadType(detectedType) ? VIDEO_MAX : IMAGE_MAX);
    });
    if (valid.length === 0) return;
    if (uploadBatchRef.current) {
      showToast("已有上传任务正在进行，请等待完成后再试", "error");
      return;
    }
    const uploadWorkflow = await uploadWorkflowPromise;
    if (!uploadWorkflow) {
      showToast("上传组件加载失败，请打开兼容版重试", "error");
      return;
    }
    const [uploadApi, uploadQueue, uploadRetry] = uploadWorkflow;
    const {
      extractImageThumbnail,
      extractVideoThumbnail,
      setPhotoThumbnail,
      uploadPhotoWithProgress,
    } = uploadApi;
    const {
      aggregateUploadProgress,
      formatUploadResultSummary,
      getUploadConcurrencyPolicy,
      runWeightedUploadQueue,
      sampleUploadSpeed,
    } = uploadQueue;
    const {
      computeUploadRetryDelayMs,
      isRetryableUploadError,
      waitForUploadRetry,
    } = uploadRetry;
    const uploadAuthGeneration = getAuthGeneration();
    const uploadDisplayName = user?.displayName || undefined;
    const uploadWorkspaceId = currentGroupId;
    const uploadGroupId = uploadWorkspaceId || undefined;
    const batchController = new AbortController();
    uploadBatchRef.current = {
      controller: batchController,
      workspaceId: uploadWorkspaceId,
    };
    const unsubscribeAuth = subscribeToAuthChanges(() => {
      if (
        uploadAuthGeneration !== getAuthGeneration()
        && !batchController.signal.aborted
      ) {
        batchController.abort(new AuthSessionChangedError());
      }
    });
    const batchAbortReason = () => (
      batchController.signal.reason instanceof Error
        ? batchController.signal.reason
        : new AuthSessionChangedError()
    );
    const ownsUploadBatch = () => uploadBatchRef.current?.controller === batchController;
    const isBatchCancellation = (error: unknown) => (
      error instanceof AuthSessionChangedError
      || (error instanceof DOMException && error.name === "AbortError")
      || batchController.signal.aborted
    );
    const waitForNetwork = (): Promise<void> => new Promise((resolve, reject) => {
      const cleanup = () => {
        window.removeEventListener("online", complete);
        batchController.signal.removeEventListener("abort", abort);
      };
      const complete = () => {
        cleanup();
        resolve();
      };
      const abort = () => {
        cleanup();
        reject(batchAbortReason());
      };
      if (batchController.signal.aborted) {
        abort();
        return;
      }
      batchController.signal.addEventListener("abort", abort, { once: true });
      if (navigator.onLine) complete();
      else window.addEventListener("online", complete, { once: true });
    });
    const waitForResume = (signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
      const resume = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        signal?.removeEventListener("abort", abort);
        uploadResumeWaitersRef.current.delete(resume);
      };
      const abort = () => {
        cleanup();
        reject(batchAbortReason());
      };
      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener("abort", abort, { once: true });
      uploadResumeWaitersRef.current.add(resume);
    });
    try {
      const bytesTotal = valid.reduce((sum, file) => sum + file.size, 0);
      const totalMB = (bytesTotal / (1024 * 1024)).toFixed(1);
      const connection = (navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      }).connection;
      const policy = getUploadConcurrencyPolicy(connection);
      const uploadIds = new Map(valid.map((file) => [file, crypto.randomUUID()]));
      setUploadTotalSize(`${valid.length} 个 · ${totalMB} MB`);
      setUploadProgress({
        bytesLoaded: 0,
        bytesTotal,
        transferredBytes: 0,
        filesSettled: 0,
        filesTotal: valid.length,
        succeededCount: 0,
        failedCount: 0,
        cancelledCount: 0,
        activeCount: 0,
        queuedCount: valid.length,
        activeFiles: [],
        folder,
      });
      speedRef.current = {
        ts: Date.now(),
        transferredBytes: 0,
        emaBytesPerSecond: 0,
      };
      pausedRef.current = false;
      setUploadPaused(false);
      setUploadSpeed("");

      const result = await runWeightedUploadQueue({
        files: valid,
        policy,
        signal: batchController.signal,
        isPaused: () => pausedRef.current,
        waitForResume,
        onChange: (queueItems) => {
          if (currentGroupIdRef.current !== uploadWorkspaceId) {
          if (!batchController.signal.aborted) {
            batchController.abort(new UploadWorkspaceChangedError());
          }
          return;
          }
          const progress = aggregateUploadProgress(queueItems);
          const speedSample = sampleUploadSpeed(
            speedRef.current,
            progress.transferredBytes,
            Date.now(),
          );
          if (speedSample.sampled) {
            speedRef.current = speedSample;
            setUploadSpeed(
              speedSample.emaBytesPerSecond > 0
                ? formatSpeed(speedSample.emaBytesPerSecond)
                : "",
            );
          }
          setUploadProgress({
          ...progress,
          folder,
          currentFile: progress.activeFiles[0],
          });
        },
        worker: async (queueItem, controls) => {
          const uploadFile = queueItem.file;
          const uploadId = uploadIds.get(uploadFile);
          const uploadMediaType = detectedTypes.get(uploadFile) ?? await detectUploadMediaType(uploadFile);
          if (!uploadId) throw new Error(`Missing upload id for ${uploadFile.name}`);
          if (currentGroupIdRef.current !== uploadWorkspaceId) {
          batchController.abort(new UploadWorkspaceChangedError());
          }
          if (batchController.signal.aborted) throw batchAbortReason();

          const thumbnailPromise = isVideoUploadType(uploadMediaType)
          ? extractVideoThumbnail(uploadFile).catch(() => null)
          : photoDerivativeStrategy(uploadMediaType) === "client"
            ? extractImageThumbnail(uploadFile).catch(() => null)
            : Promise.resolve<Blob | null>(null);

          let gpsLat: string | undefined;
          let gpsLon: string | undefined;
          let videoTakenAt: string | undefined;
          if (isImageUploadType(uploadMediaType)) {
          try {
            const exifrLib = await import("exifr");
            const gps = normalizeExifGps(await exifrLib.gps(uploadFile));
            if (gps) {
              gpsLat = gps.gpsLat;
              gpsLon = gps.gpsLon;
            }
          } catch { /* EXIF extraction is best-effort */ }
          } else if (isVideoUploadType(uploadMediaType)) {
          try {
            const meta = await extractVideoMetadata(uploadFile);
            gpsLat = meta.gpsLat;
            gpsLon = meta.gpsLon;
            videoTakenAt = meta.takenAt;
          } catch { /* Video metadata extraction is best-effort. */ }
          }
          if (batchController.signal.aborted) throw batchAbortReason();

          let uploadedPhoto: Photo | undefined;
          for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            uploadedPhoto = await uploadPhotoWithProgress(
              uploadFile,
              (loaded) => {
                if (currentGroupIdRef.current !== uploadWorkspaceId) {
                  if (!batchController.signal.aborted) {
                    batchController.abort(new UploadWorkspaceChangedError());
                  }
                  return;
                }
                controls.setLoaded(loaded);
              },
              uploadDisplayName,
              subject || undefined,
              folder || undefined,
              uploadGroupId,
              gpsLat,
              gpsLon,
              batchController.signal,
              videoTakenAt,
              uploadId,
              controls.markUploading,
            );
            break;
          } catch (error) {
            if (isBatchCancellation(error)) throw error;
            if (attempt >= 2 || !isRetryableUploadError(error)) throw error;
            if (!navigator.onLine) {
              setUploadSpeed("等待网络…");
              await waitForNetwork();
              setUploadSpeed("");
            }
            const retryAfterMs = (error as UploadRequestError).retryAfterMs;
            const delayMs = computeUploadRetryDelayMs(attempt, retryAfterMs);
            await waitForUploadRetry(delayMs, batchController.signal);
          }
          }
          if (!uploadedPhoto) throw new Error(`Upload did not complete: ${uploadFile.name}`);
          const uploadedMediaNeedsThumbnail =
            isVideoUploadType(uploadMediaType)
            || photoDerivativeStrategy(uploadMediaType) === "client";
          if (uploadedMediaNeedsThumbnail) {
            markPhotoThumbnailPersistencePending(uploadedPhoto.name, true);
          }

          if (
          !batchController.signal.aborted
          && currentGroupIdRef.current === uploadWorkspaceId
          ) {
          mutatePhotos((previous) => mergeUploadedPhoto(previous, uploadedPhoto));
          if (hasValidGps(uploadedPhoto.gpsLat, uploadedPhoto.gpsLon)) {
            setLocationIndexRevision((revision) => revision + 1);
          }
          if (uploadedPhoto.locationIndexPending) {
            showToast(uploadedPhoto.warning ?? "照片 GPS 已保存，位置索引将在维护任务中自动重试", "info");
          }
          }

          if (uploadedMediaNeedsThumbnail) {
            let persistedThumbnailUrl: string | null = null;
            try {
              const thumbnail = await thumbnailPromise;
              if (
                thumbnail
                && uploadAuthGeneration === getAuthGeneration()
                && currentGroupIdRef.current === uploadWorkspaceId
                && !batchController.signal.aborted
              ) {
                const thumbnailUrl = await setPhotoThumbnail(uploadedPhoto.name, thumbnail);
                persistedThumbnailUrl = thumbnailUrl;
                if (
                  thumbnailUrl
                  && uploadAuthGeneration === getAuthGeneration()
                  && currentGroupIdRef.current === uploadWorkspaceId
                ) {
                  mutatePhotos((previous) => previous.map((p) => (
                    p.name === uploadedPhoto.name
                      ? {
                          ...p,
                          thumbnailUrl: selectFresherMediaUrl(p.thumbnailUrl, thumbnailUrl),
                        }
                      : p
                  )));
                }
              }
            } finally {
              markPhotoThumbnailPersistencePending(
                uploadedPhoto.name,
                false,
                persistedThumbnailUrl ?? undefined,
              );
            }
          }
        },
      });

      if (currentGroupIdRef.current !== uploadWorkspaceId && !batchController.signal.aborted) {
        batchController.abort(new UploadWorkspaceChangedError());
      }
      const finalProgress = aggregateUploadProgress(result.items);
      const resultSummary = formatUploadResultSummary(finalProgress);
      const cancellationMessage = () => {
        const reason = batchAbortReason();
        return reason instanceof UploadWorkspaceChangedError
          ? reason.message
          : "登录状态已变更，上传已停止";
      };
      if (batchController.signal.aborted || result.cancelled.length > 0) {
        if (ownsUploadBatch()) {
          setUploadProgress(null);
          setUploadTotalSize(null);
          setUploadSpeed("");
          setUploadPaused(false);
          pausedRef.current = false;
        }
        showToast(`${resultSummary}；${cancellationMessage()}`, "error");
        return;
      }

      setUploadProgress({
        ...finalProgress,
        folder,
      });
      setUploadSpeed("");
      if (result.succeeded.length > 0) {
        await fetchPhotos();
      }
      setUploadProgress(null);
      setUploadTotalSize(null);
      setUploadPaused(false);
      pausedRef.current = false;
      const refreshCancellationMessage = batchController.signal.aborted
        ? cancellationMessage()
        : null;
      showToast(
        refreshCancellationMessage
          ? `${resultSummary}；${refreshCancellationMessage}`
          : resultSummary,
        refreshCancellationMessage
          || finalProgress.failedCount > 0
          || finalProgress.cancelledCount > 0
          ? "error"
          : "success",
      );
    } finally {
      unsubscribeAuth();
      if (ownsUploadBatch()) {
        uploadResumeWaitersRef.current.clear();
        uploadBatchRef.current = null;
      }
    }
  };
  // Keep ref up to date so paste handler always calls latest version
  uploadToFolderRef.current = handleUploadToFolder;

  const handleToggleUploadPause = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setUploadPaused(next);
    if (!next) {
      for (const resume of [...uploadResumeWaitersRef.current]) resume();
    }
  };

  const handleDelete = async (name: string) => {
    try {
      await deletePhoto(name);
      mutatePhotos((prev) => prev.filter((p) => p.name !== name));
      showToast("照片已删除", "success");
    } catch {
      showToast("删除失败，请重试", "error");
    }
  };

  const handleBatchDeleteWithProgress = async (names: string[]) => {
    if (names.length === 0) return;
    setDeleteProgress({ done: 0, total: names.length, label: "删除中" });
    let failed = 0;
    for (let i = 0; i < names.length; i++) {
      try {
        await deletePhoto(names[i]);
        mutatePhotos((prev) => prev.filter((p) => p.name !== names[i]));
      } catch { failed++; }
      setDeleteProgress({ done: i + 1, total: names.length, label: "删除中" });
    }
    setDeleteProgress(null);
    if (failed > 0) showToast(`${failed} 张删除失败`, "error");
    else showToast(`已删除 ${names.length} 张照片`, "success");
  };

  const handleSubjectUpdate = (name: string, subject: string) => {
    mutatePhotos((prev) =>
      prev.map((p) => (p.name === name ? { ...p, subject } : p))
    );
  };

  const handleTakenAtUpdate = (name: string, takenAt: string) => {
    mutatePhotos((prev) =>
      prev.map((p) => (p.name === name ? { ...p, takenAt } : p))
    );
  };

  const handleGpsUpdate = (name: string, gpsLat: string, gpsLon: string) => {
    mutatePhotos((prev) => applyAuthoritativeGpsUpdate(prev, name, gpsLat, gpsLon));
  };

  const handleRenamePhoto = (name: string, newOriginalName: string) => {
    mutatePhotos((prev) =>
      prev.map((p) => (p.name === name ? { ...p, originalName: newOriginalName } : p))
    );
  };

  const handleThumbnailUpdate = useCallback((name: string, thumbnailUrl: string) => {
    if (!isPhotoBlobInWorkspace(name, resolvedPhotoWorkspaceIdRef.current)) return;
    if (!photosRef.current.some((photo) => photo.name === name)) return;
    mutatePhotos((previous) => previous.map((photo) =>
      photo.name === name
        ? { ...photo, thumbnailUrl: selectFresherMediaUrl(photo.thumbnailUrl, thumbnailUrl) }
        : photo
    ));
  }, [mutatePhotos]);

  useEffect(
    () => subscribeToPhotoThumbnailResults(handleThumbnailUpdate),
    [handleThumbnailUpdate],
  );

  const handleMomentShareCreated = (photoName: string) => {
    setMomentsShareViews((prev) => ({
      ...prev,
      [photoName]: (prev[photoName] ?? 0) + 1,
    }));
  };

  const handleToggleFavorite = async (name: string, favorite: boolean): Promise<boolean> => {
    mutatePhotos((prev) => prev.map((p) => (p.name === name ? { ...p, favorite } : p)));
    try {
      await setPhotoFavorite(name, favorite, user?.displayName || undefined);
      return true;
    } catch {
      showToast(favorite ? "收藏失败" : "取消收藏失败", "error");
      await fetchPhotos();
      return false;
    }
  };

  const handleMovePhoto = async (name: string, toFolder: string): Promise<boolean> => {
    // Optimistic update (folder display only; name updated after server confirms)
    mutatePhotos((prev) => prev.map((p) => p.name === name ? { ...p, folder: toFolder } : p));
    try {
      const { newName } = await movePhotoToFolder(name, toFolder, user?.displayName || undefined);
      mutatePhotos((prev) => prev.map((p) => p.name === name ? { ...p, name: newName, folder: toFolder } : p));
      return true;
    } catch {
      showToast("移动照片失败", "error");
      if (batchMutationActiveRef.current) {
        refreshAfterBatchMutationRef.current = true;
      } else {
        await fetchPhotos();
      }
      return false;
    }
  };

  const handleRenameFolder = async (oldFolder: string, newFolder: string) => {
    if (transferring) {
      throw new Error(transferGuardMessage);
    }
    const workspaceId = currentGroupId || "personal";
    const operationId = `folder-rename-${Date.now()}-${++folderRenameSequence}`;
    const controller = new AbortController();
    const oldSegments = oldFolder.split("/");
    const newSegments = newFolder.split("/");
    const operation = createFolderRenameOperation(
      operationId,
      workspaceId,
      oldSegments[oldSegments.length - 1] ?? oldFolder,
      newSegments[newSegments.length - 1] ?? newFolder,
    );
    if (!beginFolderRename(folderRenameGate, operation, controller)) {
      throw new Error("已有文件夹重命名正在进行，请等待完成");
    }
    setFolderRenameOperation((current) => reduceFolderRenameEvent(current, {
      type: "start",
      operation,
    }));

    try {
      const res = await renameFolderApi(
        oldFolder,
        newFolder,
        currentGroupId || undefined,
        controller.signal,
      );
      if ((currentGroupIdRef.current || "personal") !== workspaceId) {
        throw new FolderRenameWorkspaceChangedError();
      }
      setFolderRenameOperation((current) => reduceFolderRenameEvent(current, {
        type: "phase",
        operationId,
        phase: "reconciling",
      }));
      await fetchPhotos();
      if ((currentGroupIdRef.current || "personal") !== workspaceId) {
        throw new FolderRenameWorkspaceChangedError();
      }
      showToast(`文件夹已重命名（${res.renamed} 个媒体文件已更新）`, "success");
    } catch (e) {
      const workspaceChanged = (currentGroupIdRef.current || "personal") !== workspaceId
        || controller.signal.reason instanceof FolderRenameWorkspaceChangedError
        || e instanceof FolderRenameWorkspaceChangedError;
      setFolderRenameOperation((current) => reduceFolderRenameEvent(current, {
        type: "phase",
        operationId,
        phase: "reconciling",
      }));
      await fetchPhotosRef.current();
      if (workspaceChanged) throw new FolderRenameWorkspaceChangedError();
      throw e;
    } finally {
      finishFolderRename(folderRenameGate, operationId);
      setFolderRenameOperation((current) => reduceFolderRenameEvent(current, {
        type: "finish",
        operationId,
      }));
    }
  };

  const handleInstallApp = async (
    restoreFocusTo?: HTMLElement | null,
    closeSettingsForGuidance = false,
  ) => {
    const promptRestoreTarget = restoreFocusTo
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    installGuideRestoreFocusRef.current = closeSettingsForGuidance
      ? settingsRestoreFocusRef.current ?? promptRestoreTarget
      : promptRestoreTarget;
    const showInstallGuidance = () => {
      if (restoreFocusTo === userAvatarButtonRef.current) {
        lockHeaderForUserMenuDialog();
      }
      if (closeSettingsForGuidance) setShowSettings(false);
      setShowInstallGuide(true);
    };
    try {
      const result = await pwaInstall.requestInstall();
      if (result.status === "guidance") {
        showInstallGuidance();
      } else if (result.status === "prompted" && result.outcome === "accepted") {
        showToast("已确认安装，请按浏览器提示完成", "success");
        restoreFocus(promptRestoreTarget);
      } else if (result.status === "prompted") {
        showToast("已取消安装，仍可从用户菜单或“设置 → 应用”再次打开", "info");
        restoreFocus(promptRestoreTarget);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "无法打开安装提示，请查看安装指引", "error");
      showInstallGuidance();
    }
  };

  const handleRefreshToUpdate = async () => {
    if (updatingApp) return;
    setUpdatingApp(true);
    try {
      const result = await activatePwaUpdate(window as PwaUpdateBrowserWindow);
      if (result === "blocked-transferring") {
        showToast("传输进行中，请在传输完成后更新", "info");
        return;
      }
      if (result === "missing-updater") {
        showToast("更新服务暂不可用，请稍后再试", "error");
        return;
      }
      if (result === "offline" || result === "timed-out") {
        showToast(result === "offline" ? "联网后再更新" : "更新超时，可继续浏览", "error");
        return;
      }
      setUpdateReady(false);
    } catch {
      showToast("更新失败，可继续浏览", "error");
    } finally {
      setUpdatingApp(false);
    }
  };

  const handleLaterUpdate = () => {
    (window as PwaUpdateBrowserWindow).__CF_PWA_UPDATE_READY__ = false;
    setUpdateReady(false);
  };

  const dismissInstallBanner = () => {
    setInstallBannerDismissed(true);
    writePreference(INSTALL_BANNER_DISMISSED_KEY, "1");
  };

  const openSettingsTab = (tab: SettingsEntryTab, focusTarget: SettingsFocusTarget = "overview", focusItemId?: string) => {
    if (folderRenameGate.current) {
      showToast(transferGuardMessageRef.current, "info");
      return;
    }
    settingsRestoreFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setSettingsInitialTab(tab);
    setSettingsFocusTarget(focusTarget);
    setSettingsFocusItemId(focusItemId);
    setShowSettings(true);
  };

  const openSettingsFromUserMenu = () => {
    if (folderRenameGate.current) {
      showToast(transferGuardMessageRef.current, "info");
      return;
    }
    settingsRestoreFocusRef.current = userAvatarButtonRef.current;
    lockHeaderForUserMenuDialog();
    setShowSettings(true);
    setUserMenuOpen(false);
  };

  const jumpToTimelinePhoto = (photoName: string, nextFilters?: Partial<FilterState>) => {
    resetFilters({
      ...emptyFilter,
      ...nextFilters,
    });
    setTimelineFocusPhotoName(photoName);
    setTimelineFocusRequestKey(Date.now());
    switchTab("timeline");
  };

  const jumpToRecentUploads = () => {
    setPhotoSortKey("uploaded");
    const targetPhoto = latestPhoto(recentUploads);
    if (!targetPhoto) {
      switchTab("timeline");
      return;
    }
    const recentRange = getQuickDateRanges().last7Days;
    jumpToTimelinePhoto(targetPhoto.name, {
      dateFrom: recentRange.dateFrom,
      dateTo: recentRange.dateTo,
    });
  };

  const jumpToMissingSubjectPhotos = () => {
    const targetPhoto = latestPhoto(photos, (photo) => !photo.subject?.trim());
    if (!targetPhoto) {
      switchTab("timeline");
      return;
    }
    jumpToTimelinePhoto(targetPhoto.name, {
      missingSubjectOnly: true,
    });
  };

  const jumpToOrganize = () => {
    if (missingSubjectCount > 0) {
      jumpToMissingSubjectPhotos();
    } else if (uncategorizedCount > 0) {
      jumpToUncategorizedPhotos();
    } else {
      switchTab("timeline");
    }
  };

  const jumpToUncategorizedPhotos = () => {
    const targetPhoto = latestPhoto(photos, (photo) => !photo.folder?.trim());
    if (!targetPhoto) {
      switchTab("timeline");
      return;
    }
    jumpToTimelinePhoto(targetPhoto.name, {
      uncategorizedOnly: true,
    });
  };

  const installGuideText = useMemo(
    () => getPwaInstallGuidance(pwaInstall.platform),
    [pwaInstall.platform],
  );

  const installBannerText = pwaInstall.mode === "ios" ? "添加到主屏幕" : "安装到设备";
  const workspaceUnavailable = loading || loadError || photos.length === 0;
  const renderPhotoListProgress = () => (
    <PhotoGridSkeleton
      label={photoListProgress.total > 0
        ? `已加载 ${photoListProgress.loaded} / ${photoListProgress.total} 张，正在加载完整图库…`
        : "正在加载完整图库…"}
    />
  );
  const renderWorkspaceStatus = (showPhotoSkeleton = false) => {
    if (loading) {
      if (showPhotoSkeleton) return <PhotoGridSkeleton />;
      return (
        <div className="loading">
          <div className="loading-spinner" />
          <span>加载中…</span>
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="load-error">
          <p>加载照片失败</p>
          <button className="retry-btn" onClick={() => void fetchPhotos()}>重试</button>
        </div>
      );
    }
    if (photos.length === 0) {
      return (
        <div className="empty-gallery">
          <div className="empty-gallery-icon"><PhotoIcon name="image" /></div>
          <p className="empty-gallery-title">上传你的第一张照片</p>
          <p className="empty-gallery-sub">照片会按日期自动排列，也可以用文件夹整理。</p>
          <div className="empty-gallery-actions">
            <button className="empty-gallery-btn" onClick={() => switchTab("folder")}>去上传照片</button>
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className={`app${headerHidden ? " header-hidden" : ""}${headerInteractionActive ? " header-pinned" : ""}`}>
      <a
        className="skip-to-content"
        href={`#${workspaceTabPanelId(activeTab)}`}
        tabIndex={sidebarOpen ? -1 : 0}
        aria-disabled={sidebarOpen || undefined}
        onClick={handleSkipToWorkspacePanel}
      >
        跳到主要内容
      </a>

      {/* Reading progress bar – width/opacity driven by direct DOM ref, no setState */}
      <div ref={progressBarRef} className="scroll-progress-bar" style={{ width: "0%", opacity: 0 }} />

      {/* Global drag-drop overlay */}
      {isDragOver && (
        <div className="drag-overlay">
          <div className="drag-overlay-content">
            <div className="drag-overlay-icon">📂</div>
            <p className="drag-overlay-title">{dragFileCount > 0 ? `拖入 ${dragFileCount} 个文件` : "松开后跳转到文件夹视图上传"}</p>
            <p className="drag-overlay-sub">支持 JPG、PNG、WebP、HEIC 等格式</p>
          </div>
        </div>
      )}

      {/* Keyboard shortcuts help overlay */}
      {showShortcutsHelp && (
        <AuxiliaryLazyBoundary label="快捷键帮助">
          <Suspense fallback={null}>
            <ShortcutsHelpDialog onClose={() => setShowShortcutsHelp(false)} />
          </Suspense>
        </AuxiliaryLazyBoundary>
      )}
      {locationBanner && (
        <div className="location-banner" key={locationBanner}>
          {locationBanner}
        </div>
      )}
      <header
        className="app-header"
        ref={headerRef}
        onFocusCapture={handleNavigationFocusCapture}
        onKeyDownCapture={revealHeader}
      >
        <svg className="app-logo-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 15.2c1.77 0 3.2-1.43 3.2-3.2s-1.43-3.2-3.2-3.2S8.8 10.23 8.8 12s1.43 3.2 3.2 3.2zM9 3L7.17 5H4C2.9 5 2 5.9 2 7v13c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2h-3.17L15 3H9zm3 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 8.5 12 8.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5z"/>
        </svg>
        <h1>
          Cloud Photo
          <span className="header-greeting">{greetingText}</span>
        </h1>
        <GroupSwitcher
          onBeforeSelect={handleGroupSwitch}
          onMenuOpenChange={setGroupMenuOpen}
          onDialogOpenChange={setGroupDialogOpen}
          disabled={transferring}
        />
        <span className="photo-count">
          {photoListComplete
            ? `${photos.length.toLocaleString()} 张`
            : photoListProgress.total > 0
              ? `${photoListProgress.loaded.toLocaleString()} / ${photoListProgress.total.toLocaleString()} 张`
              : "正在加载…"}
          {photoListComplete && recentUploads.length > 0 && (
            <span className="photo-count-recent">+{recentUploads.length} 近7天</span>
          )}
        </span>
        {/* ── Avatar user-menu ── */}
        <div className="user-avatar-wrap" ref={userMenuRef}>
          <button
            ref={userAvatarButtonRef}
            id={USER_MENU_TRIGGER_ID}
            type="button"
            className={`user-avatar-btn${user?.role === "admin" ? " user-avatar-btn--admin" : ""}`}
            onClick={() => setUserMenuOpen((v) => !v)}
            onKeyDown={(event) => {
              if (!["ArrowDown", "Enter", " "].includes(event.key)) return;
              event.preventDefault();
              setUserMenuOpen(true);
            }}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            aria-controls={USER_MENU_ID}
            aria-label={`${userMenuOpen ? "关闭" : "打开"}用户菜单：${user?.displayName ?? "用户"}`}
            title={user?.displayName}
          >
            {user?.displayName?.[0]?.toUpperCase() ?? "U"}
          </button>
          {userMenuOpen && (
            <div
              ref={userMenuPopupRef}
              id={USER_MENU_ID}
              className="user-menu-dropdown"
              role="menu"
              aria-labelledby={USER_MENU_TRIGGER_ID}
              onKeyDown={(event) => {
                if (!userMenuPopupRef.current) return;
                handleMenuKeyDown(
                  event,
                  userMenuPopupRef.current,
                  document.activeElement,
                  closeUserMenu,
                );
              }}
            >
              <div className="user-menu-header" role="presentation">
                <div className="user-menu-name">{user?.displayName}</div>
                <div className="user-menu-sub">
                  <span>@{user?.username}</span>
                  {user?.role === "admin" && <span className="role-badge">Admin</span>}
                </div>
                {temporary && <div className="user-menu-sub">临时登录 · 仅当前页面有效</div>}
              </div>
              <button type="button" role="menuitem" tabIndex={-1} className="user-menu-item" onClick={openSettingsFromUserMenu} disabled={folderRenameOperation !== null}>
                <span className="user-menu-item-icon">⚙️</span> 设置
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="user-menu-item"
                disabled={isStandalone}
                onClick={() => {
                  closeUserMenu(true);
                  void handleInstallApp(userAvatarButtonRef.current);
                }}
              >
                <span className="user-menu-item-icon">{isStandalone ? "✅" : "📲"}</span>
                {isStandalone ? "已安装应用" : "安装应用"}
              </button>
              <button type="button" role="menuitem" tabIndex={-1} className="user-menu-item" onClick={openShortcutsFromUserMenu}>
                <span className="user-menu-item-icon">⌨️</span> 快捷键
              </button>
              {user?.username === SUPER_ADMIN && (
                <>
                  <div className="user-menu-divider" role="separator" />
                  <button type="button" role="menuitem" tabIndex={-1} className="user-menu-item" onClick={openAddAdminFromUserMenu}>
                    <span className="user-menu-item-icon">➕</span> 添加管理员
                  </button>
                </>
              )}
              <div className="user-menu-divider" role="separator" />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="user-menu-item user-menu-item--danger"
                onClick={async () => {
                  setUserMenuOpen(false);
                  try {
                    await logout();
                  } catch (error) {
                    reportPrivateCacheDegradation(error);
                  }
                }}
              >
                <span className="user-menu-item-icon">🚪</span> 退出登录
              </button>
            </div>
          )}
        </div>
      </header>

      {showAddAdmin && (
        <AuxiliaryLazyBoundary label="管理员设置">
          <Suspense fallback={null}><AddAdminDialog onClose={() => setShowAddAdmin(false)} /></Suspense>
        </AuxiliaryLazyBoundary>
      )}
      {showSettings && (
        <AuxiliaryLazyBoundary label="设置">
          <Suspense fallback={null}><SettingsDialog
            onClose={() => setShowSettings(false)}
            onPhotosRestored={fetchPhotos}
            canInstall={canInstall}
            isStandalone={isStandalone}
            installOutcome={pwaInstall.outcome}
            initialTab={settingsInitialTab}
            initialFocusTarget={settingsFocusTarget}
            initialFocusItemId={settingsFocusItemId}
            onInstallApp={(trigger) => void handleInstallApp(trigger, true)}
            restoreFocusTo={settingsRestoreFocusRef.current}
            onMaintenanceStateChange={handleMaintenanceStateChange}
            onTrashMutationStateChange={handleTrashMutationStateChange}
          /></Suspense>
        </AuxiliaryLazyBoundary>
      )}
      {inviteToken && (
        <AuxiliaryLazyBoundary label="邀请">
          <Suspense fallback={null}><InviteAcceptPage token={inviteToken} onDone={dismissInvite} /></Suspense>
        </AuxiliaryLazyBoundary>
      )}
      {showInstallGuide && (
        <AuxiliaryLazyBoundary label="安装指引">
          <Suspense fallback={null}>
            <InstallGuideDialog
              instructions={installGuideText}
              isStandalone={isStandalone}
              onClose={() => setShowInstallGuide(false)}
              restoreFocusTo={installGuideRestoreFocusRef.current}
            />
          </Suspense>
        </AuxiliaryLazyBoundary>
      )}

      <main id="workspace-main" className="app-main" data-workspace-policy={PHOTO_WORKSPACE_POLICY_MARKER}>
        {transferring && (
          <div className="transfer-banner">
            {isTrashMutationActive(trashMutation) && trashMutation ? (
              <>
                <div className="transfer-banner-row">
                  <span className="transfer-banner-icon">🗑️</span>
                  <div className="transfer-banner-body">
                    <span className="transfer-banner-text">{getTrashMutationBannerText(trashMutation)}</span>
                    {trashMutation.failed > 0 && (
                      <span className="transfer-banner-size">失败 {trashMutation.failed} 张</span>
                    )}
                  </div>
                  <span className="transfer-banner-pct">{getTrashMutationPercent(trashMutation)}%</span>
                </div>
                <div className="transfer-banner-track">
                  <div
                    className="transfer-banner-fill"
                    style={{ width: `${getTrashMutationPercent(trashMutation)}%` }}
                  />
                </div>
              </>
            ) : deleteProgress ? (
              <>
                <div className="transfer-banner-row">
                  <span className="transfer-banner-icon">🗑️</span>
                  <div className="transfer-banner-body">
                    <span className="transfer-banner-text">
                      {deleteProgress.label} ({deleteProgress.done}/{deleteProgress.total})
                    </span>
                  </div>
                  <span className="transfer-banner-pct">
                    {Math.round((deleteProgress.done / deleteProgress.total) * 100)}%
                  </span>
                </div>
                <div className="transfer-banner-track">
                  <div
                    className="transfer-banner-fill"
                    style={{ width: `${Math.round((deleteProgress.done / deleteProgress.total) * 100)}%` }}
                  />
                </div>
              </>
            ) : uploadProgress ? (
              <>
                <div className="transfer-banner-row">
                  <span className="transfer-banner-icon">⬆️</span>
                  <div className="transfer-banner-body">
                    <span className="transfer-banner-text">
                      {uploadPaused
                        && (uploadProgress.activeCount > 0 || uploadProgress.queuedCount > 0)
                        ? uploadProgress.activeCount > 0
                          ? `已暂停，${uploadProgress.activeCount} 个仍在上传 (${uploadProgress.filesSettled}/${uploadProgress.filesTotal})`
                          : `已暂停 (${uploadProgress.filesSettled}/${uploadProgress.filesTotal})`
                        : uploadProgress.currentFile
                          ? `上传中 ${uploadProgress.currentFile}${uploadProgress.activeCount > 1 ? ` 等 ${uploadProgress.activeCount} 个` : ""} (${uploadProgress.filesSettled}/${uploadProgress.filesTotal})`
                          : uploadProgress.failedCount > 0
                            ? `成功 ${uploadProgress.succeededCount} / 失败 ${uploadProgress.failedCount}`
                            : uploadProgress.cancelledCount > 0
                              ? `成功 ${uploadProgress.succeededCount} / 已取消 ${uploadProgress.cancelledCount}`
                              : uploadProgress.filesSettled === uploadProgress.filesTotal
                                ? `上传完成 (${uploadProgress.succeededCount}/${uploadProgress.filesTotal})`
                                : `准备上传 (${uploadProgress.filesSettled}/${uploadProgress.filesTotal})`}
                    </span>
                    {uploadTotalSize && (
                      <span className="transfer-banner-size">
                        已传输 {(uploadProgress.transferredBytes / 1024 / 1024).toFixed(1)} / 本批 {(uploadProgress.bytesTotal / 1024 / 1024).toFixed(1)} MB
                        {uploadSpeed ? <span className="transfer-banner-speed"> · {uploadSpeed}</span> : null}
                      </span>
                    )}
                  </div>
                  {uploadProgress.activeCount > 0 || uploadProgress.queuedCount > 0 ? (
                    <button
                      type="button"
                      className="transfer-banner-pause"
                      onClick={handleToggleUploadPause}
                      aria-label={uploadPaused ? "继续上传" : "暂停上传（当前文件传完后暂停）"}
                      title={uploadPaused ? "继续上传" : "暂停上传（当前文件传完后暂停）"}
                    >
                      {uploadPaused ? (
                        <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                          <polygon points="3,1 13,7 3,13" />
                        </svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                          <rect x="2" y="1" width="4" height="12" rx="1" />
                          <rect x="8" y="1" width="4" height="12" rx="1" />
                        </svg>
                      )}
                    </button>
                  ) : null}
                  <span className="transfer-banner-pct">
                    {getUploadProgressPercent(uploadProgress)}%
                  </span>
                </div>
                <div className="transfer-banner-track">
                  <div
                    className="transfer-banner-fill"
                    style={{ width: `${getUploadProgressPercent(uploadProgress)}%` }}
                  />
                </div>
              </>
            ) : voiceTransferState === "recording" ? (
              <div className="transfer-banner-row">
                <span className="transfer-banner-icon">🎙️</span>
                <span className="transfer-banner-text">录音中，请先结束录音</span>
              </div>
            ) : voiceTransferState === "uploading" ? (
              <div className="transfer-banner-row">
                <span className="transfer-banner-icon">🎤</span>
                <span className="transfer-banner-text">语音备注上传中，请勿关闭页面</span>
              </div>
            ) : isMaintenanceTaskActive(maintenanceTask) && maintenanceTask ? (
              <div className="transfer-banner-row">
                <span className="transfer-banner-icon">🧰</span>
                <div className="transfer-banner-body">
                  <span className="transfer-banner-text">{getMaintenanceBannerText(maintenanceTask)}</span>
                  {maintenanceTask.failed > 0 && (
                    <span className="transfer-banner-size">失败 {maintenanceTask.failed} 张</span>
                  )}
                </div>
              </div>
            ) : activeBatchMutation ? (
              <>
                <div className="transfer-banner-row">
                  <span className="transfer-banner-icon">🛠️</span>
                  <div className="transfer-banner-body">
                    <span className="transfer-banner-text">
                      {getBatchMutationLabel(activeBatchMutation.kind)} {activeBatchMutation.done}/{activeBatchMutation.total}
                    </span>
                    {activeBatchMutation.failed > 0 && (
                      <span className="transfer-banner-size">失败 {activeBatchMutation.failed} 张</span>
                    )}
                  </div>
                  <span className="transfer-banner-pct">{getBatchMutationPercent(activeBatchMutation)}%</span>
                </div>
                <div className="transfer-banner-track">
                  <div
                    className="transfer-banner-fill"
                    style={{ width: `${getBatchMutationPercent(activeBatchMutation)}%` }}
                  />
                </div>
              </>
            ) : folderRenameOperation ? (
              <div className="transfer-banner-row">
                <span className="transfer-banner-icon">📁</span>
                <span className="transfer-banner-text">
                  正在重命名文件夹 {folderRenameOperation.oldLabel} → {folderRenameOperation.newLabel}
                  {folderRenameOperation.phase === "reconciling" ? "，正在重新对账" : ""}
                </span>
              </div>
            ) : downloading ? (
              <div className="transfer-banner-row">
                <span className="transfer-banner-icon">⬇️</span>
                <span className="transfer-banner-text">下载中，请勿关闭页面</span>
              </div>
            ) : null}
          </div>
        )}

        {updateReady && (
          <div className="pwa-update-banner">
            <span>{transferring ? "检测到新版本，传输完成后可更新。" : "检测到新版本，点击即可更新。"}</span>
            <div className="pwa-install-actions">
              <button disabled={transferring || updatingApp} onClick={() => void handleRefreshToUpdate()}>
                {transferring ? "传输完成后更新" : updatingApp ? "正在更新…" : "立即更新"}
              </button>
              <button className="pwa-install-later" disabled={updatingApp} onClick={handleLaterUpdate}>稍后提醒</button>
            </div>
          </div>
        )}

        <DeploymentRecoveryNotice />

        {!temporary && !isStandalone && !installBannerDismissed && !updateReady && (
          <div className="pwa-install-banner">
            <span>{installBannerText}</span>
            <div className="pwa-install-actions">
              {canInstall ? (
                <button onClick={(event) => void handleInstallApp(event.currentTarget)}>立即安装</button>
              ) : (
                <button onClick={(event) => {
                  installGuideRestoreFocusRef.current = event.currentTarget;
                  setShowInstallGuide(true);
                }}>查看安装指引</button>
              )}
              <button className="pwa-install-later" onClick={dismissInstallBanner}>稍后</button>
            </div>
          </div>
        )}

        {/* Tab bar */}
        <div
          className="view-tabs-shell-wrap"
          ref={viewTabsShellRef}
          onFocusCapture={handleNavigationFocusCapture}
          onKeyDownCapture={revealHeader}
        >
        <div className="view-tabs-shell">
          <div className="view-tabs-scroll-area">
          <div className={`view-tabs-fade view-tabs-fade--left${viewTabsShowLeft ? " is-visible" : ""}`} />
          <div className={`view-tabs-fade view-tabs-fade--right${viewTabsShowRight ? " is-visible" : ""}`} />
          <div
            className="view-tabs"
            ref={viewTabsRef}
            role="tablist"
            aria-label="工作区主视图"
            onScroll={() => {
            const node = viewTabsRef.current;
            if (!node) return;
            setViewTabsShowLeft(node.scrollLeft > 8);
            setViewTabsShowRight(node.scrollLeft + node.clientWidth < node.scrollWidth - 8);
          }}
          >
            {WORKSPACE_TAB_ORDER.map((tab) => {
              const { label, count, filterActive } = workspaceTabDetails[tab];
              return (
                <button
                  type="button"
                  key={tab}
                  id={workspaceTabId(tab)}
                  className={`view-tab${activeTab === tab ? " active" : ""}`}
                  role="tab"
                  aria-label={label}
                  aria-selected={activeTab === tab}
                  aria-controls={workspaceTabPanelId(tab)}
                  tabIndex={activeTab === tab ? 0 : -1}
                  onClick={() => activateWorkspaceTab(tab)}
                  onKeyDown={(event) => handleWorkspaceTabKeyDown(event, tab)}
                >
                  <PhotoIcon name={tab} />
                  <span aria-hidden="true">{label}</span>
                  {count !== null && (
                    <span aria-hidden="true" className="view-tab-count">{count}</span>
                  )}
                  {filterActive && <span aria-hidden="true" className="view-tab-filter-dot" />}
                </button>
              );
            })}
          </div>
          </div>
          {activeTab === "timeline" && photoListComplete && hasPhotos && (
            <div className="quick-date-chips" role="group" aria-label="快速筛选与排序">
              {QUICK_DATE_FILTER_OPTIONS.map(({ key, label, title }) => (
                <button
                  key={key}
                  className={`quick-chip${activeQuickDateFilter === key ? " active" : ""}`}
                  onClick={() => toggleQuickDateFilter(key)}
                  aria-pressed={activeQuickDateFilter === key}
                  title={`${title}，按${photoSortKey === "taken" ? "拍摄" : "上传"}时间筛选`}
                >{label}</button>
              ))}
              <button
                className={`quick-chip${filters.favoriteOnly ? " active" : ""}`}
                aria-pressed={filters.favoriteOnly}
                onClick={() => setFilters((f) => ({ ...f, favoriteOnly: !f.favoriteOnly }))}
              ><PhotoIcon name="favorite" filled={filters.favoriteOnly} />收藏</button>
              {availableFolders.slice(0, 4).map((folder) => (
                <button
                  key={folder}
                  className={`quick-chip quick-chip--folder${filters.folder === folder ? " active" : ""}`}
                  aria-pressed={filters.folder === folder}
                  onClick={() => setFilters((f) => ({ ...f, folder: f.folder === folder ? "" : folder }))}
                  title={folder}
                ><PhotoIcon name="folder" /><span>{folder.split("/").filter(Boolean).pop() ?? folder}</span></button>
              ))}
              {missingSubjectCount > 0 && (
                <button
                  className={`quick-chip quick-chip--organize${filters.missingSubjectOnly ? " active" : ""}`}
                  aria-pressed={filters.missingSubjectOnly}
                  onClick={() => setFilters((f) => ({ ...f, missingSubjectOnly: !f.missingSubjectOnly, uncategorizedOnly: false }))}
                >无主题 {missingSubjectCount}</button>
              )}
              {uncategorizedCount > 0 && (
                <button
                  className={`quick-chip quick-chip--organize${filters.uncategorizedOnly ? " active" : ""}`}
                  aria-pressed={filters.uncategorizedOnly}
                  onClick={() => setFilters((f) => ({ ...f, uncategorizedOnly: !f.uncategorizedOnly, missingSubjectOnly: false }))}
                >未分类 {uncategorizedCount}</button>
              )}
              {activeFiltersCount > 0 && (
                <button className="quick-chip quick-chip--clear" onClick={() => resetFilters()}>清空筛选</button>
              )}
              {/* Sort key toggle */}
              <button
                className={`quick-chip quick-chip--sort${photoSortKey === "taken" ? " active" : ""}`}
                aria-pressed={photoSortKey === "taken"}
                onClick={() => setPhotoSortKey("taken")}
                title="按照片拍摄时间排序和筛选日期"
              >拍摄时间</button>
              <button
                className={`quick-chip quick-chip--sort${photoSortKey === "uploaded" ? " active" : ""}`}
                aria-pressed={photoSortKey === "uploaded"}
                onClick={() => setPhotoSortKey("uploaded")}
                title="按上传时间排序和筛选日期"
              >上传时间</button>
              {/* Sort order toggle */}
              <button
                className={`quick-chip quick-chip--sort${photoSortAsc ? " active" : ""}`}
                onClick={() => setPhotoSortAsc((v) => !v)}
                title={photoSortAsc ? "当前：时间正序" : "当前：时间倒序"}
              >{photoSortAsc ? "↑ 最早" : "↓ 最新"}</button>
            </div>
          )}
        </div>{/* /view-tabs-shell */}

        {activeTab === "timeline" && photoListComplete && photos.length > 0 && (
            <div className="weekly-summary-card">
              <div className="weekly-summary-toolbar">
                <button
                  className="weekly-summary-toggle"
                  aria-expanded={weeklyCardExpanded}
                  onClick={() => setWeeklyCardExpanded((v) => !v)}
                >
                  <span className="weekly-summary-title">本周概况</span>
                  {!weeklyCardExpanded && (
                    <span className="weekly-summary-peek">{weeklyStats.thisWeek} 张上传 · {weeklyStats.favorites} 张收藏 · {storageUsed}</span>
                  )}
                  <span className="weekly-summary-chevron" aria-hidden="true"><PhotoIcon name="next" /></span>
                </button>
                {todayCount > 0 && !filters.dateFrom && !filters.dateTo && (
                  <button className="today-uploads-jump" onClick={showTodayUploads} title="仅查看今日上传">
                    今日上传 {todayCount} 张
                  </button>
                )}
              </div>
              {weeklyCardExpanded && (
                <div className="weekly-summary-body">
                  <div className="weekly-summary-row">
                    <span>本周上传</span><strong>{weeklyStats.thisWeek} 张</strong>
                  </div>
                  <div className="weekly-summary-row">
                    <span>总收藏</span><strong>{weeklyStats.favorites} 张</strong>
                  </div>
                  <div className="weekly-summary-row">
                    <span>文件夹</span><strong>{availableFolders.length} 个</strong>
                  </div>
                  <div className="weekly-summary-row">
                    <span>占用存储</span><strong>{storageUsed}</strong>
                  </div>
                  {todayCount > 0 && (
                    <div className="weekly-summary-row weekly-summary-row--highlight">
                      <span>今日上传</span><strong>{todayCount} 张</strong>
                    </div>
                  )}
                  <button
                    className="share-summary-btn"
                    onClick={() => {
                      const text = `📷 Cloud Photo 周报\n本周上传：${weeklyStats.thisWeek} 张\n总收藏：${weeklyStats.favorites} 张\n文件夹：${availableFolders.length} 个\n总照片：${photos.length} 张\n占用存储：${storageUsed}`;
                      void navigator.clipboard.writeText(text).then(() => showToast("周报已复制到剪贴板 📋", "success"));
                    }}
                  >复制周报</button>
                </div>
              )}
            </div>
          )}

        </div>{/* /view-tabs-shell-wrap */}

        <div className="workspace-layout">
          <div className="workspace-main">
            {photoListComplete && hasPhotos && (activeTab === "timeline" || activeTab === "moments") && (
              <WorkspaceFab
                activeTab={activeTab as "timeline" | "moments"}
                hidden={sidebarOpen}
                filterCount={activeTab === "timeline" ? activeFiltersCount : 0}
                onOpenSidebar={openWorkspaceSidebar}
                onPrimaryChipClick={activeTab === "timeline" ? jumpToRecentUploads : () => openSettingsTab("app", "managed-shares", managedShareLinks[0]?.id)}
                onSecondaryChipClick={activeTab === "timeline" ? jumpToOrganize : () => openSettingsTab("diagnostics", "diagnostics")}
              />
            )}

            {/* Preserve loaded cards after the first timeline visit in this workspace. */}
            <div
              role="tabpanel"
              id={workspaceTabPanelId("timeline")}
              aria-labelledby={workspaceTabId("timeline")}
              tabIndex={activeTab === "timeline" ? 0 : -1}
              hidden={activeTab !== "timeline"}
            >
              {activeTab !== "timeline" && (!timelineMounted || !photoListComplete) ? null : workspaceUnavailable
                ? (activeTab === "timeline" ? renderWorkspaceStatus(true) : null)
                : !photoListComplete ? (
                  <ProgressivePhotoPreview
                    photos={photos}
                    loaded={photoListProgress.loaded}
                    total={photoListProgress.total}
                  />
                )
                : (
              <ErrorBoundary
                key={`timeline:${currentGroupId || "personal"}`}
                label="时间线"
                recovery
              >
              {filteredPhotos.length === 0 ? (
                <div className="empty-gallery empty-gallery--actionable">
                  <div className="empty-gallery-icon"><PhotoIcon name="zoom" /></div>
                  <p className="empty-gallery-title">当前筛选没有匹配照片</p>
                  <p className="empty-gallery-sub">可以一键清空筛选，或者去文件夹视图继续上传和整理。</p>
                  <div className="empty-gallery-actions">
                    {activeFiltersCount > 0 && (
                      <button className="empty-gallery-btn" onClick={() => resetFilters()}>
                        清空筛选
                      </button>
                    )}
                    <button className="empty-gallery-btn empty-gallery-btn--secondary" onClick={() => switchTab("folder")}>
                      去文件夹视图
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <OnThisDayCard photos={photos} onJumpToPhoto={jumpToTimelinePhoto} />
                  <Suspense fallback={<PhotoGridSkeleton label="正在加载照片视图…" />}>
                    <PhotoGallery
                      key={`timeline:${photoCacheScope}:${resolvedPhotoWorkspaceId ?? "unresolved"}`}
                      photos={filteredPhotos}
                      onDelete={handleDelete}
                      onBatchDelete={handleBatchDeleteWithProgress}
                      onSubjectUpdate={handleSubjectUpdate}
                      onTakenAtUpdate={handleTakenAtUpdate}
                      onGpsUpdate={handleGpsUpdate}
                      onRenamePhoto={handleRenamePhoto}
                      onToggleFavorite={handleToggleFavorite}
                      onMovePhoto={handleMovePhoto}
                      onDownloadStateChange={setDownloading}
                      onVoiceStateChange={handleTimelineVoiceStateChange}
                      onBatchMutationChange={handleTimelineBatchMutationChange}
                      batchMutationActive={batchMutationStates.timeline !== null}
                      onShareCreated={handleMomentShareCreated}
                      onThumbnailUpdate={handleThumbnailUpdate}
                      userName={user?.displayName}
                      privateMomentsWorkspace={resolvedPhotoWorkspaceId}
                      showImportantMoments={false}
                      reverseOrder={photoSortAsc}
                      sortKey={photoSortKey}
                      gridSize={gridSize}
                      focusPhotoName={timelineFocusPhotoName ?? undefined}
                      focusRequestKey={timelineFocusRequestKey}
                    />
                  </Suspense>
                </>
              )}
              </ErrorBoundary>
                )}
            </div>

            {/* ── Moments panel ── mounted on first visit, then kept mounted */}
            <div
              role="tabpanel"
              id={workspaceTabPanelId("moments")}
              aria-labelledby={workspaceTabId("moments")}
              tabIndex={activeTab === "moments" ? 0 : -1}
              hidden={activeTab !== "moments"}
            >
              {workspaceUnavailable
                ? (activeTab === "moments" ? renderWorkspaceStatus(true) : null)
                : !photoListComplete
                  ? (activeTab === "moments" ? renderPhotoListProgress() : null)
                : (momentsMounted || activeTab === "moments") ? (
              <ErrorBoundary
                key={`moments:${currentGroupId || "personal"}`}
                label="重要片段"
                recovery
              >
              <Suspense fallback={<PhotoGridSkeleton label="正在加载照片视图…" />}>
                <PhotoGallery
                  key={`moments:${photoCacheScope}:${resolvedPhotoWorkspaceId ?? "unresolved"}`}
                  photos={importantPhotos}
                  onDelete={handleDelete}
                  onBatchDelete={handleBatchDeleteWithProgress}
                  onSubjectUpdate={handleSubjectUpdate}
                  onTakenAtUpdate={handleTakenAtUpdate}
                  onGpsUpdate={handleGpsUpdate}
                  onRenamePhoto={handleRenamePhoto}
                  onToggleFavorite={handleToggleFavorite}
                  onMovePhoto={handleMovePhoto}
                  onDownloadStateChange={setDownloading}
                  onVoiceStateChange={handleMomentsVoiceStateChange}
                  onBatchMutationChange={handleMomentsBatchMutationChange}
                  batchMutationActive={batchMutationStates.moments !== null}
                  onShareCreated={handleMomentShareCreated}
                  onThumbnailUpdate={handleThumbnailUpdate}
                  userName={user?.displayName}
                  privateMomentsWorkspace={resolvedPhotoWorkspaceId}
                  showMemoryHighlights={false}
                  showImportantMoments={false}
                  momentsMode
                  momentsShareViews={momentsShareViews}
                  onMomentsCountChange={setMomentsDisplayCount}
                  gridSize={gridSize}
                />
              </Suspense>
              </ErrorBoundary>
                ) : null}
            </div>

            {/* ── Folder panel ── mounted on first visit, then kept mounted */}
            <div
              role="tabpanel"
              id={workspaceTabPanelId("folder")}
              aria-labelledby={workspaceTabId("folder")}
              tabIndex={activeTab === "folder" ? 0 : -1}
              hidden={activeTab !== "folder"}
            >
              {loading || loadError
                ? (activeTab === "folder" ? renderWorkspaceStatus(true) : null)
                : !photoListComplete
                  ? (activeTab === "folder" ? renderPhotoListProgress() : null)
                : (folderMounted || activeTab === "folder") ? (
              <ErrorBoundary
                key={`folder:${currentGroupId || "personal"}`}
                label="文件夹"
                recovery
              >
              <Suspense fallback={<PhotoGridSkeleton label="正在加载文件夹照片…" />}><FolderView
                key={currentGroupId || "personal"}
                photos={photos}
                onDelete={handleDelete}
                onBatchDelete={handleBatchDeleteWithProgress}
                onSubjectUpdate={handleSubjectUpdate}
                onTakenAtUpdate={handleTakenAtUpdate}
                onRenamePhoto={handleRenamePhoto}
                onToggleFavorite={handleToggleFavorite}
                onUploadToFolder={handleUploadToFolder}
                uploadProgress={uploadProgress}
                onMovePhoto={handleMovePhoto}
                onRenameFolder={handleRenameFolder}
                onDownloadStateChange={setDownloading}
                onVoiceStateChange={handleFolderVoiceStateChange}
                onBatchMutationChange={handleFolderBatchMutationChange}
                batchMutationActive={batchMutationStates.folder !== null}
                folderRenameActive={folderRenameOperation !== null}
                onShareCreated={handleMomentShareCreated}
                onThumbnailUpdate={handleThumbnailUpdate}
                userName={user?.displayName}
                currentGroupId={currentGroupId || undefined}
                contextKey={currentGroupId || "personal"}
              /></Suspense>
              </ErrorBoundary>
                ) : null}
            </div>

            {/* ── Map / Capsule / Story: lazy-conditional (heavier bundles, visited less often) */}
            <div
              role="tabpanel"
              id={workspaceTabPanelId("map")}
              aria-labelledby={workspaceTabId("map")}
              tabIndex={activeTab === "map" ? 0 : -1}
              hidden={activeTab !== "map"}
            >
              {workspaceUnavailable
                ? (activeTab === "map" ? renderWorkspaceStatus() : null)
                : !photoListComplete
                  ? (activeTab === "map" ? renderPhotoListProgress() : null)
                : activeTab === "map" && resolvedPhotoWorkspaceId !== null ? (
                  <ErrorBoundary
                    key={`map:${currentGroupId || "personal"}`}
                    label="记忆地图"
                    recovery
                  >
                  <Suspense fallback={<div className="loading"><div className="loading-spinner" /><span>加载地图…</span></div>}>
                      <MemoryMap
                        photos={photos}
                        groupId={resolvedPhotoWorkspaceId}
                        photosGroupId={photosGroupId}
                        locationIndexRevision={locationIndexRevision}
                        onViewPhoto={jumpToTimelinePhoto}
                        onGpsUpdate={(name, lat, lon) =>
                          mutatePhotos((prev) => applyAuthoritativeGpsUpdate(prev, name, lat, lon))
                        }
                      />
                  </Suspense>
                  </ErrorBoundary>
                ) : activeTab === "map" ? (
                  <div className="loading"><div className="loading-spinner" /><span>正在确认照片空间…</span></div>
                ) : null}
            </div>
            <div
              role="tabpanel"
              id={workspaceTabPanelId("capsule")}
              aria-labelledby={workspaceTabId("capsule")}
              tabIndex={activeTab === "capsule" ? 0 : -1}
              hidden={activeTab !== "capsule"}
            >
              {workspaceUnavailable
                ? (activeTab === "capsule" ? renderWorkspaceStatus() : null)
                : !photoListComplete
                  ? (activeTab === "capsule" ? renderPhotoListProgress() : null)
                : activeTab === "capsule" && temporary ? (
                  <div className="loading" role="status">时光胶囊保存在本机，请允许浏览器存储后再使用。其他相册功能仍可使用。</div>
                )
                : activeTab === "capsule" && user ? (
                  <ErrorBoundary
                    key={`capsule:${currentGroupId || "personal"}`}
                    label="时光胶囊"
                    recovery
                  >
                  <Suspense fallback={null}>
                    <TimeCapsule
                      photos={photos}
                      userId={user.id}
                      workspaceKey={currentGroupId || "personal"}
                      onViewPhoto={jumpToTimelinePhoto}
                    />
                  </Suspense>
                  </ErrorBoundary>
                ) : null}
            </div>
            <div
              role="tabpanel"
              id={workspaceTabPanelId("story")}
              aria-labelledby={workspaceTabId("story")}
              tabIndex={activeTab === "story" ? 0 : -1}
              hidden={activeTab !== "story"}
            >
              {workspaceUnavailable
                ? (activeTab === "story" ? renderWorkspaceStatus() : null)
                : !photoListComplete
                  ? (activeTab === "story" ? renderPhotoListProgress() : null)
                : activeTab === "story" ? (
                  <ErrorBoundary
                    key={`story:${currentGroupId || "personal"}`}
                    label="自动故事"
                    recovery
                  >
                  <Suspense fallback={null}>
                    <AutoStory photos={photos} />
                  </Suspense>
                  </ErrorBoundary>
                ) : null}
            </div>
          </div>

          {photoListComplete && <WorkspaceSidebar
            activeTab={(activeTab === "map" || activeTab === "capsule" || activeTab === "story" ? "timeline" : activeTab) as "timeline" | "folder" | "moments"}
            isOpen={sidebarOpen}
            filters={filters}
            onFiltersChange={setFilters}
            uploaders={uploaders}
            subjects={subjects}
            totalPhotos={photos.length}
            filteredPhotos={filteredPhotos.length}
            recentUploadsCount={recentUploads.length}
            latestUploadText={latestUploadText}
            missingSubjectCount={missingSubjectCount}
            uncategorizedCount={uncategorizedCount}
            managedShareLinksCount={shareSummary.active}
            managedShareViewsTotal={shareSummary.views}
            expiringSoonShareLinksCount={shareSummary.expiring}
            topSharedPhotoName={shareSummary.top}
            homeDiagnostics={homeDiagnostics}
            momentsStats={momentsStats}
            onJumpRecentUploads={jumpToRecentUploads}
            onJumpMissingSubject={jumpToMissingSubjectPhotos}
            onJumpUncategorized={jumpToUncategorizedPhotos}
            onOpenManagedShares={() => openSettingsTab("app", "managed-shares", managedShareLinks[0]?.id)}
            onOpenDiagnostics={() => openSettingsTab("diagnostics", "diagnostics")}
            onClose={closeWorkspaceSidebar}
            restoreFocusTo={sidebarRestoreFocusRef.current}
            gridSize={gridSize}
            onGridSizeChange={handleGridSizeChange}
            filterResetVersion={filterResetVersion}
          />}
        </div>
      </main>

      {showScrollTop && (
        <button
          className="scroll-top-btn"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          title="返回顶部"
          aria-label="返回顶部"
        >顶部</button>
      )}
      {showWhatsNewPopup && !showSettings && (
        <AuxiliaryLazyBoundary label="版本更新">
          <Suspense fallback={null}><WhatsNewPopup /></Suspense>
        </AuxiliaryLazyBoundary>
      )}
    </div>
  );
}

function AuthenticatedApp() {
  return (
    <GroupProvider>
      <AppContent />
    </GroupProvider>
  );
}

export default AuthenticatedApp;
