import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Film, FolderOpen, Maximize2, Minimize2, Pause, Pencil, Play, Trash2, Volume2, VolumeX, X } from "lucide-react";
import API, { API_BASE_URL, getRecordedClipStreamUrl } from "../../api/api";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { formatFileSize } from "../../utils/demoLibraryDisplay";
import { clipBasename } from "./montageWorkbenchUtils.js";
import { usePlayerPreference } from "../settings/DesktopPreferences.jsx";

import { useRecordingPreferences } from "../../stores/recordingPreferences";

const VIDEO_BUTTON = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-cs2-border-subtle px-2.5 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-border-focus hover:bg-cs2-bg-hover hover:text-cs2-text-primary focus-visible:outline-2 focus-visible:outline-cs2-accent disabled:cursor-default disabled:opacity-50";
const PLAY_BUTTON = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-cs2-accent/45 bg-cs2-accent-soft px-2.5 text-xs font-semibold text-cs2-accent transition-colors hover:border-cs2-accent hover:bg-cs2-accent/20 focus-visible:outline-2 focus-visible:outline-cs2-accent disabled:cursor-default disabled:opacity-50";
const DELETE_BUTTON = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-cs2-rose-border/65 bg-cs2-red-surface/55 px-2.5 text-xs font-semibold text-cs2-rose-on-surface transition-colors hover:border-cs2-rose-border hover:bg-cs2-rose-surface focus-visible:outline-2 focus-visible:outline-cs2-rose-border disabled:cursor-default disabled:opacity-50";

export function MontageVideoInfo({ item, showName = true, showDate = true, showTiming = true }) {
  const t = useT();
  const locale = useLocaleStore((s) => s.effectiveLocale);
  const media = item.video_info || {};
  const name = media.filename || clipBasename(item);
  const date = item.created_at ? new Date(item.created_at) : null;
  const dateText = showDate && date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", { dateStyle: "medium", timeStyle: "short" }).format(date)
    : null;
  const duration = media.duration_sec ?? item.duration_sec;
  const fps = media.fps ?? item.fps;
  const facts = [
    dateText,
    showTiming && duration > 0 ? Number(duration).toFixed(1) + " s" : null,
    showTiming && fps > 0 ? String(Math.round(Number(fps) * 100) / 100) + " FPS" : null,
    media.width && media.height ? media.width + " × " + media.height : null,
    media.size_bytes > 0 ? formatFileSize(media.size_bytes) : null,
    showName && item.video_category || null,
  ].filter(Boolean);
  return (
    <div className="min-w-0 space-y-0.5">
      {showName && name ? <p className="truncate text-xs font-medium text-cs2-text-primary" title={item.output_path}>{name}</p> : null}
      {facts.length ? <p className="break-words text-[11px] tabular-nums text-cs2-text-secondary">{facts.join(" · ")}</p> : null}
      {media.exists === false ? <p className="text-[11px] text-cs2-amber-on-surface">{t("montage.videoMissing")}</p> : null}
    </div>
  );
}

