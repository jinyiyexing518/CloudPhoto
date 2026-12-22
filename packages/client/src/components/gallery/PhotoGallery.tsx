import { useState, useEffect, useCallback, useMemo, useRef, memo } from "react";
import { createPortal } from "react-dom";
import {
  Photo,
  type PhotoListProgress,
  updatePhotoSubject,
  renamePhoto as apiRenamePhoto,
  downloadPhotoApi,
  createPhotoShareLink,
  listMomentInsights,
  recordMomentViewApi,
  MomentInsight,
  ManagedMomentsUnavailableError,
  setPhotoVoiceMemo as apiSetVoiceMemo,
  updatePhotoTakenAt,
  updatePhotoGps,
  fetchMotionVideoBlob,
} from "../../services/photoApi";
import { DEFAULT_PAGE_SIZE, GALLERY_EAGER_MEDIA_COUNT, SCROLL_SENTINEL_MARGIN } from "@cloudphoto/algorithm";
import {
  addRecentShareLink,
  captureRecentShareLinksContext,
  isRecentShareLinksContextCurrent,
} from "../../services/share/shareLinksStore";
import { reportLazyBoundaryFailure } from "../../pwa/deploymentRecovery";
import PhotoIcon from "../shared/PhotoIcon";
import { ViewerActions, ViewerImage } from "./PhotoViewer";
import { getPhotoDisplayName } from "./photoCardAccessibility";
import { copyText } from "../../services/share/clipboard";
import {
  fallbackMediaSource,
  fetchMediaWithFallback,
  getPreferredMediaUrl,
  preloadImageWithFallback,
  videoPlaybackCrossOrigin,
} from "../../services/mediaRoute";
import {
  getVideoPlaybackRenderState,
} from "../../services/videoPlaybackSession";
import { useResilientVideoPlayback } from "../../services/useResilientVideoPlayback";
import { isVideoCoverKnownBroken } from "../../services/videoCoverRepair";
import { needsPlaybackVideoCoverCapture } from "../../services/videoCoverRepairPolicy";
import PhotoCard from "./PhotoCard";
import type { FilterState } from "./filterState";
import { useToast } from "../../contexts/ToastContext";
import {
  formatPhotoDateTime,
  formatPhotoGroupDate,
  getFirstLocalCalendarDateKey,
  getLocalCalendarDateKey,
} from "../../utils/dateFormat";
import PhotoTimeEditDialog from "../shared/PhotoTimeEditDialog";
import LocationSearchPanel from "../shared/LazyLocationSearchPanel";
import BatchOperationsBar from "../shared/BatchOperationsBar";
import { usePhotoLocationAddress } from "./usePhotoLocationAddress";
import { type VoiceTransferState } from "../../transfer/voiceTransferState";
import {
  runBatchMutationBoundary,
  type BatchMutationEvent,
  type BatchMutationGate,
  type BatchMutationKind,
  type BatchMutationResult,
} from "../../transfer/batchMutationState";
import { isModalShortcutTarget } from "../shared/modalFocus";
import { useModalFocusBoundary } from "../shared/useModalFocusBoundary";
import {
  capturePrivateMomentsContext,
  isPrivateMomentsContextCurrent,
  mutatePrivateMomentInsights,
  readPrivateMomentInsights,
  recordPrivateMomentViewLocally,
  subscribePrivateMomentInsights,
  writePrivateMomentInsights,
  writePrivateMomentsDiagnostics,
  type PrivateMomentsContext,
} from "../../services/privateMomentsStore";
import { registerPrivatePhotoCacheReset } from "../../services/privatePhotoCacheLifecycle";
import { getGoogleMapsUrl, readGpsCoordinates } from "../../utils/gpsCoordinates";

let photoGalleryBatchMutationSequence = 0;

interface Props {
  photos: Photo[];
  progress?: PhotoListProgress | null;
  filters?: FilterState;
  onDelete: (name: string) => void | Promise<void>;
  onSubjectUpdate: (name: string, subject: string) => void;
  onRenamePhoto: (name: string, newOriginalName: string) => void;
  onTakenAtUpdate?: (name: string, takenAt: string) => void;
  onGpsUpdate?: (name: string, gpsLat: string, gpsLon: string) => void;
  onToggleFavorite: (name: string, favorite: boolean) => Promise<boolean>;
  onMovePhoto?: (name: string, toFolder: string) => Promise<boolean>;
  onBatchDelete?: (names: string[]) => Promise<void>;
  onDownloadStateChange?: (downloading: boolean) => void;
  onVoiceStateChange?: (state: VoiceTransferState) => void;
  onBatchMutationChange?: (event: BatchMutationEvent) => void;
  batchMutationActive?: boolean;
  onShareCreated?: (photoName: string) => void;
  onThumbnailUpdate?: (photoName: string, thumbnailUrl: string) => void;
  userName?: string;
  privateMomentsWorkspace: string | null;
  showMemoryHighlights?: boolean;
  showImportantMoments?: boolean;
  momentsMode?: boolean;
  momentsShareViews?: Record<string, number>;
  focusPhotoName?: string;
  focusRequestKey?: number;
  /** When true, oldest date groups appear first instead of newest */
  reverseOrder?: boolean;
  /** Whether to group/sort by photo taken time or upload time */
  sortKey?: "taken" | "uploaded";
  /** Thumbnail grid density */
  gridSize?: "sm" | "md" | "lg";
  /** Called with the number of moments cards currently shown (after filter + cap) */
  onMomentsCountChange?: (count: number) => void;
}

interface DateGroup {
  key: string;       // YYYY-MM-DD, with 0000-00-00 reserved for unknown dates
  label: string;
  photos: Photo[];
}

interface MomentsFilterState {
  query: string;
  engagementBand: "all" | "high" | "medium" | "low";
  recommendationBand: "all" | "high" | "favorite" | "fresh";
  viewBand: "all" | "hot" | "viewed" | "unviewed";
  shareBand: "all" | "shared" | "viral" | "notShared";
  sortBy: "engagement" | "views" | "recent" | "shares" | "recommended";
}

interface MomentCardData {
  photo: Photo;
  rank: number;
  score: number;
  shareViews: number;
  totalViews: number;
  lastViewedAt?: string;
  topViewer?: string;
  engagement: number;
}

const PAGE_SIZE = DEFAULT_PAGE_SIZE;
const MOMENTS_MAX = 20;
const MOMENT_SCORE_FAVORITE_WEIGHT = 120;
const MOMENT_SCORE_SUBJECT_WEIGHT = 20;
const MOMENT_SCORE_RECENCY_MAX = 40;
const MOMENT_HOT_VIEW_THRESHOLD = 3;
const MOMENT_ENGAGEMENT_VIEW_WEIGHT = 24;
const MOMENT_ENGAGEMENT_RECENT_WINDOW_HOURS = 72;
async function toClipboardPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) => png ? resolve(png) : reject(new Error("PNG conversion failed")),
        "image/png",
      );
    });
  } finally {
    bitmap.close();
  }
}

function splitDisplayName(value: string): { baseName: string; extension: string } {
  const trimmed = value.trim();
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === trimmed.length - 1) {
    return { baseName: trimmed, extension: "" };
  }
  return {
    baseName: trimmed.slice(0, lastDot),
    extension: trimmed.slice(lastDot),
  };
}

function normalizeRenameBaseName(value: string): string {
  const trimmed = value.trim();
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0) return trimmed;
  const suffix = trimmed.slice(lastDot + 1);
  if (!/^[a-z0-9]{1,10}$/i.test(suffix)) return trimmed;
  return trimmed.slice(0, lastDot).trimEnd();
}

function getPhotoExtension(photo: Photo): string {
  const displayName = photo.originalName || (photo.name.split("/").pop() ?? photo.name).replace(/^\d+-/, "");
  return splitDisplayName(displayName).extension;
}

function getEditablePhotoName(photo: Photo): string {
  const displayName = photo.originalName || (photo.name.split("/").pop() ?? photo.name).replace(/^\d+-/, "");
  return splitDisplayName(displayName).baseName || displayName;
}

function buildRenamedPhotoName(photo: Photo, inputName: string): string {
  const currentDisplayName = photo.originalName || (photo.name.split("/").pop() ?? photo.name).replace(/^\d+-/, "");
  const { extension } = splitDisplayName(currentDisplayName);
  const baseName = normalizeRenameBaseName(inputName);
  return `${baseName}${extension}`;
}

function getTopViewer(insight?: MomentInsight): string | undefined {
  if (!insight?.viewers) return undefined;
  return Object.entries(insight.viewers).sort((a, b) => b[1] - a[1])[0]?.[0];
}

function getPeakViewDay(insight?: MomentInsight): string | undefined {
  if (!insight?.dailyViews) return undefined;
  return Object.entries(insight.dailyViews).sort((a, b) => b[1] - a[1])[0]?.[0];
}

function mergeMomentInsight(current: MomentInsight | undefined, incoming: MomentInsight): MomentInsight {
  const mergedViewers = { ...(current?.viewers ?? {}) };
  for (const [viewer, count] of Object.entries(incoming.viewers ?? {})) {
    mergedViewers[viewer] = Math.max(mergedViewers[viewer] ?? 0, count);
  }

  const mergedDailyViews = { ...(current?.dailyViews ?? {}) };
  for (const [day, count] of Object.entries(incoming.dailyViews ?? {})) {
    mergedDailyViews[day] = Math.max(mergedDailyViews[day] ?? 0, count);
  }

  const currentLastViewedAt = current?.lastViewedAt ? new Date(current.lastViewedAt).getTime() : 0;
  const incomingLastViewedAt = incoming.lastViewedAt ? new Date(incoming.lastViewedAt).getTime() : 0;
  const useIncomingTimestamp = incomingLastViewedAt >= currentLastViewedAt;

  return {
    ...incoming,
    totalViews: Math.max(current?.totalViews ?? 0, incoming.totalViews ?? 0),
    viewers: mergedViewers,
    dailyViews: mergedDailyViews,
    lastViewedAt: useIncomingTimestamp ? incoming.lastViewedAt : current?.lastViewedAt,
    lastViewedBy: useIncomingTimestamp ? incoming.lastViewedBy : current?.lastViewedBy,
  };
}

function groupByDate(photos: Photo[], sortKey: "taken" | "uploaded" = "taken"): DateGroup[] {
  const map = new Map<string, Photo[]>();

  for (const photo of photos) {
    const key = (sortKey === "taken"
      ? getFirstLocalCalendarDateKey(photo.takenAt, photo.createdAt, photo.lastModified)
      : getFirstLocalCalendarDateKey(photo.createdAt, photo.lastModified)
    ) || "0000-00-00";
    const bucket = map.get(key) ?? [];
    bucket.push(photo);
    map.set(key, bucket);
  }

  // Sort groups newest first
  const groups: DateGroup[] = Array.from(map.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, groupPhotos]) => ({
      key,
      label: formatPhotoGroupDate(key) || "日期未知",
      photos: groupPhotos,
    }));

  return groups;
}

