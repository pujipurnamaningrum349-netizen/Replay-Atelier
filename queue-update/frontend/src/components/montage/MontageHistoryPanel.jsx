import { WorkspaceLayer } from "../ui/WorkspaceBounds.jsx";
import RenderBoundary from "../RenderBoundary.jsx";
import { useGlass } from "../../utils/useGlass";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import API from "../../api/api";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Film,
  Loader2,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useMediaCollections } from "../../stores/mediaCollections.js";
import CollectionPickerModal from "./CollectionPickerModal.jsx";
import {
  QUICK_TAG_FILTERS,
  collectRecordedMaps,
  collectTopTags,
  filterRecordedItems,
} from "./recordedMediaFilters.js";
import { useT } from "../../i18n/useT.js";
import { humanizeMontageError } from "../../utils/formatMontageApiError.js";
import { useLocaleStore } from "../../i18n/localeStore";
import { labelTag } from "../../utils/tagDescriptions";
import { getClipRoundLabel } from "../../utils/montageUtils";
import { MontageFolderButton, MontageVideoActions, MontageVideoInfo } from "./MontageVideoFile.jsx";
import { applyMontageVideoChange } from "./montageWorkbenchUtils.js";
import { RetakeButton } from "../recordingQueue/RetakeDialog";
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

