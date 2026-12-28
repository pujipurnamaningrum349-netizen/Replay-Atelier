import { settingsKey } from "../utils/cutSettings";
import { isAtelierBuild } from "../utils/atelierBuild";
import { reportSetting } from "../stores/settingNotice";
import CancelObsSetup from "../components/settings/CancelObsSetup";
import { insertIndex, dropAfter, nearestCard } from "../utils/dropPosition";
import { RecordingTools } from "../components/recordingQueue/RecordingTools";
import FreeRecording from "../components/recordingQueue/FreeRecording";
import { Link, useNavigate } from "react-router-dom";
import { useObsSetup, startObsSetup, obsSetupMessage, selectRecorder } from "../stores/obsSetup";
import { useAutosave } from "../hooks/useAutosave.js";
import { useMemo, useState, useEffect, useCallback, useRef } from "react";
import API from "../api/api";
import { useAppShell } from "../context/AppShellContext";
import { useRecordingQueue } from "../stores/recordingQueueStore";
import { useRecordingPreferences } from "../stores/recordingPreferences";
import { useT } from "../i18n/useT.js";
import { useLocaleStore } from "../i18n/localeStore.js";
import LucasWorkshopBackground from "../features/cosmetics-workshop/LucasWorkshopBackground.jsx";
import "../features/cosmetics-workshop/lucasWorkshop.css";
import {
  estimateQueueTotalSeconds,
  countPovSegments,
  uniqueDemoCount,
} from "../utils/recordingQueueDerive";
import RecordingStatsStrip from "../components/recordingQueue/RecordingStatsStrip";
import { useSimilarRecordings } from "../components/recordingQueue/SimilarRecordings";
import QueueWorkspaceRow from "../components/recordingQueue/QueueWorkspaceRow";
import QueueInspectorPanel from "../components/recordingQueue/QueueInspectorPanel";
import QueueGlobalPacingPanel, { QueueDefaultsSummary } from "../components/recordingQueue/QueueGlobalPacingPanel";
import RecordingControlDock from "../components/recordingQueue/RecordingControlDock";
import RecordingQueueEmptyState from "../components/recordingQueue/RecordingQueueEmptyState";
import { RecordAgainPolicyBanner } from "../components/montage/RecordAgainPolicyBanner";
import PageContainer from "../components/PageContainer";
import { Search, Trash2, Link2, Sparkles, Radio, Square, ChevronDown, ChevronUp } from "lucide-react";
import Modal from "../components/ui/Modal.jsx";
import { canCrossDemoMergePair, canMergePair, findMergeableGroups } from "../utils/queueKillMerge.js";
import StartSteamButton from "../components/StartSteamButton.jsx";
import { Segmented } from "./settings/SettingsControls.jsx";
import { isTimelineSourceClip } from "../utils/montageUtils";
import { RoundCompilationPlansContext, useRoundCompilationPlans } from "../recording/useRoundCompilationPlans";
import {
  applyRecordingMapAppearanceSelection,
  getMapAppearanceWarning,
  recordingMapAppearanceId,
} from "../utils/recordingMapAppearance.js";

const DEFAULT_CAPTURE = { engine: "obs", fps: 120, frame_layout: "source" };
const introKey = "atelier.recording.intro.seen.v1";
const SPLIT_RATIO_KEY = "atelier.queue.splitRatio.v2";
const DEFAULT_SPLIT_RATIO = 0.6;
const ROW_MODE_KEY = "atelier.queue.recordingRows";
function readRowMode() {
  try {
    const stored = localStorage.getItem(ROW_MODE_KEY);
    if (["one", "multi", "custom"].includes(stored)) return stored;
    return localStorage.getItem(SPLIT_RATIO_KEY) ? "custom" : "multi";
  } catch { return "multi"; }
}
function readSplitRatio() {
  try {
    const raw = Number(localStorage.getItem(SPLIT_RATIO_KEY));
    if (Number.isFinite(raw) && raw >= 0.2 && raw <= 0.8) return raw;
  } catch { /* ignore */ }
  return DEFAULT_SPLIT_RATIO;
}
// 记住上一次 quick-check 的能力标记，避免每次切回录制队列页先闪现“前留白/后留白”本地预览。
let cachedQueueCaps = { canSelectKills: false, canEditSegments: false };

const FILTER_LABELS = {
  all: "queue.filterAllShort",
  highlight: "queue.rowCatHighlight",
  fail: "queue.rowCatFail",
  meme_death: "queue.rowCatMemeDeath",
  compilation: "queue.rowCatCompilation",
  timeline: "queue.rowCatTimeline",
};

/** Filter bucket for a clip; timeline clips get their own bucket regardless of category. */
function queueFilterKey(clip) {
  if (isTimelineSourceClip(clip)) return "timeline";
  return clip?.category || "other";
}

