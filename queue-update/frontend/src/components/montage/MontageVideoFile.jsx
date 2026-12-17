import { useEffect, useId, useRef, useState } from "react";
import { Maximize2, Minimize2, Film, FolderOpen, Pencil, Play, Trash2, X } from "lucide-react";
import API, { API_BASE_URL, getRecordedClipStreamUrl } from "../../api/api";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { formatFileSize } from "../../utils/demoLibraryDisplay";
import { clipBasename } from "./montageWorkbenchUtils.js";
import { usePlayerPreference } from "../settings/DesktopPreferences.jsx";

import { useRecordingPreferences } from "../../stores/recordingPreferences";

const VIDEO_BUTTON = "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-cs2-border-subtle px-2.5 py-1 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-border-focus hover:bg-cs2-bg-hover hover:text-cs2-text-primary focus-visible:outline-2 focus-visible:outline-cs2-accent disabled:cursor-default disabled:opacity-50";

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

export function VideoPreview({ name, url, onClose, autoPlay = false }) {
  const t = useT();
  const closeFirst = useRecordingPreferences(s => s.closeVideoFirst);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [expanded, setExpanded] = useState(false);
  const control = "group/ctrl absolute top-4 z-10 grid size-11 place-items-center rounded-full border border-white/25 bg-neutral-950/45 text-white/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_6px_18px_rgba(0,0,0,0.34)] backdrop-blur-xl backdrop-saturate-150 transition-[transform,background-color,border-color,box-shadow,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.08] hover:border-white/40 hover:bg-neutral-900/65 hover:text-white hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_10px_26px_rgba(0,0,0,0.45)] active:scale-90 active:bg-neutral-900/75 focus-visible:outline-2 focus-visible:outline-white";
  const headingId = useId();
  const dialog = useRef(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onClick={(event) => event.stopPropagation()}
      data-atelier-player="" data-close-first={String(closeFirst)}
      className={"m-auto overflow-hidden bg-black p-0 text-white shadow-xl backdrop:bg-black/75 " +
        (expanded ? "h-dvh max-h-none w-screen max-w-none border-0" : "w-[min(960px,94vw)] rounded-xl border border-white/15")}
    >
      <h2 id={headingId} className="sr-only">{name}</h2>
      <button type="button" aria-label={t("montage.videoClosePreview")} title={t("montage.videoClosePreview") + " (Esc)"}
        onClick={() => dialog.current?.close()} className={control + " right-4"}>
        <X size={22} strokeWidth={2} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/ctrl:rotate-90 group-hover/ctrl:scale-105" />
      </button>
      <button type="button" aria-label={expanded ? (en ? "Restore" : "还原画面") : (en ? "Expand" : "展开画面")}
        onClick={() => setExpanded(v => !v)} className={control + " left-4"}>
        {expanded
          ? <Minimize2 size={18} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/ctrl:scale-95" />
          : <Maximize2 size={18} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/ctrl:scale-110" />}
      </button>
      {error ? (
        <p role="alert" className="p-16 text-center text-sm text-white/80">{t("montage.videoPlaybackError")}</p>
      ) : (
        <video src={url} aria-label={name} autoPlay={autoPlay} controls playsInline preload="metadata" onError={() => setError(true)} controlsList="nofullscreen" onDoubleClick={event => { event.preventDefault(); setExpanded(v => !v); }}
          className={expanded ? "h-full w-full object-contain" : "max-h-[80vh] min-h-40 w-full object-contain"} />
      )}
    </dialog>
  );
}

function OrganizeVideoDialog({ item, filename, categories, onSave, onClose }) {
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

export function MontageVideoActions({ item, kind = "recorded", categories = [], onChanged, playOnOpen = false }) {
  const player = usePlayerPreference(s => s.player);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [opening, setOpening] = useState(false);
  const [playError, setPlayError] = useState(false);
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
      <button type="button" disabled={disabled || opening} className={VIDEO_BUTTON} onClick={async () => {
        setPlayError(false);
        if (!playOnOpen || player !== "system") return setPreview(true);
        setOpening(true);
        try { await API.post(actionPath + "/play"); }
        catch { setPlayError(true); }
        finally { setOpening(false); }
      }}>
        <Play className="h-3.5 w-3.5" aria-hidden /> {t(playOnOpen ? "montage.videoPlay" : "montage.videoPreview")}
      </button>
      <MontageFolderButton path={path} disabled={disabled} />
      {onChanged ? (
        <>
          <button type="button" disabled={disabled} className={VIDEO_BUTTON} onClick={() => setOrganizing(true)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden /> {t("montage.videoOrganize")}
          </button>
          <button type="button" disabled={disabled} className={VIDEO_BUTTON + " hover:text-cs2-rose-on-surface"} title={t("montage.videoDeleteFromDisk")} onClick={remove}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t("montage.videoDelete")}
          </button>
        </>
      ) : null}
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