export function MontageFolderButton({ path, folder = false, disabled = false }) {
  const t = useT();
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState(false);
  const label = t(folder ? "montage.videoOpenFolder" : "montage.videoLocate");
  const showFolder = async (event) => {
    event.stopPropagation();
    setError(false);
    setOpening(true);
    try {
      await API.post("/reveal-file-in-explorer", { path });
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  };
  return (
    <div className="relative inline-flex">
      <button type="button" title={path} onClick={showFolder} disabled={disabled || opening || !path} className={VIDEO_BUTTON}>
        <FolderOpen className="h-3.5 w-3.5" aria-hidden /> {label}
      </button>
      {error ? (
        <span role="alert" className="absolute right-0 top-full z-10 mt-1 w-max max-w-[210px] rounded-md border border-cs2-border bg-cs2-bg-card px-2 py-1 text-[11px] text-cs2-rose-on-surface shadow">
          {t("montage.videoOpenFolderError")}
        </span>
      ) : null}
    </div>
  );
}

function formatPreviewTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const whole = Math.floor(sec);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPreview({ name, url, onClose, autoPlay = false }) {
  const t = useT();
  const closeFirst = useRecordingPreferences(s => s.closeVideoFirst);
  const headingId = useId();
  const lensFilterId = useId().replace(/:/g, "") + "-ios-lens";
  const dialog = useRef(null);
  const videoRef = useRef(null);
  const [error, setError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playing, setPlaying] = useState(autoPlay);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      const fsEl = document.fullscreenElement;
      setIsFullscreen(Boolean(fsEl && fsEl === dialog.current));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleNativeFullscreen = () => {
    setIsFullscreen((v) => !v);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      void v.play?.().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    const next = !v.muted;
    v.muted = next;
    setMuted(next);
  };

  const handleSeek = (event) => {
    const v = videoRef.current;
    const next = Number(event.target.value);
    if (!v || !Number.isFinite(next)) return;
    v.currentTime = next;
    setCurrentTime(next);
  };

  const handleVolume = (event) => {
    const v = videoRef.current;
    const next = Number(event.target.value);
    if (!v || !Number.isFinite(next)) return;
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setMuted(next === 0);
  };

  const handleClose = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().finally(() => dialog.current?.close());
      return;
    }
    setIsFullscreen(false);
    dialog.current?.close();
  };

  const handleKeyDown = (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "BUTTON") return;
    if (event.code === "Space") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === "ArrowLeft" && videoRef.current) {
      event.preventDefault();
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5);
    } else if (event.key === "ArrowRight" && videoRef.current) {
      event.preventDefault();
      videoRef.current.currentTime = Math.min(duration || Infinity, videoRef.current.currentTime + 5);
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggleNativeFullscreen();
    }
  };

  // 参考 iOS 26 Liquid Glass：更通透水晶水滴（极低底色 + 轻微模糊 + 锐利双向折射高光环 + 平滑球面透镜）。
  const closeControl =
    "group/ctrl absolute right-4 top-4 z-30 grid size-10 place-items-center overflow-hidden rounded-full " +
    "bg-white/[0.02] text-white " +
    "shadow-[inset_0_0_6px_rgba(255,255,255,0.14),inset_0_1px_0.8px_rgba(255,255,255,0.75),inset_0_-1px_1.2px_rgba(255,255,255,0.28),inset_0_-3px_6px_rgba(0,0,0,0.1),0_4px_16px_rgba(0,0,0,0.22)] " +
    "transition-[transform,background-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] " +
    "hover:scale-[1.08] hover:bg-white/[0.08] " +
    "hover:shadow-[inset_0_0_10px_rgba(255,255,255,0.24),inset_0_1.5px_1px_rgba(255,255,255,0.92),inset_0_-1.5px_1.5px_rgba(255,255,255,0.42),0_6px_22px_rgba(0,0,0,0.28)] " +
    "active:scale-95 focus-visible:outline-2 focus-visible:outline-white";
  const glassStyle = {
    backdropFilter: `url(#${lensFilterId}) blur(1.8px) saturate(1.85) brightness(1.06)`,
    WebkitBackdropFilter: "blur(1.8px) saturate(1.85) brightness(1.06)",
  };
  const specularRingStyle = {
    padding: "1px",
    background:
      "conic-gradient(from 140deg, rgba(255,255,255,0.92) 0deg, rgba(255,255,255,0.18) 68deg, rgba(255,255,255,0.1) 120deg, rgba(255,255,255,0.82) 185deg, rgba(255,255,255,0.18) 248deg, rgba(255,255,255,0.12) 305deg, rgba(255,255,255,0.92) 360deg)",
    WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
    WebkitMaskComposite: "xor",
    maskComposite: "exclude",
  };
  const meniscusGlowStyle = {
    background:
      "radial-gradient(circle at 30% 18%, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.02) 40%, rgba(255,255,255,0) 68%, rgba(255,255,255,0.08) 100%)",
  };
  const radialLensDataUri =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
        <defs>
          <linearGradient id="rx" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="rgb(255,128,128)"/>
            <stop offset="28%" stop-color="rgb(172,128,128)"/>
            <stop offset="50%" stop-color="rgb(128,128,128)"/>
            <stop offset="72%" stop-color="rgb(84,128,128)"/>
            <stop offset="100%" stop-color="rgb(0,128,128)"/>
          </linearGradient>
          <linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="rgb(128,255,128)"/>
            <stop offset="28%" stop-color="rgb(128,172,128)"/>
            <stop offset="50%" stop-color="rgb(128,128,128)"/>
            <stop offset="72%" stop-color="rgb(128,84,128)"/>
            <stop offset="100%" stop-color="rgb(128,0,128)"/>
          </linearGradient>
          <radialGradient id="mask" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="rgb(128,128,128)" stop-opacity="1"/>
            <stop offset="58%" stop-color="rgb(128,128,128)" stop-opacity="0.85"/>
            <stop offset="86%" stop-color="rgb(128,128,128)" stop-opacity="0.1"/>
            <stop offset="100%" stop-color="rgb(128,128,128)" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="128" height="128" fill="url(#rx)"/>
        <rect width="128" height="128" fill="url(#gy)" style="mix-blend-mode:lighten"/>
        <circle cx="64" cy="64" r="64" fill="url(#mask)"/>
      </svg>`,
    );

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onKeyDown={handleKeyDown}
      onClick={(event) => event.stopPropagation()}
      data-atelier-player="" data-close-first={String(closeFirst)}
      className={
        isFullscreen
          ? "group/player fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col justify-center overflow-hidden rounded-none border-0 bg-black p-0 text-white"
          : "group/player relative m-auto w-[min(960px,94vw)] overflow-hidden rounded-xl border border-white/15 bg-black p-0 text-white shadow-xl backdrop:bg-black/75"
      }
    >
      <svg aria-hidden width="0" height="0" className="pointer-events-none absolute">
        <defs>
          <filter id={lensFilterId} x="-12%" y="-12%" width="124%" height="124%" colorInterpolationFilters="sRGB">
            <feImage href={radialLensDataUri} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="lensMap" />
            <feDisplacementMap in="SourceGraphic" in2="lensMap" scale="14" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <h2 id={headingId} className="sr-only">{name}</h2>
      <button type="button" aria-label={t("montage.videoClosePreview")} title={t("montage.videoClosePreview") + " (Esc)"}
        onClick={handleClose} style={glassStyle} className={closeControl}>
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full" style={meniscusGlowStyle} />
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full" style={specularRingStyle} />
        <X size={19} strokeWidth={2.2} className="relative z-[1] drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-transform duration-200 ease-out group-hover/ctrl:rotate-90" />
      </button>
      {error ? (
        <p role="alert" className="p-16 text-center text-sm text-white/80">{t("montage.videoPlaybackError")}</p>
      ) : (
        <div className={isFullscreen ? "relative flex h-full w-full items-center justify-center bg-black" : "relative w-full bg-black"}>
          <video
            ref={videoRef}
            src={url}
            aria-label={name}
            autoPlay={autoPlay}
            playsInline
            preload="metadata"
            onError={() => setError(true)}
            onClick={togglePlay}
            onDoubleClick={(event) => {
              event.preventDefault();
              toggleNativeFullscreen();
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              setCurrentTime(e.currentTarget.currentTime || 0);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
            className={isFullscreen ? "h-full w-full cursor-pointer object-contain" : "max-h-[80vh] min-h-40 w-full cursor-pointer object-contain"}
          />
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1.5 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pb-3 pt-8"
          >
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.05}
              value={Math.min(currentTime, duration || 0)}
              onChange={handleSeek}
              aria-label="播放进度"
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/30 accent-white"
              style={{
                background: `linear-gradient(to right, rgba(255,255,255,0.95) ${progressPct}%, rgba(255,255,255,0.28) ${progressPct}%)`,
              }}
            />
            <div className="flex items-center justify-between gap-3 text-xs text-white/95">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? "暂停" : "播放"}
                  className="grid size-7 place-items-center rounded-full hover:bg-white/15"
                >
                  {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="translate-x-[0.5px]" />}
                </button>
                <span className="font-mono text-[11px] tabular-nums text-white/90">
                  {formatPreviewTime(currentTime)} / {formatPreviewTime(duration)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? "取消静音" : "静音"}
                  className="grid size-7 place-items-center rounded-full hover:bg-white/15"
                >
                  {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={handleVolume}
                  aria-label="音量"
                  className="h-1 w-16 cursor-pointer appearance-none rounded-full bg-white/30 accent-white"
                />
                <button
                  type="button"
                  onClick={toggleNativeFullscreen}
                  aria-label={isFullscreen ? "退出全屏" : "全屏"}
                  title={isFullscreen ? "退出全屏 (F)" : "全屏 (F)"}
                  className="grid size-7 place-items-center rounded-full hover:bg-white/15"
                >
                  {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

export function OrganizeVideoDialog({ item, filename, categories, onSave, onClose }) {
  const t = useT();
  const dialog = useRef(null);
  const headingId = useId();
  const listId = useId();
  const lastDot = filename.lastIndexOf(".");
  const [name, setName] = useState(lastDot > 0 ? filename.slice(0, lastDot) : filename);
  const [category, setCategory] = useState(item.video_category ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const suffix = lastDot > 0 ? filename.slice(lastDot) : "";
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const save = async (event) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave({ name: name.trim(), category: category.trim() });
      dialog.current?.close();
    } catch (error) {
      const detail = error.response?.data?.detail;
      setError(typeof detail === "string" ? detail : t("montage.videoOrganizeError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => { if (saving) event.preventDefault(); }}
      aria-labelledby={headingId}
      className="workspace-dialog m-auto w-[min(420px,92vw)] overflow-hidden rounded-xl border border-cs2-border bg-cs2-bg-card p-0 text-cs2-text-primary shadow-xl backdrop:bg-black/70"
    >
      <div className="flex items-center gap-2 border-b border-cs2-border px-4 py-3">
        <Pencil className="h-4 w-4 text-cs2-accent" aria-hidden />
        <h2 id={headingId} className="flex-1 text-sm font-semibold">{t("montage.videoOrganize")}</h2>
        <button type="button" className={VIDEO_BUTTON} onClick={() => dialog.current?.close()} disabled={saving}>
          {t("montage.videoCancelEdit")}
        </button>
      </div>
      <form onSubmit={save} className="space-y-3 p-4">
        <label className="block space-y-1 text-xs font-medium text-cs2-text-secondary">
          <span>{t("montage.videoName")}</span>
          <span className="flex items-center gap-2">
            <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)}
              className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 py-2 text-sm text-cs2-text-primary focus:border-cs2-accent focus:outline-none" />
            <span className="select-none">{suffix}</span>
          </span>
        </label>
        <label className="block space-y-1 text-xs font-medium text-cs2-text-secondary">
          <span>{t("montage.videoCategory")}</span>
          <input maxLength={70} value={category} onChange={(event) => setCategory(event.target.value)} list={listId}
            placeholder={t("montage.videoCategoryPrompt")}
            className="w-full rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 py-2 text-sm text-cs2-text-primary focus:border-cs2-accent focus:outline-none" />
          <datalist id={listId}>
            {categories.map((value) => <option key={value} value={value} />)}
          </datalist>
        </label>
        {error ? <p role="alert" className="text-xs text-cs2-rose-on-surface">{error}</p> : null}
        <button type="submit" disabled={saving || !name.trim()} className="rounded-md bg-cs2-accent px-3 py-2 text-xs font-bold text-cs2-text-on-accent hover:bg-cs2-accent-light disabled:opacity-50">
          {t("montage.videoSaveEdit")}
        </button>
      </form>
    </dialog>
  );
}

export function MontageVideoActions({
  item,
  kind = "recorded",
  categories = [],
  onChanged,
  playOnOpen = false,
  showOrganize = true,
  extraLocateAction = null,
  extraSecondaryAction = null,
}) {
  const player = usePlayerPreference(s => s.player);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [opening, setOpening] = useState(false);
  const [playError, setPlayError] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copiedTimer = useRef(null);
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);
  const t = useT();
  const [preview, setPreview] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const path = item.output_path;
  if (!path) return null;
  const disabled = item.video_info?.exists === false || deleting;
  const name = item.video_info?.filename || clipBasename(item);
  const id = encodeURIComponent(String(item.id));
  const actionPath = "/montage/videos/" + kind + "/" + id;
  const url = kind === "recorded"
    ? getRecordedClipStreamUrl(item.id)
    : API_BASE_URL + "/api/montage/" + (kind === "exports" ? "exports" : "video-folder") + "/" + id + "/stream";

  const copyVideo = async () => {
    if (copying || disabled) return;
    setCopyError(false);
    setCopying(true);
    try {
      await API.post(actionPath + "/copy");
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      try {
        await navigator.clipboard?.writeText(path);
        setCopied(true);
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(false), 1800);
      } catch {
        setCopyError(true);
      }
    } finally {
      setCopying(false);
    }
  };

  const remove = async () => {
    setDeleteError("");
    setDeleting(true);
    try {
      const { data } = await API.delete(actionPath);
      onChanged?.(data);
    } catch (error) {
      const detail = error.response?.data?.detail;
      setDeleteError(typeof detail === "string" ? detail : t("montage.videoDeleteError"));
    } finally {
      setDeleting(false);
    }
  };

  const organize = async (values) => {
    const { data } = await API.post(actionPath + "/organize", values);
    onChanged?.(data);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
      {/* 主操作：播放（最醒目、独立置前） */}
      <button type="button" disabled={disabled || opening} className={PLAY_BUTTON} onClick={async () => {
        setPlayError(false);
        if (!playOnOpen || player !== "system") return setPreview(true);
        setOpening(true);
        try { await API.post(actionPath + "/play"); }
        catch { setPlayError(true); }
        finally { setOpening(false); }
      }}>
        <Play className="h-3.5 w-3.5" aria-hidden /> {t(playOnOpen ? "montage.videoPlay" : "montage.videoPreview")}
      </button>
      <span aria-hidden className="mx-0.5 hidden h-4 w-px bg-cs2-border-subtle sm:block" />
      {/* 文件与来源操作：所在文件夹、定位 Demo、复制归为一组 */}
      <MontageFolderButton path={path} disabled={disabled} />
      {extraLocateAction}
      <button
        type="button"
        disabled={disabled || copying}
        title={en ? "Copy video file (paste into WeChat/QQ/Explorer)" : "复制视频文件（可直接 Ctrl+V 粘贴发送）"}
        className={VIDEO_BUTTON + (copied ? " !border-cs2-emerald-border !text-cs2-emerald-on-surface" : "")}
        onClick={copyVideo}
      >
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
        {copied ? (en ? "Copied" : "已复制") : (en ? "Copy" : "复制")}
      </button>
      {/* 管理与危险操作：重新录制（次级中性）、删除（语义红） */}
      {extraSecondaryAction}
      {onChanged ? (
        <>
          {showOrganize ? (
            <button type="button" disabled={disabled} className={VIDEO_BUTTON} onClick={() => setOrganizing(true)}>
              <Pencil className="h-3.5 w-3.5" aria-hidden /> {t("montage.videoOrganize")}
            </button>
          ) : null}
          <button type="button" disabled={disabled} className={DELETE_BUTTON} title={t("montage.videoDeleteFromDisk")} onClick={remove}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t("montage.videoDelete")}
          </button>
        </>
      ) : null}
      {copyError ? <p role="alert" className="basis-full text-xs text-cs2-rose-on-surface">{en ? "Copy failed." : "复制失败，请稍后重试。"}</p> : null}
      {deleteError ? <p role="alert" className="basis-full text-xs text-cs2-rose-on-surface">{deleteError}</p> : null}
      {playError && <p role="alert" className="basis-full text-xs text-cs2-amber-on-surface">
        {en ? "System player unavailable. " : "无法打开系统默认播放器。"}
        <button type="button" className="underline" onClick={() => { setPlayError(false); setPreview(true); }}>
          {en ? "Play here" : "改用内置播放"}
        </button>
      </p>}
      {preview ? <VideoPreview name={name} url={url} autoPlay={playOnOpen} onClose={() => setPreview(false)} /> : null}
      {organizing ? <OrganizeVideoDialog item={item} filename={name} onSave={organize} categories={categories} onClose={() => setOrganizing(false)} /> : null}
    </div>
  );
}