const TAGS_COLLAPSED_KEY = "atelier.media.tagsCollapsed.v1";
function readTagsCollapsed() {
  try {
    const raw = localStorage.getItem(TAGS_COLLAPSED_KEY);
    // 默认收起标签行，让「录制素材」与「收藏」切换时顶栏高度完全一致、不跳动。
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

const historyCache = new Map();

const HISTORY_VIEWS = [
  { id: "folder", label: "montage.videoFolderTab", route: "/montage/video-folder" },
  { id: "recorded", label: "montage.videoRecordedTab", route: "/recorded-clips" },
  { id: "exports", label: "montage.videoExportsTab", route: "/montage/exports" },
  { id: "collections", label: "collections", route: "/recorded-clips" },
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
function DeleteConfirmDialog({ count, onConfirm, onCancel, fileOnly = false }) {
  const t = useT();
  const en = useLocaleStore((s) => s.effectiveLocale) === "en";
  return (
    <WorkspaceLayer className="z-[200] flex items-center justify-center bg-black/60 px-4">
      <div className="w-full max-w-sm rounded-xl border border-cs2-border bg-cs2-bg-card p-5 shadow-2xl">
        <h3 className="mb-2 text-[14px] font-bold text-cs2-text-primary">{t("montage.historyDeleteConfirmTitle")}</h3>
        <p className="mb-1 text-[12px] text-cs2-text-secondary">
          {t("montage.historyDeleteConfirmBody", { n: count })}
        </p>
        <p className="mb-4 text-[12px] leading-relaxed text-cs2-text-muted">
          {fileOnly
            ? (en ? "Selected video files will be permanently removed from disk." : "选中的录制素材文件将从磁盘永久删除，此操作不可撤销。")
            : <>{t("montage.historyDeleteConfirmDiskWarn")}<span className="text-cs2-rose-on-surface">{t("montage.historyDeleteConfirmIrreversible")}</span>。</>}
        </p>
        <div className="flex gap-3">
          {!fileOnly && (
            <button
              type="button"
              onClick={() => onConfirm(false)}
              className="flex-1 rounded-lg border border-cs2-border py-2 text-[12px] font-semibold text-cs2-text-secondary hover:bg-cs2-bg-input/50"
            >
              {t("montage.historyDeleteRecordOnly")}
            </button>
          )}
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
export default function MontageHistoryPanel({ open, onClose, onVideosChanged, collectionsOnly = false, locateId = null, layout = "overlay" }) {
  const t = useT();
  const isPage = layout === "page";
  const title = t(collectionsOnly ? "nav.collections" : isPage ? "nav.generatedMedia" : "montage.historyTitle");
  const [view, setView] = useState(HISTORY_VIEWS[collectionsOnly ? 3 : isPage ? 1 : 0]);
  const en = useLocaleStore(s => s.effectiveLocale) === "en";
  const [sorts, setSorts] = useState(readMediaSort);
  const sort = isPage && view.id !== "collections" ? sorts[view.id] : (isPage ? sorts.recorded : null);
  const ascending = sort?.direction === "asc";
  const labels = en
    ? { time: view.id === "exports" ? "Export time" : "Recording time", match: "Match time", kills: "Kills", duration: "Duration", size: "File size", name: "File name" }
    : { time: view.id === "exports" ? "导出时间" : "录制时间", match: "比赛时间", kills: "击杀数", duration: "视频时长", size: "文件大小", name: "文件名" };
  function changeSort(patch) {
    const sortBucket = view.id === "collections" ? "recorded" : view.id;
    const next = { ...sort, ...patch };
    setSorts({ ...sorts, [sortBucket]: next });
    try { localStorage.setItem(sortKey + sortBucket, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  const initialSourceId = HISTORY_VIEWS[isPage ? 1 : 0].id;
  const initialCached = locateId ? null : historyCache.get(initialSourceId);
  const pendingLocation = useRef(locateId);
  const [missingTarget, setMissingTarget] = useState(false);
  const [items, setItems] = useState(() => initialCached?.items || []);
  const [folder, setFolder] = useState(() => initialCached?.folder || "");
  const glass = useGlass(open);
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState(() => initialCached?.categories || []);
  const viewRef = useRef(view);
  const categoryRef = useRef(category);
  viewRef.current = view;
  categoryRef.current = category;
  const [loadError, setLoadError] = useState(false);
  const requestRef = useRef(null);
  const [total, setTotal] = useState(() => initialCached?.total ?? 0);
  const [loading, setLoading] = useState(() => !initialCached);
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [pendingDelete, setPendingDelete] = useState(null); // null | int[]
  const [deleteError, setDeleteError] = useState("");
  const [mediaQuery, setMediaQuery] = useState("");
  const deferredMediaQuery = useDeferredValue(mediaQuery);
  const [mapFilter, setMapFilter] = useState("");
  const [quickTag, setQuickTag] = useState("all");
  const [rawTag, setRawTag] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchNotice, setBatchNotice] = useState("");
  const [tagsCollapsed, setTagsCollapsed] = useState(readTagsCollapsed);
  const [batchCollectIds, setBatchCollectIds] = useState(null);
  const [activeCollectionId, setActiveCollectionId] = useState("all");
  const [newCollectionOpen, setNewCollectionOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [renamingCol, setRenamingCol] = useState(null);
  const [colManageMode, setColManageMode] = useState(false);
  const collections = useMediaCollections((s) => s.collections);
  const createCollection = useMediaCollections((s) => s.createCollection);
  const renameCollection = useMediaCollections((s) => s.renameCollection);
  const deleteCollection = useMediaCollections((s) => s.deleteCollection);
  const syncFromVideoCategories = useMediaCollections((s) => s.syncFromVideoCategories);
  const removeClipFromCollection = useMediaCollections((s) => s.removeClipFromCollection);
  const hydrateCollections = useMediaCollections((s) => s.hydrateFromBackend);
  useEffect(() => {
    if (open) void hydrateCollections();
  }, [open, hydrateCollections]);
  const PAGE_SIZE = 15;
  const isCollections = isPage && view.id === "collections";
  const useClientRecordedFilter = isPage && (view.id === "recorded" || view.id === "collections");
  const dataSourceId = view.id === "collections" ? "recorded" : view.id;
  const dataSourceRoute = view.route;
  const toggleTagsCollapsed = () => {
    setTagsCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(TAGS_COLLAPSED_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  const load = useCallback(async (pageIdx = 0) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setLoadError(false);
    try {
      const fetchLimit = useClientRecordedFilter ? 500 : PAGE_SIZE;
      const fetchOffset = useClientRecordedFilter ? 0 : pageIdx * PAGE_SIZE;
      const { data } = await API.get(dataSourceRoute, {
        params: {
          limit: fetchLimit, offset: fetchOffset,
          ...sort,
          ...(dataSourceId === "recorded" && { existing_only: true }),
          ...(locateId && view.id === "recorded" && { locate_id: locateId }),
          ...(dataSourceId === "exports" && { hide_missing: true, ...(isPage && { status: "done" }) }),
          ...(dataSourceId === "folder" && category && { category }),
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!Array.isArray(data?.items)) throw new Error("Invalid media list");
      const rows = data.items.filter(row => row && ["string", "number"].includes(typeof row.id));
      const extra = locateId && view.id === "recorded" && data.located?.id === locateId;
      const displayedRows = extra ? [...rows, data.located] : rows;
      setItems(displayedRows);
      const nextTotal = data.total ?? data.items?.length ?? 0;
      setTotal(nextTotal);
      let nextCategories = null;
      let nextFolder = null;
      if (dataSourceId !== "folder") {
        nextCategories = [...new Set(rows.map(i=>i.video_category).filter(value => typeof value === "string" && value))];
        setCategories(nextCategories);
        syncFromVideoCategories(rows);
      }
      if (dataSourceId === "folder") {
        nextFolder = data.folder ?? "";
        nextCategories = Array.isArray(data.categories) ? data.categories.filter(v => typeof v === "string") : [];
        setFolder(nextFolder);
        setCategories(nextCategories);
      }
      if (pageIdx === 0 && !category) {
        const prev = historyCache.get(dataSourceId);
        historyCache.set(dataSourceId, {
          items: rows,
          total: nextTotal,
          categories: nextCategories ?? prev?.categories ?? [],
          folder: nextFolder ?? prev?.folder ?? "",
        });
      }
      if (pendingLocation.current && view.id === "recorded") {
        const index = displayedRows.findIndex(row => Number(row.id) === pendingLocation.current);
        pendingLocation.current = null;
        setMissingTarget(index < 0);
        setPage(index < 0 ? 0 : Math.floor(index / PAGE_SIZE));
      } else {
        setPage(pageIdx);
        if (locateId && view.id === "recorded") {
          setMissingTarget(!(extra || rows.some(row => Number(row.id) === locateId)));
        }
      }
      setSelectedIds(previous => {
        if (!previous.size) return previous;
        const remaining = new Set(displayedRows.filter(row => previous.has(row.id)).map(row => row.id));
        return remaining.size === previous.size ? previous : remaining;
      });
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [dataSourceId, dataSourceRoute, category, isPage, sort, useClientRecordedFilter, syncFromVideoCategories, locateId, view.id]);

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
    const sameRecordedSource =
      (view.id === "recorded" || view.id === "collections") &&
      (next.id === "recorded" || next.id === "collections");
    setPage(0);
    setSelectedIds(new Set());
    setColManageMode(false);
    setDeleteError("");
    if (!sameRecordedSource) {
      requestRef.current?.abort();
      const nextSourceId = next.id === "collections" ? "recorded" : next.id;
      const cached = historyCache.get(nextSourceId);
      setItems(cached?.items || []);
      setTotal(cached?.total ?? 0);
      if (cached?.categories) setCategories(cached.categories);
      if (nextSourceId === "folder" && cached?.folder != null) setFolder(cached.folder);
      setLoadError(false);
      setLoading(!cached);
    }
    setView(next);
  };

  // 删除入口（单条 or 批量均走这里）
  const requestDelete = useCallback((ids) => setPendingDelete(ids), []);

  const availableMaps = useMemo(() => (useClientRecordedFilter ? collectRecordedMaps(items) : []), [useClientRecordedFilter, items]);
  const topTags = useMemo(() => (useClientRecordedFilter ? collectTopTags(items, 8) : []), [useClientRecordedFilter, items]);
  const validIdsSet = useMemo(() => new Set(items.map((it) => String(it.id))), [items]);
  const allCollectedIdSet = useMemo(() => {
    const out = new Set();
    for (const col of collections) {
      for (const id of col.clipIds) {
        if (validIdsSet.has(id)) out.add(id);
      }
    }
    return out;
  }, [collections, validIdsSet]);
  const collectionScopedItems = useMemo(() => {
    if (!isCollections) return items;
    if (activeCollectionId === "all") return items.filter((it) => allCollectedIdSet.has(String(it.id)));
    const target = collections.find((c) => c.id === activeCollectionId);
    if (!target) return [];
    const allow = new Set(target.clipIds);
    return items.filter((it) => allow.has(String(it.id)));
  }, [isCollections, activeCollectionId, collections, allCollectedIdSet, items]);
  const filteredRecorded = useMemo(
    () =>
      useClientRecordedFilter
        ? filterRecordedItems(collectionScopedItems, { query: deferredMediaQuery, map: mapFilter, category: "", quickTag, rawTag })
        : items,
    [useClientRecordedFilter, collectionScopedItems, items, deferredMediaQuery, mapFilter, quickTag, rawTag],
  );
  const filterApplied = useClientRecordedFilter && Boolean(mediaQuery.trim() || mapFilter || quickTag !== "all" || rawTag);
  const displayedTotal = isCollections
    ? filteredRecorded.length
    : (useClientRecordedFilter ? filteredRecorded.length : total);
  const totalPages = Math.max(1, Math.ceil(displayedTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleItems = useClientRecordedFilter
    ? filteredRecorded.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
    : items;

  useEffect(() => {
    if (useClientRecordedFilter) setPage(0);
  }, [useClientRecordedFilter, deferredMediaQuery, mapFilter, quickTag, rawTag]);

  const confirmDelete = useCallback(async (deleteFiles) => {
    if (!pendingDelete?.length) return;
    const idsToDelete = [...pendingDelete];
    setPendingDelete(null);
    setDeleteError("");
    if (useClientRecordedFilter) {
      setBatchBusy(true);
      let ok = 0;
      const errors = [];
      for (const id of idsToDelete) {
        try {
          await API.delete("/montage/videos/recorded/" + encodeURIComponent(String(id)));
          ok += 1;
        } catch (error) {
          const detail = error.response?.data?.detail;
          errors.push(`#${id}: ${typeof detail === "string" ? detail : error.message}`);
        }
      }
      setSelectedIds(new Set());
      setBatchBusy(false);
      setBatchNotice(en ? `Deleted ${ok} clip(s)` : `已删除 ${ok} 条素材`);
      if (errors.length) setDeleteError(errors.join("\n"));
      await load(0);
      return;
    }
    try {
      if (idsToDelete.length === 1) {
        await API.delete(`/montage/exports/${idsToDelete[0]}`, {
          params: { delete_file: deleteFiles },
        });
        setItems((prev) => prev.filter((it) => !idsToDelete.includes(it.id)));
        setTotal((tot) => Math.max(0, tot - 1));
      } else {
        const { data } = await API.post("/montage/exports/batch-delete", {
          ids: idsToDelete,
          delete_files: deleteFiles,
        });
        setItems((prev) => prev.filter((it) => !idsToDelete.includes(it.id)));
        setTotal((tot) => Math.max(0, tot - (data.deleted_count ?? 0)));
        setDeleteError(Object.values(data.file_results ?? {}).filter((status) => typeof status === "string" && status.startsWith("error:")).join("\n"));
      }
      setSelectedIds(new Set());
    } catch (error) {
      setDeleteError(error.response?.data?.detail || error.message);
    }
  }, [pendingDelete, useClientRecordedFilter, en, load]);

  const onVideoChanged = useCallback((change) => {
    onVideosChanged?.(change);
    const activeView = viewRef.current;
    const activeCategory = categoryRef.current;
    const inFolder = activeView.id === "folder";
    setItems((existing) => existing
      .map((item) => applyMontageVideoChange(item, change, inFolder))
      .filter((item) => item && (!inFolder || !activeCategory || item.video_category === activeCategory)));
    if (change.deleted) setTotal((count) => Math.max(0, count - 1));
    void load(safePage);
  }, [onVideosChanged, load, safePage]);

  const handleDateChanged = useCallback(() => {
    void load(safePage);
  }, [load, safePage]);

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    const scope = useClientRecordedFilter ? filteredRecorded : items;
    setSelectedIds((prev) =>
      scope.length > 0 && prev.size === scope.length ? new Set() : new Set(scope.map((it) => it.id))
    );
  }, [useClientRecordedFilter, filteredRecorded, items]);

  const allSelected = (useClientRecordedFilter ? filteredRecorded : items).length > 0 &&
    selectedIds.size === (useClientRecordedFilter ? filteredRecorded : items).length;
  const someSelected = selectedIds.size > 0;
  const isExports = view.id === "exports";
  const isFolder = view.id === "folder";
  const emptyLabel = isFolder
    ? (folder ? "montage.videoFolderEmpty" : "montage.videoNoFolder")
    : (isExports ? "montage.historyEmpty" : "montage.videoRecordedEmpty");

  if (!open) return null;

  const Heading = isPage ? "h1" : "h2";
  const visibleViews = isPage ? [HISTORY_VIEWS[1], HISTORY_VIEWS[2]] : HISTORY_VIEWS.slice(0, 3);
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
              <p className="text-[12px] text-cs2-text-muted">
                {filterApplied
                  ? (en ? `${displayedTotal} / ${total} clips` : `匹配 ${displayedTotal} / 共 ${total} 条`)
                  : t("montage.poolControlsCount", { n: total })}
              </p>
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

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-cs2-border px-6 py-2">
            {!collectionsOnly && <div role="group" aria-label={title} className="flex flex-wrap gap-1 rounded-lg border border-cs2-border-subtle bg-cs2-bg-input/80 p-0.5">
              {visibleViews.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={view === tab}
                  onClick={() => selectView(tab)}
                  className={view === tab
                    ? "rounded-md bg-cs2-accent-soft px-3 py-1.5 text-xs font-semibold text-cs2-accent transition-colors"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"}
                >
                  {tab.id === "collections"
                    ? (en ? "Collections" : "收藏")
                    : t(isPage && tab.id === "exports" ? "montage.generatedExports" : tab.label)}
                </button>
              ))}
            </div>}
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
                  {sortFields[view.id === "collections" ? "recorded" : view.id].map(key => <option key={key} value={key}>{labels[key]}</option>)}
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

          {isCollections ? (() => {
            const activeColObj = activeCollectionId === "all"
              ? null
              : collections.find((c) => c.id === activeCollectionId) || null;
            return (
            <div className="shrink-0 space-y-2.5 border-b border-cs2-border bg-cs2-bg-card/60 px-6 pt-2.5">
              {/* 抖音式固定尺寸收藏夹卡片栏：选中态绝不插入额外按钮，彻底消除左右跳动 */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={activeCollectionId === "all"}
                  onClick={() => { setActiveCollectionId("all"); setPage(0); setSelectedIds(new Set()); }}
                  className={
                    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors " +
                    (activeCollectionId === "all"
                      ? "border-cs2-accent bg-cs2-accent-soft text-cs2-accent"
                      : "border-cs2-border-subtle bg-cs2-bg-input text-cs2-text-primary hover:border-cs2-accent/50")
                  }
                >
                  <Star className={"h-3.5 w-3.5 shrink-0 " + (activeCollectionId === "all" ? "fill-current" : "")} aria-hidden />
                  <span>{en ? "All saved" : "全部收藏"}</span>
                  <span className="rounded bg-cs2-bg-card px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-cs2-text-secondary">
                    {allCollectedIdSet.size}
                  </span>
                </button>
                {collections.map((col) => {
                  const colCount = col.clipIds.filter((id) => validIdsSet.has(id)).length;
                  const active = activeCollectionId === col.id;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setActiveCollectionId(col.id); setPage(0); setSelectedIds(new Set()); }}
                      className={
                        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors " +
                        (active
                          ? "border-cs2-accent bg-cs2-accent-soft text-cs2-accent"
                          : "border-cs2-border-subtle bg-cs2-bg-card text-cs2-text-primary hover:border-cs2-accent/50")
                      }
                    >
                      <span className="max-w-36 truncate">{col.name}</span>
                      <span className="rounded bg-cs2-bg-input px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-cs2-text-secondary">
                        {colCount}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => { setNewCollectionName(""); setNewCollectionOpen(true); }}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-dashed border-cs2-border px-2.5 text-xs font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-accent hover:text-cs2-accent"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  {en ? "New collection" : "新建收藏夹"}
                </button>
                <div className="ml-auto">
                  {folder ? <MontageFolderButton key={folder} path={folder} folder /> : null}
                </div>
              </div>

              {/* 固定高度管理栏（永远存在，切换收藏夹或进入批量管理绝不抖动） */}
              <div className="flex min-h-[44px] flex-wrap items-center gap-2 border-t border-cs2-border-subtle/70 py-2 text-xs">
                {colManageMode ? (
                  <>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-cs2-text-secondary">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                        onChange={toggleSelectAll}
                        className="h-3.5 w-3.5 accent-cs2-accent"
                      />
                      <span>
                        {someSelected
                          ? (en ? `Selected ${selectedIds.size}` : `已选 ${selectedIds.size} 条`)
                          : (en ? `Select all (${collectionScopedItems.length})` : `全选（${collectionScopedItems.length} 条）`)}
                      </span>
                    </label>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {someSelected && <RetakeButton disabled={batchBusy} records={filteredRecorded.filter(r=>selectedIds.has(r.id))}/>}
                      <button
                        type="button"
                        disabled={batchBusy || !someSelected}
                        onClick={() => setBatchCollectIds([...selectedIds])}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-accent/45 bg-cs2-accent-soft px-2.5 font-semibold text-cs2-accent hover:border-cs2-accent disabled:opacity-40"
                      >
                        <Star className="h-3.5 w-3.5" aria-hidden />
                        {en ? "Add to collections" : "加入其他收藏夹"}
                      </button>
                      {activeColObj && (
                        <button
                          type="button"
                          disabled={batchBusy || !someSelected}
                          onClick={() => {
                            for (const id of selectedIds) removeClipFromCollection(activeColObj.id, id);
                            setSelectedIds(new Set());
                          }}
                          className="inline-flex h-7 items-center rounded-md border border-cs2-border px-2.5 font-semibold text-cs2-text-secondary hover:border-cs2-rose-border hover:text-cs2-rose-on-surface disabled:opacity-40"
                        >
                          {en ? "Remove" : "移出当前收藏夹"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={batchBusy || !someSelected}
                        onClick={() => requestDelete([...selectedIds])}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-rose-border bg-cs2-red-surface px-2.5 font-semibold text-cs2-red-on-surface hover:opacity-90 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        {en ? `Delete (${selectedIds.size})` : `批量删除（${selectedIds.size}）`}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setColManageMode(false); setSelectedIds(new Set()); }}
                        className="inline-flex h-7 items-center rounded-md bg-cs2-accent px-3 font-bold text-white hover:bg-cs2-accent-light"
                      >
                        {en ? "Done" : "完成"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="font-medium text-cs2-text-secondary">
                      {activeColObj ? activeColObj.name : (en ? "All saved" : "全部收藏")}
                      <span className="ml-2 font-mono text-[11px] tabular-nums text-cs2-text-muted">
                        {en ? `${collectionScopedItems.length} clips` : `${collectionScopedItems.length} 条`}
                      </span>
                    </span>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {activeColObj && (
                        <button
                          type="button"
                          onClick={() => setRenamingCol({ id: activeColObj.id, name: activeColObj.name })}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-border px-2.5 font-medium text-cs2-text-secondary hover:border-cs2-accent hover:text-cs2-accent"
                        >
                          <Pencil className="h-3 w-3" aria-hidden />
                          {en ? "Rename" : "重命名"}
                        </button>
                      )}
                      {activeColObj && activeColObj.id !== "favorites" && (
                        <button
                          type="button"
                          title={en ? "Delete collection (keeps video files)" : "删除收藏夹（不删视频文件）"}
                          onClick={() => {
                            deleteCollection(activeColObj.id);
                            setActiveCollectionId("all");
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-border px-2.5 font-medium text-cs2-text-secondary hover:border-cs2-rose-border hover:text-cs2-rose-on-surface"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden />
                          {en ? "Delete" : "删除"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setColManageMode(true); setSelectedIds(new Set()); }}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 font-semibold text-cs2-text-primary hover:border-cs2-accent hover:text-cs2-accent"
                      >
                        {en ? "Batch manage" : "批量管理"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
            );
          })() : null}

          {!isCollections && useClientRecordedFilter ? (
            <div className="shrink-0 space-y-2.5 border-b border-cs2-border bg-cs2-bg-card/60 px-6 pt-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative block min-w-[180px] flex-1 max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cs2-text-muted" aria-hidden />
                  <input
                    type="search"
                    value={mediaQuery}
                    onChange={(e) => setMediaQuery(e.target.value)}
                    placeholder={en ? "Search name, player, map, tag…" : "搜索名称、玩家、地图或标签…"}
                    className="h-8 w-full rounded-md border border-cs2-border-subtle bg-cs2-bg-input pl-8 pr-2.5 text-xs text-cs2-text-primary outline-none placeholder:text-cs2-text-muted focus:border-cs2-accent"
                  />
                </label>
                <SelectMenu
                  className="w-36"
                  ariaLabel={en ? "Filter by map" : "按地图筛选"}
                  value={mapFilter}
                  onChange={(e) => setMapFilter(e.target.value)}
                >
                  <option value="">{en ? "All maps" : "全部地图"}</option>
                  {availableMaps.map(([mapName, count]) => (
                    <option key={mapName} value={mapName}>{`${mapName} (${count})`}</option>
                  ))}
                </SelectMenu>
                {filterApplied ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMediaQuery("");
                      setMapFilter("");
                      setQuickTag("all");
                      setRawTag("");
                    }}
                    className="h-8 rounded-md px-2 text-xs font-semibold text-cs2-accent hover:bg-cs2-accent-soft"
                  >
                    {en ? "Reset" : "重置筛选"}
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-expanded={!tagsCollapsed}
                  onClick={toggleTagsCollapsed}
                  className="ml-auto inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-cs2-border-subtle bg-cs2-bg-input px-2.5 text-xs font-medium text-cs2-text-secondary transition-colors hover:border-cs2-accent hover:text-cs2-accent"
                >
                  {tagsCollapsed ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronUp className="h-3.5 w-3.5" aria-hidden />}
                  <span>
                    {tagsCollapsed
                      ? (en ? "Show tags" : "展开标签")
                      : (en ? "Hide tags" : "收起标签")}
                  </span>
                </button>
              </div>
              {!tagsCollapsed && (
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_TAG_FILTERS.map((entry) => {
                  const count = entry.id === "all" ? items.length : items.filter(entry.match).length;
                  if (entry.id !== "all" && count === 0 && quickTag !== entry.id) return null;
                  const active = quickTag === entry.id && !rawTag;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setQuickTag(entry.id); setRawTag(""); }}
                      className={
                        "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors " +
                        (active
                          ? "border-cs2-accent bg-cs2-accent text-white"
                          : "border-cs2-border-subtle bg-cs2-bg-input text-cs2-text-secondary hover:border-cs2-accent/50 hover:text-cs2-accent")
                      }
                    >
                      <span>{entry.label[en ? 1 : 0]}</span>
                      <span className="font-mono text-[10px] opacity-80">{count}</span>
                    </button>
                  );
                })}
                {topTags.map(([tag, count]) => {
                  const active = rawTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setRawTag(active ? "" : tag); setQuickTag("all"); }}
                      className={
                        "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors " +
                        (active
                          ? "border-cs2-accent bg-cs2-accent text-white"
                          : "border-cs2-border-subtle bg-cs2-bg-card text-cs2-text-secondary hover:border-cs2-accent/50 hover:text-cs2-accent")
                      }
                    >
                      <span>{labelTag(tag, en ? "en" : "zh")}</span>
                      <span className="font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>
              )}
              <div className="flex min-h-[44px] flex-wrap items-center gap-2 border-t border-cs2-border-subtle/70 py-2 text-xs">
                {colManageMode ? (
                  <>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-cs2-text-secondary">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                        onChange={toggleSelectAll}
                        className="h-3.5 w-3.5 accent-cs2-accent"
                      />
                      <span>
                        {someSelected
                          ? (en ? `Selected ${selectedIds.size}` : `已选 ${selectedIds.size} 条`)
                          : (en ? `Select all (${filteredRecorded.length})` : `全选当前结果（${filteredRecorded.length} 条）`)}
                      </span>
                    </label>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {someSelected && <RetakeButton disabled={batchBusy} records={filteredRecorded.filter(r=>selectedIds.has(r.id))}/>}
                      <button
                        type="button"
                        disabled={batchBusy || !someSelected}
                        onClick={() => setBatchCollectIds([...selectedIds])}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-accent/45 bg-cs2-accent-soft px-2.5 font-semibold text-cs2-accent hover:border-cs2-accent disabled:opacity-40"
                      >
                        <Star className="h-3.5 w-3.5" aria-hidden />
                        {en ? "Add to collections" : "加入收藏夹"}
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy || !someSelected}
                        onClick={() => requestDelete([...selectedIds])}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-cs2-rose-border bg-cs2-red-surface px-2.5 font-semibold text-cs2-red-on-surface hover:opacity-90 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        {en ? `Delete (${selectedIds.size})` : `批量删除（${selectedIds.size}）`}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setColManageMode(false); setSelectedIds(new Set()); }}
                        className="inline-flex h-7 items-center rounded-md bg-cs2-accent px-3 font-bold text-white hover:bg-cs2-accent-light"
                      >
                        {en ? "Done" : "完成"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="text-cs2-text-muted">
                      {filterApplied
                        ? (en ? `Matched ${filteredRecorded.length} / ${items.length}` : `筛选出 ${filteredRecorded.length} / 共 ${items.length} 条`)
                        : (en ? `${items.length} clips` : `共 ${items.length} 条录制素材`)}
                    </span>
                    {batchNotice ? (
                      <span role="status" className="text-[11px] font-medium text-cs2-emerald-on-surface">{batchNotice}</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => { setColManageMode(true); setSelectedIds(new Set()); }}
                      className="ml-auto inline-flex h-7 items-center rounded-md border border-cs2-border bg-cs2-bg-input px-2.5 font-semibold text-cs2-text-primary hover:border-cs2-accent hover:text-cs2-accent"
                    >
                      {en ? "Batch manage" : "批量管理"}
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : null}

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

          {missingTarget && !loadError && view.id === "recorded" && (
            <p role="status" className="px-6 pt-3 text-xs text-cs2-amber-on-surface">
              {en ? "This recording is no longer available. It may have been moved or deleted." : "找不到这条素材，文件可能已移动或删除。"}
            </p>
          )}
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
            ) : visibleItems.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center gap-3 text-cs2-text-muted">
                {isCollections ? <Star className="h-8 w-8 opacity-30" /> : <Film className="h-8 w-8 opacity-30" />}
                {!loadError ? (
                  <span className="text-[12px]">
                    {isCollections
                      ? (en ? "No saved clips in this collection yet. Click Save on any clip to add it." : "该收藏夹还没有素材，在「录制素材」里点击卡片左下角「收藏」即可加入。")
                      : filterApplied
                        ? (en ? "No clips match the current filters" : "没有符合筛选条件的素材")
                        : t(emptyLabel)}
                  </span>
                ) : null}
                {isPage && !loadError && !filterApplied ? (
                  <Link
                    to={isExports ? "/montage" : "/queue"}
                    className="rounded-md border border-cs2-border-subtle px-3 py-1.5 text-xs font-semibold text-cs2-text-secondary hover:border-cs2-border-focus hover:text-cs2-text-primary"
                  >
                    {t(isExports ? "nav.montage" : "nav.recordQueue")}
                  </Link>
                ) : null}
              </div>
            ) : (
              <div key={`${view.id}-${activeCollectionId}`} className="ra-tab-enter flex flex-col gap-3">
                {visibleItems.map((item) => isExports ? (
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
                      <button type="button" className="font-semibold hover:underline" onClick={async () => { await load(safePage); retry(); }}>
                        {en ? "Retry" : "重新加载"}
                      </button>
                    </div>
                  )}>
                    <RecordedVideoRow
                      item={item}
                      located={view.id === "recorded" && Number(item.id) === locateId}
                      categories={categories}
                      selected={selectedIds.has(item.id)}
                      onToggleSelect={colManageMode ? toggleSelect : undefined}
                      onChanged={onVideoChanged}
                      onDateChanged={handleDateChanged}
                    />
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
                disabled={safePage === 0}
                onClick={() => (useClientRecordedFilter ? setPage(safePage - 1) : load(safePage - 1))}
                className="rounded-lg p-1.5 text-cs2-text-muted hover:text-cs2-text-secondary disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-[12px] text-cs2-text-muted">
                {t("montage.historyPage", { page: safePage + 1, total: totalPages })}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => (useClientRecordedFilter ? setPage(safePage + 1) : load(safePage + 1))}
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
          <WorkspaceLayer className="z-[100] bg-black/60" onClick={onClose} aria-hidden />
          <WorkspaceLayer className="z-[110] flex items-center justify-center p-4 sm:p-6">{content}</WorkspaceLayer>
        </>
      )}

      {/* 删除确认 */}
      {batchCollectIds && (
        <CollectionPickerModal
          clipIds={batchCollectIds}
          onClose={() => setBatchCollectIds(null)}
          onDone={(msg) => {
            setBatchNotice(msg);
            setSelectedIds(new Set());
          }}
        />
      )}
      {newCollectionOpen && (
        <WorkspaceLayer className="z-[210] flex items-center justify-center bg-black/60 px-4" onClick={() => setNewCollectionOpen(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const id = createCollection(newCollectionName);
              if (id) setActiveCollectionId(id);
              setNewCollectionOpen(false);
              setNewCollectionName("");
            }}
            className="w-full max-w-sm rounded-xl border border-cs2-border bg-cs2-bg-card p-5 shadow-2xl"
          >
            <h3 className="mb-3 text-sm font-bold text-cs2-text-primary">{en ? "New collection" : "新建收藏夹"}</h3>
            <input
              autoFocus
              required
              maxLength={32}
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              placeholder={en ? "e.g. Clutch moments, AWP aces" : "例如：无敌狙杀、残局神操作"}
              className="mb-4 w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm text-cs2-text-primary focus:border-cs2-accent focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewCollectionOpen(false)} className="rounded-md border border-cs2-border px-3 py-1.5 text-xs text-cs2-text-secondary">
                {en ? "Cancel" : "取消"}
              </button>
              <button type="submit" disabled={!newCollectionName.trim()} className="rounded-md bg-cs2-accent px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                {en ? "Create" : "创建"}
              </button>
            </div>
          </form>
        </WorkspaceLayer>
      )}
      {renamingCol && (
        <WorkspaceLayer className="z-[210] flex items-center justify-center bg-black/60 px-4" onClick={() => setRenamingCol(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              renameCollection(renamingCol.id, renamingCol.name);
              setRenamingCol(null);
            }}
            className="w-full max-w-sm rounded-xl border border-cs2-border bg-cs2-bg-card p-5 shadow-2xl"
          >
            <h3 className="mb-3 text-sm font-bold text-cs2-text-primary">{en ? "Rename collection" : "重命名收藏夹"}</h3>
            <input
              autoFocus
              required
              maxLength={32}
              value={renamingCol.name}
              onChange={(e) => setRenamingCol({ ...renamingCol, name: e.target.value })}
              className="mb-4 w-full rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-sm text-cs2-text-primary focus:border-cs2-accent focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenamingCol(null)} className="rounded-md border border-cs2-border px-3 py-1.5 text-xs text-cs2-text-secondary">
                {en ? "Cancel" : "取消"}
              </button>
              <button type="submit" disabled={!renamingCol.name.trim()} className="rounded-md bg-cs2-accent px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                {en ? "Save" : "保存"}
              </button>
            </div>
          </form>
        </WorkspaceLayer>
      )}
      {pendingDelete && (
        <DeleteConfirmDialog
          count={pendingDelete.length}
          fileOnly={useClientRecordedFilter}
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </>
  );
}
