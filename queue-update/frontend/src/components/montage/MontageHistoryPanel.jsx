import { WorkspaceLayer } from "../ui/WorkspaceBounds.jsx";
import RenderBoundary from "../RenderBoundary.jsx";
import { useGlass } from "../../utils/useGlass";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import API from "../../api/api";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Loader2,
  Music,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useT } from "../../i18n/useT.js";
import { humanizeMontageError } from "../../utils/formatMontageApiError.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { labelTag } from "../../utils/tagDescriptions";
import { getClipRoundLabel } from "../../utils/montageUtils";
import { MontageFolderButton, MontageVideoActions, MontageVideoInfo } from "./MontageVideoFile.jsx";
import { applyMontageVideoChange } from "./montageWorkbenchUtils.js";
import RecordedVideoRow from "./RecordedVideoRow.jsx";
import { PlayerChoice } from "../settings/DesktopPreferences.jsx";
import SelectMenu from "../ui/SelectMenu.jsx";
import { RecordAgainPolicyBanner } from "./RecordAgainPolicyBanner.jsx";
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";

const sortKey = "atelier.media.sort.v1";
const sortFields = { recorded: ["time", "match", "kills", "duration", "size", "name"], exports: ["time", "size", "name"] };
function readMediaSort() {
  const result = {};
  for (const [view, keys] of Object.entries(sortFields)) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(sortKey + view)); } catch { /* Use defaults. */ }
    result[view] = {
      sort_by: keys.includes(saved?.sort_by) ? saved.sort_by : "time",
      direction: saved?.direction === "asc" ? "asc" : "desc",
    };
  }
  return result;
}

const HISTORY_VIEWS = [
  { id: "folder", label: "montage.videoFolderTab", route: "/montage/video-folder" },
  { id: "recorded", label: "montage.videoRecordedTab", route: "/recorded-clips" },
  { id: "exports", label: "montage.videoExportsTab", route: "/montage/exports" },
];

/* ─── 工具函数 ─── */
function formatDateTime(iso) {
  if (!iso) return "—";
  const text = String(iso);
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return text.slice(0, 16).replace("T", " ");
    return d.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return text.slice(0, 16).replace("T", " ");
  }
}

function basename(p) {
  if (!p) return "";
  return p.replace(/\\/g, "/").split("/").pop() || p;
}

/* ─── 转场摘要 ─── */
function getTransitionLabels(t) {
  return {
    none: t("montage.transNone"),
    cut: t("montage.transCut"),
    fade: t("montage.transFade"),
    flash: t("montage.transFlash"),
    dip_black: t("montage.transDipBlack"),
    zoom: t("montage.transZoom"),
  };
}
function transitionSummary(transitions, t) {
  if (!transitions || !Object.keys(transitions).length) return null;
  const labels = getTransitionLabels(t);
  const counts = {};
  for (const v of Object.values(transitions)) {
    const type = v?.type || "cut";
    counts[type] = (counts[type] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type, n]) => `${labels[type] ?? type} ×${n}`)
    .join("　");
}

/* ─── 片段类别本地化 ─── */
function getCategoryLabels(t) {
  return {
    highlight: t("montage.catHighlight"),
    fail: t("montage.catFail"),
    meme_death: t("montage.catMemeDeath"),
    compilation: t("montage.catCompilation"),
    timeline: t("montage.catTimeline"),
  };
}
function categoryLabel(c, t) { return getCategoryLabels(t)[c] ?? c ?? "—"; }

/* ─── 主题 ─── */
function getThemeLabels(t) {
  return {
    esports: t("montage.themeEsports"),
    film: t("montage.themeFilm"),
    funny: t("montage.themeFunny"),
    clean: t("montage.themeClean"),
  };
}

