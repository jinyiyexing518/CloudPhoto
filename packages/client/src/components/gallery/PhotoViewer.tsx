import { useState } from "react";
import { getViewerSrc, preloadPhotoDownload, type Photo } from "../../services/photoApi";
import { fallbackMediaSource, getPreferredMediaUrl, withCoverRequestState } from "../../services/mediaRoute";
import type { VoiceTransferState } from "../../transfer/voiceTransferState";
import PhotoIcon from "../shared/PhotoIcon";
import { getPhotoDisplayName } from "./photoCardAccessibility";

interface ViewerImageProps {
  photo: Photo;
  onPreview: () => void;
  onDimensions?: (dimensions: { w: number; h: number }) => void;
}

export function ViewerImage({ photo, onPreview, onDimensions }: ViewerImageProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [coverFailed, setCoverFailed] = useState(false);
  const derivative = photo.thumbnailUrl || photo.previewUrl;
  const cover = derivative && getPreferredMediaUrl(derivative);
  const placeholder = cover && withCoverRequestState(cover);
  const preferred = getViewerSrc(photo);
  const src = placeholder && preferred === cover ? placeholder : preferred;
  const showCover = status === "loading" && !coverFailed && placeholder && placeholder !== src;

  if (status === "failed") {
    return <button type="button" className="retry-btn" onClick={() => setStatus("loading")}>重新加载预览</button>;
  }
  return (
    <>
      {showCover && (
        <img className="modal-image modal-image--placeholder" src={placeholder} alt="" aria-hidden="true"
          onError={() => setCoverFailed(true)} />
      )}
      {status === "loading" && !showCover && <div className="modal-image-spinner" role="status" aria-label="正在加载预览" />}
      <img
        src={src}
        fetchPriority="high"
        alt={getPhotoDisplayName(photo.name, photo.originalName)}
        className={`modal-image${status === "ready" ? " modal-image--fadein" : " modal-image--loading"}`}
        onClick={onPreview}
        title="点击预览原图"
        onLoad={({ currentTarget }) => {
          onDimensions?.({ w: currentTarget.naturalWidth, h: currentTarget.naturalHeight });
          setStatus("ready");
        }}
        onError={({ currentTarget }) => {
          const preview = photo.thumbnailUrl ? photo.previewUrl : undefined;
          if (!fallbackMediaSource(currentTarget, [src, preview, placeholder, photo.url])) setStatus("failed");
        }}
      />
    </>
  );
}

interface ViewerActionsProps {
  photo: Photo;
  downloading: boolean;
  copying?: boolean;
  shareOpen: boolean;
  moveOpen: boolean;
  voiceOpen: boolean;
  voiceState: VoiceTransferState;
  onDownload: () => void;
  onCopy?: () => void;
  onFavorite: () => void;
  onShare: () => void;
  onMove?: () => void;
  onPreview: () => void;
  onVoice: () => void;
  onDelete: () => void;
}

export function ViewerActions({
  photo, downloading, copying, shareOpen, moveOpen, voiceOpen, voiceState,
  onDownload, onCopy, onFavorite, onShare, onMove, onPreview, onVoice, onDelete,
}: ViewerActionsProps) {
  const isVideo = photo.contentType?.startsWith("video/");
  const warmDownload = () => {
    if (isVideo || downloading) return;
    const filename = getPhotoDisplayName(photo.name, photo.originalName);
    void preloadPhotoDownload(photo.name, filename).catch(() => {
      console.warn("下载链接预加载失败，点击下载时将重新获取");
    });
  };
  return (
    <div className="modal-action-strip" role="group" aria-label="照片操作">
      <button type="button" className="modal-action-btn" onClick={onDownload} disabled={downloading}
        onPointerEnter={warmDownload} onFocus={warmDownload}>
        <PhotoIcon name="download" />{downloading ? "下载中" : "下载"}
      </button>
      {!isVideo && onCopy && (
        <button type="button" className="modal-action-btn" onClick={onCopy} disabled={copying} title="复制图片到剪贴板">
          <PhotoIcon name="copy" />{copying ? "复制中" : "复制"}
        </button>
      )}
      <button type="button" className="modal-action-btn" aria-pressed={!!photo.favorite} onClick={onFavorite}>
        <PhotoIcon name="favorite" filled={photo.favorite} />收藏
      </button>
      <button type="button" className="modal-action-btn" aria-expanded={shareOpen} onClick={onShare}>
        <PhotoIcon name="share" />分享
      </button>
      {onMove && (
        <button type="button" className="modal-action-btn" aria-expanded={moveOpen} onClick={onMove}>
          <PhotoIcon name="move" />移动
        </button>
      )}
      {!isVideo && !photo.isAnimated && photo.contentType !== "image/gif" && (
        <button type="button" className="modal-action-btn" onClick={onPreview} title="预览原图">
          <PhotoIcon name="zoom" />原图
        </button>
      )}
      <button type="button" className={`modal-action-btn${voiceState === "recording" ? " modal-action-btn--recording" : ""}`}
        aria-expanded={voiceOpen} onClick={onVoice} disabled={voiceState === "uploading"}>
        <PhotoIcon name="mic" />{voiceState === "recording" ? "录音中" : photo.voiceMemoUrl ? "听语音" : "语音"}
      </button>
      <button type="button" className="modal-action-btn modal-action-btn--danger" onClick={onDelete}>
        <PhotoIcon name="trash" />删除
      </button>
    </div>
  );
}