function createDefaultMomentsFilters(): MomentsFilterState {
  return {
    query: "",
    engagementBand: "all",
    recommendationBand: "all",
    viewBand: "all",
    shareBand: "all",
    sortBy: "engagement",
  };
}

function PhotoGallery({
  photos: completePhotos,
  progress,
  filters,
  onDelete,
  onSubjectUpdate,
  onRenamePhoto,
  onTakenAtUpdate,
  onGpsUpdate,
  onToggleFavorite,
  onMovePhoto,
  onBatchDelete,
  onDownloadStateChange,
  onVoiceStateChange,
  onBatchMutationChange,
  batchMutationActive = false,
  onMomentsCountChange,
  onShareCreated,
  onThumbnailUpdate,
  userName,
  privateMomentsWorkspace,
  showMemoryHighlights = true,
  showImportantMoments = false,
  momentsMode = false,
  momentsShareViews = {},
  focusPhotoName,
  focusRequestKey,
  reverseOrder = false,
  sortKey = "taken",
  gridSize = "md",
}: Props) {
  const showToast = useToast();
  const focusCardRef = useRef<HTMLDivElement | null>(null);
  const viewerLayerRef = useRef<HTMLDivElement | null>(null);
  const viewerDialogRef = useRef<HTMLDivElement | null>(null);
  const viewerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const gpsEditButtonRef = useRef<HTMLButtonElement | null>(null);
  const gpsSaveSessionRef = useRef(0);
  const originalPreviewLayerRef = useRef<HTMLDivElement | null>(null);
  const originalPreviewDialogRef = useRef<HTMLDivElement | null>(null);
  const originalPreviewCloseRef = useRef<HTMLButtonElement | null>(null);
  const shortcutHelpLayerRef = useRef<HTMLDivElement | null>(null);
  const shortcutHelpDialogRef = useRef<HTMLDivElement | null>(null);
  const shortcutHelpCloseRef = useRef<HTMLButtonElement | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const readOnly = !!progress;
  const previewLimit = Math.max(visibleCount, selectedIdx === null ? 0 : selectedIdx + 2);
  const photos = useMemo(() => progress ? progress.read(previewLimit) : completePhotos,
    [completePhotos, progress, previewLimit]);
  const [selectedPhoto, setSelectedPhoto] = useState<Photo | null>(null);
  const {
    session: videoSession,
    videoRef,
    buffering: videoBuffering,
    error: videoError,
    eventHandlers: videoEventHandlers,
    openVideo,
    closeVideo,
    retryVideo,
  } = useResilientVideoPlayback({
    onThumbnailCaptured: ({
      photoName,
      thumbnailUrl,
    }) => {
      if (selectedPhoto?.name !== photoName) return;
      onThumbnailUpdate?.(photoName, thumbnailUrl);
      setSelectedPhoto((current) => current?.name === photoName
        ? { ...current, thumbnailUrl }
        : current);
    },
  });
  const [editingSubject, setEditingSubject] = useState(false);
  const [subjectInput, setSubjectInput] = useState("");
  const [savingSubject, setSavingSubject] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [editingTakenAt, setEditingTakenAt] = useState(false);
  const [savingTakenAt, setSavingTakenAt] = useState(false);
  const [editingGps, setEditingGps] = useState(false);
  const [savingGps, setSavingGps] = useState(false);
  const invalidateGpsSave = useCallback(() => {
    gpsSaveSessionRef.current += 1;
    setSavingGps(false);
  }, []);
  const {
    address: geoAddress,
    loading: geoLoading,
    status: geoStatus,
  } = usePhotoLocationAddress(readOnly ? null : selectedPhoto);
  const selectedMapUrl = getGoogleMapsUrl(selectedPhoto?.gpsLat, selectedPhoto?.gpsLon);
  const [downloading, setDownloading] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [showOriginalPreview, setShowOriginalPreview] = useState(false);
  const [motionVideoUrl, setMotionVideoUrl] = useState<string | null>(null);
  const [motionVideoLoading, setMotionVideoLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [imageDimensions, setImageDimensions] = useState<{ w: number; h: number } | null>(null);
  // Progressive GIF loading in the viewer: show thumbnail immediately, upgrade to full GIF silently
  const [gifViewerSrc, setGifViewerSrc] = useState<string>("");
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  const openVideoPlaybackSession = useCallback((photo: Photo) => {
    if (!photo.contentType?.startsWith("video/")) {
      closeVideo();
      return;
    }
    openVideo({
      photoName: photo.name,
      originalUrl: photo.url,
      needsThumbnailCapture: !readOnly && needsPlaybackVideoCoverCapture(
        Boolean(photo.thumbnailUrl),
        isVideoCoverKnownBroken(photo.name),
      ),
    });
  }, [closeVideo, openVideo, readOnly]);

  useEffect(() => {
    if (!selectedPhoto) closeVideo();
  }, [closeVideo, selectedPhoto]);

  const [sharing, setSharing] = useState(false);
  const [shareHours, setShareHours] = useState("24");
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [showMoveInput, setShowMoveInput] = useState(false);
  const [moveFolderInput, setMoveFolderInput] = useState("");
  const [moving, setMoving] = useState(false);
  const [showVoicePanel, setShowVoicePanel] = useState(false);
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "uploading">("idle");
  const touchStartX = useRef<number | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [momentsInsightsMap, setMomentsInsightsMap] = useState<Record<string, MomentInsight>>(
    () => readPrivateMomentInsights(privateMomentsWorkspace),
  );
  const momentsContextRef = useRef<PrivateMomentsContext | null>(
    capturePrivateMomentsContext(privateMomentsWorkspace),
  );
  const isCurrentMomentsContext = useCallback((context: PrivateMomentsContext | null) => (
    context !== null
    && momentsContextRef.current?.authScope === context.authScope
    && momentsContextRef.current.generation === context.generation
    && momentsContextRef.current.workspaceId === context.workspaceId
    && isPrivateMomentsContextCurrent(context)
  ), []);
  const momentsUnavailableNoticeShown = useRef(false);
  const [momentsFilters, setMomentsFilters] = useState<MomentsFilterState>(createDefaultMomentsFilters);

  // Batch selection
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showBatchConfirm, setShowBatchConfirm] = useState(false);
  const [showBatchTimeEdit, setShowBatchTimeEdit] = useState(false);
  const [batchTimeInput, setBatchTimeInput] = useState("");
  const [showBatchGpsEdit, setShowBatchGpsEdit] = useState(false);
  const [batchGpsLat, setBatchGpsLat] = useState("");
  const [batchGpsLon, setBatchGpsLon] = useState("");
  const [localBatchMutationBusy, setLocalBatchMutationBusy] = useState(false);
  const batchMutationBusy = localBatchMutationBusy || batchMutationActive;
  const batchMutationGate = useRef<BatchMutationGate>({ current: null }).current;
  const mountedRef = useRef(true);

  useEffect(() => {
    momentsContextRef.current = capturePrivateMomentsContext(privateMomentsWorkspace);
    setMomentsInsightsMap(readPrivateMomentInsights(privateMomentsWorkspace));
    momentsUnavailableNoticeShown.current = false;
    return subscribePrivateMomentInsights(
      privateMomentsWorkspace,
      setMomentsInsightsMap,
    );
  }, [privateMomentsWorkspace]);

  useEffect(() => registerPrivatePhotoCacheReset((scopeReset) => {
    if (!scopeReset) return;
    momentsContextRef.current = null;
    setMomentsInsightsMap({});
    momentsUnavailableNoticeShown.current = false;
  }), [privateMomentsWorkspace]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function executeBatchMutation<T>(
    kind: BatchMutationKind,
    items: readonly T[],
    worker: (item: T, index: number) => Promise<boolean | void>,
    concurrency = 1,
  ): Promise<BatchMutationResult | null> {
    if (batchMutationActive) return null;
    const operationId = `photo-gallery-${++photoGalleryBatchMutationSequence}`;
    return runBatchMutationBoundary({
      gate: batchMutationGate,
      operation: { id: operationId, kind, done: 0, total: items.length, failed: 0 },
      items,
      worker,
      concurrency,
      onEvent: (event) => {
        onBatchMutationChange?.(event);
        if (!mountedRef.current) return;
        if (event.type === "start") setLocalBatchMutationBusy(true);
        if (event.type === "finish") setLocalBatchMutationBusy(false);
      },
    });
  }

  useEffect(() => {
    onDownloadStateChange?.(downloading);
    return () => onDownloadStateChange?.(false);
  }, [downloading, onDownloadStateChange]);

  useEffect(() => {
    onVoiceStateChange?.(voiceState);
    return () => onVoiceStateChange?.("idle");
  }, [voiceState, onVoiceStateChange]);

  // Lock body scroll + compensate scrollbar width when modal is open
  useEffect(() => {
    if (!selectedPhoto) return;
    const sw = window.innerWidth - document.documentElement.clientWidth;
    const prevOverflow = document.body.style.overflow;
    const prevPadding = document.body.style.paddingRight;
    document.body.style.overflow = "hidden";
    document.body.style.paddingRight = `${sw}px`;
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPadding;
    };
  }, [selectedPhoto]);
  const allSelected = selected.size > 0 && selected.size === photos.length;
  const exitSelectMode = () => { setSelectMode(false); setSelected(new Set()); };
  const selectedTotalSize = useMemo(() => {
    if (!selected.size) return null;
    const bytes = photos.filter((p) => selected.has(p.name)).reduce((s, p) => s + (p.size ?? 0), 0);
    if (bytes === 0) return null;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  }, [photos, selected]);
  const togglePhoto = (name: string) => {
    setSelected((prev) => { const next = new Set(prev); next.has(name) ? next.delete(name) : next.add(name); return next; });
  };
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(photos.map((p) => p.name)));
    }
  };
  const handleBatchDelete = () => {
    const names = Array.from(selected);
    exitSelectMode();
    setShowBatchConfirm(false);
    if (onBatchDelete) {
      void onBatchDelete(names);
    } else {
      for (const name of names) onDelete(name);
      showToast(`已删除 ${names.length} 张照片`, "success");
    }
  };

  const handleBatchRename = async () => {
    if (selected.size === 0) return;
    const prefix = prompt("请输入批量重命名前缀（例如：旅行）");
    if (prefix == null) return;
    const safePrefix = prefix.trim();
    if (!safePrefix) {
      showToast("前缀不能为空", "error");
      return;
    }
    const startRaw = prompt("起始序号（默认 1）", "1");
    const start = Math.max(1, Number.parseInt(startRaw ?? "1", 10) || 1);

    const selectedList = flatPhotos.filter((p) => selected.has(p.name));
    const result = await executeBatchMutation("rename", selectedList, async (p, i) => {
      const nextName = buildRenamedPhotoName(p, `${safePrefix}-${String(start + i).padStart(3, "0")}`);
      await apiRenamePhoto(p.name, nextName, userName);
      onRenamePhoto(p.name, nextName);
    });
    if (!result || !mountedRef.current) return;
    if (result.failed > 0) showToast(`批量重命名完成，失败 ${result.failed} 张`, "error");
    else showToast(`已重命名 ${selectedList.length} 张照片`, "success");
  };

  // Flat photo list for keyboard navigation (ordered as displayed: by date desc or asc)
  const flatPhotos = useMemo(() => {
    if (readOnly) return photos;
    return [...photos].sort((a, b) => {
      const getDate = (p: Photo) => sortKey === "taken"
        ? (p.takenAt ?? p.createdAt ?? p.lastModified) ?? ""
        : (p.createdAt ?? p.lastModified) ?? "";
      const da = getDate(a);
      const db = getDate(b);
      return reverseOrder ? da.localeCompare(db) : db.localeCompare(da);
    });
  }, [photos, readOnly, reverseOrder, sortKey]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filters, reverseOrder, sortKey]);

  const availableCount = progress?.loaded ?? flatPhotos.length;
  const hasMore = !momentsMode && visibleCount < availableCount;
  const secondBatchReady = readOnly && availableCount > PAGE_SIZE;
  useEffect(() => {
    if (secondBatchReady) setVisibleCount(count => Math.max(count, PAGE_SIZE * 2));
  }, [secondBatchReady]);

  // Auto-load next page when the sentinel div scrolls into view
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries[0]?.isIntersecting) {
          active = false;
          setVisibleCount((v) => v + PAGE_SIZE);
        }
      },
      { rootMargin: SCROLL_SENTINEL_MARGIN },
    );
    observer.observe(el);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [hasMore, visibleCount]);

  useEffect(() => {
    if (!focusPhotoName) return;
    const focusIndex = flatPhotos.findIndex((photo) => photo.name === focusPhotoName);
    if (focusIndex >= 0 && focusIndex + 1 > visibleCount) {
      setVisibleCount(Math.max(PAGE_SIZE, Math.ceil((focusIndex + 1) / PAGE_SIZE) * PAGE_SIZE));
    }
  }, [flatPhotos, focusPhotoName, visibleCount]);

  const visiblePhotos = useMemo(() => flatPhotos.slice(0, visibleCount), [flatPhotos, visibleCount]);
  const groups = useMemo(() => {
    if (momentsMode) return [];
    const grouped = groupByDate(visiblePhotos, sortKey);
    return reverseOrder ? grouped.reverse() : grouped;
  }, [momentsMode, reverseOrder, sortKey, visiblePhotos]);
  const eagerPhotoNames = useMemo(() => new Set(
    groups.flatMap((group) => group.photos)
      .slice(0, GALLERY_EAGER_MEDIA_COUNT)
      .map((photo) => photo.name),
  ), [groups]);

  useEffect(() => {
    if (!focusPhotoName || focusRequestKey === undefined) return;
    const frame = window.requestAnimationFrame(() => {
      const el = focusCardRef.current;
      if (!el) return;
      // Measure actual sticky coverage so we never land behind the header/tab-bar
      const appHeader = document.querySelector<HTMLElement>(".app-header");
      const tabShellWrap = document.querySelector<HTMLElement>(".view-tabs-shell-wrap");
      const stickyHeight = (appHeader?.offsetHeight ?? 52) + (tabShellWrap?.offsetHeight ?? 80) + 8;
      const rect = el.getBoundingClientRect();
      if (rect.top < stickyHeight || rect.bottom > window.innerHeight) {
        window.scrollTo({ top: window.scrollY + rect.top - stickyHeight, behavior: "auto" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusPhotoName, focusRequestKey, visiblePhotos]);

  const memoryHighlights = useMemo(() => {
    if (readOnly || !showMemoryHighlights) return [];
    const now = new Date();
    const month = now.getMonth();
    const day = now.getDate();
    return flatPhotos
      .filter((p) => {
        const raw = p.createdAt ?? p.lastModified;
        if (!raw) return false;
        const d = new Date(raw);
        return d.getMonth() === month && d.getDate() === day && d.getFullYear() < now.getFullYear();
      })
      .slice(0, 8);
  }, [flatPhotos, readOnly, showMemoryHighlights]);

  const importantMoments = useMemo(() => {
    if (!showImportantMoments) return [];
    const scored = flatPhotos.map((p) => {
      const ts = new Date(p.createdAt ?? p.lastModified ?? 0).getTime();
      const recencyDays = Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
      const score = (p.favorite ? MOMENT_SCORE_FAVORITE_WEIGHT : 0)
        + (p.subject ? MOMENT_SCORE_SUBJECT_WEIGHT : 0)
        + Math.max(0, MOMENT_SCORE_RECENCY_MAX - recencyDays);
      return { p, score };
    });
    return scored.sort((a, b) => b.score - a.score).map((x) => x.p).slice(0, 10);
  }, [flatPhotos, showImportantMoments]);

  const getMomentScore = useCallback((photo: Photo): number => {
    const ts = new Date(photo.createdAt ?? photo.lastModified ?? 0).getTime();
    const recencyDays = Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
    return (photo.favorite ? MOMENT_SCORE_FAVORITE_WEIGHT : 0)
      + (photo.subject ? MOMENT_SCORE_SUBJECT_WEIGHT : 0)
      + Math.max(0, MOMENT_SCORE_RECENCY_MAX - recencyDays);
  }, []);

  // Debounce localStorage writes — synchronous JSON.stringify+write on every view
  // blocked the main thread and caused noticeable jank.
  const writeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (readOnly) return;
    if (writeDebounceRef.current) clearTimeout(writeDebounceRef.current);
    const writeContext = capturePrivateMomentsContext(privateMomentsWorkspace);
    writeDebounceRef.current = setTimeout(() => {
      if (!isCurrentMomentsContext(writeContext)) return;
      writePrivateMomentsDiagnostics(writeContext, "local-only", {
        photoCount: Object.keys(momentsInsightsMap).length,
      });
    }, 1500);
    return () => {
      if (writeDebounceRef.current) clearTimeout(writeDebounceRef.current);
    };
  }, [isCurrentMomentsContext, momentsInsightsMap, privateMomentsWorkspace, readOnly]);

  useEffect(() => {
    if (!momentsMode) return;
    let cancelled = false;
    const requestContext = capturePrivateMomentsContext(privateMomentsWorkspace);
    const load = async () => {
      try {
        const map = await listMomentInsights(flatPhotos.map((photo) => photo.name));
        if (!cancelled && isCurrentMomentsContext(requestContext)) {
          await writePrivateMomentInsights(requestContext, map);
          writePrivateMomentsDiagnostics(requestContext, "server-synced", {
            photoCount: Object.keys(map).length,
          });
          // Merge server data into local state — never discard locally-tracked views
          // that haven't been synced to the server yet (take max per photo).
          if (Object.keys(map).length > 0) {
            mutatePrivateMomentInsights(requestContext, (prev) => {
              if (!isCurrentMomentsContext(requestContext)) return prev;
              const merged: Record<string, MomentInsight> = { ...prev };
              for (const [photoName, serverItem] of Object.entries(map)) {
                merged[photoName] = mergeMomentInsight(prev[photoName], serverItem);
              }
              return merged;
            });
          }
        }
      } catch (e) {
        if (
          !cancelled
          && isCurrentMomentsContext(requestContext)
          && e instanceof ManagedMomentsUnavailableError
          && !momentsUnavailableNoticeShown.current
        ) {
          momentsUnavailableNoticeShown.current = true;
          writePrivateMomentsDiagnostics(requestContext, "server-unavailable", {
            message: e.message,
            photoCount: Object.keys(momentsInsightsMap).length,
          });
          showToast("照片浏览量暂时不可持久化，当前设备会先本地记录浏览变化", "info");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [flatPhotos, isCurrentMomentsContext, momentsMode, privateMomentsWorkspace]);

  const momentCards = useMemo(() => {
    if (!momentsMode) return [];
    const filteredPhotos = flatPhotos.filter((photo) => {
      const insight = momentsInsightsMap[photo.name];
      const totalViews = insight?.totalViews ?? 0;
      const shareViews = momentsShareViews[photo.name] ?? 0;
      const score = Math.round(getMomentScore(photo));
      const recentBoost = insight?.lastViewedAt
        ? Math.max(0, MOMENT_ENGAGEMENT_RECENT_WINDOW_HOURS - (Date.now() - new Date(insight.lastViewedAt).getTime()) / (1000 * 60 * 60))
        : 0;
      const engagement = score + totalViews * MOMENT_ENGAGEMENT_VIEW_WEIGHT + recentBoost;
      const haystack = `${photo.originalName ?? ""} ${photo.subject ?? ""} ${photo.createdBy ?? ""}`.toLowerCase();
      if (momentsFilters.query && !haystack.includes(momentsFilters.query.toLowerCase())) return false;
      if (momentsFilters.engagementBand === "high" && engagement < 160) return false;
      if (momentsFilters.engagementBand === "medium" && (engagement < 90 || engagement >= 160)) return false;
      if (momentsFilters.engagementBand === "low" && engagement >= 90) return false;
      if (momentsFilters.recommendationBand === "high" && score < 90) return false;
      if (momentsFilters.recommendationBand === "favorite" && !photo.favorite) return false;
      if (momentsFilters.recommendationBand === "fresh") {
        const photoTime = new Date(photo.createdAt ?? photo.lastModified ?? 0).getTime();
        const photoAgeDays = (Date.now() - photoTime) / (1000 * 60 * 60 * 24);
        if (!Number.isFinite(photoAgeDays) || photoAgeDays > 30) return false;
      }
      if (momentsFilters.viewBand === "viewed" && totalViews === 0) return false;
      if (momentsFilters.viewBand === "hot" && totalViews < MOMENT_HOT_VIEW_THRESHOLD) return false;
      if (momentsFilters.viewBand === "unviewed" && totalViews > 0) return false;
      if (momentsFilters.shareBand === "shared" && shareViews === 0) return false;
      if (momentsFilters.shareBand === "viral" && shareViews < 3) return false;
      if (momentsFilters.shareBand === "notShared" && shareViews > 0) return false;
      return true;
    });

    const ranked = filteredPhotos.map((photo) => {
      const insight = momentsInsightsMap[photo.name];
      const shareViews = momentsShareViews[photo.name] ?? 0;
      const score = Math.round(getMomentScore(photo));
      const totalViews = insight?.totalViews ?? 0;
      const lastViewedAt = insight?.lastViewedAt;
      const recentBoost = lastViewedAt
        ? Math.max(0, MOMENT_ENGAGEMENT_RECENT_WINDOW_HOURS - (Date.now() - new Date(lastViewedAt).getTime()) / (1000 * 60 * 60))
        : 0;
      // Engagement is intentionally browse-focused; share traffic stays an independent metric.
      const engagement = score + totalViews * MOMENT_ENGAGEMENT_VIEW_WEIGHT + recentBoost;
      return {
        photo,
        rank: 0,
        score,
        shareViews,
        totalViews,
        lastViewedAt,
        topViewer: getTopViewer(insight),
        engagement,
      } satisfies MomentCardData;
    });

    ranked.sort((a, b) => {
      switch (momentsFilters.sortBy) {
        case "views":
          return b.totalViews - a.totalViews || b.engagement - a.engagement;
        case "recent":
          return (new Date(b.lastViewedAt ?? 0).getTime() - new Date(a.lastViewedAt ?? 0).getTime()) || b.engagement - a.engagement;
        case "shares":
          return b.shareViews - a.shareViews || b.engagement - a.engagement;
        case "recommended":
          return b.score - a.score || b.engagement - a.engagement;
        default:
          return b.engagement - a.engagement;
      }
    });

    return ranked.slice(0, MOMENTS_MAX).map((item, index) => ({ ...item, rank: index + 1 }));
  }, [flatPhotos, getMomentScore, momentsFilters, momentsInsightsMap, momentsMode, momentsShareViews]);

  // Report actual displayed moments count to parent (for tab badge)
  useEffect(() => {
    if (momentsMode) onMomentsCountChange?.(momentCards.length);
  }, [momentCards.length, momentsMode, onMomentsCountChange]);

  const modalPhotos = useMemo(
    () => (momentsMode ? momentCards.map((item) => item.photo) : flatPhotos),
    [flatPhotos, momentCards, momentsMode],
  );

  const selectedMomentInsight = selectedPhoto ? momentsInsightsMap[selectedPhoto.name] : undefined;

  const trackMomentView = useCallback((photoName: string) => {
    if (readOnly) return;
    const requestContext = capturePrivateMomentsContext(privateMomentsWorkspace);
    if (!isCurrentMomentsContext(requestContext)) return;
    const viewer = (userName?.trim() || "匿名用户").slice(0, 80);
    const now = new Date();
    const localDateKey = getLocalCalendarDateKey(now);
    const localWrite = recordPrivateMomentViewLocally(
      requestContext,
      photoName,
      viewer,
      now.toISOString(),
    );

    void recordMomentViewApi(photoName, localDateKey, userName).then(async (serverItem) => {
      if (!serverItem || !isCurrentMomentsContext(requestContext)) return;
      await localWrite;
      if (!isCurrentMomentsContext(requestContext)) return;
      await writePrivateMomentInsights(requestContext, { [photoName]: serverItem });
      if (!isCurrentMomentsContext(requestContext)) return;
      writePrivateMomentsDiagnostics(requestContext, "server-synced", {});
      // Use functional updater — no need to read momentsInsightsMap in closure
      mutatePrivateMomentInsights(requestContext, (prev) => {
        if (!isCurrentMomentsContext(requestContext)) return prev;
        return {
          ...prev,
          [photoName]: mergeMomentInsight(prev[photoName], serverItem),
        };
      });
    }).catch((e) => {
      if (
        isCurrentMomentsContext(requestContext)
        && e instanceof ManagedMomentsUnavailableError
        && !momentsUnavailableNoticeShown.current
      ) {
        momentsUnavailableNoticeShown.current = true;
        writePrivateMomentsDiagnostics(requestContext, "server-unavailable", { message: e.message });
        showToast("照片浏览量暂时不可持久化，当前设备会先本地记录浏览变化", "info");
      }
    });
  }, [isCurrentMomentsContext, privateMomentsWorkspace, readOnly, userName]);

  const navigateToPhoto = useCallback((idx: number) => {
    const photo = modalPhotos[idx];
    if (!photo) return;
    invalidateGpsSave();
    trackMomentView(photo.name);
    setSelectedIdx(idx);
    setSelectedPhoto(photo);
    openVideoPlaybackSession(photo);
    setEditingSubject(false);
    setSubjectInput(photo.subject ?? "");
    setEditingName(false);
    setNameInput(getEditablePhotoName(photo));
    setEditingTakenAt(false);
    setEditingGps(false);
    setMoveFolderInput(photo.folder ?? "");
    setShowOriginalPreview(false);
    setDownloading(false);
    setMotionVideoUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
    setMotionVideoLoading(false);
    setImageDimensions(null);
    setGifViewerSrc("");
  }, [invalidateGpsSave, modalPhotos, openVideoPlaybackSession, trackMomentView]);

  // Show a persisted derivative immediately, then swap to the animated source.
  // Without it, large animations resemble a broken blank viewer while loading.
  useEffect(() => {
    if (!selectedPhoto) return;
    const isGifFormat = selectedPhoto.contentType === "image/gif";
    // Non-JPEG animated: animated WebP / HEIF / AVIF from phone cameras
    const isOtherAnimated = selectedPhoto.isAnimated &&
      selectedPhoto.contentType !== "image/jpeg" &&
      selectedPhoto.contentType !== "image/jpg" &&
      !isGifFormat;
    if (!isGifFormat && !isOtherAnimated) return;
    if (!selectedPhoto.thumbnailUrl) return;
    setGifViewerSrc(getPreferredMediaUrl(selectedPhoto.thumbnailUrl));
    if (isGifFormat) {
      // GIF: preload-then-swap to avoid partial-frame artifacts
      const controller = new AbortController();
      void preloadImageWithFallback([selectedPhoto.url], controller.signal)
        .then(setGifViewerSrc)
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.name === "AbortError")) {
            setGifViewerSrc(getPreferredMediaUrl(selectedPhoto.url));
          }
        });
      return () => controller.abort();
    } else {
      // Non-GIF animated (phone 动图: animated WebP/HEIF/AVIF):
      // stream directly — browser renders frames as they arrive.
      // No Image() preload needed; navigating away replaces the src.
      const t = window.setTimeout(() => setGifViewerSrc(getPreferredMediaUrl(selectedPhoto.url)), 0);
      return () => window.clearTimeout(t);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPhoto?.url, selectedPhoto?.thumbnailUrl, selectedPhoto?.contentType, selectedPhoto?.isAnimated]);

  const closeViewer = useCallback(() => {
    invalidateGpsSave();
    setSelectedIdx(null);
    setSelectedPhoto(null);
    setShowOriginalPreview(false);
    setShowShortcutHelp(false);
    setIsFullscreen(false);
  }, [invalidateGpsSave]);

  // A restarted cursor or the final client sort can move an open photo.
  useEffect(() => {
    if (!selectedPhoto || modalPhotos[selectedIdx ?? -1]?.name === selectedPhoto.name) return;
    const index = modalPhotos.findIndex(photo => photo.name === selectedPhoto.name);
    if (index < 0) closeViewer();
    else setSelectedIdx(index);
  }, [closeViewer, modalPhotos, selectedIdx, selectedPhoto]);

  const handleDownload = useCallback(async () => {
    if (!selectedPhoto || downloading) return;
    setDownloading(true);
    try {
      const filename = getPhotoDisplayName(selectedPhoto.name, selectedPhoto.originalName);
      await downloadPhotoApi(selectedPhoto.name, filename);
    } catch {
      showToast("下载失败，请重试", "error");
    } finally {
      setDownloading(false);
    }
  }, [selectedPhoto, downloading, showToast]);

  const handleModalFavoriteToggle = useCallback(async () => {
    if (!selectedPhoto) return;
    const { name, favorite } = selectedPhoto;
    const next = !favorite;
    if (await onToggleFavorite(name, next)) {
      setSelectedPhoto(current => current?.name === name ? { ...current, favorite: next } : current);
    }
  }, [onToggleFavorite, selectedPhoto]);

  const onModalKeyDown = useCallback((event: KeyboardEvent) => {
      if (isModalShortcutTarget(event.target)) return;
      if (event.key === "ArrowLeft" && selectedIdx !== null && selectedIdx > 0) {
        event.preventDefault();
        navigateToPhoto(selectedIdx - 1);
      }
      if (event.key === "ArrowRight" && selectedIdx !== null && selectedIdx < modalPhotos.length - 1) {
        event.preventDefault();
        navigateToPhoto(selectedIdx + 1);
      }
      if (readOnly) return;
      if ((event.key === "f" || event.key === "F") && !event.ctrlKey && !event.metaKey) {
        void handleModalFavoriteToggle();
      }
      if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (selectedPhoto) {
          const displayName = selectedPhoto.originalName || (selectedPhoto.name.split("/").pop() ?? selectedPhoto.name).replace(/^\d+-/, "");
          if (window.confirm(`确认删除照片：${displayName}？`)) {
            onDelete(selectedPhoto.name);
            closeViewer();
          }
        }
      }
      if ((event.key === "d" || event.key === "D") && !event.ctrlKey && !event.metaKey && selectedPhoto) {
        void handleDownload();
      }
      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        setShowShortcutHelp((v) => !v);
      }
  }, [closeViewer, handleDownload, handleModalFavoriteToggle, modalPhotos.length, navigateToPhoto, onDelete, readOnly, selectedIdx, selectedPhoto]);

  useModalFocusBoundary({
    active: selectedPhoto !== null,
    layerRef: viewerLayerRef,
    containerRef: viewerDialogRef,
    initialFocusRef: viewerCloseButtonRef,
    onEscape: (event) => {
      if (isModalShortcutTarget(event.target)) return false;
      closeViewer();
      return true;
    },
    onKeyDown: onModalKeyDown,
  });

  useModalFocusBoundary({
    active: showOriginalPreview && selectedPhoto !== null,
    layerRef: originalPreviewLayerRef,
    containerRef: originalPreviewDialogRef,
    initialFocusRef: originalPreviewCloseRef,
    onEscape: () => {
      setShowOriginalPreview(false);
      return true;
    },
  });

  useModalFocusBoundary({
    active: showShortcutHelp,
    layerRef: shortcutHelpLayerRef,
    containerRef: shortcutHelpDialogRef,
    initialFocusRef: shortcutHelpCloseRef,
    onEscape: () => {
      setShowShortcutHelp(false);
      return true;
    },
    onKeyDown: (event) => {
      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        event.preventDefault();
        setShowShortcutHelp(false);
      }
    },
  });

  // Ctrl+A to select all photos in batch mode (when modal is closed)
  useEffect(() => {
    if (!selectMode || selectedIdx !== null || batchMutationBusy) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        if ((e.target as HTMLElement).matches("input,textarea")) return;
        e.preventDefault();
        toggleSelectAll();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [batchMutationBusy, selectMode, selectedIdx, toggleSelectAll]);

  const openModal = (photo: Photo) => {
    invalidateGpsSave();
    setImageDimensions(null);
    const idx = modalPhotos.findIndex((p) => p.name === photo.name);
    trackMomentView(photo.name);
    setSelectedIdx(idx >= 0 ? idx : null);
    setSelectedPhoto(photo);
    openVideoPlaybackSession(photo);
    setEditingSubject(false);
    setSubjectInput(photo.subject ?? "");
    setEditingName(false);
    setNameInput(getEditablePhotoName(photo));
    setMoveFolderInput(photo.folder ?? "");
    setShowOriginalPreview(false);
    setDownloading(false);
    setShowSharePanel(false);
    setShowMoveInput(false);
    setShowVoicePanel(false);
    setVoiceState("idle");
    setVoiceError(null);
    setMotionVideoUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
    setMotionVideoLoading(false);
    setGifViewerSrc("");
  };

  const saveSubject = async () => {
    if (!selectedPhoto) return;
    setSavingSubject(true);
    try {
      await updatePhotoSubject(selectedPhoto.name, subjectInput.trim(), userName);
      onSubjectUpdate(selectedPhoto.name, subjectInput.trim());
      setSelectedPhoto(current => current?.name === selectedPhoto.name ? { ...current, subject: subjectInput.trim() } : current);
      setEditingSubject(false);
    } catch {
      showToast("更新备注失败，请重试", "error");
    } finally {
      setSavingSubject(false);
    }
  };

  const saveName = async () => {
    if (!selectedPhoto) return;
    const trimmed = normalizeRenameBaseName(nameInput);
    if (!trimmed) return;
    const finalName = buildRenamedPhotoName(selectedPhoto, trimmed);
    setSavingName(true);
    try {
      await apiRenamePhoto(selectedPhoto.name, finalName, userName);
      onRenamePhoto(selectedPhoto.name, finalName);
      setSelectedPhoto(current => current?.name === selectedPhoto.name ? { ...current, originalName: finalName } : current);
      setEditingName(false);
    } catch {
      showToast("重命名失败，请重试", "error");
    } finally {
      setSavingName(false);
    }
  };

  const saveTakenAt = async (isoStr: string) => {
    if (!selectedPhoto) return;
    setSavingTakenAt(true);
    try {
      // Store as naive datetime (no Z) so all clients display in local time
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) { showToast("无效的日期时间", "error"); return; }
      const pad = (n: number) => String(n).padStart(2, "0");
      const naive = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      await updatePhotoTakenAt(selectedPhoto.name, naive, userName);
      onTakenAtUpdate?.(selectedPhoto.name, naive);
      setSelectedPhoto(current => current?.name === selectedPhoto.name ? { ...current, takenAt: naive } : current);
      setEditingTakenAt(false);
    } catch {
      showToast("更新拍摄时间失败", "error");
    } finally {
      setSavingTakenAt(false);
    }
  };

  const saveGps = async (lat: string, lon: string) => {
    if (!selectedPhoto) return;
    const session = ++gpsSaveSessionRef.current;
    const targetPhoto = selectedPhoto;
    setSavingGps(true);
    try {
      await updatePhotoGps(targetPhoto.name, lat, lon);
      if (!mountedRef.current || session !== gpsSaveSessionRef.current) return;
      onGpsUpdate?.(targetPhoto.name, lat, lon);
      setSelectedPhoto({ ...targetPhoto, gpsLat: lat, gpsLon: lon });
      setEditingGps(false);
      window.requestAnimationFrame(() => {
        const target = gpsEditButtonRef.current;
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    } catch {
      if (mountedRef.current && session === gpsSaveSessionRef.current) {
        showToast("更新位置失败", "error");
      }
    } finally {
      if (mountedRef.current && session === gpsSaveSessionRef.current) {
        setSavingGps(false);
      }
    }
  };

  const handleBatchSetTakenAt = async () => {
    if (!batchTimeInput || selected.size === 0) return;
    const d = new Date(batchTimeInput);
    if (isNaN(d.getTime())) { showToast("无效的日期时间", "error"); return; }
    const pad = (n: number) => String(n).padStart(2, "0");
    const naive = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const selectedList = flatPhotos.filter((p) => selected.has(p.name));
    const result = await executeBatchMutation("time", selectedList, async (p) => {
      await updatePhotoTakenAt(p.name, naive, userName);
      onTakenAtUpdate?.(p.name, naive);
    });
    if (!result || !mountedRef.current) return;
    setShowBatchTimeEdit(false);
    setBatchTimeInput("");
    if (result.failed > 0) showToast(`批量修改时间完成，失败 ${result.failed} 张`, "error");
    else showToast(`已修改 ${selectedList.length} 张照片的拍摄时间`, "success");
  };

  const handleBatchSetGps = async (overrideLat?: string, overrideLon?: string) => {
    const effectiveLat = overrideLat ?? batchGpsLat;
    const effectiveLon = overrideLon ?? batchGpsLon;
    if (!effectiveLat || !effectiveLon || selected.size === 0) return false;
    if (!readGpsCoordinates(effectiveLat, effectiveLon)) {
      showToast("坐标无效：纬度 ±90°，经度 ±180°", "error");
      return false;
    }
    const selectedList = flatPhotos.filter((p) => selected.has(p.name));
    const result = await executeBatchMutation("location", selectedList, async (p) => {
      await updatePhotoGps(p.name, effectiveLat, effectiveLon);
      onGpsUpdate?.(p.name, effectiveLat, effectiveLon);
    });
    if (!result || !mountedRef.current) return false;
    setShowBatchGpsEdit(false);
    setBatchGpsLat("");
    setBatchGpsLon("");
    if (result.failed > 0) showToast(`批量修改位置完成，失败 ${result.failed} 张`, "error");
    else showToast(`已修改 ${selectedList.length} 张照片的位置`, "success");
    return true;
  };

  const handleCopyImage = async () => {
    if (!selectedPhoto || selectedPhoto.contentType?.startsWith("video/")) return;
    if (!navigator.clipboard?.write) { showToast("当前浏览器不支持复制图片", "error"); return; }
    setCopyingImage(true);
    try {
      const resp = await fetchMediaWithFallback(selectedPhoto.url);
      if (!resp.ok) throw new Error(`图片加载失败 (${resp.status})`);
      const blob = await toClipboardPng(await resp.blob());
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showToast("图片已复制到剪贴板 📋", "success");
    } catch {
      showToast("复制失败，请重试", "error");
    } finally {
      setCopyingImage(false);
    }
  };

  const handleShare = async () => {
    if (!selectedPhoto) return;
    const shareContext = captureRecentShareLinksContext();
    const hours = Math.max(1, Math.min(168, Number.parseInt(shareHours, 10) || 24));
    setSharing(true);
    try {
      const { url, directUrl, expiresAt } = await createPhotoShareLink(selectedPhoto.name, hours);
      if (!isRecentShareLinksContextCurrent(shareContext)) return;
      const finalUrl = directUrl ?? url;
      const copied = await copyText(
        finalUrl,
        () => isRecentShareLinksContextCurrent(shareContext),
      );
      if (!isRecentShareLinksContextCurrent(shareContext)) return;
      if (!copied) {
        window.prompt("复制分享链接", finalUrl);
      }
      const displayName = selectedPhoto.originalName || (() => { const b = selectedPhoto.name.split("/").pop() ?? selectedPhoto.name; return b.replace(/^\d+-/, ""); })();
      const persistence = addRecentShareLink(shareContext, {
        photoName: selectedPhoto.name,
        displayName,
        url: finalUrl,
        expiresAt,
      });
      if (!persistence.persisted && persistence.reason === "stale-context") return;
      onShareCreated?.(selectedPhoto.name);
      const successMessage = copied
        ? `分享链接已复制（到期：${formatDate(expiresAt)}）`
        : `分享链接已生成（到期：${formatDate(expiresAt)}），请手动复制`;
      showToast(
        persistence.persisted ? successMessage : `${successMessage}；未保存到最近记录`,
        persistence.persisted ? "success" : "info",
      );
    } catch (e) {
      showToast(e instanceof Error ? `创建分享链接失败：${e.message}` : "创建分享链接失败", "error");
    } finally {
      setSharing(false);
    }
  };

  const handleModalMove = async () => {
    if (!selectedPhoto || !onMovePhoto) return;
    const target = moveFolderInput.trim();
    setMoving(true);
    try {
      const ok = await onMovePhoto(selectedPhoto.name, target);
      if (ok) {
        showToast(target ? `已移动到文件夹：${target}` : "已移动到根目录", "success");
        invalidateGpsSave();
        setSelectedIdx(null);
        setSelectedPhoto(null);
      }
    } finally {
      setMoving(false);
    }
  };

  const startRecording = async () => {
    setVoiceError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];
      recorder.addEventListener("dataavailable", (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); });
      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceState("recording");
    } catch {
      setVoiceError("无法访问麦克风，请检查权限");
    }
  };

  const stopAndUploadRecording = async () => {
    if (!selectedPhoto || !mediaRecorderRef.current) return;
    const recorder = mediaRecorderRef.current;
    setVoiceState("uploading");
    await new Promise<void>((resolve) => {
      recorder.addEventListener("stop", () => resolve(), { once: true });
      recorder.stop();
    });
    recorder.stream?.getTracks().forEach((t) => t.stop());
    const mimeType = recorder.mimeType || "audio/webm";
    const ext = mimeType.includes("mp4") ? ".mp4" : ".webm";
    const blob = new Blob(audioChunksRef.current, { type: mimeType });
    const file = new File([blob], `voice${ext}`, { type: mimeType });
    const photoRef = selectedPhoto;
    try {
      const { uploadPhotoWithProgress } = await import("../../services/uploadApi");
      const result = await uploadPhotoWithProgress(file, () => {}, userName, undefined, "_voice", photoRef.groupId);
      await apiSetVoiceMemo(photoRef.name, result.name, userName);
      setSelectedPhoto((prev) => prev ? { ...prev, voiceMemoName: result.name, voiceMemoUrl: result.url } : null);
    } catch (error) {
      reportLazyBoundaryFailure(error);
      setVoiceError("语音备注上传失败，请重试");
    } finally {
      setVoiceState("idle");
    }
  };

  const deleteVoiceMemo = async () => {
    if (!selectedPhoto) return;
    try {
      await apiSetVoiceMemo(selectedPhoto.name, "", userName);
      setSelectedPhoto((prev) => prev ? { ...prev, voiceMemoName: undefined, voiceMemoUrl: undefined } : null);
    } catch {
      setVoiceError("删除语音备注失败");
    }
  };

  const handleModalDelete = () => {
    if (!selectedPhoto) return;
    const displayName = selectedPhoto.originalName || (selectedPhoto.name.split("/").pop() ?? selectedPhoto.name).replace(/^\d+-/, "");
    if (!window.confirm(`确认删除照片：${displayName}？`)) return;
    onDelete(selectedPhoto.name);
    invalidateGpsSave();
    setSelectedIdx(null);
    setSelectedPhoto(null);
  };

  if (photos.length === 0) {
    return (
      <div className="empty-gallery">
        <div className="empty-gallery-icon"><PhotoIcon name={momentsMode ? "moments" : "image"} /></div>
        <p className="empty-gallery-title">{momentsMode ? "还没有可展示的重要片段" : "还没有照片"}</p>
        <p className="empty-gallery-sub">{momentsMode ? "先在时间线或文件夹中浏览、收藏并补充主题，系统会逐步沉淀出更有价值的重点照片。" : "切换到「文件夹」视图，选择文件夹后上传照片"}</p>
      </div>
    );
  }

  const selectedVideoPoster = selectedPhoto?.thumbnailUrl ?? selectedPhoto?.previewUrl;
  const selectedVideoRender = selectedPhoto
    && videoSession?.photoName === selectedPhoto.name
    ? {
        session: videoSession,
        ...getVideoPlaybackRenderState(videoSession, selectedVideoPoster),
      }
    : null;

  const renderPhotoCard = (photo: Photo, priority = false) => (
    <PhotoCard
      key={photo.name}
      photo={photo}
      priority={priority}
      readOnly={readOnly}
      onClick={() => !selectMode && openModal(photo)}
      onDelete={() => onDelete(photo.name)}
      onToggleFavorite={(next) => { void onToggleFavorite(photo.name, next); }}
      onThumbnailUpdate={onThumbnailUpdate}
      selected={selectMode ? selected.has(photo.name) : undefined}
      onSelect={selectMode ? (e) => {
        e.stopPropagation();
        if (!batchMutationBusy) togglePhoto(photo.name);
      } : undefined}
      interactionDisabled={batchMutationBusy}
    />
  );

  return (
    <>
      {/* Batch selection toolbar */}
      {!readOnly && <BatchOperationsBar
        busy={batchMutationBusy}
        selectMode={selectMode}
        onToggleSelectMode={() => { setSelectMode((v) => !v); setSelected(new Set()); }}
        selectedCount={selected.size}
        selectedTotalSize={selectedTotalSize ?? undefined}
        allSelected={allSelected}
        onToggleSelectAll={toggleSelectAll}
        onBatchRename={() => void handleBatchRename()}
        showBatchTimeEdit={showBatchTimeEdit}
        onToggleBatchTimeEdit={() => { setShowBatchTimeEdit((v) => !v); setShowBatchGpsEdit(false); }}
        batchTimeInput={batchTimeInput}
        onBatchTimeInputChange={setBatchTimeInput}
        onApplyBatchTime={() => void handleBatchSetTakenAt()}
        onCancelBatchTime={() => { setShowBatchTimeEdit(false); setBatchTimeInput(""); }}
        showBatchGpsEdit={showBatchGpsEdit}
        locationRequestScope={privateMomentsWorkspace ?? "personal"}
        onToggleBatchGpsEdit={() => { setShowBatchGpsEdit((v) => !v); setShowBatchTimeEdit(false); }}
        onApplyBatchGps={(lat, lon) => { setBatchGpsLat(lat); setBatchGpsLon(lon); return handleBatchSetGps(lat, lon); }}
        onCancelBatchGpsEdit={() => { setShowBatchGpsEdit(false); setBatchGpsLat(""); setBatchGpsLon(""); }}
        showBatchConfirm={showBatchConfirm}
        onRequestDelete={() => setShowBatchConfirm(true)}
        onCancelDelete={() => setShowBatchConfirm(false)}
        onConfirmDelete={handleBatchDelete}
        extraToolbarActions={!selectMode && groups.length > 0 && (
          <span className="gallery-summary-bar">
            {hasMore ? `已显示 ${visiblePhotos.length} / ${flatPhotos.length} 张` : `共 ${flatPhotos.length} 张照片`}
            {groups.length > 1 && ` · ${groups.length} 个日期`}
          </span>
        )}
      />}

      {showMemoryHighlights && memoryHighlights.length > 0 && (
        <section className="insight-section">
          <h2 className="insight-title">📅 历史回忆</h2>
          <div className="insight-strip">
            {memoryHighlights.map((photo) => renderPhotoCard(photo))}
          </div>
        </section>
      )}

      {showImportantMoments && importantMoments.length > 0 && (
        <section className="insight-section">
          <h2 className="insight-title">⭐ 重要片段</h2>
          <div className="insight-strip">
            {importantMoments.map((photo) => renderPhotoCard(photo))}
          </div>
        </section>
      )}

      {momentsMode ? (
        <section className="moments-board">
          <div className="moments-filter-bar">
            <input
              className="moments-filter-input"
              type="search"
              placeholder="按文件名 / 主题 / 上传者搜索"
              value={momentsFilters.query}
              onChange={(e) => setMomentsFilters((prev) => ({ ...prev, query: e.target.value }))}
            />
            <label className="moments-filter-field">
              <span className="moments-filter-field-label">热度</span>
              <select
                className="moments-filter-select"
                value={momentsFilters.engagementBand}
                onChange={(e) => setMomentsFilters((prev) => ({ ...prev, engagementBand: e.target.value as MomentsFilterState["engagementBand"] }))}
              >
                <option value="all">全部热度</option>
                <option value="high">高热度</option>
                <option value="medium">中热度</option>
                <option value="low">低热度</option>
              </select>
            </label>
            <label className="moments-filter-field">
              <span className="moments-filter-field-label">推荐值</span>
              <select
                className="moments-filter-select"
                value={momentsFilters.recommendationBand}
                onChange={(e) => setMomentsFilters((prev) => ({ ...prev, recommendationBand: e.target.value as MomentsFilterState["recommendationBand"] }))}
              >
                <option value="all">全部推荐值</option>
                <option value="high">高推荐值</option>
                <option value="favorite">已收藏优先</option>
                <option value="fresh">近 30 天</option>
              </select>
            </label>
            <label className="moments-filter-field">
              <span className="moments-filter-field-label">浏览量</span>
              <select
                className="moments-filter-select"
                value={momentsFilters.viewBand}
                onChange={(e) => setMomentsFilters((prev) => ({ ...prev, viewBand: e.target.value as MomentsFilterState["viewBand"] }))}
              >
                <option value="all">全部浏览量</option>
                <option value="hot">高频浏览</option>
                <option value="viewed">已有浏览</option>
                <option value="unviewed">暂无浏览</option>
              </select>
            </label>
            <label className="moments-filter-field">
              <span className="moments-filter-field-label">分享量</span>
              <select
                className="moments-filter-select"
                value={momentsFilters.shareBand}
                onChange={(e) => setMomentsFilters((prev) => ({ ...prev, shareBand: e.target.value as MomentsFilterState["shareBand"] }))}
              >
                <option value="all">全部分享量</option>
                <option value="shared">已有分享</option>
                <option value="viral">高分享量</option>
                <option value="notShared">暂无分享</option>
              </select>
            </label>
            <select
              className="moments-filter-select"
              value={momentsFilters.sortBy}
              onChange={(e) => setMomentsFilters((prev) => ({ ...prev, sortBy: e.target.value as MomentsFilterState["sortBy"] }))}
            >
              <option value="engagement">按互动热度排序</option>
              <option value="views">按浏览量排序</option>
              <option value="recent">按最近查看排序</option>
              <option value="shares">按分享量排序</option>
              <option value="recommended">按推荐值排序</option>
            </select>
          </div>
          {momentCards.length === 0 ? (
            <div className="empty-gallery empty-gallery--actionable moments-empty-state">
              <div className="empty-gallery-icon">🧭</div>
              <p className="empty-gallery-title">当前筛选下没有命中的重要片段</p>
              <p className="empty-gallery-sub">建议先放宽热度、浏览量或分享量条件，再看系统推荐结果。</p>
              <div className="empty-gallery-actions">
                <button className="empty-gallery-btn" onClick={() => setMomentsFilters(createDefaultMomentsFilters())}>
                  重置片段筛选
                </button>
              </div>
            </div>
          ) : (
          <div className="moments-grid">
            {momentCards.map(({ photo, rank, score, shareViews, totalViews, lastViewedAt, topViewer, engagement }, index) => {
              const raw = photo.createdAt ?? photo.lastModified;
              const dateText = raw ? formatDate(raw) : "—";
              const display = photo.originalName || (photo.name.split("/").pop() ?? photo.name).replace(/^\d+-/, "");
              const engagementPercent = Math.max(6, Math.min(100, Math.round(engagement / 4)));
              const rankBadge = rank <= 3 ? (rank === 1 ? "🏆" : rank === 2 ? "🥈" : "🥉") : "⭐";
              return (
                <div key={photo.name} className="moments-card">
                  <div className="moments-rank">{rankBadge} #{rank}</div>
                  {renderPhotoCard(photo, index < GALLERY_EAGER_MEDIA_COUNT)}
                  <div className="moments-card-body">
                    <div className="moments-title-row">
                      <div className="moments-title" title={display}>{display}</div>
                      <span className="moments-score-pill">热度 {Math.round(engagement)}</span>
                    </div>
                    <div className="moments-chips">
                      <span><strong>浏览量</strong><em>{totalViews}</em></span>
                      <span><strong>推荐值</strong><em>{score}</em></span>
                      <span><strong>分享量</strong><em>{shareViews}</em></span>
                    </div>
                    <div className="moments-energy">
                      <span className="moments-energy-label">热度进度</span>
                      <span className="moments-energy-track"><span className="moments-energy-fill" style={{ width: `${engagementPercent}%` }} /></span>
                    </div>
                    <div className="moments-meta">👤 {photo.createdBy ?? "未知"} · {dateText}</div>
                    <div className="moments-meta">最近查看：{lastViewedAt ? formatDate(lastViewedAt) : "还没人看过"}{topViewer ? ` · 常看：${topViewer}` : ""}</div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </section>
      ) : (
        <>
          {groups.map((group) => (
          <section key={group.key} className="date-group">
            <h2 className="date-group-label">
              <span className="date-group-dot" />
              {group.label}
              <span className="date-group-count">{group.photos.length}</span>
              {selectMode && (
                <button
                  className="date-group-select-all"
                  disabled={batchMutationBusy}
                  onClick={() => {
                    const names = group.photos.map((p) => p.name);
                    const allIn = names.every((n) => selected.has(n));
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (allIn) names.forEach((n) => next.delete(n));
                      else names.forEach((n) => next.add(n));
                      return next;
                    });
                  }}
                >
                  {group.photos.every((p) => selected.has(p.name)) ? "取消全选" : "全选本日"}
                </button>
              )}
            </h2>
            <div className={`photo-grid${gridSize === "sm" ? " photo-grid--sm" : gridSize === "lg" ? " photo-grid--lg" : ""}`}>
              {group.photos.map((photo) => (
                <div
                  key={photo.name}
                  ref={photo.name === focusPhotoName ? focusCardRef : null}
                  className={photo.name === focusPhotoName ? "gallery-focus-card" : undefined}
                >
                  {renderPhotoCard(photo, eagerPhotoNames.has(photo.name))}
                </div>
              ))}
            </div>
          </section>
          ))}
        </>
      )}

      {hasMore && (
        <div ref={sentinelRef} className="timeline-more-wrap">
          {typeof IntersectionObserver === "undefined" ? (
            <button type="button" className="folder-show-more-btn" onClick={() => setVisibleCount(v => v + PAGE_SIZE)}>
              加载更多（已显示 {visibleCount} / {availableCount} 张）
            </button>
          ) : (
            <span className="timeline-more-hint">
              已显示 {visibleCount} / {availableCount} 张，向下滚动加载更多
            </span>
          )}
        </div>
      )}

      {selectedPhoto && createPortal(
        <div
          ref={viewerLayerRef}
          className="modal-overlay"
          data-modal-layer
          onClick={closeViewer}
        >
          <div
            ref={viewerDialogRef}
            className={`modal-content${isFullscreen ? " modal-content--fullscreen" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={`照片详情：${selectedPhoto.originalName || (selectedPhoto.name.split("/").pop() ?? selectedPhoto.name).replace(/^\d+-/, "")}`}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-image-pane"
              onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
              onTouchEnd={(e) => {
                if (touchStartX.current === null || selectedIdx === null) return;
                const dx = e.changedTouches[0].clientX - touchStartX.current;
                touchStartX.current = null;
                if (Math.abs(dx) < 50) return; // too short
                if (dx < 0 && selectedIdx < modalPhotos.length - 1) navigateToPhoto(selectedIdx + 1);
                if (dx > 0 && selectedIdx > 0) navigateToPhoto(selectedIdx - 1);
              }}
            >
              <button ref={viewerCloseButtonRef} type="button" className="modal-close" onClick={closeViewer}
                aria-label="关闭照片详情" title="关闭 (Esc)">
                <PhotoIcon name="close" />
              </button>
              <button type="button" className="modal-fullscreen-btn" onClick={() => setIsFullscreen((v) => !v)}
                aria-label={isFullscreen ? "退出全屏" : "进入全屏"} aria-pressed={isFullscreen}
                title={isFullscreen ? "退出全屏" : "全屏"}>
                <PhotoIcon name={isFullscreen ? "collapse" : "expand"} />
              </button>
              {selectedIdx !== null && (
                <span className="modal-nav-counter">{selectedIdx + 1} / {progress?.loaded ?? modalPhotos.length}</span>
              )}
              {selectedIdx !== null && selectedIdx > 0 && modalPhotos[selectedIdx - 1] && (
                <button
                  type="button"
                  className="modal-nav modal-nav--prev"
                  onClick={() => navigateToPhoto(selectedIdx - 1)}
                  aria-label={`上一张：${getPhotoDisplayName(modalPhotos[selectedIdx - 1].name, modalPhotos[selectedIdx - 1].originalName)}`}
                  title="上一张 (←)"
                ><PhotoIcon name="previous" /></button>
              )}
              {selectedIdx !== null && selectedIdx < modalPhotos.length - 1 && (
                <button
                  type="button"
                  className="modal-nav modal-nav--next"
                  onClick={() => navigateToPhoto(selectedIdx + 1)}
                  aria-label={`下一张：${getPhotoDisplayName(modalPhotos[selectedIdx + 1].name, modalPhotos[selectedIdx + 1].originalName)}`}
                  title="下一张 (→)"
                ><PhotoIcon name="next" /></button>
              )}
              {selectedPhoto.contentType?.startsWith("video/") ? (
                <div className="modal-video-wrap">
                  {selectedVideoRender && <video
                    ref={videoRef}
                    key={selectedVideoRender.key}
                    crossOrigin={videoPlaybackCrossOrigin(selectedVideoRender.source)}
                    src={selectedVideoRender.source}
                    poster={selectedVideoRender.poster}
                    className="modal-image modal-video"
                    controls
                    playsInline
                    preload="auto"
                    {...videoEventHandlers}
                  />}
                  {videoBuffering && !videoError && (
                    <div className="modal-video-spinner">
                      <div className="modal-video-spinner-ring" />
                      <span>加载中…</span>
                    </div>
                  )}
                  {videoError && (
                    <div className="modal-video-spinner" style={{ gap: 8 }}>
                      <span style={{ fontSize: 28 }}>⚠️</span>
                      <span style={{ fontSize: 13 }}>视频加载失败</span>
                      <button
                        style={{ marginTop: 4, padding: "4px 14px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.4)", background: "rgba(255,255,255,0.15)", color: "#fff", cursor: "pointer", fontSize: 13 }}
                        onClick={retryVideo}
                      >重试</button>
                    </div>
                  )}
                </div>
              ) : selectedPhoto.contentType === "image/gif" || selectedPhoto.isAnimated ? (
                <>
                  {/* Motion JPEG (Google/Samsung/etc.): show video player if available */}
                  {(selectedPhoto.contentType === "image/jpeg" || selectedPhoto.contentType === "image/jpg") && selectedPhoto.isAnimated ? (
                    motionVideoUrl ? (
                      <video
                        key={motionVideoUrl}
                        src={motionVideoUrl}
                        className="modal-image modal-video"
                        autoPlay
                        muted
                        loop
                        playsInline
                        controls
                      />
                    ) : (
                      <>
                        <img
                          key={selectedPhoto.url}
                          src={getPreferredMediaUrl(selectedPhoto.previewUrl ?? selectedPhoto.thumbnailUrl ?? selectedPhoto.url)}
                          alt={selectedPhoto.name}
                          className="modal-image modal-image--gif"
                          onClick={() => setShowOriginalPreview(true)}
                          title="点击预览原图"
                          onError={(event) => {
                            fallbackMediaSource(event.currentTarget, [
                              selectedPhoto.previewUrl,
                              selectedPhoto.thumbnailUrl,
                              selectedPhoto.url,
                            ]);
                          }}
                        />
                        <button
                          className="motion-play-btn"
                          disabled={motionVideoLoading}
                          onClick={async () => {
                            setMotionVideoLoading(true);
                            const result = await fetchMotionVideoBlob(selectedPhoto.name);
                            if (!result.url) {
                              showToast(result.error ?? "动态视频提取失败", "error");
                            }
                            setMotionVideoUrl(result.url);
                            setMotionVideoLoading(false);
                          }}
                          title="播放动态视频"
                        >
                          {motionVideoLoading ? "⏳ 加载中…" : "▶ 播放动态"}
                        </button>
                      </>
                    )
                  ) : (
                    <img
                      key={gifViewerSrc || selectedPhoto.url}
                      src={gifViewerSrc || selectedPhoto.url}
                      alt={selectedPhoto.name}
                      className="modal-image modal-image--gif"
                      onClick={() => setShowOriginalPreview(true)}
                      title="点击预览原图"
                      onError={(event) => {
                        fallbackMediaSource(event.currentTarget, [gifViewerSrc, selectedPhoto.url]);
                      }}
                    />
                  )}
                  <span className="modal-gif-badge">
                    {(selectedPhoto.contentType === "image/jpeg" || selectedPhoto.contentType === "image/jpg") && selectedPhoto.isAnimated
                      ? (motionVideoUrl ? "动态照片 ▶ 播放中" : "动态照片 📱")
                      : gifViewerSrc && gifViewerSrc !== selectedPhoto.url && selectedPhoto.thumbnailUrl
                        ? "🎥 加载动图中…"
                        : "动图 ▶ 循环播放"}
                  </span>
                </>
              ) : (
                <ViewerImage key={selectedPhoto.name} photo={selectedPhoto}
                  onPreview={() => setShowOriginalPreview(true)} onDimensions={setImageDimensions} />
              )}
              {modalPhotos.length > 1 && (
                <div className="modal-nav-hint">← → 切换 · Esc 关闭</div>
              )}
            </div>
            {readOnly ? (
              <div className="modal-info">
                <span className="modal-filename-text">{getPhotoDisplayName(selectedPhoto.name, selectedPhoto.originalName)}</span>
                <span className="modal-size">浏览中 · 图库加载完成后可编辑</span>
              </div>
            ) : <div className="modal-info">
              <div className="modal-info-row">
                {editingName ? (
                  <span className="modal-subject-cell">
                    <input
                      autoFocus
                      className="modal-subject-input"
                      aria-label="照片名称"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveName();
                        if (e.key === "Escape") setEditingName(false);
                      }}
                      maxLength={120}
                    />
                    <span className="modal-empty" style={{ marginLeft: 6 }}>
                      后缀固定：{getPhotoExtension(selectedPhoto) || "（无）"}
                    </span>
                    <button className="modal-subject-save" onClick={() => void saveName()} disabled={savingName}>
                      {savingName ? "..." : "保存"}
                    </button>
                    <button type="button" className="modal-subject-cancel" onClick={() => setEditingName(false)} aria-label="取消重命名">✕</button>
                  </span>
                ) : (
                  <span className="modal-filename">
                    <span className="modal-filename-text" title={getPhotoDisplayName(selectedPhoto.name, selectedPhoto.originalName)}>
                      {getPhotoDisplayName(selectedPhoto.name, selectedPhoto.originalName)}
                    </span>
                    <button className="modal-rename-btn" title="重命名" onClick={() => setEditingName(true)}><PhotoIcon name="edit" />重命名</button>
                  </span>
                )}
                <span className="modal-size">{formatSize(selectedPhoto.size)}{imageDimensions ? ` · ${imageDimensions.w}×${imageDimensions.h}` : ""}</span>
                {selectedPhoto.contentType && (
                  <span className="modal-format-tag">
                    {selectedPhoto.contentType.split("/")[1]?.toUpperCase().replace("JPEG", "JPG").replace("QUICKTIME", "MOV") ?? selectedPhoto.contentType}
                  </span>
                )}
              </div>

              <ViewerActions
                photo={selectedPhoto}
                downloading={downloading}
                copying={copyingImage}
                shareOpen={showSharePanel}
                moveOpen={showMoveInput}
                voiceOpen={showVoicePanel}
                voiceState={voiceState}
                onDownload={handleDownload}
                onCopy={handleCopyImage}
                onFavorite={handleModalFavoriteToggle}
                onShare={() => setShowSharePanel((v) => !v)}
                onMove={onMovePhoto ? () => setShowMoveInput((v) => !v) : undefined}
                onPreview={() => setShowOriginalPreview(true)}
                onVoice={() => setShowVoicePanel((v) => !v)}
                onDelete={handleModalDelete}
              />

              {showSharePanel && (
                <div className="modal-panel-box">
                  <div className="modal-share-row">
                    <select className="modal-move-select" value={shareHours} onChange={(e) => setShareHours(e.target.value)}>
                      <option value="1">1 小时</option>
                      <option value="24">24 小时</option>
                      <option value="72">3 天</option>
                      <option value="168">7 天</option>
                    </select>
                    <button className="modal-share-btn" onClick={() => void handleShare()} disabled={sharing}>
                      {sharing ? "创建中…" : "复制链接"}
                    </button>
                  </div>
                  <p className="modal-privacy-notice">🔒 请确认内容不含敏感信息（身份证、银行卡等）</p>
                </div>
              )}

              {showMoveInput && onMovePhoto && (
                <div className="modal-panel-box">
                  <input
                    className="modal-folder-input"
                    value={moveFolderInput}
                    onChange={(e) => setMoveFolderInput(e.target.value)}
                    placeholder="目标文件夹（留空=根目录）"
                  />
                  <button className="modal-move-btn" onClick={() => void handleModalMove()} disabled={moving}>
                    {moving ? "移动中…" : "移动"}
                  </button>
                </div>
              )}

              {showVoicePanel && (
                <div className="modal-panel-box">
                  {selectedPhoto.voiceMemoUrl ? (
                    <div className="modal-voice-section">
                      <audio
                        controls
                        src={selectedPhoto.voiceMemoUrl}
                        className="modal-voice-player"
                        onError={(event) => {
                          fallbackMediaSource(event.currentTarget, [selectedPhoto.voiceMemoUrl]);
                        }}
                      />
                      <button className="modal-action-btn modal-action-btn--danger" onClick={() => void deleteVoiceMemo()}>
                        🗑 删除备注
                      </button>
                    </div>
                  ) : voiceState === "idle" ? (
                    <button className="modal-action-btn" style={{ width: "100%", justifyContent: "center" }} onClick={() => void startRecording()}>
                      🎤 开始录音
                    </button>
                  ) : voiceState === "recording" ? (
                    <div className="modal-voice-section">
                      <span className="modal-privacy-notice" style={{ background: "#fff1f2", borderColor: "#fecdd3", color: "#be123c", flex: 1, marginBottom: 0 }}>
                        🔴 录音中... 点击停止上传
                      </span>
                      <button className="modal-action-btn modal-action-btn--danger" onClick={() => void stopAndUploadRecording()}>
                        ⏹ 停止
                      </button>
                    </div>
                  ) : (
                    <p className="modal-privacy-notice" style={{ background: "#f0f9ff", borderColor: "#bae6fd", color: "#0369a1" }}>
                      ⏳ 正在上传语音备注...
                    </p>
                  )}
                  {voiceError && (
                    <p className="modal-privacy-notice" style={{ borderColor: "#fca5a5", color: "#dc2626", background: "#fff5f5", marginTop: 4 }}>
                      {voiceError}
                    </p>
                  )}
                </div>
              )}

              <div className="modal-detail-grid">
                <span className="modal-detail-label">备注</span>
                <span className="modal-detail-value modal-subject-cell">
                  {editingSubject ? (
                    <>
                      <input
                        autoFocus
                        className="modal-subject-input"
                        value={subjectInput}
                        onChange={(e) => setSubjectInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") void saveSubject(); if (e.key === "Escape") setEditingSubject(false); }}
                        placeholder="Add subject..."
                        maxLength={80}
                      />
                      <button className="modal-subject-save" onClick={() => void saveSubject()} disabled={savingSubject}>
                        {savingSubject ? "..." : "Save"}
                      </button>
                      <button type="button" className="modal-subject-cancel" onClick={() => setEditingSubject(false)} aria-label="取消编辑备注">✕</button>
                    </>
                  ) : (
                    <>
                      <span>{selectedPhoto.subject || <em className="modal-empty">未填写</em>}</span>
                      <button type="button" className="modal-edit-btn" onClick={() => setEditingSubject(true)} aria-label="编辑备注"><PhotoIcon name="edit" /></button>
                    </>
                  )}
                </span>

                {momentsMode ? (
                  <>
                    <span className="modal-detail-section">片段评分</span>
                    <span className="modal-detail-label">推荐值</span>
                    <span className="modal-detail-value">{Math.round(getMomentScore(selectedPhoto))}</span>

                    <span className="modal-detail-label">互动热度</span>
                    <span className="modal-detail-value">
                      {Math.round(
                        Math.round(getMomentScore(selectedPhoto))
                        + (selectedMomentInsight?.totalViews ?? 0) * MOMENT_ENGAGEMENT_VIEW_WEIGHT,
                      )}
                    </span>

                    <span className="modal-detail-section">浏览指标</span>
                    <span className="modal-detail-label">浏览量（应用内）</span>
                    <span className="modal-detail-value">{selectedMomentInsight?.totalViews ?? 0}</span>

                    <span className="modal-detail-label">最近查看</span>
                    <span className="modal-detail-value">{selectedMomentInsight?.lastViewedAt ? formatDate(selectedMomentInsight.lastViewedAt) : "暂无"}</span>

                    <span className="modal-detail-label">常看用户</span>
                    <span className="modal-detail-value">{getTopViewer(selectedMomentInsight) ?? "暂无"}</span>

                    <span className="modal-detail-label">浏览高峰日</span>
                    <span className="modal-detail-value">{getPeakViewDay(selectedMomentInsight) ?? "暂无"}</span>

                    <span className="modal-detail-section">分享指标</span>
                    <span className="modal-detail-label">分享量（外链）</span>
                    <span className="modal-detail-value">{momentsShareViews[selectedPhoto.name] ?? 0}</span>
                  </>
                ) : (
                  <>
                    <span className="modal-detail-label">拍摄时间</span>
                    <span className="modal-detail-value modal-subject-cell">
                      <span>{selectedPhoto.takenAt ? formatDate(selectedPhoto.takenAt) : <em className="modal-empty">未记录</em>}</span>
                      <button type="button" className="modal-edit-btn" onClick={() => setEditingTakenAt(true)} aria-label="修改拍摄时间"><PhotoIcon name="edit" /></button>
                    </span>
                    {editingTakenAt && (
                      <PhotoTimeEditDialog
                        currentIso={selectedPhoto.takenAt}
                        saving={savingTakenAt}
                        onSave={(iso) => void saveTakenAt(iso)}
                        onClose={() => setEditingTakenAt(false)}
                      />
                    )}

                    <span className="modal-detail-label">上传者</span>
                    <span className="modal-detail-value">{selectedPhoto.createdBy ?? "—"}</span>

                    <span className="modal-detail-label">上传时间</span>
                    <span className="modal-detail-value">{selectedPhoto.createdAt ? formatDate(selectedPhoto.createdAt) : "—"}</span>

                    <span className="modal-detail-label">修改者</span>
                    <span className="modal-detail-value">{selectedPhoto.lastModifiedBy ?? "—"}</span>

                    <span className="modal-detail-label">修改时间</span>
                    <span className="modal-detail-value">
                      {selectedPhoto.lastModifiedAt
                        ? formatDate(selectedPhoto.lastModifiedAt)
                        : selectedPhoto.lastModified
                        ? formatDate(selectedPhoto.lastModified)
                        : "—"}
                    </span>

                    <span className="modal-detail-label">文件类型</span>
                    <span className="modal-detail-value">{selectedPhoto.contentType ?? "—"}</span>

                    {selectedMapUrl && (
                      <>
                        <span className="modal-detail-label">位置</span>
                        <span className="modal-detail-value" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <span className="modal-location-controls">
                            <span>
                              {geoLoading
                                ? "正在定位..."
                                : geoStatus === "unavailable"
                                  ? "地址暂不可用"
                                  : (geoAddress ?? "地址暂不可用")}
                            </span>
                            <a
                              href={selectedMapUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="modal-edit-btn"
                              aria-label="在 Google 地图中查看"
                              title="在 Google 地图中查看"
                            ><PhotoIcon name="map" /></a>
                            <button
                              ref={gpsEditButtonRef}
                              type="button"
                              className="modal-edit-btn"
                              aria-label={editingGps ? "关闭位置搜索" : "修改位置"}
                              title={editingGps ? "关闭位置搜索" : "修改位置"}
                              onClick={() => setEditingGps((v) => !v)}
                            ><PhotoIcon name={editingGps ? "close" : "edit"} /></button>
                          </span>
                          {editingGps && (
                            <LocationSearchPanel
                              saving={savingGps}
                              onSelect={(lat, lon) => void saveGps(lat, lon)}
                              onClose={() => setEditingGps(false)}
                              returnFocusRef={gpsEditButtonRef}
                              requestScope={privateMomentsWorkspace ?? "personal"}
                            />
                          )}
                        </span>
                      </>
                    )}
                    {!selectedMapUrl && (
                      <>
                        <span className="modal-detail-label">位置</span>
                        <span className="modal-detail-value" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <span className="modal-location-controls">
                            <em className="modal-empty">未记录</em>
                            <button
                              ref={gpsEditButtonRef}
                              type="button"
                              className="modal-edit-btn"
                              aria-label={editingGps ? "关闭位置搜索" : "添加位置"}
                              title={editingGps ? "关闭位置搜索" : "添加位置"}
                              onClick={() => setEditingGps((v) => !v)}
                            >{editingGps ? "✕" : "+ 添加"}</button>
                          </span>
                          {editingGps && (
                            <LocationSearchPanel
                              saving={savingGps}
                              onSelect={(lat, lon) => void saveGps(lat, lon)}
                              onClose={() => setEditingGps(false)}
                              returnFocusRef={gpsEditButtonRef}
                              requestScope={privateMomentsWorkspace ?? "personal"}
                            />
                          )}
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>}
          </div>
        </div>,
        document.body,
      )}

      {selectedPhoto && showOriginalPreview && createPortal(
        <div ref={originalPreviewLayerRef} className="modal-preview-overlay" data-modal-layer onClick={() => setShowOriginalPreview(false)}>
          <div
            ref={originalPreviewDialogRef}
            className="modal-preview-content"
            role="dialog"
            aria-modal="true"
            aria-label="原图预览"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <button ref={originalPreviewCloseRef} type="button" className="modal-close" onClick={() => setShowOriginalPreview(false)} aria-label="关闭原图预览">✕</button>
            <a className="modal-preview-open" href={getPreferredMediaUrl(selectedPhoto.url)} target="_blank" rel="noreferrer">
              在新窗口打开原图
            </a>
            <img
              src={getPreferredMediaUrl(selectedPhoto.url)}
              alt={selectedPhoto.name}
              className="modal-preview-image"
              onError={(event) => {
                fallbackMediaSource(event.currentTarget, [selectedPhoto.url]);
              }}
            />
          </div>
        </div>,
        document.body,
      )}

      {/* Keyboard shortcut help overlay */}
      {showShortcutHelp && createPortal(
        <div ref={shortcutHelpLayerRef} className="shortcut-help-overlay" data-modal-layer onClick={() => setShowShortcutHelp(false)}>
          <div
            ref={shortcutHelpDialogRef}
            className="shortcut-help-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="viewer-shortcut-help-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <button ref={shortcutHelpCloseRef} type="button" className="modal-close" onClick={() => setShowShortcutHelp(false)} aria-label="关闭键盘快捷键">✕</button>
            <h3 id="viewer-shortcut-help-title" className="shortcut-help-title">键盘快捷键</h3>
            <table className="shortcut-help-table">
              <tbody>
                <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td>切换上/下一张</td></tr>
                <tr><td><kbd>F</kbd></td><td>收藏 / 取消收藏</td></tr>
                <tr><td><kbd>D</kbd></td><td>下载原图</td></tr>
                <tr><td><kbd>Delete</kbd></td><td>删除照片</td></tr>
                <tr><td><kbd>Esc</kbd></td><td>关闭预览</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>A</kbd></td><td>批量模式下全选</td></tr>
                <tr><td><kbd>?</kbd></td><td>显示/关闭此帮助</td></tr>
              </tbody>
            </table>
          </div>
        </div>,
        document.body,
      )}

    </>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | Date): string {
  return formatPhotoDateTime(value);
}

export default memo(PhotoGallery);
