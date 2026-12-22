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
import QueueWorkspaceRow from "../components/recordingQueue/QueueWorkspaceRow";
import QueueInspectorPanel from "../components/recordingQueue/QueueInspectorPanel";
import QueueGlobalPacingPanel, { QueueDefaultsSummary } from "../components/recordingQueue/QueueGlobalPacingPanel";
import RecordingControlDock from "../components/recordingQueue/RecordingControlDock";
import RecordingQueueEmptyState from "../components/recordingQueue/RecordingQueueEmptyState";
import { RecordAgainPolicyBanner } from "../components/montage/RecordAgainPolicyBanner";
import PageContainer from "../components/PageContainer";
import { Search } from "lucide-react";
import { Segmented } from "./settings/SettingsControls.jsx";
import { isTimelineSourceClip } from "../utils/montageUtils";
import { RoundCompilationPlansContext, useRoundCompilationPlans } from "../recording/useRoundCompilationPlans";

const DEFAULT_CAPTURE = { engine: "obs", fps: 120, frame_layout: "source" };
const introKey = "atelier.recording.intro.seen.v1";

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
  const queue = s.queue;

  const selectedId = useRecordingQueue(st=>st.focusId);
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
  const supportsHlae = typeof __APP_VERSION__ === "string" && __APP_VERSION__.includes("-atelier.");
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
  const [canSelectKills, setCanSelectKills] = useState(false);
  const [canEditSegments, setCanEditSegments] = useState(false);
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
      setCanSelectKills(data?.queue_kill_selection === true);
      setCanEditSegments(data?.queue_segment_editing === true);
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
    if (queue.length === 0) {
      setSelectedId(null);
      return;
    }
    const stillThere = selectedId && queue.some((q) => q.id === selectedId);
    if (!stillThere) {
      setSelectedId(queue[0].id);
    }
  }, [queue, selectedId]);

  const handleClear = () => {
    s.clearQueue();
    setSelectedId(null);
  };

  const totalEstimateSec = useMemo(
    () => estimateQueueTotalSeconds(queue, globalPacing, roundPlans),
    [queue, globalPacing, roundPlans]
  );
  const povN = useMemo(() => countPovSegments(queue), [queue]);
  const demoN = useMemo(() => uniqueDemoCount(queue), [queue]);

  const selectedItem = useMemo(
    () => (selectedId ? queue.find((q) => q.id === selectedId) ?? null : null),
    [queue, selectedId]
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

  const filterActive = Boolean(query.trim()) || categoryFilter !== "all";
  const canReorder = queue.length > 1 && !filterActive;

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
        className="flex shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-2 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card/90 backdrop-blur-md px-3.5 py-2.5 min-[1600px]:px-5 min-[1600px]:py-3.5"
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
          <Link to="/settings?tab=video">{en ? "Compare & set up" : "方式对比与配置"}</Link>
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
          <button
            type="button"
            disabled={checkingQuickStatus}
            onClick={() => void fetchQuickCheck(true)}
            className="font-semibold text-cs2-accent hover:underline disabled:opacity-50"
          >
            {checkingQuickStatus ? (en ? "Checking..." : "检测中...") : (en ? "Re-check Steam" : "重新检测")}
          </button>
        </div>
      )}
      {supportsHlae && engine === "hlae" && showIntro && (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-cs2-accent/25 bg-cs2-accent/5 px-3 py-2 text-xs">
          <p className="leading-relaxed text-cs2-text-secondary">
            <strong className="text-cs2-accent">{en ? "Built-in HLAE works without OBS. " : "内置 HLAE 可直接录制，无需安装 OBS。"}</strong>
            {en ? "Use OBS for custom scenes and audio tracks." : "OBS 适合自定义场景和音轨，在下方切换，或点击「方式对比与配置」查看步骤。"}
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
        <div data-testid="recording-queue-search-card" className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card/90 backdrop-blur-md p-2.5">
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

      {queue.length === 0 ? (
        <section data-testid="recording-queue-list-card" className="ra-empty-queue min-h-0 flex-1 overflow-y-auto">
          {s.batchRecording ? <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-cs2-border bg-cs2-bg-card text-sm">
            <strong>{en ? "Recording" : "正在录制"} · {s.recordingEngine?.toUpperCase()} × {s.activeBatch?.length}</strong>
            <p className="text-xs text-cs2-text-muted">{en ? "Add more clips from the library while recording." : "可以继续去 Demo 库选片，新片段会排在当前批次之后。"}</p>
            <Link className="font-semibold text-cs2-accent" to="/library">{en ? "Open library" : "去 Demo 库选片 →"}</Link>
          </div> : <RecordingQueueEmptyState />}
        </section>
      ) : (
        <div className="ra-workspace flex min-h-0 flex-1 flex-col gap-3 overflow-hidden lg:flex-row">
          <section
            data-testid="recording-queue-list-card"
            aria-label={t("queue.listTitle")}
            className="flex max-h-[45vh] min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-[10px] border border-cs2-border-subtle bg-cs2-bg-card lg:max-h-none lg:w-[400px]"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-cs2-border-subtle px-3.5 py-2.5 text-xs text-cs2-text-muted">
              <span className="min-w-0 truncate">
                {filterActive ? t("queue.reorderFilterHint") : canReorder ? t("queue.reorderHintShort") : t("queue.listTitle")}
              </span>
              <span className="shrink-0 font-mono tabular-nums">
                {t("queue.filterCount", { shown: filteredQueue.length, total: queue.length })}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {filteredQueue.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center text-center">
                  <Search className="h-6 w-6 text-cs2-text-muted/40" />
                  <p className="mt-2 text-xs font-semibold text-cs2-text-secondary">{t("queue.filterEmptyTitle")}</p>
                  <p className="mt-1 text-[11px] text-cs2-text-muted">{t("queue.filterEmptyHint")}</p>
                </div>
              ) : (
                <ul className="min-h-full space-y-0.5"
                  onDragOver={e=>handleQueueDrag(e,false)}
                  onDragLeave={e=>{ if (!e.currentTarget.contains(e.relatedTarget)) setDropTargetIndex(null); }}
                  onDrop={e=>handleQueueDrag(e,true)}>
                  {filteredQueue.map(({ item: it, index: i }) => (
                    <li
                      key={it.id}
                      data-index={i}
                      data-insert={dropTargetIndex?.index===i ? (dropTargetIndex.after?"bottom":"top") : undefined}
                      className={"rounded-lg transition-opacity " + (dragSourceIndex===i?"opacity-50":"")}
                    >
                      <QueueWorkspaceRow
                        item={it}
                        priorityIndex={i + 1}
                        queueIndex={i}
                        dragReorderEnabled={canReorder}
                        onReorderDragStart={() => handleReorderDragStart(i)}
                        onReorderDragEnd={handleReorderDragEnd}
                        selected={selectedId === it.id}
                        onSelect={() => setSelectedId(it.id)}
                        onRemove={() => s.removeFromQueue(it.id)}
                        globalPacing={globalPacing}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section
            data-testid="recording-queue-inspector-card"
            aria-label={t("queue.editorTitle")}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-cs2-border-subtle bg-cs2-bg-card"
          >
            <QueueInspectorPanel
              selectedItem={selectedItem}
              saveReplayHold={s.saveReplayHold}
              canSelectKills={canSelectKills}
              canEditSegments={canEditSegments}
              disabled={false}
              hasPrev={visibleIndex > 0}
              hasNext={visibleIndex >= 0 && visibleIndex < filteredQueue.length - 1}
              onPrev={() => selectRelative(-1)}
              onNext={() => selectRelative(1)}
              onRemove={() => selectedItem && s.removeFromQueue(selectedItem.id)}
            />
          </section>
        </div>
      )}

      <RecordingControlDock
        queueLength={queue.length}
        totalEstimateSec={totalEstimateSec}
        batchRecording={s.batchRecording}
        onStart={s.batchRecording ? s.showProgress : async () => {
          await pendingToolsSaveRef.current.catch(() => {});
          return s.openBatchWarmup({ engine, fps: hlaeFps, frameLayout });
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
        onAbort={s.handleAbortBatchRecording}
        abortRequested={s.recordingAbortRequested}
        onClear={handleClear}
        steamRunning={steamRunning}
        autoNext={autoNext}
        onToggleAutoNext={(value) => updateRecordingPref("autoNext", value)}
        disabledStart={queue.length === 0 || s.batchRecording || obsPending || steamRunning !== true || (engine === "obs" && ["restart", "reopen", "missing"].includes(setup.phase))}
      >
        <RecordingTools shell={s} engine={engine} trackSave={trackToolSave} />
      </RecordingControlDock>
    </div>
    </PageContainer>
    </div>
    </RoundCompilationPlansContext.Provider>
  );
}
