import usePopup from "../ui/usePopup";
import { workspaceRect } from "../ui/workspacePosition";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, History, Pencil, Trash2, X } from "lucide-react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useSafeOptionalAppShell } from "../../utils/safeAppShell.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import {
  analysisTabDisplayLabel,
  buildFootprintKey,
  useWorkspaceNavigationStore,
} from "../../stores/workspaceNavigationStore.js";

const QUICK_NOTE_PRESETS_ZH = ["待录高光", "残局复盘", "重点回合", "下饭集锦"];
const QUICK_NOTE_PRESETS_EN = ["To record", "Clutch", "Key round", "Fails"];

function shortMapName(mapName) {
  const raw = String(mapName || "").trim();
  if (!raw) return "";
  return raw.replace(/^de_/, "").replace(/^cs_/, "").replace(/^./, (c) => c.toUpperCase());
}

function isMachineDemoName(name) {
  const text = String(name || "").trim();
  if (!text) return false;
  const stem = text.replace(/\.dem$/i, "");
  return /^\d{8,}(?:[_-]\d+)*$/.test(stem)
    || /^(?:auto|match730|gotv)[_-]?[\da-f_-]{8,}$/i.test(stem);
}

function shortMatchDateLabel(iso) {
  if (!iso || typeof iso !== "string") return "";
  const d = new Date(iso.trim().replace(" ", "T"));
  if (!Number.isFinite(d.getTime())) return "";
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${mo}/${day}`;
}

function footprintHeadline(item, map, en) {
  const rawDisplay = String(item?.displayName || "").trim();
  const rawFile = String(item?.demoFilename || "").trim();
  if (rawDisplay && !isMachineDemoName(rawDisplay) && rawDisplay !== rawFile) {
    return rawDisplay;
  }
  if (rawFile && !isMachineDemoName(rawFile)) {
    return rawFile.replace(/\.dem$/i, "");
  }
  const player = String(item?.targetPlayer || "").trim();
  if (player && map) {
    return en ? `${player} · ${map}` : `${player} · ${map}`;
  }
  if (map) {
    return en ? `${map} Match` : `${map} 对局`;
  }
  return player || (en ? "Analyzed Match" : "已分析对局");
}

function relativeTimeLabel(ts, en) {
  const diffSec = Math.max(0, Math.round((Date.now() - Number(ts || 0)) / 1000));
  if (diffSec < 60) return en ? "Just now" : "刚刚";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return en ? `${mins}m ago` : `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return en ? `${hours}h ago` : `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return en ? `${days}d ago` : `${days} 天前`;
}

function toAnalysisTarget(item) {
  if (!item) return null;
  return {
    demoId: item.demoId ?? null,
    demoPath: item.demoPath || "",
    demoFilename: item.demoFilename || "",
    targetPlayer: item.targetPlayer || "",
    targetSteamId: item.targetSteamId || "",
    view: item.view || null,
  };
}

function FootprintNoteEditor({ item, en, onSave, onCancel }) {
  const [draft, setDraft] = useState(item?.note || "");
  const presets = en ? QUICK_NOTE_PRESETS_EN : QUICK_NOTE_PRESETS_ZH;
  return (
    <form
      onClick={(e) => e.stopPropagation()}
      onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
      className="mt-1.5 space-y-1.5 rounded-lg border border-cs2-border-subtle bg-cs2-bg-page/80 p-1.5"
    >
      <div className="flex items-center gap-1">
        <input
          type="text"
          autoFocus
          maxLength={60}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={en ? "Add marker note..." : "输入标记说明（如 第18回合残局）"}
          className="h-6 min-w-0 flex-1 rounded border border-cs2-border bg-cs2-bg-input px-2 text-[11px] text-cs2-text-primary outline-none focus:border-cs2-accent"
        />
        <button
          type="submit"
          aria-label={en ? "Save marker" : "保存标记"}
          className="grid h-6 w-6 shrink-0 place-items-center rounded bg-cs2-accent text-cs2-text-on-accent hover:brightness-110"
        >
          <Check className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={onCancel}
          aria-label={en ? "Cancel" : "取消"}
          className="grid h-6 w-6 shrink-0 place-items-center rounded border border-cs2-border-subtle text-cs2-text-muted hover:text-cs2-text-primary"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {presets.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => onSave(tag)}
            className="rounded-full border border-cs2-border-subtle bg-cs2-bg-card px-2 py-0.5 text-[10px] font-medium text-cs2-text-secondary hover:border-cs2-accent/55 hover:text-cs2-accent"
          >
            {tag}
          </button>
        ))}
      </div>
    </form>
  );
}

export function RecentFootprintsStrip({ className = "", compact = false, collapseStorageKey }) {
  const s = useSafeOptionalAppShell();
  const inRouter = useInRouterContext();
  if (!inRouter) return null;
  return <RecentFootprintsStripRouter className={className} compact={compact} appShell={s} collapseStorageKey={collapseStorageKey} />;
}

function RecentFootprintsStripRouter({ className = "", compact = false, appShell: s, collapseStorageKey }) {
  const navigate = useNavigate();
  const en = useLocaleStore((state) => state.effectiveLocale === "en");
  const footprints = useWorkspaceNavigationStore((state) => state.footprints);
  const lastAnalysisContext = useWorkspaceNavigationStore((state) => state.lastAnalysisContext);
  const togglePin = useWorkspaceNavigationStore((state) => state.toggleFootprintPin);
  const setNote = useWorkspaceNavigationStore((state) => state.setFootprintNote);
  const removeFootprint = useWorkspaceNavigationStore((state) => state.removeFootprint);
  const clearUnpinned = useWorkspaceNavigationStore((state) => state.clearUnpinnedFootprints);

  const [collapsed, setCollapsed] = useState(() => {
    try { return Boolean(collapseStorageKey) && localStorage.getItem(collapseStorageKey) === "1"; }
    catch { return false; }
  });
  useEffect(() => {
    if (!collapseStorageKey) return;
    try { localStorage.setItem(collapseStorageKey, collapsed ? "1" : "0"); }
    catch { /* The current view can still be collapsed if storage is unavailable. */ }
  }, [collapseStorageKey, collapsed]);
  const [filterMode, setFilterMode] = useState("all");
  const [editingKey, setEditingKey] = useState(null);

  const stripRef = useRef(null);
  const [page, setPage] = useState(0);
  const [capacity, setCapacity] = useState(4);
  const hasItems = footprints.length > 0;
  useLayoutEffect(() => {
    if (!compact || !hasItems || !stripRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setCapacity(Math.max(1, Math.min(4, Math.floor((entry.contentRect.width + 10) / 226))));
    });
    observer.observe(stripRef.current);
    return () => observer.disconnect();
  }, [compact, hasItems]);
  if (!hasItems) return null;

  const pinnedItems = footprints.filter(item => item.pinned);
  const pinnedCount = pinnedItems.length;
  const filtered = filterMode === "pinned" ? pinnedItems : footprints;
  const pageSize = compact ? capacity : 8;
  const pages = Math.ceil(filtered.length / pageSize);
  const editIndex = editingKey ? filtered.findIndex(item => item.key === editingKey) : -1;
  const currentPage = editIndex >= 0 ? Math.floor(editIndex / pageSize) : Math.max(0, Math.min(page, pages - 1));
  const visibleItems = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  function changeFilter(mode) {
    setFilterMode(mode);
    setPage(0);
    setEditingKey(null);
    setCollapsed(false);
  }

  const openFootprint = async (item) => {
    const target = toAnalysisTarget(item);
    if (s?.openRecordingSourceInAnalysis && target) {
      const ok = await s.openRecordingSourceInAnalysis(target);
      if (!ok) navigate("/analysis");
    } else {
      navigate("/analysis");
    }
  };

  return (
    <section
      ref={stripRef} data-testid="recent-footprints-strip" data-compact={compact}
      className={`shrink-0 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card/90 px-3 py-2 shadow-sm backdrop-blur-md ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-cs2-text-primary hover:text-cs2-accent"
          >
            <History className="h-3.5 w-3.5 text-cs2-accent" aria-hidden />
            <span>{en ? "Recent Footprints & Marks" : "最近足迹与标记"}</span>
            <ChevronDown className={`h-3.5 w-3.5 text-cs2-text-muted transition-transform duration-150 ${collapsed ? "-rotate-90" : ""}`} />
          </button>
          <div className="inline-flex items-center rounded-full border border-cs2-border-subtle bg-cs2-bg-input p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => changeFilter("all")}
              className={`rounded-full px-2 py-0.5 font-semibold transition-colors ${filterMode === "all" ? "bg-cs2-bg-card text-cs2-text-primary shadow-sm" : "text-cs2-text-muted hover:text-cs2-text-primary"}`}
            >
              {en ? `All ${footprints.length}` : `全部 ${footprints.length}`}
            </button>
            <button
              type="button"
              onClick={() => changeFilter("pinned")}
              className={`rounded-full px-2 py-0.5 font-semibold transition-colors ${filterMode === "pinned" ? "bg-cs2-accent-soft text-cs2-accent shadow-sm" : "text-cs2-text-muted hover:text-cs2-text-primary"}`}
            >
              {en ? `Marked ${pinnedCount}` : `已标记 ${pinnedCount}`}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
        {pages > 1 && !collapsed && (
          <div className="flex items-center gap-0.5 text-[11px] tabular-nums text-cs2-text-secondary">
            <button type="button" className="grid h-6 w-6 place-items-center rounded-md hover:bg-cs2-bg-hover disabled:opacity-40"
              aria-label={en ? "Previous footprints" : "上一组足迹"} disabled={currentPage === 0 || editIndex >= 0}
              onClick={() => setPage(currentPage - 1)}><ChevronLeft size={14} /></button>
            <span aria-live="polite">{currentPage + 1}/{pages}</span>
            <button type="button" className="grid h-6 w-6 place-items-center rounded-md hover:bg-cs2-bg-hover disabled:opacity-40"
              aria-label={en ? "Next footprints" : "下一组足迹"} disabled={currentPage >= pages - 1 || editIndex >= 0}
              onClick={() => setPage(currentPage + 1)}><ChevronRight size={14} /></button>
          </div>
        )}
        {footprints.some((item) => !item.pinned) && !collapsed && (
          <button
            type="button"
            onClick={clearUnpinned}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-cs2-text-muted hover:text-cs2-rose-on-surface"
          >
            <Trash2 className="h-3 w-3" aria-hidden />
            <span>{en ? "Clear unpinned" : "清理未标记足迹"}</span>
          </button>
        )}
        </div>
      </div>

      {!collapsed && (
        visibleItems.length ? (
          <div className="footprint-grid mt-2.5 grid gap-2.5" style={compact ? { gridTemplateColumns: "repeat(" + visibleItems.length + ", minmax(0,1fr))" } : undefined}>
            {visibleItems.map((item) => {
              const map = shortMapName(item.mapName);
              const tab = item.view?.tab ? analysisTabDisplayLabel(item.view.tab, en) : "";
              const round = item.view?.round != null ? (en ? `R${item.view.round}` : `第${item.view.round}回合`) : "";
              const editing = editingKey === item.key;
              const isActive = Boolean(s?.hasDemos && lastAnalysisContext?.key === item.key);
              const headline = footprintHeadline(item, map, en);
              const matchDateText = shortMatchDateLabel(item.matchDate);
              const hasKd = item.playerKills != null && item.playerDeaths != null && Number.isFinite(Number(item.playerKills)) && Number.isFinite(Number(item.playerDeaths));
              return (
                <div
                  key={item.key}
                  data-testid="footprint-card"
                  role="button"
                  tabIndex={0}
                  title={item.demoFilename || headline}
                  onClick={() => void openFootprint(item)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      void openFootprint(item);
                    }
                  }}
                  className={`relative flex min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors duration-150 hover:border-cs2-accent/55 ${
                    item.pinned
                      ? "border-cs2-accent/40 bg-cs2-accent-soft/45"
                      : "border-cs2-border-subtle bg-cs2-bg-elevated/75 hover:bg-cs2-bg-hover/65"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px]">
                      {map && (
                        <span className="min-w-0 truncate font-semibold text-cs2-text-primary" title={map}>
                          {map}
                        </span>
                      )}
                      {item.scoreOwn != null && item.scoreOpp != null && (
                        <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-cs2-text-secondary">
                          {item.scoreOwn}:{item.scoreOpp}
                        </span>
                      )}
                      {matchDateText && (
                        <span className="shrink-0 whitespace-nowrap text-[10.5px] tabular-nums text-cs2-text-muted">
                          {matchDateText}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        aria-label={item.pinned ? (en ? "Unmark footprint" : "取消标记") : (en ? "Mark footprint" : "标记足迹")}
                        title={item.pinned ? (en ? "Marked" : "已标记") : (en ? "Mark" : "做标记")}
                        onClick={() => togglePin(item.key)}
                        className={`grid h-6 w-6 place-items-center rounded-md transition-colors ${
                          item.pinned
                            ? "text-cs2-accent"
                            : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-accent"
                        }`}
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${item.pinned ? "fill-current" : ""}`} />
                      </button>
                      <button
                        type="button"
                        aria-label={en ? "Edit note" : "编辑标记说明"}
                        title={en ? "Edit note" : "添加或修改标记说明"}
                        onClick={() => setEditingKey(editing ? null : item.key)}
                        className="grid h-6 w-6 place-items-center rounded-md text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={en ? "Remove footprint" : "移除足迹"}
                        title={en ? "Remove" : "移除"}
                        onClick={() => removeFootprint(item.key)}
                        className="grid h-6 w-6 place-items-center rounded-md text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-rose-on-surface"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {isActive && (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-cs2-emerald-surface px-2 py-0.5 text-[10.5px] font-semibold text-cs2-emerald-on-surface">
                        <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                        {en ? "Active" : "分析中"}
                      </span>
                    )}
                    <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-cs2-text-primary">
                      {headline}
                    </p>
                    {item.note && (
                      <span className="max-w-[36%] shrink-0 truncate rounded-full bg-cs2-accent-soft px-2 py-0.5 text-[10px] font-semibold text-cs2-accent">
                        {item.note}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-cs2-text-muted">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                      {tab && <span className="truncate text-cs2-text-secondary">{tab}</span>}
                      {round && <span className="whitespace-nowrap">{round}</span>}
                      {hasKd && (
                        <span className="whitespace-nowrap tabular-nums">
                          {en ? `${item.playerKills}/${item.playerDeaths} KD` : `战绩 ${item.playerKills}/${item.playerDeaths}`}
                        </span>
                      )}
                      {item.highlightsCount > 0 && (
                        <span className="whitespace-nowrap tabular-nums">
                          {en ? `${item.highlightsCount} HL` : `${item.highlightsCount} 高光`}
                        </span>
                      )}
                      {item.durationMins > 0 && (
                        <span className="whitespace-nowrap tabular-nums">
                          {item.durationMins} min
                        </span>
                      )}
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px] text-cs2-text-muted">
                      <Clock className="h-3 w-3 shrink-0" aria-hidden />
                      {relativeTimeLabel(item.lastOpenedAt, en)}
                    </span>
                  </div>

                  {editing && (
                    <FootprintNoteEditor
                      item={item}
                      en={en}
                      onSave={(text) => {
                        setNote(item.key, text);
                        setEditingKey(null);
                      }}
                      onCancel={() => setEditingKey(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-cs2-text-muted">
            {en ? "No marked footprints yet. Click the bookmark icon on any demo to pin it." : "还没有标记足迹，点击足迹卡片或 Demo 分析顶部「做标记」即可固定常用对局。"}
          </p>
        )
      )}
    </section>
  );
}

export function AnalysisFootprintButton({ entry }) {
  const en = useLocaleStore((state) => state.effectiveLocale === "en");
  const footprints = useWorkspaceNavigationStore((state) => state.footprints);
  const lastAnalysisContext = useWorkspaceNavigationStore((state) => state.lastAnalysisContext);
  const togglePin = useWorkspaceNavigationStore((state) => state.toggleFootprintPin);
  const setNote = useWorkspaceNavigationStore((state) => state.setFootprintNote);

  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);

  const key = buildFootprintKey(entry);
  const existing = key ? footprints.find((item) => item.key === key) : null;
  const pinned = Boolean(existing?.pinned);

  const coords = usePopup(open, buttonRef, 272, 320);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target) || popoverRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!key) return null;

  const popover = open ? (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={en ? "Mark footprint" : "标记足迹"}
      data-testid="analysis-mark-footprint-popover"
      style={{position: "fixed", ...coords}}
      className="ra-select-popover z-[240] overflow-y-auto rounded-xl border border-cs2-border-subtle p-2.5 text-xs text-cs2-text-primary shadow-2xl"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-semibold text-cs2-text-primary">{en ? "Footprint marker" : "标记当前分析足迹"}</span>
        <button
          type="button"
          onClick={() => togglePin(key, entry)}
          className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
            pinned
              ? "bg-cs2-accent text-cs2-text-on-accent"
              : "border border-cs2-border-subtle bg-cs2-bg-card text-cs2-text-secondary hover:text-cs2-accent"
          }`}
        >
          {pinned ? (en ? "Marked" : "已标记") : (en ? "Pin" : "固定到足迹")}
        </button>
      </div>
      <FootprintNoteEditor
        item={existing || entry}
        en={en}
        onSave={(text) => {
          setNote(key, text, entry);
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    </div>
  ) : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="analysis-mark-footprint-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex min-w-0 max-w-full items-center border transition-colors ${
          pinned
            ? "border-cs2-accent/55 bg-cs2-accent-soft text-cs2-accent"
            : "border-cs2-border bg-cs2-bg-input text-cs2-text-primary hover:border-cs2-accent/45"
        }`}
        title={existing?.note || (en ? "Mark this Demo in footprints" : "把当前 Demo 和查看位置做个标记")}
      >
        <Bookmark className={`h-3.5 w-3.5 shrink-0 ${pinned ? "fill-current" : ""}`} aria-hidden />
        <span className="max-w-44 truncate">{existing?.note || (pinned ? (en ? "Marked" : "已标记") : (en ? "Mark" : "做标记"))}</span>
      </button>
      {popover && (typeof document !== "undefined" ? createPortal(popover, document.body) : popover)}
    </div>
  );
}

export function FootprintsSidebarTrigger({ collapsed = false }) {
  const s = useSafeOptionalAppShell();
  const inRouter = useInRouterContext();
  if (!inRouter) return null;
  return <FootprintsSidebarTriggerRouter collapsed={collapsed} appShell={s} />;
}

function FootprintsSidebarTriggerRouter({ collapsed = false, appShell: s }) {
  const navigate = useNavigate();
  const en = useLocaleStore((state) => state.effectiveLocale === "en");
  const footprints = useWorkspaceNavigationStore((state) => state.footprints);
  const lastAnalysisContext = useWorkspaceNavigationStore((state) => state.lastAnalysisContext);
  const togglePin = useWorkspaceNavigationStore((state) => state.toggleFootprintPin);
  const removeFootprint = useWorkspaceNavigationStore((state) => state.removeFootprint);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
  const [filterMode, setFilterMode] = useState("all");
  const btnRef = useRef(null);
  const panelRef = useRef(null);

  const pinnedCount = footprints.filter((item) => item.pinned).length;
  const visible = filterMode === "pinned" ? footprints.filter((item) => item.pinned) : footprints;

  const updatePos = () => {
    const el = btnRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const box = workspaceRect();
    const width = Math.min(340, box.right - box.left - 16);
    const left = Math.max(box.left + 8, Math.min(rect.right + 10, box.right - width - 8));
    const bottom = Math.max(window.innerHeight - box.bottom + 8, window.innerHeight - rect.bottom);
    const maxHeight = Math.min(440, window.innerHeight - bottom - box.top - 8);
    setCoords({ left, bottom, width, maxHeight });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
  }, [open, visible.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (btnRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onViewportChange = () => updatePos();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("workspace-resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("workspace-resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  const handleOpen = async (item) => {
    setOpen(false);
    const target = toAnalysisTarget(item);
    if (s?.openRecordingSourceInAnalysis && target) {
      const ok = await s.openRecordingSourceInAnalysis(target);
      if (!ok) navigate("/analysis");
    } else {
      navigate("/analysis");
    }
  };

  const popover = open ? (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={en ? "Recent Footprints" : "最近足迹"}
      data-testid="sidebar-footprints-popover"
      style={coords ? { position: "fixed", left: coords.left, bottom: coords.bottom, width: coords.width, maxHeight: coords.maxHeight } : { position: "fixed", left: 232, bottom: 24, width: 340, maxHeight: 420 }}
      className="ra-select-popover z-[260] flex flex-col overflow-hidden rounded-xl border border-cs2-border-subtle p-2.5 text-xs text-cs2-text-primary shadow-2xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <span className="inline-flex items-center gap-1.5 font-bold text-cs2-text-primary">
          <History className="h-3.5 w-3.5 text-cs2-accent" />
          {en ? "Footprints & Marks" : "最近足迹与标记"}
        </span>
        <div className="inline-flex rounded-full border border-cs2-border-subtle bg-cs2-bg-input p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setFilterMode("all")}
            className={`rounded-full px-2 py-0.5 font-semibold ${filterMode === "all" ? "bg-cs2-bg-card text-cs2-text-primary" : "text-cs2-text-muted"}`}
          >
            {en ? `All ${footprints.length}` : `全部 ${footprints.length}`}
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("pinned")}
            className={`rounded-full px-2 py-0.5 font-semibold ${filterMode === "pinned" ? "bg-cs2-accent-soft text-cs2-accent" : "text-cs2-text-muted"}`}
          >
            {en ? `Marked ${pinnedCount}` : `标记 ${pinnedCount}`}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 custom-scrollbar">
        {visible.length ? visible.map((item) => {
          const map = shortMapName(item.mapName);
          const tab = item.view?.tab ? analysisTabDisplayLabel(item.view.tab, en) : "";
          const headline = footprintHeadline(item, map, en);
          return (
            <div
              key={item.key}
              role="button"
              tabIndex={0}
              title={item.demoFilename || headline}
              onClick={() => void handleOpen(item)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  void handleOpen(item);
                }
              }}
              className={`group flex cursor-pointer items-start justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                item.pinned ? "border-cs2-accent/40 bg-cs2-accent-soft/45" : "border-transparent hover:bg-cs2-bg-hover/85"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {map && <span className="shrink-0 whitespace-nowrap rounded bg-cs2-bg-card px-1.5 py-0.5 text-[10px] font-semibold text-cs2-text-secondary">{map}</span>}
                  {item.scoreOwn != null && item.scoreOpp != null && (
                    <span className="shrink-0 whitespace-nowrap text-[10.5px] font-semibold tabular-nums text-cs2-text-muted">
                      {item.scoreOwn}:{item.scoreOpp}
                    </span>
                  )}
                  <span className="truncate font-semibold text-cs2-text-primary">{headline}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-cs2-text-muted">
                  {tab && <span>{tab}</span>}
                  <span className="whitespace-nowrap">· {relativeTimeLabel(item.lastOpenedAt, en)}</span>
                  {item.note && (
                    <span className="rounded-full bg-cs2-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-cs2-accent">
                      {item.note}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  aria-label={item.pinned ? (en ? "Unmark" : "取消标记") : (en ? "Mark" : "做标记")}
                  onClick={() => togglePin(item.key)}
                  className={`grid h-6 w-6 place-items-center rounded ${item.pinned ? "text-cs2-accent" : "text-cs2-text-muted hover:text-cs2-accent"}`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${item.pinned ? "fill-current" : ""}`} />
                </button>
                <button
                  type="button"
                  aria-label={en ? "Remove" : "移除"}
                  onClick={() => removeFootprint(item.key)}
                  className="grid h-6 w-6 place-items-center rounded text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-rose-on-surface"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        }) : (
          <p className="px-2 py-5 text-center text-[11px] text-cs2-text-muted">
            {en ? "Open a demo in Demo Analysis to start recording footprints." : "在「Demo 分析」中打开任意 Demo 后，会自动留下足迹并支持固定标记。"}
          </p>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid="sidebar-footprints-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={collapsed ? (en ? "Footprints" : "最近足迹与标记") : undefined}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 w-full items-center rounded-lg text-[12px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.985] ${
          open ? "bg-cs2-accent-soft font-semibold text-cs2-accent" : "text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
        } ${collapsed ? "justify-center" : "gap-2.5 px-2.5"}`}
      >
        <History className="h-4 w-4 shrink-0 text-cs2-accent" aria-hidden />
        {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{en ? "Footprints" : "最近足迹"}</span>}
        {!collapsed && (pinnedCount > 0 || footprints.length > 0) && (
          <span className={`min-w-5 rounded-md px-1.5 text-center text-[10px] font-semibold tabular-nums leading-5 ${
            pinnedCount > 0 ? "bg-cs2-accent-soft text-cs2-accent" : "bg-cs2-bg-input text-cs2-text-muted"
          }`}>
            {pinnedCount > 0 ? pinnedCount : footprints.length}
          </span>
        )}
      </button>
      {popover && (typeof document !== "undefined" ? createPortal(popover, document.body) : popover)}
    </>
  );
}