/* ─── 单条片段标签 ─── */
function ClipPill({ clip }) {
  const t = useT();
  const locale = useLocaleStore((s) => s.locale);
  if (!clip || typeof clip !== "object") return null;
  const category = clip.category;
  const map = clip.map_name?.replace("de_", "") ?? "?";
  const kills = clip.kill_count ?? null;
  const tags = Array.isArray(clip.context_tags) ? clip.context_tags : [];
  const player = clip.player_name;
  const durNum = Number(clip.duration_sec);
  const dur = Number.isFinite(durNum) && durNum > 0 ? `${durNum.toFixed(1)}s` : null;
  const colorMap = {
    highlight: "bg-cs2-accent/15 text-cs2-accent border-cs2-accent/30",
    fail: "bg-cs2-cyan-surface text-cs2-cyan-on-surface border-cs2-cyan-border",
    meme_death: "bg-cs2-violet-surface text-cs2-violet-on-surface border-cs2-violet-border",
    compilation: "bg-cs2-emerald-surface text-cs2-emerald-on-surface border-cs2-emerald-border",
  };
  const cls = colorMap[category] ?? "bg-cs2-bg-hover text-cs2-text-secondary border-cs2-border";

  return (
    <div className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${cls}`}>
      <span className="font-semibold">{categoryLabel(category, t)}</span>
      <span className="text-cs2-text-muted">·</span>
      <span>{map}</span>
      {kills != null && <><span className="text-cs2-text-muted">·</span><span>{kills}K</span></>}
      {player && <><span className="text-cs2-text-muted">·</span><span className="max-w-[64px] truncate opacity-70">{player}</span></>}
      {dur && <><span className="text-cs2-text-muted">·</span><span className="opacity-60">{dur}</span></>}
      {tags.slice(0, 2).map((tag) => (
        <span key={tag} className="ml-0.5 rounded bg-cs2-bg-input/50 px-1 text-[9px] text-cs2-text-muted">{labelTag(tag, locale)}</span>
      ))}
    </div>
  );
}

/* ─── 单条导出记录 ─── */
function ExportRow({ item, selected, onSelect, onDelete, onChanged, playOnOpen }) {
  const t = useT();
  const ok = item.status === "done";
  const isErr = item.status === "error";
  const running = item.status === "running" || item.status === "pending";
  const body = item.body && typeof item.body === "object" ? item.body : {};
  const clips = Array.isArray(item.clips_preview) ? item.clips_preview : [];
  const displayName = item.video_info?.filename || basename(item.output_path) || item.name || t("montage.historyUnnamed");
  const themeLabel = body.theme_id && body.theme_id !== "custom" ? (getThemeLabels(t)[body.theme_id] ?? body.theme_id) : null;
  const hasBgm = Boolean(body.bgm_path);
  const hasIntro = Boolean(body.intro_path);
  const hasOutro = Boolean(body.outro_path);
  const tSummary = transitionSummary(body.transitions, t);

  return (
    <div
      className={`rounded-xl border transition-colors ${
        selected
          ? "border-cs2-accent/40 bg-cs2-accent/5"
          : ok
            ? "border-cs2-border bg-cs2-bg-hover hover:border-cs2-border hover:bg-cs2-bg-hover"
            : isErr
              ? "border-cs2-rose-border bg-cs2-red-surface"
              : "border-cs2-border bg-cs2-bg-hover"
      }`}
    >
      {/* 头部 */}
      <div className="flex items-start gap-3 px-4 pt-3 pb-2">
        {/* 复选框 */}
        <input
          type="checkbox"
          checked={selected}
          onChange={onSelect}
          onClick={(e) => e.stopPropagation()}
          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-cs2-orange"
        />

        {/* 状态图标 */}
        <div className="mt-0.5 shrink-0">
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin text-cs2-text-muted" />
          ) : ok ? (
            <CheckCircle2 className="h-4 w-4 text-cs2-emerald-on-surface" />
          ) : (
            <AlertCircle className="h-4 w-4 text-cs2-rose-on-surface" />
          )}
        </div>

        {/* 名称 + 元信息 */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-cs2-text-primary" title={item.output_path}>
            {displayName}
            {item.video_category && <span className="ml-2 rounded bg-cs2-accent-soft px-2 py-0.5 text-xs text-cs2-accent">{item.video_category}</span>}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-cs2-text-muted">
            <span className="flex items-center gap-1">
              <Clock className="h-2.5 w-2.5" />
              {formatDateTime(item.created_at)}
            </span>
            {clips.length > 0 && <span>{t("montage.historySegmentCount", { n: clips.length })}</span>}
            {themeLabel && (
              <span className="rounded bg-cs2-bg-input/50 px-1.5 py-0.5 text-cs2-text-secondary">{themeLabel}</span>
            )}
            {hasBgm && (
              <span className="flex items-center gap-0.5">
                <Music className="h-2.5 w-2.5" />BGM
              </span>
            )}
            {(hasIntro || hasOutro) && (
              <span>{[hasIntro && t("montage.hasIntroLabel"), hasOutro && t("montage.hasOutroLabel")].filter(Boolean).join("+")}</span>
            )}
            {isErr && item.error_msg && (
              <span className="text-cs2-rose-on-surface/80">{humanizeMontageError(item.error_msg, t)}</span>
            )}
          </div>
          {ok && item.output_path ? <MontageVideoInfo item={item} showName={Boolean(item.name)} showDate={false} /> : null}
          {tSummary && (
            <p className="mt-0.5 text-[11px] text-cs2-text-muted">{t("montage.historyTransitionPrefix")}{tSummary}</p>
          )}
        </div>

        {/* 操作按钮 */}
        <div className="flex shrink-0 items-center gap-1">
          {ok && item.output_path ? (
            <MontageVideoActions item={item} kind="exports" onChanged={onChanged} playOnOpen={playOnOpen} />
          ) : (
            <button
              type="button"
              title={t("montage.historyDeleteTitle")}
              onClick={() => onDelete([item.id])}
              className="rounded p-1.5 text-cs2-text-muted hover:bg-cs2-rose-surface hover:text-cs2-rose-on-surface"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 片段时间线 */}
      {clips.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-cs2-border px-4 py-2">
          {clips.map((clip, i) => (
            <ClipPill key={clip.id ?? i} clip={clip} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── 删除确认 Dialog ─── */
function DeleteConfirmDialog({ count, onConfirm, onCancel }) {
  const t = useT();
  return (
    <WorkspaceLayer className="z-[200] flex items-center justify-center bg-black/60 px-4">
      <div className="w-full max-w-sm rounded-xl border border-cs2-border bg-cs2-bg-card p-5 shadow-2xl">
        <h3 className="mb-2 text-[14px] font-bold text-cs2-text-primary">{t("montage.historyDeleteConfirmTitle")}</h3>
        <p className="mb-1 text-[12px] text-cs2-text-secondary">
          {t("montage.historyDeleteConfirmBody", { n: count })}
        </p>
        <p className="mb-4 text-[12px] leading-relaxed text-cs2-text-muted">
          {t("montage.historyDeleteConfirmDiskWarn")}<span className="text-cs2-rose-on-surface">{t("montage.historyDeleteConfirmIrreversible")}</span>。
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => onConfirm(false)}
            className="flex-1 rounded-lg border border-cs2-border py-2 text-[12px] font-semibold text-cs2-text-secondary hover:bg-cs2-bg-input/50"
          >
            {t("montage.historyDeleteRecordOnly")}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(true)}
            className="flex-1 rounded-lg bg-red-600 py-2 text-[12px] font-semibold text-white hover:bg-red-500"
          >
            {t("montage.historyDeleteWithFile")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-cs2-border px-4 py-2 text-[12px] text-cs2-text-muted hover:text-cs2-text-secondary"
          >
            {t("montage.historyDeleteCancel")}
          </button>
        </div>
      </div>
    </WorkspaceLayer>
  );
}

/* ─── 主 Dialog ─── */
export default function MontageHistoryPanel({ open, onClose, onVideosChanged, layout = "overlay" }) {
  const t = useT();
  const isPage = layout === "page";
  const title = t(isPage ? "nav.generatedMedia" : "montage.historyTitle");
  const [view, setView] = useState(HISTORY_VIEWS[isPage ? 1 : 0]);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [sorts, setSorts] = useState(readMediaSort);
  const sort = isPage ? sorts[view.id] : null;
  const ascending = sort?.direction === "asc";
  const labels = en
    ? { time: view.id === "exports" ? "Export time" : "Recording time", match: "Match time", kills: "Kills", duration: "Duration", size: "File size", name: "File name" }
    : { time: view.id === "exports" ? "导出时间" : "录制时间", match: "比赛时间", kills: "击杀数", duration: "视频时长", size: "文件大小", name: "文件名" };
  function changeSort(patch) {
    const next = { ...sort, ...patch };
    setSorts({ ...sorts, [view.id]: next });
    try { localStorage.setItem(sortKey + view.id, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  const [items, setItems] = useState([]);
  const [folder, setFolder] = useState("");
  const glass = useGlass(open);
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState([]);
  const viewRef = useRef(view);
  const categoryRef = useRef(category);
  viewRef.current = view;
  categoryRef.current = category;
  const [loadError, setLoadError] = useState(false);
  const requestRef = useRef(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [pendingDelete, setPendingDelete] = useState(null); // null | int[]
  const [deleteError, setDeleteError] = useState("");
  const PAGE_SIZE = 15;

  const load = useCallback(async (pageIdx = 0) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setLoadError(false);
    try {
      const { data } = await API.get(view.route, {
        params: {
          limit: PAGE_SIZE, offset: pageIdx * PAGE_SIZE,
          ...sort,
          ...(view.id === "recorded" && { existing_only: true }),
          ...(view.id === "exports" && { hide_missing: true, ...(isPage && { status: "done" }) }),
          ...(view.id === "folder" && category && { category }),
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!Array.isArray(data?.items)) throw new Error("Invalid media list");
      const rows = data.items.filter(row => row && ["string", "number"].includes(typeof row.id));
      setItems(rows);
      setTotal(data.total ?? data.items?.length ?? 0);
      if (view.id !== "folder") setCategories([...new Set(rows.map(i=>i.video_category).filter(value => typeof value === "string" && value))]);
      if (view.id === "folder") {
        setFolder(data.folder ?? "");
        setCategories(Array.isArray(data.categories) ? data.categories.filter(v => typeof v === "string") : []);
      }
      setPage(pageIdx);
      setSelectedIds(previous => {
        if (!previous.size) return previous;
        const remaining = new Set(rows.filter(row => previous.has(row.id)).map(row => row.id));
        return remaining.size === previous.size ? previous : remaining;
      });
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [view, category, isPage, sort]);

  useEffect(() => {
    if (open) void load(0);
    return () => requestRef.current?.abort();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const refresh = () => void load(page);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [open, load, page]);

  const selectView = (next) => {
    if (next === view) return;
    requestRef.current?.abort();
    setItems([]);
    setTotal(0);
    setPage(0);
    setSelectedIds(new Set());
    setDeleteError("");
    setLoadError(false);
    setLoading(true);
    setView(next);
  };

  // 删除入口（单条 or 批量均走这里）
  const requestDelete = useCallback((ids) => setPendingDelete(ids), []);

  const confirmDelete = useCallback(async (deleteFiles) => {
    if (!pendingDelete?.length) return;
    setPendingDelete(null);
    setDeleteError("");
    try {
      if (pendingDelete.length === 1) {
        await API.delete(`/montage/exports/${pendingDelete[0]}`, {
          params: { delete_file: deleteFiles },
        });
        setItems((prev) => prev.filter((it) => !pendingDelete.includes(it.id)));
        setTotal((tot) => Math.max(0, tot - 1));
      } else {
        const { data } = await API.post("/montage/exports/batch-delete", {
          ids: pendingDelete,
          delete_files: deleteFiles,
        });
        setItems((prev) => prev.filter((it) => !pendingDelete.includes(it.id)));
        setTotal((tot) => Math.max(0, tot - (data.deleted_count ?? 0)));
        setDeleteError(Object.values(data.file_results ?? {}).filter((status) => typeof status === "string" && status.startsWith("error:")).join("\n"));
      }
      setSelectedIds(new Set());
    } catch (error) {
      setDeleteError(error.response?.data?.detail || error.message);
    }
  }, [pendingDelete]);

  const onVideoChanged = (change) => {
    onVideosChanged?.(change);
    if (viewRef.current !== view || categoryRef.current !== category) return;
    const inFolder = view.id === "folder";
    setItems((existing) => existing
      .map((item) => applyMontageVideoChange(item, change, inFolder))
      .filter((item) => item && (!inFolder || !category || item.video_category === category)));
    if (change.deleted) setTotal((count) => Math.max(0, count - 1));
    void load(change.deleted && items.length === 1 && page > 0 ? page - 1 : page);
  };

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      prev.size === items.length ? new Set() : new Set(items.map((it) => it.id))
    );
  }, [items]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allSelected = items.length > 0 && selectedIds.size === items.length;
  const someSelected = selectedIds.size > 0;
  const isExports = view.id === "exports";
  const isFolder = view.id === "folder";
  const emptyLabel = isFolder
    ? (folder ? "montage.videoFolderEmpty" : "montage.videoNoFolder")
    : (isExports ? "montage.historyEmpty" : "montage.videoRecordedEmpty");

  if (!open) return null;

  const Heading = isPage ? "h1" : "h2";
  const visibleViews = isPage ? [...HISTORY_VIEWS.slice(1),HISTORY_VIEWS[0]] : HISTORY_VIEWS;
  const content = (
        <section
          className={isPage
            ? "flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-xl border border-cs2-border-subtle bg-cs2-bg-card"
            : "flex h-full max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-cs2-border bg-cs2-bg-card shadow-2xl"}
          role={isPage ? undefined : "dialog"}
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
        >
          {/* 头部 */}
          <header className="flex shrink-0 items-center gap-3 border-b border-cs2-border px-6 py-4">
            <Film className="h-5 w-5 shrink-0 text-cs2-accent" />
            <div className="flex-1">
              <Heading className={isPage ? "text-xl font-bold text-cs2-text-primary" : "text-[15px] font-bold text-cs2-text-primary"}>{title}</Heading>
              <p className="text-[12px] text-cs2-text-muted">{t("montage.poolControlsCount", { n: total })}</p>
            </div>

            <button
              type="button"
              aria-busy={loading}
              disabled={loading}
              onClick={() => load(page)}
              title={t("montage.historyRefreshTitle")}
              className="rounded-lg p-2 text-cs2-text-muted hover:bg-cs2-bg-input/50 hover:text-cs2-text-secondary"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            {!isPage ? (
              <button
                type="button"
                onClick={onClose}
                aria-label={t("nav.close")}
                className="rounded-lg p-2 text-cs2-text-muted hover:bg-cs2-bg-input/50 hover:text-cs2-text-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </header>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-cs2-border px-6 py-2.5">
            <div ref={glass} role="group" aria-label={title} className="ra-glass flex flex-wrap gap-1 rounded-lg border border-cs2-border-subtle bg-cs2-bg-input p-0.5">
              {visibleViews.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={view === tab}
                  onClick={() => selectView(tab)}
                  className={view === tab
                    ? "rounded-md bg-cs2-accent-soft px-2.5 py-1.5 text-xs font-semibold text-cs2-accent"
                    : "rounded-md px-2.5 py-1.5 text-xs font-semibold text-cs2-text-secondary hover:bg-cs2-bg-hover"}
                >
                  {t(isPage && tab.id === "exports" ? "montage.generatedExports" : tab.label)}
                </button>
              ))}
            </div>
            {sort && <div className="flex flex-wrap items-center gap-3 text-xs text-cs2-text-secondary">
              <PlayerChoice compact />
              <div className="flex items-center gap-2 sm:border-l sm:border-cs2-border sm:pl-3">
              <label className="flex items-center gap-2 text-cs2-text-muted">{en ? "Sort by" : "排序"}
                <SelectMenu
                  className="w-28"
                  ariaLabel={en ? "Sort by" : "排序"}
                  value={sort.sort_by}
                  onChange={e => changeSort({ sort_by: e.target.value })}
                >
                  {sortFields[view.id].map(key => <option key={key} value={key}>{labels[key]}</option>)}
                </SelectMenu>
              </label>
              <button type="button" onClick={() => changeSort({ direction: ascending ? "desc" : "asc" })}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-cs2-border bg-cs2-bg-input px-2.5 transition-colors hover:border-cs2-accent hover:text-cs2-accent active:scale-[0.98]">
                {ascending ? <ArrowUpNarrowWide size={14}/> : <ArrowDownWideNarrow size={14}/>}
                {ascending ? (en ? "Ascending" : "升序") : (en ? "Descending" : "降序")}
              </button>
              </div>
            </div>}
            {isFolder && folder ? (
              <div className="flex flex-wrap items-center gap-2">
                {categories.length || category ? (
                  <SelectMenu
                    className="w-32"
                    ariaLabel={t("montage.videoCategory")}
                    value={category}
                    onChange={(event) => {
                      setItems([]);
                      setCategory(event.target.value);
                    }}
                  >
                    <option value="">{t("montage.videoCategoryAll")}</option>
                    {[...new Set([...categories, category].filter(Boolean))].map((value) => <option key={value} value={value}>{value}</option>)}
                  </SelectMenu>
                ) : null}
                <MontageFolderButton key={folder} path={folder} folder />
              </div>
            ) : null}
          </div>
          {isFolder && folder ? <p className="truncate px-6 pt-2 text-[11px] text-cs2-text-secondary" title={folder}>{folder}</p> : null}

          {isExports && items.length > 0 ? <div className="flex shrink-0 items-center gap-3 border-b border-cs2-border px-6 py-2">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
              onChange={toggleSelectAll}
              className="h-3.5 w-3.5 accent-cs2-orange"
            />
            <span className="text-[12px] text-cs2-text-muted">
              {someSelected ? t("montage.historySelectedCount", { n: selectedIds.size }) : t("montage.historySelectAll")}
            </span>
            {someSelected && (
              <button
                type="button"
                onClick={() => requestDelete([...selectedIds])}
                className="ml-auto flex items-center gap-1.5 rounded-lg border border-cs2-rose-border bg-cs2-red-surface px-3 py-1.5 text-[12px] font-semibold text-cs2-red-on-surface hover:bg-red-900/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("montage.historyDeleteSelected", { n: selectedIds.size })}
              </button>
            )}
          </div> : null}

          {loadError ? <p role="alert" className="px-6 pt-3 text-xs text-cs2-rose-on-surface">{t("montage.videoLoadError")}</p> : null}

          {/* 列表 */}
          {deleteError && <p role="alert" className="whitespace-pre-line px-6 py-2 text-sm text-cs2-rose-on-surface">{deleteError}</p>}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {isPage && view.id === "recorded" ? (
              <RecordAgainPolicyBanner className="mb-3" />
            ) : null}
            {loading && items.length === 0 ? (
              <div className="delayed-feedback flex h-40 items-center justify-center text-cs2-text-muted">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : items.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center gap-3 text-cs2-text-muted">
                <Film className="h-8 w-8 opacity-30" />
                {!loadError ? <span className="text-[12px]">{t(emptyLabel)}</span> : null}
                {isPage && !loadError ? (
                  <Link
                    to={isExports ? "/montage" : "/queue"}
                    className="rounded-md border border-cs2-border-subtle px-3 py-1.5 text-xs font-semibold text-cs2-text-secondary hover:border-cs2-border-focus hover:text-cs2-text-primary"
                  >
                    {t(isExports ? "nav.montage" : "nav.recordQueue")}
                  </Link>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {items.map((item) => isExports ? (
                  <ExportRow
                    key={item.id}
                    item={item}
                    selected={selectedIds.has(item.id)}
                    onSelect={() => toggleSelect(item.id)}
                    onDelete={requestDelete}
                    onChanged={onVideoChanged}
                    playOnOpen={isPage}
                  />
                ) : isPage && !isFolder ? (
                  <RenderBoundary key={item.id} fallback={retry => (
                    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-cs2-amber-border p-4 text-xs text-cs2-amber-on-surface">
                      <span>{en ? "Could not display recording" : "无法显示这条素材"} #{item.id}</span>
                      <button type="button" className="font-semibold hover:underline" onClick={async () => { await load(page); retry(); }}>
                        {en ? "Retry" : "重新加载"}
                      </button>
                    </div>
                  )}>
                    <RecordedVideoRow item={item} categories={categories} onChanged={onVideoChanged} onDateChanged={() => load(page)} />
                  </RenderBoundary>
                ) : (
                  <article key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-cs2-border-subtle bg-cs2-bg-hover px-4 py-3">
                    <Film className="h-4 w-4 shrink-0 text-cs2-accent" aria-hidden />
                    <div className="min-w-[12rem] flex-1">
                      <MontageVideoInfo item={item} />
                      {!isFolder && item.player_name ? (
                        <p className="mt-0.5 truncate text-[11px] text-cs2-text-secondary">
                          {[item.player_name, item.map_name, getClipRoundLabel(item)].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                      {item.kill_fragment?.victims?.length ? (
                        <p className="mt-0.5 truncate text-[11px] text-cs2-text-secondary">
                          {t("montage.combatKills", { names: item.kill_fragment.victims.join("、") })}
                        </p>
                      ) : null}
                    </div>
                    <MontageVideoActions item={item} kind={view.id} categories={categories} onChanged={onVideoChanged} playOnOpen={isPage} />
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* 翻页 */}
          {totalPages > 1 && (
            <div className="flex shrink-0 items-center justify-center gap-4 border-t border-cs2-border px-6 py-3">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => load(page - 1)}
                className="rounded-lg p-1.5 text-cs2-text-muted hover:text-cs2-text-secondary disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-[12px] text-cs2-text-muted">
                {t("montage.historyPage", { page: page + 1, total: totalPages })}
              </span>
              <button
                type="button"
                disabled={page >= totalPages - 1}
                onClick={() => load(page + 1)}
                className="rounded-lg p-1.5 text-cs2-text-muted hover:text-cs2-text-secondary disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </section>
  );

  return (
    <>
      {isPage ? (
        <div className="flex min-h-0 flex-1 p-4 sm:p-6">{content}</div>
      ) : (
        <>
          <WorkspaceLayer className="z-[100] bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <WorkspaceLayer className="z-[110] flex items-center justify-center p-4 sm:p-6">{content}</WorkspaceLayer>
        </>
      )}

      {/* 删除确认 */}
      {pendingDelete && (
        <DeleteConfirmDialog
          count={pendingDelete.length}
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </>
  );
}