export default function RecordingQueuePage() {
  const t = useT();
  const navigate = useNavigate();
  const locale = useLocaleStore((state) => state.effectiveLocale);
  const s = useAppShell();
  const autoNext = useRecordingPreferences((st) => st.autoNext);
  const updateRecordingPref = useRecordingPreferences((st) => st.update);
  const globalPacing = useRecordingQueue((st) => st.globalPacing);
  const reorderQueue = useRecordingQueue((st) => st.reorderQueue);
  const mergeItems = useRecordingQueue((st) => st.mergeItems);
  const unmergeItem = useRecordingQueue((st) => st.unmergeItem);
  const queue = s.queue;
  const similar = useSimilarRecordings(queue);
  const activeBatch = useMemo(
    () => (s.batchRecording && Array.isArray(s.activeBatch) ? s.activeBatch : []),
    [s.batchRecording, s.activeBatch],
  );
  const [busyDialogOpen, setBusyDialogOpen] = useState(false);
  const [splitRatio, setSplitRatio] = useState(readSplitRatio);
  const [rowMode, setRowMode] = useState(readRowMode);
  const chooseRows = useCallback(mode => {
    setRowMode(mode);
    try { localStorage.setItem(ROW_MODE_KEY, mode); } catch { /* session only */ }
  }, []);
  const nextIds = useRecordingQueue(st => st.recordNextIds);
  const nextScheduled = queue.length > 0 && queue.every(q => nextIds?.includes(q.id));
  const [activeCollapsed, setActiveCollapsed] = useState(false);
  const [waitingCollapsed, setWaitingCollapsed] = useState(false);
  const [resizingSplit, setResizingSplit] = useState(false);
  const leftPaneRef = useRef(null);
  const prevActiveCountRef = useRef(activeBatch.length);
  useEffect(() => {
    if (prevActiveCountRef.current === 0 && activeBatch.length > 0) {
      setActiveCollapsed(false);
    }
    prevActiveCountRef.current = activeBatch.length;
  }, [activeBatch.length]);
  const handleSplitPointerDown = useCallback((event) => {
    if (event.button !== 0 || !leftPaneRef.current) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    setResizingSplit(true);
    let latest = splitRatio;
    let moved = false;
    let rafId = 0;
    const onMove = (moveEvent) => {
      const rect = leftPaneRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      if (!moved && Math.abs(moveEvent.clientY - event.clientY) < 3) return;
      if (!moved) chooseRows("custom");
      moved = true;
      latest = Math.min(0.8, Math.max(0.2, (moveEvent.clientY - rect.top) / rect.height));
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          setSplitRatio(latest);
        });
      }
    };
    const onUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setSplitRatio(latest);
      setResizingSplit(false);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      if (moved) try { localStorage.setItem(SPLIT_RATIO_KEY, String(latest)); } catch { /* ignore */ }
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }, [splitRatio, chooseRows]);
  const resetSplitRatio = useCallback(() => {
    chooseRows("multi");
    setSplitRatio(DEFAULT_SPLIT_RATIO);
    try { localStorage.setItem(SPLIT_RATIO_KEY, String(DEFAULT_SPLIT_RATIO)); } catch { /* ignore */ }
  }, [chooseRows]);

  const selectedId = useRecordingQueue(st=>st.focusId);
  const selectedRow = useRef(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId]);
  const setSelectedId = useCallback(focusId=>useRecordingQueue.setState({focusId}),[]);
  const [dragSourceIndex, setDragSourceIndex] = useState(null);
  const [dropTargetIndex, setDropTargetIndex] = useState(null);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [captureDraft, setCaptureDraft] = useState(null);
  const pendingToolsSaveRef = useRef(Promise.resolve());
  const trackToolSave = useCallback((task) => {
    const next = pendingToolsSaveRef.current.catch(() => {}).then(() => task());
    pendingToolsSaveRef.current = next;
    return next;
  }, []);
  const [savingCapture, setSavingCapture] = useState(false);
  const [captureSaveError, setCaptureSaveError] = useState(false);
  const supportsHlae = isAtelierBuild();
  const savedCapture = supportsHlae ? s.recordingCaptureDefaults : null;
  const defaults = savedCapture ?? (supportsHlae ? { ...DEFAULT_CAPTURE, engine: "hlae" } : DEFAULT_CAPTURE);
  const capture = captureDraft ?? defaults;
  const { engine, fps: hlaeFps, frame_layout: frameLayout } = capture;
  const matchesDefault = engine === defaults.engine && hlaeFps === defaults.fps && frameLayout === defaults.frame_layout;
  const updateCapture = (name, value) => {
    setCaptureSaveError(false);
    setCaptureDraft((previous) => ({ ...(previous ?? defaults), [name]: value }));
  };
  const persistCapture = async () => {
    setSavingCapture(true);
    setCaptureSaveError(false);
    try {
      await s.saveRecordingCaptureDefaults(capture);
      reportSetting(["录制参数", "Capture defaults"]);
    } catch {
      reportSetting(["录制参数", "Capture defaults"], "error");
      setCaptureSaveError(true);
    } finally {
      setSavingCapture(false);
    }
  };

  const saveCapture = useAutosave(capture, !!savedCapture && !matchesDefault, persistCapture, 120);

  // OBS 配置状态：与首页 /api/config/quick-check 一致，后端判断 host + password + port > 0
  const [obsConfigured, setObsConfigured] = useState(false);
  const [showIntro, setShowIntro] = useState(() => {
    try { return !localStorage.getItem(introKey); } catch { return true; }
  });
  const setup = useObsSetup();
  const obsPending = engine === "obs" && setup.busy;
  const chooseEngine = value => {
    updateCapture("engine", value);
    selectRecorder(value);
  };
  const en = locale === "en";
  const [canSelectKills, setCanSelectKills] = useState(() => cachedQueueCaps.canSelectKills);
  const [canEditSegments, setCanEditSegments] = useState(() => cachedQueueCaps.canEditSegments);
  const [steamRunning, setSteamRunning] = useState(null);
  const [checkingQuickStatus, setCheckingQuickStatus] = useState(false);
  const roundPlans = useRoundCompilationPlans(
    queue, globalPacing, s.uploadedDemos, s.parsedMatches, s.demoLibraryItems,
    canEditSegments ? (selectedId ?? queue[0]?.id) : null,
  );

  const quickRequest = useRef(null);
  const fetchQuickCheck = useCallback((showBusy = false) => {
    if (quickRequest.current && !showBusy) return;
    quickRequest.current?.abort();
    const controller = new AbortController();
    quickRequest.current = controller;
    if (showBusy) setCheckingQuickStatus(true);
    API.get("/config/quick-check", { signal: controller.signal, timeout: 5000 }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setObsConfigured(!!data?.obs_configured);
      const nextSelect = data?.queue_kill_selection === true;
      const nextEdit = data?.queue_segment_editing === true;
      cachedQueueCaps = { canSelectKills: nextSelect, canEditSegments: nextEdit };
      setCanSelectKills(nextSelect);
      setCanEditSegments(nextEdit);
      setSteamRunning(typeof data?.steam_running === "boolean" ? data.steam_running : "unknown");
    }).catch(() => {
      if (!controller.signal.aborted) setSteamRunning("unknown");
    }).finally(() => {
      if (quickRequest.current === controller) {
        quickRequest.current = null;
        setCheckingQuickStatus(false);
      }
    });
  }, []);

  useEffect(() => {
    fetchQuickCheck();
    const onFocus = () => fetchQuickCheck();
    const timer = window.setInterval(onFocus, 5000);
    window.addEventListener("focus", onFocus);
    return () => {
      quickRequest.current?.abort();
      quickRequest.current = null;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [fetchQuickCheck]);

  useEffect(() => {
    if (queue.length === 0 && activeBatch.length === 0) {
      setSelectedId(null);
      return;
    }
    const stillThere =
      selectedId &&
      (queue.some((q) => q.id === selectedId) || activeBatch.some((q) => q.id === selectedId));
    if (!stillThere) {
      setSelectedId(queue[0]?.id ?? activeBatch[0]?.id ?? null);
    }
  }, [queue, activeBatch, selectedId, setSelectedId]);

  const handleClear = () => {
    s.clearQueue();
    setSelectedId(null);
    setQuery("");
    setCategoryFilter("all");
    setDefaultsOpen(false);
  };

  const totalEstimateSec = useMemo(
    () => estimateQueueTotalSeconds(queue, globalPacing, roundPlans),
    [queue, globalPacing, roundPlans]
  );
  const povN = useMemo(() => countPovSegments(queue), [queue]);
  const demoN = useMemo(() => uniqueDemoCount(queue), [queue]);

  useEffect(() => {
    if (!s.batchRecording && busyDialogOpen) setBusyDialogOpen(false);
  }, [s.batchRecording, busyDialogOpen]);

  const isSelectedActive = Boolean(selectedId && activeBatch.some((q) => q.id === selectedId));
  const selectedItem = useMemo(
    () =>
      selectedId
        ? (queue.find((q) => q.id === selectedId) ?? activeBatch.find((q) => q.id === selectedId) ?? null)
        : null,
    [queue, activeBatch, selectedId],
  );

  const filterOptions = useMemo(() => {
    const counts = { all: queue.length };
    for (const item of queue) {
      const key = queueFilterKey(item.clipData || {});
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.keys(FILTER_LABELS)
      .filter((key) => key === "all" || counts[key] > 0 || key === categoryFilter)
      .map((key) => ({
        value: key,
        label: (
          <>
            {t(FILTER_LABELS[key])}
            <span className="font-mono text-[10.5px] text-cs2-text-muted">{counts[key] || 0}</span>
          </>
        ),
      }));
  }, [queue, categoryFilter, t]);

  const filteredQueue = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return queue
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        const clip = item.clipData || {};
        if (categoryFilter !== "all" && queueFilterKey(clip) !== categoryFilter) return false;
        if (!needle) return true;
        const searchable = [
          item.demoFilename,
          item.demoPath,
          item.targetPlayer,
          clip.player_name,
          clip.map_name,
          clip.map,
          clip.queue_summary_line,
          clip.category,
          ...(Array.isArray(clip.context_tags) ? clip.context_tags : []),
        ].filter(Boolean).join(" ").toLocaleLowerCase();
        return searchable.includes(needle);
      });
  }, [queue, query, categoryFilter]);

  const queueStatusLabel = s.batchRecording
    ? t("queue.statusRecording")
    : queue.length > 0
      ? t("queue.statusPending")
      : s.recordingResults?.length ? t("queue.statusDone") : (en ? "Empty" : "暂无任务");
  const obsEndpointLabel = `${s.obsConfig?.host || "localhost"}:${s.obsConfig?.port ?? 4455}`;

  const mapAppearanceValue = recordingMapAppearanceId(s.recordingMapMaterial, s.recordingWeatherEffect);
  const queuedMapNames = useMemo(
    () => queue.map((item) => item?.clipData?.map_name || item?.clipData?.map || "").filter(Boolean),
    [queue],
  );
  const mapAppearanceWarning = useMemo(
    () => getMapAppearanceWarning(mapAppearanceValue, queuedMapNames, en),
    [mapAppearanceValue, queuedMapNames, en],
  );
  const changeMapAppearance = useCallback((value) => {
    const next = applyRecordingMapAppearanceSelection(value, {
      onRecordingMapMaterialChange: s.setRecordingMapMaterial,
      onRecordingWeatherEffectChange: s.setRecordingWeatherEffect,
      onRecordingSkyboxChange: s.setRecordingSkybox,
    });
    if (s.saveRecordingMapAppearanceDefault) {
      void trackToolSave(() => s.saveRecordingMapAppearanceDefault(next.mapMaterial, next.weatherEffect))
        .catch(() => reportSetting(["地图材质", "Map material"], "error"));
    }
  }, [s.setRecordingMapMaterial, s.setRecordingWeatherEffect, s.setRecordingSkybox, s.saveRecordingMapAppearanceDefault, trackToolSave]);

  const filterActive = Boolean(query.trim()) || categoryFilter !== "all";
  const canReorder = queue.length > 1 && !filterActive;
  const mergeableGroups = useMemo(() => findMergeableGroups(queue), [queue]);
  const handleMerge = useCallback((ids, options) => {
    if (new Set(queue.filter(q => ids.includes(q.id)).map(settingsKey)).size > 1) {
      reportSetting(["拼接前请统一片段录制参数", "Match capture settings before stitching"]);
      return;
    }
    const mergedId = mergeItems(ids, options);
    if (mergedId) {
      setSelectedId(mergedId);
      const created = useRecordingQueue.getState().queue.find((q) => q.id === mergedId);
      reportSetting(created?.crossDemoMerge
        ? ["已跨局拼接为 1 个视频", "Created cross-demo stitch"]
        : ["已同局融合为 1 个视频", "Merged into 1 video"]);
    }
  }, [mergeItems, queue]);
  const handleUnmerge = useCallback((id) => {
    const restoredId = unmergeItem(id);
    if (restoredId) {
      setSelectedId(restoredId);
      reportSetting(["已拆回独立视频", "Split back to separate clips"]);
    }
  }, [unmergeItem]);

  const handleReorderDragStart = useCallback((index) => {
    setDragSourceIndex(index);
  }, []);

  const handleReorderDragEnd = useCallback(() => {
    setDragSourceIndex(null);
    setDropTargetIndex(null);
  }, []);

  const handleQueueDrag = (e, drop) => {
    if (!canReorder || dragSourceIndex === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const li = nearestCard(e.currentTarget,e.clientX,e.clientY);
    if (!li) return;
    const index = Number(li.dataset.index);
    const after = dropAfter(e,false,li);
    const dest = insertIndex(dragSourceIndex,index,after);
    if (drop) {
      if (dest!==dragSourceIndex) reorderQueue(dragSourceIndex,dest);
      handleReorderDragEnd();
    } else {
      setDropTargetIndex(dest===dragSourceIndex ? null : {index,after});
    }
  };

  const visibleIndex = filteredQueue.findIndex(({ item }) => item.id === selectedId);
  const selectRelative = (offset) => {
    const next = filteredQueue[visibleIndex + offset];
    if (next) setSelectedId(next.item.id);
  };

  return (
    <RoundCompilationPlansContext.Provider value={roundPlans}>
    <div className="lucas-page-backdrop h-full min-h-0 w-full bg-cs2-bg-page">
    <LucasWorkshopBackground locale={locale} />
    <PageContainer>
    <div className="ra-queue-layout flex min-h-0 flex-1 w-full flex-col gap-3 overflow-y-auto">
      <div
        data-testid="recording-queue-page-header"
        className="flex shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-2 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card/95 px-3.5 py-2.5 min-[1600px]:px-5 min-[1600px]:py-3.5"
      >
        <div className="mr-auto min-w-0 shrink">
          <h1 className="text-lg font-bold leading-tight text-cs2-text-primary min-[1600px]:text-xl">{t("queue.pageTitle")}</h1>
          <p className="mt-0.5 hidden min-[1480px]:block text-[11.5px] text-cs2-text-muted">
            {t("queue.pageSubtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-cs2-accent">
          <FreeRecording key={s.currentFilename + s.currentActivePlayer} />
          {s.lastResults && <button onClick={s.lastResults}>{en ? "Last results" : "上次结果"}</button>}
        </div>
        <RecordingStatsStrip
          pendingCount={queue.length}
          totalEstimateSec={totalEstimateSec}
          povSegmentCount={povN}
          demoCount={demoN}
          queueStatusLabel={queueStatusLabel}
          readyStatusLabel={s.batchRecording && queue.length > 0 && steamRunning === true ? t("queue.dockStatusReady") : ""}
          showObs={engine === "obs"}
          obsConfigured={setup.connection?.connected ?? obsConfigured}
          obsEndpointLabel={obsEndpointLabel}
          obsConfigHasIssues={setup.phase === "review" || setup.phase === "incomplete"}
        />
      </div>

      {queue.some((item) => item.manualStart) ? (
        <RecordAgainPolicyBanner testId="queue-record-again-policy-banner" />
      ) : null}
      {(steamRunning === false || steamRunning === "unknown") && !s.batchRecording && (
        <div role="status" data-testid="queue-steam-offline-banner" className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-cs2-amber-border/50 bg-cs2-amber-surface/50 px-3 py-2 text-xs text-cs2-amber-on-surface">
          <span>
            {steamRunning === "unknown"
              ? (en ? "Cannot confirm Steam status. Retrying automatically." : "暂时无法确认 Steam 状态，正在自动重试。")
              : en
              ? "Steam client is not running. Open and sign in to Steam before starting CS2 recording."
              : "检测到 Steam 客户端未启动。开始录制前请先打开并登录 Steam。"}
          </span>
          <div className="flex items-center gap-3">
          <StartSteamButton onReady={() => fetchQuickCheck(true)} />
          <button
            type="button"
            disabled={checkingQuickStatus}
            onClick={() => void fetchQuickCheck(true)}
            className="font-semibold text-cs2-accent hover:underline disabled:opacity-50"
          >
            {checkingQuickStatus ? (en ? "Checking..." : "检测中...") : (en ? "Re-check Steam" : "重新检测")}
          </button>
          </div>
        </div>
      )}
      {supportsHlae && engine === "hlae" && showIntro && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-cs2-accent/25 bg-cs2-accent/5 px-3 py-2 text-xs">
          <p className="leading-relaxed text-cs2-text-secondary">
            <strong className="text-cs2-accent">{en ? "Built-in HLAE works without OBS. " : "内置 HLAE 可直接录制，无需安装 OBS。"}</strong>
            {en ? "Use OBS for custom scenes and audio tracks." : "OBS 适合自定义场景和音轨，可在下方切换。"}
          </p>
          <button type="button" className="shrink-0 rounded px-2 py-1 text-cs2-accent hover:bg-cs2-accent/10"
            onClick={() => {
              setShowIntro(false);
              try { localStorage.setItem(introKey, "1"); } catch { /* Session only. */ }
            }}>{en ? "Got it" : "知道了"}</button>
        </div>
      )}
      {supportsHlae && engine === "obs" && !s.batchRecording && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-cs2-border bg-cs2-bg-card px-3 py-2 text-xs text-cs2-text-secondary">
          <span className={setup.phase === "ready" ? "text-cs2-emerald-on-surface" : ""}>
            {obsSetupMessage(setup.phase, t)}
          </span>
          <CancelObsSetup/>
          {!setup.busy && setup.phase !== "ready" && <>
            <button type="button" className="font-semibold text-cs2-accent"
              onClick={() => void startObsSetup({ forceCalibration:setup.phase === "review" || setup.phase === "incomplete" })}>
              {setup.phase === "review" || setup.phase === "incomplete" ? (en ? "Back up & calibrate" : "备份并校准 OBS") :
                setup.phase === "idle" ? (en ? "Connect OBS" : "连接 OBS") : (en ? "Retry" : "重试连接")}
            </button>
            <Link to="/settings?tab=video" className="font-semibold text-cs2-accent">{en ? "OBS settings" : "OBS 设置"}</Link>
            <button type="button" className="font-semibold text-cs2-accent"
              onClick={() => chooseEngine("hlae")}>{en ? "Use HLAE" : "改用内置 HLAE"}</button>
          </>}
        </div>
      )}
      {queue.length > 0 ? (
        <div data-testid="recording-queue-search-card" className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card/95 p-2.5">
          <label className="relative block w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cs2-text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("queue.searchPlaceholder")}
              aria-label={t("queue.searchPlaceholder")}
              className="h-8 w-full rounded-md border border-cs2-border-subtle bg-cs2-bg-card pl-8 pr-2.5 text-xs text-cs2-text-primary outline-none placeholder:text-cs2-text-muted focus:border-cs2-accent"
            />
          </label>
          <Segmented
            ariaLabel={t("queue.filterAriaLabel")}
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={filterOptions}
          />
          <div className="ml-auto">
            <QueueDefaultsSummary open={defaultsOpen} onToggle={() => setDefaultsOpen((open) => !open)} />
          </div>
        </div>
      ) : null}

      {defaultsOpen && queue.length > 0 ? (
        <QueueGlobalPacingPanel queue={queue} saveReplayHold={s.saveReplayHold} onClose={() => setDefaultsOpen(false)} />
      ) : null}

      {queue.length === 0 && activeBatch.length === 0 ? (
        <section data-testid="recording-queue-list-card" className="ra-empty-queue min-h-0 flex-1 overflow-y-auto">
          {s.batchRecording ? <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-cs2-border bg-cs2-bg-card text-sm">
            <strong>{en ? "Recording" : "正在录制"} · {s.recordingEngine?.toUpperCase()} × {activeBatch.length}</strong>
            <p className="text-xs text-cs2-text-muted">{en ? "Add more clips from the library while recording." : "可以继续去 Demo 库选片，新片段会排在当前批次之后。"}</p>
            <Link className="font-semibold text-cs2-accent" to="/library">{en ? "Open library" : "去 Demo 库选片 →"}</Link>
          </div> : <RecordingQueueEmptyState />}
        </section>
      ) : (
        <div className="ra-workspace flex min-h-0 flex-1 flex-col gap-3 overflow-hidden lg:flex-row">
          <section
            data-recording={activeBatch.length > 0 || undefined}
            ref={leftPaneRef}
            data-testid="recording-queue-list-card"
            aria-label={t("queue.listTitle")}
            className={
              "flex max-h-[55vh] min-h-0 w-full shrink-0 flex-col overflow-hidden lg:max-h-none lg:w-[400px]" +
              (resizingSplit ? " select-none" : "")
            }
          >
            {/* 上小窗格：等待录制 */}
            <div
              data-testid="recording-waiting-queue-section"
              style={
                !waitingCollapsed && activeBatch.length > 0 && !activeCollapsed && rowMode === "custom"
                  ? { flex: `${splitRatio} 1 0%` }
                  : !waitingCollapsed
                    ? { flex: "1 1 0%" }
                    : undefined
              }
              className={
                "flex min-h-0 flex-col overflow-hidden rounded-[10px] border bg-cs2-bg-card transition-colors " +
                (activeBatch.length > 0 && queue.length > 0 && autoNext
                  ? "border-cs2-accent/45 "
                  : "border-cs2-border-subtle ") +
                (waitingCollapsed ? "shrink-0" : "min-h-[120px]")
              }
            >
            <div className={
              "flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-xs text-cs2-text-muted " +
              (activeBatch.length > 0 && queue.length > 0 && autoNext ? "bg-cs2-accent/5 " : "") +
              (waitingCollapsed ? "" : "border-b border-cs2-border-subtle")
            }>
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-cs2-text-secondary">
                <span className="truncate">
                  {activeBatch.length > 0
                    ? (en ? "Waiting to record" : "等待录制")
                    : filterActive ? t("queue.reorderFilterHint") : canReorder ? t("queue.reorderHintShort") : t("queue.listTitle")}
                </span>
                {activeBatch.length > 0 && queue.length > 0 && autoNext ? (
                  <span className="shrink-0 rounded bg-cs2-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-cs2-accent">
                    {en ? "Auto-next" : "自动接续"}
                  </span>
                ) : null}
              </span>
              <span className="ml-auto shrink-0 font-mono tabular-nums">
                {t("queue.filterCount", { shown: filteredQueue.length, total: queue.length })}
              </span>
              {queue.length > 0 ? (
                <button type="button" onClick={handleClear} data-testid="clear-waiting-queue"
                  title={en ? "Remove all waiting clips. Recordings and files are kept." : "移除所有待录片段，保留当前录制和已保存文件"}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-cs2-border px-2 text-[11px] font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-rose-border hover:text-cs2-rose-on-surface">
                  <Trash2 size={12} aria-hidden />
                  {s.batchRecording ? (en ? "Clear waiting" : "清空待录") : (en ? "Clear all" : "一键清空")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setWaitingCollapsed((v) => !v)}
                aria-expanded={!waitingCollapsed}
                aria-label={waitingCollapsed ? (en ? "Expand waiting pane" : "展开等待录制") : (en ? "Collapse waiting pane" : "收起等待录制")}
                title={waitingCollapsed ? (en ? "Expand" : "展开") : (en ? "Collapse" : "收起")}
                data-testid="toggle-waiting-pane"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
              >
                {waitingCollapsed ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
              </button>
            </div>
            {!waitingCollapsed ? (
            <>
            {(mergeableGroups.length > 0 || queue.length >= 2) && !s.batchRecording ? (
              <div
                data-testid="queue-smart-merge-banner"
                className="flex shrink-0 flex-wrap items-center gap-2 border-b border-cs2-accent/25 bg-cs2-accent-soft/60 px-3 py-2 text-[11.5px]"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-cs2-accent" aria-hidden />
                {mergeableGroups.length === 1 ? (
                  <>
                    <span className="min-w-0 flex-1 truncate text-cs2-text-primary">
                      {en
                        ? `${mergeableGroups[0].items.length} same-match kills (${mergeableGroups[0].mapName || "same demo"}${mergeableGroups[0].rounds.length ? ` · R${mergeableGroups[0].rounds.join("/")}` : ""})`
                        : `发现 ${mergeableGroups[0].items.length} 条同局击杀（${mergeableGroups[0].mapName || "同 Demo"}${mergeableGroups[0].rounds.length ? ` · 第 ${mergeableGroups[0].rounds.join("、")} 回合` : ""}）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleMerge(mergeableGroups[0].items.map((it) => it.id))}
                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-cs2-accent px-2.5 text-[11px] font-semibold text-cs2-text-on-accent transition-opacity hover:opacity-90"
                    >
                      <Link2 className="h-3 w-3" aria-hidden />
                      {en ? "Merge into 1" : "同局融合"}
                    </button>
                  </>
                ) : mergeableGroups.length > 1 ? (
                  <>
                    <span className="text-cs2-text-primary">
                      {en ? `${mergeableGroups.length} same-match groups:` : `有 ${mergeableGroups.length} 组同局击杀可融合：`}
                    </span>
                    {mergeableGroups.map((group) => (
                      <button
                        key={group.key}
                        type="button"
                        onClick={() => handleMerge(group.items.map((it) => it.id))}
                        className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-cs2-accent/45 bg-cs2-bg-card px-2 text-[11px] font-semibold text-cs2-accent transition-colors hover:bg-cs2-accent hover:text-cs2-text-on-accent"
                      >
                        <Link2 className="h-3 w-3" aria-hidden />
                        {`${group.mapName || group.playerName} (${group.items.length})`}
                      </button>
                    ))}
                  </>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-cs2-text-secondary">
                    {en ? `Stitch ${queue.length} clips into 1 video across demos` : `可将队列中不同 Demo 的 ${queue.length} 条视频拼接为 1 个 MP4`}
                  </span>
                )}
                {queue.length >= 2 && (mergeableGroups.length !== 1 || mergeableGroups[0].items.length < queue.length) ? (
                  <button
                    type="button"
                    onClick={() => handleMerge(queue.map((it) => it.id), { forceCrossDemo: true })}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-cs2-violet-border bg-cs2-violet-surface/80 px-2.5 text-[11px] font-semibold text-cs2-violet-on-surface transition-opacity hover:opacity-90"
                  >
                    <Link2 className="h-3 w-3" aria-hidden />
                    {en ? `Stitch all ${queue.length}` : `跨局拼接全部 ${queue.length} 段`}
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {queue.length === 0 ? (
                <div className="flex min-h-full flex-col items-center justify-center gap-2 px-4 py-4 text-center">
                  <p className="text-xs font-medium text-cs2-text-secondary">
                    {en ? "No waiting clips in queue" : "暂无待录任务"}
                  </p>
                  <p className="text-[11px] text-cs2-text-muted">
                    {en ? "Add more clips anytime; they will wait here after the current batch." : "可前往 Demo 库继续选片，新任务会排在这里等待录制。"}
                  </p>
                  <Link className="text-xs font-semibold text-cs2-accent hover:underline" to="/library">
                    {en ? "Open library →" : "去 Demo 库选片 →"}
                  </Link>
                </div>
              ) : filteredQueue.length === 0 ? (
                <div className="flex min-h-full flex-col items-center justify-center px-4 py-4 text-center">
                  <Search className="h-6 w-6 text-cs2-text-muted/40" />
                  <p className="mt-2 text-xs font-semibold text-cs2-text-secondary">{t("queue.filterEmptyTitle")}</p>
                  <p className="mt-1 text-[11px] text-cs2-text-muted">{t("queue.filterEmptyHint")}</p>
                </div>
              ) : (
                <ul className="min-h-full space-y-0.5"
                  onDragOver={e=>handleQueueDrag(e,false)}
                  onDragLeave={e=>{ if (!e.currentTarget.contains(e.relatedTarget)) setDropTargetIndex(null); }}
                  onDrop={e=>handleQueueDrag(e,true)}>
                  {filteredQueue.map(({ item: it, index: i }, visibleIdx) => {
                    const nextVisible = filteredQueue[visibleIdx + 1]?.item;
                    const sameDemoMerge = !s.batchRecording && nextVisible && canMergePair(it, nextVisible);
                    const crossDemoMerge = !s.batchRecording && !sameDemoMerge && nextVisible && canCrossDemoMergePair(it, nextVisible);
                    return (
                    <li
                      key={it.id}
                      ref={selectedId === it.id ? selectedRow : null}
                      data-index={i}
                      data-insert={dropTargetIndex?.index===i ? (dropTargetIndex.after?"bottom":"top") : undefined}
                      className={"rounded-lg transition-opacity " + (dragSourceIndex===i?"opacity-50":"")}
                    >
                      <QueueWorkspaceRow
                        item={it}
                        hasSimilar={!!similar[it.id]?.length}
                        priorityIndex={i + 1}
                        queueIndex={i}
                        dragReorderEnabled={canReorder}
                        onReorderDragStart={() => handleReorderDragStart(i)}
                        onReorderDragEnd={handleReorderDragEnd}
                        selected={selectedId === it.id}
                        onSelect={() => setSelectedId(it.id)}
                        onRemove={() => s.removeFromQueue(it.id)}
                        onUnmerge={() => handleUnmerge(it.id)}
                        globalPacing={globalPacing}
                      />
                      {sameDemoMerge || crossDemoMerge ? (
                        <div className="relative my-0.5 flex items-center justify-center">
                          <span
                            aria-hidden
                            className={`absolute inset-x-6 border-t border-dashed ${
                              sameDemoMerge ? "border-cs2-accent/35" : "border-cs2-violet-border/70"
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => handleMerge([it.id, nextVisible.id])}
                            className={`relative z-[1] inline-flex h-5 items-center gap-1 rounded-full border bg-cs2-bg-card px-2 text-[10.5px] font-semibold transition-colors ${
                              sameDemoMerge
                                ? "border-cs2-accent/45 text-cs2-accent hover:bg-cs2-accent hover:text-cs2-text-on-accent"
                                : "border-cs2-violet-border text-cs2-violet-on-surface hover:bg-cs2-violet-surface"
                            }`}
                          >
                            <Link2 className="h-2.5 w-2.5" aria-hidden />
                            {sameDemoMerge
                              ? (en ? "Same-demo merge" : "同局融合为 1 个视频")
                              : (en ? "Cross-demo stitch" : "跨局拼接为 1 个视频")}
                          </button>
                        </div>
                      ) : null}
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
            </>
            ) : null}
            </div>

            {/* 上下窗格拖拽分割条 / 间距 */}
            {activeBatch.length > 0 && !activeCollapsed && !waitingCollapsed ? (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={en ? "Resize waiting and recording panes" : "拖拽调节上下窗格大小（双击重置）"}
                title={en ? "Drag to resize · Double-click to reset" : "上下拖拽调节大小，双击恢复默认"}
                tabIndex={0}
                data-testid="queue-pane-resizer"
                onPointerDown={handleSplitPointerDown}
                onDoubleClick={resetSplitRatio}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    chooseRows("custom");
                    setSplitRatio((prev) => {
                      const next = Math.min(0.8, Math.max(0.2, prev + (e.key === "ArrowUp" ? -0.05 : 0.05)));
                      try { localStorage.setItem(SPLIT_RATIO_KEY, String(next)); } catch { /* ignore */ }
                      return next;
                    });
                  }
                }}
                className="group flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center focus-visible:outline-none"
              >
                <span
                  className={
                    "h-1 w-10 rounded-full transition-colors " +
                    (resizingSplit
                      ? "bg-cs2-accent"
                      : "bg-cs2-border group-hover:bg-cs2-accent/70 group-focus-visible:bg-cs2-accent")
                  }
                />
              </div>
            ) : (
              <div className="h-2 shrink-0" aria-hidden />
            )}

            {/* 下小窗格：正在录制 */}
            <div
              data-testid="recording-active-batch-section"
              style={
                !activeCollapsed && activeBatch.length > 0 && !waitingCollapsed
                  ? rowMode === "custom"
                    ? { flex: (1 - splitRatio) + " 1 0%" }
                    : { flex: "0 0 auto", height: 116 + 58 * ((rowMode === "one" ? 1 : activeBatch.length) - 1), maxHeight: "calc(100% - 132px)" }
                  : !activeCollapsed && activeBatch.length > 0 && waitingCollapsed
                    ? { flex: "1 1 0%" }
                    : undefined
              }
              className={
                "flex min-h-0 flex-col overflow-hidden rounded-[10px] border bg-cs2-bg-card " +
                (activeBatch.length > 0
                  ? "border-cs2-accent/35"
                  : "border-cs2-border-subtle") +
                (activeCollapsed || activeBatch.length === 0 ? " shrink-0" : " min-h-[116px]")
              }
            >
              <div
                className={
                  "flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-xs " +
                  (activeBatch.length > 0 ? "bg-cs2-accent/5 " : "") +
                  (!activeCollapsed && activeBatch.length > 0 ? "border-b border-cs2-accent/20" : "")
                }
              >
                <span className={"inline-flex min-w-0 items-center gap-1.5 font-semibold " + (activeBatch.length > 0 ? "text-cs2-accent" : "text-cs2-text-muted")}>
                  <Radio size={13} className={activeBatch.length > 0 ? "shrink-0 animate-pulse" : "shrink-0 opacity-60"} aria-hidden />
                  <span className="truncate">{en ? "Recording now" : "正在录制"}</span>
                  <span className={
                    "rounded px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums " +
                    (activeBatch.length > 0 ? "bg-cs2-accent/15 text-cs2-accent" : "bg-cs2-bg-input text-cs2-text-muted")
                  }>
                    {activeBatch.length}
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeBatch.length > 0 && !activeCollapsed && !waitingCollapsed && (
                    <div role="group" aria-label={en ? "Visible recording rows" : "录制显示行数"} className="flex h-6 items-center rounded-md border border-cs2-border-subtle bg-cs2-bg-card p-0.5">
                      {["one", "multi"].map(mode => (
                        <button type="button" key={mode} aria-pressed={rowMode === mode}
                          onClick={() => chooseRows(mode)}
                          className="h-full rounded px-1.5 text-[11px] text-cs2-text-secondary hover:bg-cs2-bg-hover aria-pressed:bg-cs2-accent-soft aria-pressed:text-cs2-accent">
                          {mode === "one" ? (en ? "One" : "一格") : (en ? "Multi" : "多格")}
                        </button>
                      ))}
                    </div>
                  )}
                  {activeBatch.length > 0 ? (
                    <button
                      type="button"
                      disabled={s.recordingAbortRequested}
                      onClick={() => void s.handleAbortBatchRecording?.()}
                      data-testid="abort-active-batch-button"
                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-cs2-rose-border/70 bg-cs2-bg-card px-2 text-[11px] font-semibold text-cs2-rose-on-surface transition-colors hover:bg-cs2-rose-surface disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Square size={10} aria-hidden />
                      {s.recordingAbortRequested ? (en ? "Stopping…" : "停止中…") : (en ? "Interrupt" : "中断")}
                    </button>
                  ) : null}
                  {activeBatch.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveCollapsed((v) => !v)}
                      aria-expanded={!activeCollapsed}
                      aria-label={activeCollapsed ? (en ? "Expand recording pane" : "展开正在录制") : (en ? "Collapse recording pane" : "收起正在录制")}
                      title={activeCollapsed ? (en ? "Expand" : "展开") : (en ? "Collapse" : "收起")}
                      data-testid="toggle-active-pane"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                    >
                      {activeCollapsed ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
                    </button>
                  ) : null}
                </div>
              </div>
              {!activeCollapsed && activeBatch.length > 0 ? (
                <div className="mt-1.5 mb-2.5 min-h-0 flex-1 overflow-y-auto px-1.5 snap-y snap-proximity">
                  <ul className="space-y-0.5 [&>li]:snap-start [&>li>div]:h-14">
                    {activeBatch.map((it, idx) => (
                      <li
                        key={it.id}
                        ref={selectedId === it.id ? selectedRow : null}
                        className="rounded-lg"
                      >
                        <QueueWorkspaceRow
                          item={it}
                          priorityIndex={idx + 1}
                          queueIndex={idx}
                          activeRecording
                          dragReorderEnabled={false}
                          selected={selectedId === it.id}
                          onSelect={() => setSelectedId(it.id)}
                          globalPacing={globalPacing}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </section>

          <section
            data-testid="recording-queue-inspector-card"
            aria-label={t("queue.editorTitle")}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-cs2-border-subtle bg-cs2-bg-card"
          >
            <QueueInspectorPanel
              selectedItem={selectedItem}
              similar={similar[selectedId]}
              saveReplayHold={s.saveReplayHold}
              canSelectKills={canSelectKills}
              canEditSegments={canEditSegments}
              activeRecording={isSelectedActive}
              onAbort={s.handleAbortBatchRecording}
              abortRequested={s.recordingAbortRequested}
              disabled={isSelectedActive}
              hasPrev={!isSelectedActive && visibleIndex > 0}
              hasNext={!isSelectedActive && visibleIndex >= 0 && visibleIndex < filteredQueue.length - 1}
              onPrev={() => selectRelative(-1)}
              onNext={() => selectRelative(1)}
              onRemove={() => selectedItem && !isSelectedActive && s.removeFromQueue(selectedItem.id)}
              onUnmerge={() => selectedItem && !isSelectedActive && handleUnmerge(selectedItem.id)}
            />
          </section>
        </div>
      )}

      {!s.batchRecording && queue.some((item) => item.returnedFromFailure) && (
        <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-cs2-amber-border bg-cs2-amber-surface px-3 py-2 text-xs text-cs2-amber-on-surface">
          <span>{t("queue.returnedNotice", { n: queue.filter((item) => item.returnedFromFailure).length })}</span>
          <button
            type="button"
            className="shrink-0 font-semibold hover:underline"
            onClick={() => useRecordingQueue.setState(({ queue: current }) => ({
              queue: current.filter((item) => !item.returnedFromFailure),
            }))}
          >
            {t("queue.removeReturned")}
          </button>
        </div>
      )}
      <RecordingControlDock
        queueLength={queue.length}
        totalEstimateSec={totalEstimateSec}
        batchRecording={s.batchRecording}
        onStart={
          s.batchRecording
            ? (queue.length > 0 ? () => setBusyDialogOpen(true) : s.showProgress)
            : async () => {
                await pendingToolsSaveRef.current.catch(() => {});
                return s.openBatchWarmup({ engine, fps: hlaeFps, frameLayout });
              }
        }
        onStartBlocked={(reason) => {
          s.setProgressText?.(reason, { isError: true, loading: false, autoDismissMs: 5000 });
        }}
        captureSettings={supportsHlae ? {
          engine,
          setEngine: chooseEngine,
          hlaeFps,
          setHlaeFps: (value) => updateCapture("fps", value),
          frameLayout,
          setFrameLayout: (value) => updateCapture("frame_layout", value),
          onSaveDefault: savedCapture ? saveCapture : undefined,
          matchesDefault, savingDefault: savingCapture, saveError: captureSaveError,
        } : null}
        mapAppearance={s.setRecordingMapMaterial || s.setRecordingWeatherEffect ? {
          value: mapAppearanceValue,
          onChange: changeMapAppearance,
          disabled: s.batchRecording,
          warning: mapAppearanceWarning,
        } : null}
        onAbort={s.handleAbortBatchRecording}
        abortRequested={s.recordingAbortRequested}
        onClear={handleClear}
        steamRunning={steamRunning}
        waitingDrafts={queue.some(q=>q.manualStart)}
        nextScheduled={nextScheduled}
        onScheduleNext={() => useRecordingQueue.setState({ recordNextIds: nextScheduled ? [] : queue.map(q => q.id) })}
        autoNext={autoNext}
        onToggleAutoNext={(value) => updateRecordingPref("autoNext", value)}
        disabledStart={queue.length === 0 || s.batchRecording || obsPending || steamRunning !== true || (engine === "obs" && ["restart", "reopen", "missing"].includes(setup.phase))}
        disabledStartReason={
          steamRunning === false
            ? (en ? "Open and sign in to Steam first" : "请先启动并登录 Steam")
            : steamRunning === null
              ? (en ? "Checking Steam status…" : "正在检测 Steam 状态…")
              : steamRunning === "unknown"
                ? (en ? "Steam status unknown, retrying…" : "暂无法确认 Steam 状态，正在重试")
                : queue.length === 0
                  ? (en ? "Add at least 1 clip to the queue" : "请先添加至少 1 个录制片段")
                  : obsPending
                    ? (en ? "Connecting or calibrating OBS…" : "正在连接或校准 OBS…")
                    : engine === "obs" && setup.phase === "missing"
                      ? (en ? "OBS not found. Install OBS or switch to HLAE." : "未检测到 OBS，请先安装或切换内置 HLAE")
                      : engine === "obs" && setup.phase === "restart"
                        ? (en ? "Restart OBS to apply settings" : "请先重启 OBS 使配置生效")
                        : engine === "obs" && setup.phase === "reopen"
                          ? (en ? "Reopen OBS to continue" : "请先重新打开 OBS")
                          : ""
        }
      >
        <RecordingTools shell={s} engine={engine} trackSave={trackToolSave} />
      </RecordingControlDock>

      {busyDialogOpen && s.batchRecording ? (
        <Modal
          open
          fillHeight={false}
          maxWidth="max-w-md"
          title={en ? "Recording already in progress" : "上一批正在录制中"}
          onClose={() => setBusyDialogOpen(false)}
        >
          <div className="space-y-4 px-5 py-4 text-xs text-cs2-text-secondary">
            <p className="leading-relaxed text-cs2-text-primary">
              {en
                ? `There are currently ${activeBatch.length} clip(s) recording, and ${queue.length} more clip(s) waiting in the queue.`
                : `当前上一批还有 ${activeBatch.length} 个任务正在录制中，待录队列中还有 ${queue.length} 个任务需要录制。`}
            </p>
            <p className="leading-relaxed text-cs2-text-muted">
              {autoNext
                ? (en
                    ? "Auto-continue is currently ON. New clips will start automatically when the current batch finishes."
                    : "已开启「录完自动接续」，当前批次结束后会自动开始录制队列中的新任务。")
                : (en
                    ? "Auto-continue is OFF. Waiting clips will stay in the queue until you start them manually."
                    : "当前未开启自动接续，新任务会安心留在待录队列中，不会自动开录。")}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={s.recordingAbortRequested}
                onClick={() => {
                  setBusyDialogOpen(false);
                  void s.handleAbortBatchRecording?.();
                }}
                className="rounded-md border border-cs2-rose-border/70 px-3 py-1.5 font-semibold text-cs2-rose-on-surface hover:bg-cs2-rose-surface disabled:opacity-50"
              >
                {en ? "Interrupt current" : "中断当前录制"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setBusyDialogOpen(false);
                  s.showProgress?.();
                }}
                className="rounded-md border border-cs2-border px-3 py-1.5 font-semibold text-cs2-text-secondary hover:border-cs2-accent hover:text-cs2-accent"
              >
                {en ? "View progress" : "查看进度"}
              </button>
              <button
                type="button"
                onClick={() => {
                  updateRecordingPref("autoNext", false);
                  setBusyDialogOpen(false);
                }}
                className="rounded-md border border-cs2-border px-3 py-1.5 font-semibold text-cs2-text-primary hover:bg-cs2-bg-hover"
              >
                {en ? "Record manually later" : "稍后手动录制"}
              </button>
              <button
                type="button"
                onClick={() => {
                  updateRecordingPref("autoNext", !autoNext);
                  setBusyDialogOpen(false);
                }}
                className="rounded-md bg-cs2-accent px-3 py-1.5 font-bold text-cs2-text-on-accent hover:bg-cs2-accent-light"
              >
                {autoNext
                  ? (en ? "Turn off auto-continue" : "关闭自动接续")
                  : (en ? "Auto-record when finished" : "录完自动接续")}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
    </PageContainer>
    </div>
    </RoundCompilationPlansContext.Provider>
  );
}
