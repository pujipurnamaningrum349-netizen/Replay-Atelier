import { isAtelierBuild } from "./utils/atelierBuild";
import { analysisContextFromRecord, resolveAnalysisPlayerKey } from "./utils/recordAgain";
import { useOpenRecordingEditor } from "./hooks/useOpenRecordingEditor";
import { registerRoutePreloader } from "./utils/routePreload.js";
import { useVisitActive, useWorkspaceOverlays } from "./hooks/useWorkspaceOverlays";
import { useAutomaticUpdates } from "./hooks/useAutomaticUpdates";
import FirstSetupNotice from "./components/FirstSetupNotice";
import { useMontageStore } from "./stores/montageStore";
import { applyDemoAnalysisView } from "./features/demo-analysis/state/analysisSession";
import { replayHolds } from "./utils/recordingPacing";
import { lazy, Suspense, useLayoutEffect, useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from "react-router-dom";
import ContextualReturnActions from "./components/ui/ContextualReturnActions.jsx";
import WorkspaceBounds from "./components/ui/WorkspaceBounds.jsx";
import { AppShellProvider } from "./context/AppShellContext";
import { useAppAnnouncements } from "./hooks/useAppAnnouncements.js";
import { useStartupNavigation } from "./hooks/useStartupNavigation.js";
import UpdateCheckModal from "./components/UpdateCheckModal";
import RecordingBlockedDialog from "./components/RecordingBlockedDialog";
import RecordingResultModal from "./components/recordingQueue/RecordingResultModal";
import RecordingProgressModal from "./components/recordingQueue/RecordingProgressModal";
import RecordingStrip from "./components/recordingQueue/RecordingStrip";
import RecordWarmupModal from "./components/RecordWarmupModal";
import ProgressBar from "./components/ProgressBar";
import BatchLoadErrorModal from "./components/BatchLoadErrorModal";
import DemoLoadingCopy from "./components/DemoLoadingCopy";
import Cs2LoadingAnimation from "./components/Cs2LoadingAnimation.jsx";
import RenderBoundary, { isChunkLoadError, tryAutoReloadForChunkError } from "./components/RenderBoundary.jsx";
import StartupLoadingOverlay from "./components/StartupLoadingOverlay.jsx";
import { useRecordingQueue } from "./stores/recordingQueueStore";
import { useLocaleStore } from "./i18n/localeStore";
import { useT } from "./i18n/useT.js";
import { ensureClientClipUidsOnClips } from "./utils/clipClientUid";
import {
  isFreezeToDeathCompilation,
} from "./utils/freezeToDeathRoundFilter";
import SettingNotice from "./components/SettingNotice";
import { reportSetting } from "./stores/settingNotice";
import { progressToastShowsBusy } from "./utils/progressToast";
import { findLocalDemoPlayer, playerIdentityKey } from "./utils/playerIdentity.js";
import {
  normalizeRecordingSkyboxId,
  RECORDING_SKYBOX_RESET_EVENT,
} from "./utils/recordingSkybox.js";
import {
  DEFAULT_RECORDING_MAP_MATERIAL,
  normalizeRecordingMapMaterialId,
  RAIN_PUDDLES_MAP_MATERIAL,
} from "./utils/recordingMapMaterial.js";
import {
  DEFAULT_RECORDING_WEATHER_EFFECT,
  normalizeRecordingWeatherEffectId,
  RAIN_RECORDING_WEATHER_EFFECT,
  usesRainSkybox,
} from "./utils/recordingWeatherEffect.js";
import { useDemoAnalysisWorkflows } from "./features/demo-analysis/useDemoAnalysisWorkflows";
import { useDemoLibraryController } from "./features/demo-library/useDemoLibraryController";
import { useClipQueueActions } from "./features/recording-queue/useClipQueueActions";
import { useRecordingSessionController } from "./features/recording-queue/useRecordingSessionController";
import { shouldCheckAppUpdates } from "./utils/shouldCheckAppUpdates";
import { createDesktopUpdateCheck } from "./utils/desktopUpdater";
import { desktopBridge } from "./desktop/desktopBridge.js";
import { displayVersion } from "./utils/appVersion.js";
import API from "./api/api";

import CustomTitleBar from "./components/CustomTitleBar";
import SidebarNav from "./components/SidebarNav";

let isBatchRecordingActive = false;

function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (error) {
      if (isChunkLoadError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        try {
          return await importer();
        } catch (retryError) {
          if (!isBatchRecordingActive) {
            tryAutoReloadForChunkError();
          }
          throw retryError;
        }
      }
      throw error;
    }
  });
}

const guideImporter = () => import("./pages/GuidePage");
const demoLibraryImporter = () => import("./features/demo-library/DemoLibraryPage");
const demoAnalysisImporter = () => import("./features/demo-analysis/DemoAnalysisPage");
const recordingQueueImporter = () => import("./pages/RecordingQueuePage");
const montageWorkbenchImporter = () => import("./pages/MontageWorkbenchPage");
const generatedMediaImporter = () => import("./pages/GeneratedMediaPage");
const liteCutEditorImporter = () => import("./features/lite-cut/pages/LiteCutEditorPage");
const liteCutExportImporter = () => import("./features/lite-cut/pages/LiteCutExportPage");
const recordingParamsImporter = () => import("./pages/RecordingParamsPage");
const settingsImporter = () => import("./pages/SettingsPage");
const playerGameConfigImporter = () => import("./pages/PlayerGameConfigPage");
const matchHistoryImporter = () => import("./pages/MatchHistoryPage");
const obsAiTuningPreviewImporter = () => import("./pages/ObsAiTuningPreviewPage");
const obsAiEntryPreviewImporter = () => import("./pages/ObsAiEntryPreviewPage");
const cosmeticsWorkshopImporter = () => import("./features/cosmetics-workshop/CosmeticsWorkshopPage");
const getProImporter = () => import("./pages/GetProPage");

const ROUTE_IMPORTERS = [
  ["/", guideImporter],
  ["/library", demoLibraryImporter],
  ["/analysis", demoAnalysisImporter],
  ["/queue", recordingQueueImporter],
  ["/montage", montageWorkbenchImporter],
  ["/generated-media", generatedMediaImporter],
  ["/collections", generatedMediaImporter],
  ["/lite-cut", liteCutEditorImporter],
  ["/lite-cut/export", liteCutExportImporter],
  ["/params", recordingParamsImporter],
  ["/settings", settingsImporter],
  ["/player-game-config", playerGameConfigImporter],
  ["/match-history", matchHistoryImporter],
  ["/obs-ai-preview", obsAiTuningPreviewImporter],
  ["/obs-ai-entry-preview", obsAiEntryPreviewImporter],
  ["/cosmetics-workshop", cosmeticsWorkshopImporter],
  ["/pro", getProImporter],
];
for (const [routePath, importer] of ROUTE_IMPORTERS) {
  registerRoutePreloader(routePath, importer);
}

const GuidePage = lazyWithRetry(guideImporter);
const DemoLibraryPage = lazyWithRetry(demoLibraryImporter);
const DemoAnalysisPage = lazyWithRetry(demoAnalysisImporter);
const RecordingQueuePage = lazyWithRetry(recordingQueueImporter);
const MontageWorkbenchPage = lazyWithRetry(montageWorkbenchImporter);
const GeneratedMediaPage = lazyWithRetry(generatedMediaImporter);
const LiteCutEditorPage = lazyWithRetry(liteCutEditorImporter);
const LiteCutExportPage = lazyWithRetry(liteCutExportImporter);
const RecordingParamsPage = lazyWithRetry(recordingParamsImporter);
const SettingsPage = lazyWithRetry(settingsImporter);
const PlayerGameConfigPage = lazyWithRetry(playerGameConfigImporter);
const MatchHistoryPage = lazyWithRetry(matchHistoryImporter);
const ObsAiTuningPreviewPage = lazyWithRetry(obsAiTuningPreviewImporter);
const ObsAiEntryPreviewPage = lazyWithRetry(obsAiEntryPreviewImporter);
const CosmeticsWorkshopPage = lazyWithRetry(cosmeticsWorkshopImporter);
const GetProPage = lazyWithRetry(getProImporter);

const DEFAULT_CS2_EXTRA_LAUNCH_ARGS = "-fullscreen";

function ensureDefaultCs2FullscreenArg(value) {
  const text = String(value ?? "").trim();
  if (!text) return DEFAULT_CS2_EXTRA_LAUNCH_ARGS;
  if (/(?:^|\s)-fullscreen(?=$|\s)/i.test(text)) return text;
  return `${text}\n${DEFAULT_CS2_EXTRA_LAUNCH_ARGS}`;
}

import { useWorkshopComponent } from "./hooks/useWorkshopComponent.js";
import { useLibraryAccounts } from "./features/demo-library/useLibraryAccounts.js";
import { useObsSetup } from "./stores/obsSetup.js";
import { useWorkspaceNavigationStore } from "./stores/workspaceNavigationStore.js";
export default function App() {
  const workshopInstalled = useWorkshopComponent();
  useStartupNavigation();
  const navigate = useNavigate();
  const location = useLocation();
  const openRecordingEditor = useOpenRecordingEditor();
  const workspaceVisit = useVisitActive(location.key);
  const navigationType = useNavigationType();
  useLayoutEffect(() => {
    useWorkspaceNavigationStore.getState().recordRouteVisit(location.pathname, location.search + location.hash, {
      type: navigationType === "REPLACE" && location.state?.workspaceReturn ? "RETURN" : navigationType,
      index: window.history.state?.idx,
      key: location.key,
    });
  }, [location, navigationType]);

  useEffect(() => {
    const onPreloadError = (event) => {
      event.preventDefault();
      if (!isBatchRecordingActive) {
        tryAutoReloadForChunkError();
      }
    };
    window.addEventListener("vite:preloadError", onPreloadError);
    return () => window.removeEventListener("vite:preloadError", onPreloadError);
  }, []);
  const t = useT();
  const locale = useLocaleStore((s) => s.locale);
  const [backendReady, setBackendReady] = useState(false);
  const [firstSetup, setFirstSetup] = useState(null);
  const closeFirstSetup = useCallback(() => setFirstSetup(null), []);
  const [autoUpdatesEnabled, setAutoUpdatesEnabled] = useState(false);
  const exportingMontage = useMontageStore(s => s.exporting);
  const announcements = useAppAnnouncements(backendReady);
  /** 后端就绪后的启动流程：先检查更新，再拉取首页配置检查 */
  const [startupInitDone, setStartupInitDone] = useState(false);
  const [startupInitPhase, setStartupInitPhase] = useState(/** @type {"update" | "config" | null} */ (null));
  const [initialQuickCheckStatus, setInitialQuickCheckStatus] = useState(null);
  const libraryAccounts = useLibraryAccounts(backendReady, location.pathname);
  const { active: localSteamId, accounts: localSteamAccounts, hydrate: hydrateAccounts } = libraryAccounts;
  const startupInitStartedRef = useRef(false);
  const startupUpdateWaitRef = useRef(/** @type {(() => void) | null} */ (null));
  const [aiMode, setAiMode] = useState(false);

  const [obsConfig, setObsConfig] = useState({ host: "localhost", port: 4455, password: "", obs_path: "" });
  /** 服务器是否已有 OBS 密码（GET /api/config 返回脱敏或本地刚保存成功） */
  const [obsHasSavedPassword, setObsHasSavedPassword] = useState(false);
  /** 用户是否正在编辑密码框（用于失焦时恢复“已保存”提示） */
  const [obsPasswordEditing, setObsPasswordEditing] = useState(false);
  const connectedObs = useObsSetup(state => state.connection?.obs);
  useEffect(() => {
    if (!connectedObs) return;
    setObsHasSavedPassword(!!connectedObs.password);
    setObsConfig(prev => ({ ...prev, ...connectedObs, password: "" }));
  }, [connectedObs]);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateModalManual, setUpdateModalManual] = useState(false);
  const updateCheckOptsRef = useRef({ manual: false, awaitDismiss: false });
  /** 当前活跃的 Tauri updater 控制器；旧控制器的迟到状态会被忽略 */
  const updateControllerRef = useRef(null);
  /** 用户点「关闭」后忽略后续 cancelled 重开弹窗 */
  const updateModalDismissedRef = useRef(false);
  const obsConfigRef = useRef(obsConfig);
  obsConfigRef.current = obsConfig;
  const obsConfigHydratedRef = useRef(false);
  /** GET /api/config 已注入录制队列全局节奏后再允许自动写回，避免覆盖用户在本页会话内的修改 */
  const [llmConfig, setLlmConfig] = useState({
    model: "",
    api_key: "",
    base_url: "",
  });

  /** @type {[Array<{ filename: string, path: string, players: any[], match_meta: any }>|null, Function]} */
  const [uploadedDemos, setUploadedDemos] = useState(null);

  /**
   * 与 uploadedDemos 等长；未解析的槽位为 null。
   * 已解析槽位结构: { players: { [playerName]: { clips, match_meta } }, demo_path, demo_filename }
   */
  const [parsedMatches, setParsedMatches] = useState(null);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const autoParseLoadedDemosRef = useRef(null);

  /** 每场 Demo 独立的多选玩家列表（索引 -> string[]） */
  const [selectedPlayers, setSelectedPlayers] = useState({});
  /** 每场「回合合集」勾选：空 → 请求里发 null（整局合规非赛后）；非空 → 只解析所选回合 */
  const [freezeToDeathRoundsByMatch, setFreezeToDeathRoundsByMatch] = useState({});

  /** 当前 Demo 正在查看的玩家 Tab（索引 -> playerName） */
  const [activePlayerTabs, setActivePlayerTabs] = useState({});

  /** 与 clip.client_clip_uid 对应（非后端 clip_id） */
  const [selectedClientClipUids, setSelectedClientClipUids] = useState(new Set());

  const [progressText, setProgressTextInner] = useState("");
  /** 底部 ProgressBar 可选行为：自动消失、跳转队列按钮 */
  const [progressToastMeta, setProgressToastMeta] = useState(null);
  const setProgressText = useCallback((value, toastMeta) => {
    if (typeof value === "function") {
      setProgressTextInner(value);
      setProgressToastMeta(null);
    } else {
      setProgressTextInner(value);
      setProgressToastMeta(toastMeta !== undefined ? toastMeta ?? null : null);
    }
  }, []);

  /** 来自 data/cs2-insight.config.json（或 CS2_INSIGHT_CONFIG），打开录制预热对话框时作为初始选项 */
  const [savedRecordWarmupDefaults, setSavedRecordWarmupDefaults] = useState(null);
  const [recordingCaptureDefaults, setRecordingCaptureDefaults] = useState(null);
  const captureWrites = useRef({ saved: null, pending: Promise.resolve(), revision: 0 });
  const [openQueueAfterEnqueue, setOpenQueueAfterEnqueue] = useState(false);
  const savedRecordWarmupDefaultsRef = useRef(null);
  const savedPacingRef = useRef({});
  const queuePacingInitializedRef = useRef(false);
  const [cs2ExtraLaunchArgs, setCs2ExtraLaunchArgs] = useState("");
  const [recordInjectConsoleLines, setRecordInjectConsoleLines] = useState("");
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [montageDrawerOpen, setMontageDrawerOpen] = useState(false);
  const [commonParamsOpen, setCommonParamsOpen] = useState(false);
  const [experimentalPovEnabled, setExperimentalPovEnabled] = useState(false);
  const [recordingSkybox, setRecordingSkybox] = useState("default");
  const [recordingMapMaterial, setRecordingMapMaterial] = useState(
    DEFAULT_RECORDING_MAP_MATERIAL,
  );
  const [recordingWeatherEffect, setRecordingWeatherEffect] = useState(
    DEFAULT_RECORDING_WEATHER_EFFECT,
  );
  const [savedMapAppearanceDefaults, setSavedMapAppearanceDefaults] = useState({
    mapMaterial: DEFAULT_RECORDING_MAP_MATERIAL,
    weatherEffect: DEFAULT_RECORDING_WEATHER_EFFECT,
  });
  useEffect(() => {
    const resetRecordingSkybox = () => setRecordingSkybox("default");
    window.addEventListener(RECORDING_SKYBOX_RESET_EVENT, resetRecordingSkybox);
    return () => window.removeEventListener(RECORDING_SKYBOX_RESET_EVENT, resetRecordingSkybox);
  }, []);
  const [obsTransitionEnabled, setObsTransitionEnabled] = useState(false);
  const [obsTransitionName, setObsTransitionName] = useState("Fade");
  const [obsTransitionDurationMs, setObsTransitionDurationMs] = useState(100);
  /** 保存或拉取配置后递增，驱动常用参数页表单重新灌入 */
  const [commonParamsRefreshKey, setCommonParamsRefreshKey] = useState(0);
  const [cs2Path, setCs2Path] = useState("");
  const [ffmpegPath, setFfmpegPath] = useState("");
  const [montageEncoder, setMontageEncoder] = useState("auto");
  const [demoWatchPaths, setDemoWatchPaths] = useState([]);
  const [demoWatchScanDepth, setDemoWatchScanDepth] = useState(2);
  const [expectedParsePlayersText, setExpectedParsePlayersText] = useState("");
  const {
    demoLibraryItems,
    libraryLoading,
    libraryScanning,
    libraryLoadingOverlay,
    setLibraryLoadingOverlay,
    libraryLoadingText,
    libraryPage,
    setLibraryPage,
    libraryHasNextPage,
    libraryTotal,
    newDownload,
    refreshCurrentView,
    selectedLibraryDemoIds,
    setSelectedLibraryDemoIds,
    libraryDemoIdsByIndex,
    setLibraryDemoIdsByIndex,
    libraryRename,
    setLibraryRename,
    libraryDeletePrompt,
    setLibraryDeletePrompt,
    librarySearchInput,
    setLibrarySearchInput,
    librarySearchQ,
    setLibrarySearchQ,
    libraryAdvFilters,
    setLibraryAdvFilters,
    libraryOrder, setLibraryOrder, indexingProgress, focusDemo, setFocusDemo,
    libraryJumpDraft,
    setLibraryJumpDraft,
    libraryPageSize,
    setLibraryPageSize,
    libraryTotalPages,
    batchLoadError,
    setBatchLoadError,
    hasLibraryAdvancedFilters,
    refreshDemoLibrary,
    handleLibrarySearchSubmit,
    handleLibraryPageJump,
    handleScanDemos,
    handleDeleteDemo,
    handleDeleteDemoFile,
    handleLibraryBatchDelete,
    handleSaveLibraryRename,
    handleLoadDemoFromLibrary,
    handleLoadSelectedLibraryDemos,
    selectLibraryPage,
    selectAllLibraryDemos,
    clearLibrarySelection,
  } = useDemoLibraryController({
    workspaceVisit,
    t,
    navigate,
    setProgressText,
    startupInitDone,
    localSteamId,
    libraryAccounts,
    libraryVisit: location.pathname === "/library" ? location.key : null,
    analysis: {
      autoParseLoadedDemosRef,
      setUploadedDemos,
      setParsedMatches,
      setCurrentMatchIndex,
      setSelectedPlayers,
      setActivePlayerTabs,
      setFreezeToDeathRoundsByMatch,
      setSelectedClientClipUids,
    },
  });
  const {
    parsing,
    parsingByIndex,
    analysisInlineProgress,
    aiReviewingPlayers,
    handleUpload,
    handleParse,
    ensurePlayerAiReview,
    resetAnalysisWorkflow,
  } = useDemoAnalysisWorkflows({
    t,
    navigate,
    setProgressText,
    setBatchLoadError,
    aiMode,
    localSteamId,
    uploadedDemos,
    setUploadedDemos,
    parsedMatches,
    setParsedMatches,
    currentMatchIndex,
    setCurrentMatchIndex,
    selectedPlayers,
    setSelectedPlayers,
    freezeToDeathRoundsByMatch,
    setFreezeToDeathRoundsByMatch,
    setActivePlayerTabs,
    setSelectedClientClipUids,
    libraryDemoIdsByIndex,
    setLibraryDemoIdsByIndex,
    autoParseLoadedDemosRef,
  });
  const [llmKeySavedOnServer, setLlmKeySavedOnServer] = useState(false);
  const llmConfigRef = useRef(llmConfig);
  llmConfigRef.current = llmConfig;

  const queueFocus = useRecordingQueue(s => s.focusId);
  const queue           = useRecordingQueue((s) => s.queue);
  const addToQueue      = useRecordingQueue((s) => s.addToQueue);
  const removeFromQueue        = useRecordingQueue((s) => s.removeFromQueue);
  const removeByClientClipUid  = useRecordingQueue((s) => s.removeByClientClipUid);
  const clearQueue             = useRecordingQueue((s) => s.clearQueue);
  const globalPacing    = useRecordingQueue((s) => s.globalPacing);

  const {
    batchRecording,
    activeBatch, minimized, setMinimized, notice, setNotice, setRecordingResultModalOpen,
    recordingEngine,
    recordingAbortRequested,
    recordingResults,
    recordingResultModalOpen,
    recordingBlockedMessage,
    recordingBlockedCode,
    recordingRecoveryPrompt,
    recordWarmupOpen,
    recordingAliasDemos,
    configBackupStatus,
    configBackupLoading,
    refreshConfigBackupStatus,
    openBatchWarmup,
    handleWarmupConfirm,
    handleRestorePlayerConfig,
    handleOpenConfigBackupDir,
    handleAbortBatchRecording,
    dismissWarmup,
    closeRecordingResults,
    clearRecordingResultsAndQueue,
    clearRecordingBlock,
  } = useRecordingSessionController({
    workspaceVisit,
    t,
    setProgressText,
    setQueueDrawerOpen,
    queue,
    clearQueue,
    obsConfig,
    uploadedDemos,
    parsedMatches,
    demoLibraryItems,
  });

  useEffect(() => {
    isBatchRecordingActive = Boolean(batchRecording);
  }, [batchRecording]);

  const currentUpload = uploadedDemos?.[currentMatchIndex] ?? null;
  const currentParsed = parsedMatches?.[currentMatchIndex] ?? null;

  // ── 当前场次已解析的玩家列表 ──
  const parsedPlayerNames = useMemo(
    () => Object.keys(currentParsed?.players ?? {}),
    [currentParsed]
  );

  const players = currentUpload?.players ?? [];
  const preferredDemoSteamId = currentUpload?.preferredSteamId || localSteamId;
  const localDemoPlayer = findLocalDemoPlayer(players, preferredDemoSteamId);
  const rosterPlayerNames = players
    .map(playerIdentityKey)
    .map((name) => String(name).trim())
    .filter(Boolean);
  const availablePlayerNames = rosterPlayerNames.length ? rosterPlayerNames : parsedPlayerNames;

  const requestedActivePlayer = String(activePlayerTabs[currentMatchIndex] ?? "").trim();
  const currentActivePlayer = availablePlayerNames.includes(requestedActivePlayer)
    ? requestedActivePlayer
    : (preferredDemoSteamId ? playerIdentityKey(localDemoPlayer) : (availablePlayerNames[0] ?? ""));

  const activePlayerData = currentParsed?.players?.[currentActivePlayer] ?? null;
  const analysisWorkspace = currentParsed?.analysis_workspace ?? null;
  const clips = activePlayerData?.clips ?? [];
  const timeline = activePlayerData?.timeline ?? null;
  const roundTimeline = activePlayerData?.round_timeline ?? null;
  const matchMeta = activePlayerData?.match_meta ?? currentUpload?.match_meta ?? null;

  const selectedPlayersList = selectedPlayers[currentMatchIndex] ?? [];
  const freezeToDeathDraft =
    freezeToDeathRoundsByMatch[currentMatchIndex] ?? { picked: [] };
  const setFreezeToDeathDraft = useCallback((next) => {
    setFreezeToDeathRoundsByMatch((prev) => ({
      ...prev,
      [currentMatchIndex]: { picked: [...(next?.picked ?? [])] },
    }));
  }, [currentMatchIndex]);

  const roundMontageMaxRounds = useMemo(
    () =>
      Math.max(
        1,
        Number(matchMeta?.total_rounds) ||
          Number(currentUpload?.match_meta?.total_rounds) ||
          24
      ),
    [matchMeta, currentUpload]
  );


  const anyDemoParsing = useMemo(
    () => parsing || Object.values(parsingByIndex).some(Boolean),
    [parsing, parsingByIndex]
  );

  const addAnalysisClipsToQueue = useCallback((items) => {
    const added = addToQueue(items, activeBatch);
    if (added && openQueueAfterEnqueue) navigate("/queue");
    return added;
  }, [addToQueue, activeBatch, navigate, openQueueAfterEnqueue]);

  const openRecordingSourceInAnalysis = useCallback(async (source) => {
    const ctx = analysisContextFromRecord(source);
    if (!ctx) {
      navigate("/analysis");
      return false;
    }
    const normPath = (value) => String(value || "").replace(/\\/g, "/").trim().toLowerCase();
    const wantedPath = normPath(ctx.demoPath);
    const wantedName = String(ctx.demoFilename || "").trim().toLowerCase();
    const wantedId = ctx.demoId != null ? Number(ctx.demoId) : null;

    const demos = Array.isArray(uploadedDemos) ? uploadedDemos : [];
    let matchIndex = demos.findIndex((demo, index) => {
      const libId = libraryDemoIdsByIndex[index] ?? demo?.id;
      if (wantedId != null && libId != null && Number(libId) === wantedId) return true;
      const dPath = normPath(demo?.path || demo?.cached_path);
      if (wantedPath && dPath && dPath === wantedPath) return true;
      const dName = String(demo?.filename || demo?.demo_filename || "").trim().toLowerCase();
      return !wantedPath && wantedName && dName === wantedName;
    });

    if (matchIndex >= 0) {
      const matchedDemo = demos[matchIndex];
      const matchedParsed = parsedMatches?.[matchIndex] ?? null;
      const playerKey = resolveAnalysisPlayerKey(
        matchedDemo?.players,
        matchedParsed?.players,
        ctx.targetPlayer,
        ctx.targetSteamId,
      );
      useWorkspaceNavigationStore.getState().setLastAnalysisContext({
        demoId: libraryDemoIdsByIndex[matchIndex] ?? matchedDemo?.id ?? wantedId ?? null,
        demoPath: matchedDemo?.path || matchedDemo?.cached_path || ctx.demoPath,
        demoFilename: matchedDemo?.filename || matchedDemo?.demo_filename || ctx.demoFilename,
        mapName: matchedDemo?.match_meta?.map_name || "",
        targetPlayer: ctx.targetPlayer || "",
        targetSteamId: ctx.targetSteamId || "",
        view: ctx.view || null,
      });
      setCurrentMatchIndex(matchIndex);
      if (playerKey) {
        setActivePlayerTabs((previous) => ({ ...previous, [matchIndex]: playerKey }));
      }
      applyDemoAnalysisView(matchedDemo, ctx.view);
      navigate("/analysis");
      return true;
    }

    let demoId = wantedId;
    let demoPath = ctx.demoPath;
    if (demoId == null && ctx.recordedClipId != null) {
      try {
        const { data } = await API.get(`/recorded-clips/${ctx.recordedClipId}/edit-source`);
        if (data?.demo_id != null) demoId = Number(data.demo_id);
        if (!demoPath && data?.path) demoPath = data.path;
      } catch {
        // Fallback cleanly to local path or demo library.
      }
    }

    if (demoId != null) {
      const loaded = await handleLoadSelectedLibraryDemos([demoId], {
        preferredPlayer: { name: ctx.targetPlayer, steamId: ctx.targetSteamId },
        analysisView: ctx.view,
      });
      return Boolean(loaded);
    }
    if (demoPath) {
      return Boolean(await handleUpload([demoPath]));
    }
    navigate("/analysis");
    return false;
  }, [
    handleLoadSelectedLibraryDemos,
    handleUpload,
    libraryDemoIdsByIndex,
    navigate,
    parsedMatches,
    setActivePlayerTabs,
    setCurrentMatchIndex,
    uploadedDemos,
  ]);

  const currentDemoFilename = currentParsed?.demo_filename ?? currentUpload?.filename ?? "";
  const {
    queuedItemsByUid,
    queuedClientClipUidsForCurrentDemo,
    selectableClipUids,
    canAddCurrentPlayerHighlights,
    canAddCurrentPlayerFails,
    handleToggleClip,
    handleSelectAll,
    handleDeselectAll,
    handleAddSelectedToQueue,
    handleAddClipToQueue,
    handleAddCurrentPlayerHighlights,
    handleAddCurrentPlayerFails,
    handleAddTimelineEventToQueue,
    handleAddTimelineRoundToQueue,
    handleAddTimelineEventsBatchToQueue,
    handleAddWeaponKillsToQueue,
    handleDequeueClip,
    handleRemoveTimelineEventFromQueue,
    handleRemoveTimelineRoundFromQueue,
  } = useClipQueueActions({
    t,
    locale,
    setProgressText,
    queue,
    addToQueue: addAnalysisClipsToQueue,
    removeFromQueue,
    removeByClientClipUid,
    uploadedDemos,
    parsedMatches,
    currentMatchIndex,
    currentParsed,
    currentActivePlayer,
    matchMeta,
    activePlayerTabs,
    selectedPlayers,
    clips,
    freezeToDeathDraft,
    selectedClientClipUids,
    setSelectedClientClipUids,
    currentDemoFilename,
  });

  // ── 确保 client_clip_uid 已注入 ──
  useEffect(() => {
    if (!parsedMatches?.length || !uploadedDemos?.length) return;
    const idx = currentMatchIndex;
    const pm = parsedMatches[idx];
    if (!pm?.players) return;
    const anyNeedsUid = Object.values(pm.players).some(
      (pd) => pd.clips?.length && !pd.clips.every((c) => c.client_clip_uid)
    );
    if (!anyNeedsUid) return;
    setParsedMatches((prev) => {
      if (!prev || prev.length !== uploadedDemos.length) return prev;
      const next = [...prev];
      const cur = next[idx];
      if (!cur?.players) return prev;
      const newPlayers = { ...cur.players };
      for (const [name, pd] of Object.entries(newPlayers)) {
        if (pd.clips?.length && !pd.clips.every((c) => c.client_clip_uid)) {
          newPlayers[name] = { ...pd, clips: ensureClientClipUidsOnClips(pd.clips) };
        }
      }
      next[idx] = { ...cur, players: newPlayers };
      return next;
    });
  }, [parsedMatches, currentMatchIndex, uploadedDemos]);

  // 切换玩家 Tab 时清空选中状态
  useEffect(() => {
    setSelectedClientClipUids(new Set());
  }, [currentActivePlayer]);

  // 回合合集勾选被清空后，取消其卡片选中（避免看起来已选却不能入队）
  useEffect(() => {
    const ftd = clips.find((c) => isFreezeToDeathCompilation(c));
    const uid = ftd?.client_clip_uid;
    if (!uid) return;
    if ((freezeToDeathDraft?.picked?.length ?? 0) > 0) return;
    setSelectedClientClipUids((prev) => {
      if (!prev.has(uid)) return prev;
      const next = new Set(prev);
      next.delete(uid);
      return next;
    });
  }, [freezeToDeathDraft?.picked, clips]);

  const matchTabsData = useMemo(() => {
    const n = uploadedDemos?.length ?? 0;
    if (!n) return [];
    return uploadedDemos.map((u, i) => {
      const p = parsedMatches?.[i];
      const firstPlayerMeta = p?.players
        ? Object.values(p.players)[0]?.match_meta
        : null;
      return {
        filename: u.filename,
        demo_filename: p?.demo_filename ?? u.filename,
        match_meta: firstPlayerMeta ?? u.match_meta,
        parsed: p != null,
      };
    });
  }, [uploadedDemos, parsedMatches]);

  const applyCommonParamsFromConfigData = useCallback((data, preserveDraft = false) => {
    if (!data || typeof data !== "object") return;
    if (data.default_record_warmup && typeof data.default_record_warmup === "object") {
      setSavedRecordWarmupDefaults(
        Array.isArray(data.default_record_warmup) ? {} : data.default_record_warmup,
      );
    } else {
      setSavedRecordWarmupDefaults({});
    }
    if (typeof data.cs2_extra_launch_args === "string") {
      setCs2ExtraLaunchArgs(data.cs2_extra_launch_args);
    }
    if (typeof data.record_inject_console_lines === "string") {
      setRecordInjectConsoleLines(data.record_inject_console_lines);
    }
    if (typeof data.obs_transition_enabled === "boolean") {
      setObsTransitionEnabled(data.obs_transition_enabled);
    }
    if (typeof data.obs_transition_name === "string") {
      setObsTransitionName(data.obs_transition_name);
    }
    if (typeof data.obs_transition_duration_ms === "number") {
      setObsTransitionDurationMs(data.obs_transition_duration_ms);
    }
    if (data.experimental && typeof data.experimental.pov_enabled === "boolean") {
      setExperimentalPovEnabled(data.experimental.pov_enabled);
    }
    if (typeof data.recording_skybox === "string") {
      setRecordingSkybox(normalizeRecordingSkyboxId(data.recording_skybox));
    }
    if (typeof data.recording_map_material === "string") {
      const legacyRain = data.recording_map_material.trim().toLowerCase()
        === RAIN_PUDDLES_MAP_MATERIAL;
      const nextMaterial = legacyRain
        ? DEFAULT_RECORDING_MAP_MATERIAL
        : normalizeRecordingMapMaterialId(data.recording_map_material);
      const nextWeather = legacyRain
        ? RAIN_RECORDING_WEATHER_EFFECT
        : normalizeRecordingWeatherEffectId(data.recording_weather_effect);
      setRecordingMapMaterial(nextMaterial);
      setRecordingWeatherEffect(nextWeather);
      setSavedMapAppearanceDefaults({ mapMaterial: nextMaterial, weatherEffect: nextWeather });
    } else if (typeof data.recording_weather_effect === "string") {
      const nextWeather = normalizeRecordingWeatherEffectId(data.recording_weather_effect);
      setRecordingWeatherEffect(nextWeather);
      setSavedMapAppearanceDefaults((prev) => ({ ...prev, weatherEffect: nextWeather }));
    }
    const savedPacing =
      data.recording_global_pacing &&
      typeof data.recording_global_pacing === "object" &&
      !Array.isArray(data.recording_global_pacing)
        ? data.recording_global_pacing
        : {};
    savedPacingRef.current = savedPacing;
    const queueStore = useRecordingQueue.getState();
    if (!preserveDraft) queueStore.hydratePresetPacing(savedPacing);
    if (!queuePacingInitializedRef.current) {
      queueStore.hydrateGlobalPacing({...savedPacing,...replayHolds(savedPacing)});
      queuePacingInitializedRef.current = true;
    }
  }, []);

  const refreshCommonParamsFromServer = useCallback(async () => {
    const { data } = await API.get("config");
    applyCommonParamsFromConfigData(data);
    setCommonParamsRefreshKey((k) => k + 1);
    return data;
  }, [applyCommonParamsFromConfigData]);

  useEffect(() => {
    let cancelled = false;
    const initialize = async () => {
      while (!cancelled) {
        try {
          const { data } = await API.get("config");
          if (cancelled) return;
          useLocaleStore.getState().hydrate(data.locale);
          hydrateAccounts(data);
          setAutoUpdatesEnabled(data.update_auto_check_on_startup !== false);
          if (data.first_setup) {
            setFirstSetup({ ...data.first_setup, watching: !!data.demo_watch_paths?.length });
          }
          captureWrites.current.saved = data.recording_capture_defaults ?? null;
          setRecordingCaptureDefaults(captureWrites.current.saved);
          setOpenQueueAfterEnqueue(data.open_queue_after_enqueue === true);
          if (data.obs) {
            const rawPw = data.obs.password ?? "";
            const masked = typeof rawPw === "string" && rawPw.startsWith("****");
            setObsHasSavedPassword(masked);
            setObsPasswordEditing(false);
            setObsConfig({
              ...data.obs,
              password: "",
            });
          }
          if (data.llm) {
            const rawKey = data.llm.api_key ?? "";
            const masked = typeof rawKey === "string" && rawKey.startsWith("****");
            setLlmKeySavedOnServer(masked);
            setLlmConfig({
              ...data.llm,
              api_key: masked ? "" : rawKey,
            });
          }
          if (typeof data.ai_mode === "boolean") setAiMode(data.ai_mode);
          if (typeof data.experimental?.pov_enabled === "boolean") {
            setExperimentalPovEnabled(data.experimental.pov_enabled);
          }
          if (data.cs2_path) setCs2Path(data.cs2_path);
          if (typeof data.ffmpeg_path === "string") setFfmpegPath(data.ffmpeg_path);
          if (typeof data.montage_encoder === "string" && data.montage_encoder.trim()) {
            setMontageEncoder(data.montage_encoder.trim().toLowerCase());
          }
          if (Array.isArray(data.demo_watch_paths)) setDemoWatchPaths(data.demo_watch_paths);
          if (Number.isInteger(data.demo_watch_scan_depth)) setDemoWatchScanDepth(data.demo_watch_scan_depth);
          if (Array.isArray(data.expected_parse_players)) {
            setExpectedParsePlayersText(data.expected_parse_players.join("\n"));
          }
          applyCommonParamsFromConfigData(data);
          setCommonParamsRefreshKey((k) => k + 1);

          obsConfigHydratedRef.current = true;
          setBackendReady(true);
          if (!desktopBridge) setStartupInitDone(true);
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    };

    initialize();
    return () => {
      cancelled = true;
    };
  }, [applyCommonParamsFromConfigData, hydrateAccounts]);

  // 录制预设自动保存，当前队列的临时节奏单独保留。

  savedRecordWarmupDefaultsRef.current = savedRecordWarmupDefaults;

  const saveReplayHold = useCallback(async patch => {
    const pacing = { ...savedPacingRef.current, ...patch };
    await API.put("/config", {recording_global_pacing:pacing});
    savedPacingRef.current = pacing;
    const store = useRecordingQueue.getState();
    store.setPresetPacing(patch);
    store.setGlobalPacing(patch);
    reportSetting(["默认录制节奏", "Default recording timing"]);
  }, []);
  const saveQueueWarmup = useCallback(async patch => {
    const next = { ...savedRecordWarmupDefaultsRef.current, ...patch };
    if (patch.pov_voice_mode) delete next.pov_voice_disabled;
    await API.put("/config", { default_record_warmup: next });
    savedRecordWarmupDefaultsRef.current = next;
    setSavedRecordWarmupDefaults(next);
  }, []);

  const saveRecordingSkybox = useCallback(async (skyboxId) => {
    const nextSkybox = normalizeRecordingSkyboxId(skyboxId);
    await API.put("config", { recording_skybox: nextSkybox });
    setRecordingSkybox(nextSkybox);
    setCommonParamsRefreshKey((k) => k + 1);
  }, []);

  const saveRecordingMapAppearanceDefault = useCallback(async (mapMaterial, weatherEffect) => {
    const nextMaterial = normalizeRecordingMapMaterialId(mapMaterial);
    const nextWeather = normalizeRecordingWeatherEffectId(weatherEffect);
    const body = {
      recording_map_material: nextMaterial,
      recording_weather_effect: nextWeather,
      ...(usesRainSkybox(nextWeather) ? { recording_skybox: "default" } : {}),
    };
    await API.put("config", body);
    setRecordingMapMaterial(nextMaterial);
    setRecordingWeatherEffect(nextWeather);
    if (usesRainSkybox(nextWeather)) {
      setRecordingSkybox("default");
    }
    setSavedMapAppearanceDefaults({ mapMaterial: nextMaterial, weatherEffect: nextWeather });
    reportSetting(["默认画面效果", "Default appearance"]);
    setCommonParamsRefreshKey((k) => k + 1);
  }, []);

  const resetRecordingMapAppearanceToDefault = useCallback(() => {
    setRecordingMapMaterial(normalizeRecordingMapMaterialId(savedMapAppearanceDefaults.mapMaterial));
    setRecordingWeatherEffect(normalizeRecordingWeatherEffectId(savedMapAppearanceDefaults.weatherEffect));
  }, [savedMapAppearanceDefaults]);

  const saveOpenQueueAfterEnqueue = useCallback(async (enabled) => {
    await API.put("/config", { open_queue_after_enqueue: enabled });
    setOpenQueueAfterEnqueue(enabled);
  }, []);

  const saveRecordingCaptureDefaults = useCallback(async (defaults) => {
    const writes = captureWrites.current;
    const revision = ++writes.revision;
    setRecordingCaptureDefaults(defaults);
    // Display the click immediately. Serialize writes so a slow earlier save
    // cannot undo a newer choice, and roll back only the latest failed save.
    const save = writes.pending.then(async () => {
      if (revision !== writes.revision) return;
      await API.put("/config", { recording_capture_defaults: defaults });
      writes.saved = defaults;
    });
    writes.pending = save.catch(() => {});
    try { await save; }
    catch (error) {
      if (revision !== writes.revision) return;
      setRecordingCaptureDefaults(writes.saved);
      throw error;
    }
  }, []);

  const saveAllCommonParams = useCallback(async (payload, { autosave = false } = {}) => {
    const warmupPatch =
      payload?.default_record_warmup && typeof payload.default_record_warmup === "object"
        ? payload.default_record_warmup
        : {};
    const previousHolds = replayHolds(savedPacingRef.current);
    const mergedWarmup = { ...(savedRecordWarmupDefaultsRef.current ?? {}), ...warmupPatch };
    const pacing =
      payload?.recording_global_pacing && typeof payload.recording_global_pacing === "object"
        ? payload.recording_global_pacing
        : useRecordingQueue.getState().presetPacing;
    const body = {
      default_record_warmup: mergedWarmup,
      recording_global_pacing: pacing,
      cs2_extra_launch_args: String(payload?.cs2_extra_launch_args ?? ""),
      record_inject_console_lines: String(payload?.record_inject_console_lines ?? ""),
      obs_transition_enabled: !!payload?.obs_transition_enabled,
      obs_transition_name: payload?.obs_transition_name ?? "Fade",
      obs_transition_duration_ms: Number(payload?.obs_transition_duration_ms) || 100,
      recording_skybox: normalizeRecordingSkyboxId(payload?.recording_skybox),
      recording_map_material: normalizeRecordingMapMaterialId(payload?.recording_map_material),
      recording_weather_effect: normalizeRecordingWeatherEffectId(payload?.recording_weather_effect),
      experimental: { pov_enabled: !!payload?.experimental_pov_enabled },
    };
    try {
      await API.put("config", body);
      const store = useRecordingQueue.getState();
      const holds = replayHolds(pacing);
      const changed = Object.entries(holds).filter(([k,v]) => v !== previousHolds[k]);
      if (changed.length) store.setGlobalPacing(Object.fromEntries(changed));
      if (autosave) {
        // Saving an older snapshot must never rehydrate fields still being edited.
        applyCommonParamsFromConfigData(body, true);
      } else {
        await refreshCommonParamsFromServer();
        setProgressText(t("app.commonParamsSaved"), { autoDismissMs: 2800 });
      }
      return { ok: true };
    } catch (e) {
      const detail = e.response?.data?.detail;
      const msg =
        detail != null
          ? typeof detail === "string"
            ? detail
            : JSON.stringify(detail)
          : e.message || t("app.saveFailed");
      setProgressText(t("app.commonParamsSaveFail", { msg }), { isError: true });
      return { ok: false, error: msg };
    }
  }, [setProgressText, refreshCommonParamsFromServer, applyCommonParamsFromConfigData, t]);

  const handleSaveConfig = useCallback(async (config) => {
    try {
      await API.put("config", config);
      return true;
    } catch (error) {
      setProgressText(t("app.saveConfigFail", { msg: error?.response?.data?.detail || error?.message || t("common.requestFail") }), { isError: true });
      return false;
    }
  }, [t]);

  const handleSaveExpectedParsePlayers = useCallback(async () => {
    const arr = expectedParsePlayersText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await API.put("config", { expected_parse_players: arr });
      setProgressText(
        arr.length
          ? t("app.savedPlayersLong", { n: arr.length })
          : t("app.clearedPlayers"),
      );
    } catch (e) {
      setProgressText(t("app.savePlayersFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [expectedParsePlayersText, t]);

  const persistObsConfig = useCallback(async () => {
    const o = obsConfigRef.current;
    const obs = {
      host: String(o.host ?? "").trim() || "localhost",
      port: Number(o.port) > 0 ? Number(o.port) : 4455,
    };
    const pw = String(o.password ?? "").trim();
    // 仅当用户显式输入新密码时才提交 password 字段；留空表示沿用服务器已保存密码。
    if (pw && !pw.startsWith("****")) {
      obs.password = pw;
    }
    const obsPath = String(o.obs_path ?? "").trim();
    if (obsPath) {
      obs.obs_path = obsPath;
    }
    try {
      await API.put("config", { obs });
      if (pw && !pw.startsWith("****")) {
        setObsHasSavedPassword(true);
        setObsPasswordEditing(false);
        setObsConfig((prev) => ({ ...prev, password: "" }));
      }
    } catch (e) {
      setProgressText(t("app.saveObsConfigFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const obsPasswordPlaceholder =
    obsHasSavedPassword && !obsPasswordEditing ? t("app.obsPasswordSaved") : "";

  const handleObsPasswordFocus = useCallback(() => {
    setObsPasswordEditing(true);
    if (obsHasSavedPassword) {
      setObsConfig((prev) => ({ ...prev, password: "" }));
    }
  }, [obsHasSavedPassword]);

  const handleObsPasswordBlur = useCallback(() => {
    const pw = String(obsConfigRef.current.password ?? "").trim();
    if (!pw && obsHasSavedPassword) {
      setObsPasswordEditing(false);
      return;
    }
    if (pw) {
      void persistObsConfig();
    }
  }, [obsHasSavedPassword, persistObsConfig]);

  useEffect(() => {
    if (!obsConfigHydratedRef.current) return;
    const t = setTimeout(() => {
      void persistObsConfig();
    }, 500);
    return () => clearTimeout(t);
  }, [obsConfig.host, obsConfig.port, obsConfig.obs_path, persistObsConfig]);

  const persistLlmConfig = useCallback(async () => {
    await Promise.resolve();
    const c = llmConfigRef.current;
    const payload = {
      model: c.model,
      base_url: (c.base_url || "").trim() || null,
    };
    const k = (c.api_key || "").trim();
    if (k && !k.startsWith("****")) {
      payload.api_key = k;
    }
    try {
      await API.put("config", { llm: payload });
      if (k && !k.startsWith("****")) {
        setLlmKeySavedOnServer(true);
      } else {
        try {
          const { data } = await API.get("config");
          const rawKey = data.llm?.api_key ?? "";
          setLlmKeySavedOnServer(
            typeof rawKey === "string" && rawKey.trim().length > 0 && rawKey.startsWith("****")
          );
        } catch {
          /* keep prior llmKeySavedOnServer */
        }
      }
    } catch (e) {
      setProgressText(t("app.saveLlmConfigFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const handleAiModeChange = useCallback(
    async (next) => {
      const prev = !next;
      setAiMode(next);
      try {
        await API.put("config", { ai_mode: next });
      } catch (e) {
        setAiMode(prev);
        setProgressText(t("app.saveAiModeFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
        return;
      }
      if (next) {
        await persistLlmConfig();
        setProgressText(
          t("app.aiModeOnMsg")
        );
      } else {
        setProgressText(t("app.aiModeOffMsg"));
      }
    },
    [persistLlmConfig, t]
  );

  const handleResetDemo = useCallback(() => {
    setUploadedDemos(null);
    setParsedMatches(null);
    setLibraryDemoIdsByIndex({});
    setCurrentMatchIndex(0);
    setSelectedPlayers({});
    setActivePlayerTabs({});
    setFreezeToDeathRoundsByMatch({});
    setSelectedClientClipUids(new Set());
    setProgressText("");
    resetAnalysisWorkflow();
  }, [resetAnalysisWorkflow, setLibraryDemoIdsByIndex, setProgressText]);

  const handleDetectCs2 = useCallback(async () => {
    try {
      const { data } = await API.post("config/detect-cs2");
      if (data.cs2_path) {
        setCs2Path(data.cs2_path);
        setProgressText(t("app.cs2DetectFound", { path: data.cs2_path }), { autoDismissMs: 4500 });
      }
    } catch (e) {
      const msg = e.response?.data?.detail || e.message;
      setProgressText(typeof msg === "string" ? msg : t("app.cs2DetectFail"));
    }
  }, [t]);

  const handleDetectFfmpeg = useCallback(async () => {
    try {
      const { data } = await API.post("config/detect-ffmpeg");
      if (data.ffmpeg_path) {
        setFfmpegPath(data.ffmpeg_path);
        setProgressText(t("app.ffmpegDetectFound", { path: data.ffmpeg_path }), { autoDismissMs: 4500 });
      }
    } catch (e) {
      const msg = e.response?.data?.detail || e.message;
      setProgressText(typeof msg === "string" ? msg : t("app.ffmpegDetectFail"));
    }
  }, [t]);

  const saveExpectedPlayersFromList = useCallback(async (playersList) => {
    const cleaned = Array.isArray(playersList)
      ? [...new Set(playersList.map((s) => String(s).trim()).filter(Boolean))].slice(0, 50)
      : [];
    try {
      await API.put("config", { expected_parse_players: cleaned });
      setExpectedParsePlayersText(cleaned.join("\n"));
      setProgressText(
        cleaned.length ? t("app.savedPlayers", { n: cleaned.length }) : t("app.clearedPlayers"),
        { autoDismissMs: 2500 },
      );
    } catch (e) {
      setProgressText(t("app.savePlayersFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const handleSaveAllSettingsPage = useCallback(
    async (expectedPlayersList) => {
      const arr = Array.isArray(expectedPlayersList)
        ? [...new Set(expectedPlayersList.map((s) => String(s).trim()).filter(Boolean))].slice(0, 50)
        : [];
      try {
        await API.put("config", {
          cs2_path: cs2Path,
          ffmpeg_path: ffmpegPath,
          montage_encoder: montageEncoder,
          expected_parse_players: arr,
        });
        setExpectedParsePlayersText(arr.join("\n"));
        await persistLlmConfig();
        setProgressText(t("app.settingsSaved"), { autoDismissMs: 2200 });
      } catch (e) {
        setProgressText(t("app.settingsSaveFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
      }
    },
    [cs2Path, ffmpegPath, montageEncoder, persistLlmConfig, setExpectedParsePlayersText, t],
  );

  const handleExportSettingsConfig = useCallback(async () => {
    try {
      const { data } = await API.get("config");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `cs2-insight-config-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setProgressText(t("app.configExportDone"), { autoDismissMs: 3500 });
    } catch (e) {
      setProgressText(t("app.configExportFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const applyImportedSettings = useCallback(async (raw) => {
    if (!raw || typeof raw !== "object") {
      setProgressText(t("app.configImportInvalidJson"));
      return;
    }
    try {
      const put = {};
      if (typeof raw.cs2_path === "string") {
        put.cs2_path = raw.cs2_path;
        setCs2Path(raw.cs2_path);
      }
      if (typeof raw.ffmpeg_path === "string") {
        put.ffmpeg_path = raw.ffmpeg_path;
        setFfmpegPath(raw.ffmpeg_path);
      }
      if (typeof raw.montage_encoder === "string" && raw.montage_encoder.trim()) {
        put.montage_encoder = raw.montage_encoder.trim().toLowerCase();
        setMontageEncoder(put.montage_encoder);
      }
      if (typeof raw.ai_mode === "boolean") {
        put.ai_mode = raw.ai_mode;
        setAiMode(raw.ai_mode);
      }
      if (Array.isArray(raw.demo_watch_paths)) {
        put.demo_watch_paths = raw.demo_watch_paths;
        setDemoWatchPaths(raw.demo_watch_paths);
      }
      if (Number.isInteger(raw.demo_watch_scan_depth)) {
        put.demo_watch_scan_depth = Math.max(0, Math.min(32, raw.demo_watch_scan_depth));
        setDemoWatchScanDepth(put.demo_watch_scan_depth);
      }
      if (Array.isArray(raw.expected_parse_players)) {
        put.expected_parse_players = raw.expected_parse_players;
        setExpectedParsePlayersText(raw.expected_parse_players.join("\n"));
      }
      if (typeof raw.cs2_extra_launch_args === "string") {
        const launchArgsUserConfigured =
          typeof raw.cs2_extra_launch_args_user_configured === "boolean"
            ? raw.cs2_extra_launch_args_user_configured
            : false;
        const launchArgs = launchArgsUserConfigured
          ? raw.cs2_extra_launch_args
          : ensureDefaultCs2FullscreenArg(raw.cs2_extra_launch_args);
        put.cs2_extra_launch_args = launchArgs;
        put.cs2_extra_launch_args_user_configured = launchArgsUserConfigured;
        setCs2ExtraLaunchArgs(launchArgs);
      } else if (typeof raw.cs2_extra_launch_args_user_configured === "boolean") {
        put.cs2_extra_launch_args_user_configured = raw.cs2_extra_launch_args_user_configured;
      }
      if (Object.keys(put).length) {
        await API.put("config", put);
      }
      if (raw.llm && typeof raw.llm === "object") {
        const lm = raw.llm;
        const payload = {
          model: String(lm.model ?? "").trim(),
          base_url: lm.base_url != null ? String(lm.base_url).trim() || null : null,
        };
        const k = lm.api_key != null ? String(lm.api_key).trim() : "";
        if (k && !k.startsWith("****")) {
          payload.api_key = k;
        }
        await API.put("config", { llm: payload });
        setLlmConfig((prev) => ({
          model: payload.model,
          base_url: payload.base_url || "",
          api_key: payload.api_key ?? prev.api_key,
        }));
        if (k && !k.startsWith("****")) {
          setLlmKeySavedOnServer(true);
        }
      }
      setProgressText(t("app.configImportDone"), { autoDismissMs: 2800 });
    } catch (e) {
      setProgressText(t("app.configImportFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const handleResetSettingsDefaults = useCallback(async () => {
    if (
      !window.confirm(t("app.resetSettingsConfirm"))
    ) {
      return;
    }
    const defaults = {
      cs2_path: "",
      ffmpeg_path: "",
      montage_encoder: "auto",
      ai_mode: false,
      expected_parse_players: [],
      llm: {
        model: "",
        base_url: null,
      },
    };
    try {
      await API.put("config", defaults);
      setCs2Path("");
      setFfmpegPath("");
      setMontageEncoder("auto");
      setAiMode(false);
      setExpectedParsePlayersText("");
      setLlmConfig({
        model: "",
        api_key: "",
        base_url: "",
      });
      setProgressText(t("app.resetSettingsDone"), { autoDismissMs: 3000 });
    } catch (e) {
      setProgressText(t("app.resetSettingsFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const handleOpenConfigDataDir = useCallback(async () => {
    try {
      const { data } = await API.post("config/open-dir");
      if (data?.ok === false) {
        setProgressText(`${data.message || t("app.openDirFailed")} ${data.path || ""}`.trim());
      }
    } catch (e) {
      setProgressText(t("app.openConfigDirFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [t]);

  const handleTestLlmConnection = useCallback(async () => {
    await persistLlmConfig();
    try {
      const { data } = await API.post("config/test-llm");
      if (data?.ok) {
        setProgressText(t("app.aiTestOk") + (data.detail ? `：${data.detail}` : ""), { autoDismissMs: 4000 });
      } else {
        setProgressText(t("app.aiTestFail", { msg: data?.detail || t("app.unknownError") }), { isError: true });
      }
    } catch (e) {
      setProgressText(t("app.aiTestRequestFail", { msg: e.response?.data?.detail || e.message }), { isError: true });
    }
  }, [persistLlmConfig, t]);

  const waitForUpdateModalDismiss = useCallback(
    () =>
      new Promise((resolve) => {
        startupUpdateWaitRef.current = resolve;
      }),
    [],
  );

  const markUpdateChecked = useCallback(async () => {
    const checkedAt = new Date().toISOString();
    try {
      await API.put("config", { last_update_check_at: checkedAt });
    } catch {
      // ignore persistence failures
    }
  }, []);

  const handleUpdateModalClose = useCallback(() => {
    const st = String(updateInfo?.status || "");
    const isForce = String(updateInfo?.update_mode || "").toLowerCase() === "force";
    // force：发现更新后或下载中不可关闭
    if (isForce && (st === "available" || st === "downloading" || st === "downloaded")) {
      return;
    }
    updateModalDismissedRef.current = true;
    if (st === "checking") {
      if (typeof updateControllerRef.current?.defer === "function") {
        updateControllerRef.current.defer();
      } else {
        updateControllerRef.current?.cancel();
      }
    }
    setUpdateModalOpen(false);
    setUpdateModalManual(false);
    const resume = startupUpdateWaitRef.current;
    startupUpdateWaitRef.current = null;
    resume?.();
  }, [updateInfo?.status, updateInfo?.update_mode]);

  const closeBatchError = () => setBatchLoadError({ open: false, failed: [], mode: "load" });
  const backgroundRecording = () => setMinimized(true);
  useWorkspaceOverlays(location.key, {
    firstSetup: firstSetup && closeFirstSetup,
    results: recordingResultModalOpen && closeRecordingResults,
    progress: batchRecording && !minimized && backgroundRecording,
    warmup: recordWarmupOpen && dismissWarmup,
    blocked: recordingBlockedMessage && clearRecordingBlock,
    batchError: batchLoadError.open && closeBatchError,
    update: updateModalOpen && handleUpdateModalClose,
    libraryLoading: libraryLoadingOverlay && (() => setLibraryLoadingOverlay(false)),
    libraryDelete: libraryDeletePrompt && (() => setLibraryDeletePrompt(null)),
    libraryRename: libraryRename && (() => setLibraryRename(null)),
  });

  const handleUpdateConfirm = useCallback(() => {
    updateControllerRef.current?.confirm?.();
  }, []);

  const handleUpdateCancel = useCallback(() => {
    // 「停止更新」：仅 normal；下载开始后无法真正打断
    if (String(updateInfo?.update_mode || "").toLowerCase() === "force") return;
    updateModalDismissedRef.current = false;
    updateControllerRef.current?.cancel();
  }, [updateInfo?.update_mode]);

  /** WebView2 uses GitHub Releases. The legacy Tauri bridge has its own updater. */
  const fetchUpdateInfo = useCallback(
    async (opts = { manual: false, awaitDismiss: false }) => {
      const manual = Boolean(opts.manual);
      const awaitDismiss = Boolean(opts.awaitDismiss);
      if (["downloading", "downloaded"].includes(updateInfo?.status)) {
        if (manual) {
          updateModalDismissedRef.current = false;
          setUpdateModalOpen(true);
        }
        return;
      }

      if (!(await shouldCheckAppUpdates())) {
        if (manual) {
          setUpdateInfo({
            status: "error",
            error: t("settings.updateDevModeError"),
            current_version: "",
            latest_version: null,
            update_mode: "normal",
          });
          setUpdateModalManual(true);
          setUpdateModalOpen(true);
        }
        return;
      }

      updateCheckOptsRef.current = { manual, awaitDismiss };
      updateModalDismissedRef.current = false;

      let currentVersion = "";
      try {
        currentVersion = displayVersion(String((await desktopBridge?.getVersion()) || ""));
      } catch {
        currentVersion = "";
      }
      if (!currentVersion && typeof __APP_VERSION__ === "string") {
        currentVersion = __APP_VERSION__;
      }

      updateControllerRef.current?.cancel();

      const controller = createDesktopUpdateCheck((statusPayload) => {
        if (updateControllerRef.current !== controller) return;
        const status = String(statusPayload?.status || "");
        const incomingLatest =
          statusPayload?.latest_version || statusPayload?.info?.version || null;
        const incomingNotes =
          typeof statusPayload?.release_notes === "string"
            ? statusPayload.release_notes
            : typeof statusPayload?.info?.releaseNotes === "string"
              ? statusPayload.info.releaseNotes
              : "";
        const incomingMode =
          statusPayload?.update_mode || statusPayload?.info?.update_mode || null;
        setUpdateInfo((prev) => ({
          status,
          current_version: statusPayload?.current_version || currentVersion || prev?.current_version || "",
          latest_version: incomingLatest || prev?.latest_version || null,
          update_available:
            status === "available" || status === "downloading" || status === "downloaded"
              ? true
              : status === "not-available"
                ? false
                : Boolean(statusPayload?.update_available ?? prev?.update_available),
          release_notes: incomingNotes || prev?.release_notes || "",
          release_url: statusPayload?.release_url ?? prev?.release_url ?? "",
          update_repo: statusPayload?.update_repo ?? prev?.update_repo ?? "",
          update_via_mirror: statusPayload?.update_via_mirror ?? prev?.update_via_mirror ?? null,
          update_mirror_presets: Array.isArray(statusPayload?.update_mirror_presets)
            ? statusPayload.update_mirror_presets
            : (prev?.update_mirror_presets || []),
          mirror_download_url: statusPayload?.mirror_download_url ?? prev?.mirror_download_url ?? null,
          setup_url: statusPayload?.setup_url ?? prev?.setup_url ?? null,
          zip_url: statusPayload?.zip_url ?? prev?.zip_url ?? null,
          file_path: statusPayload?.file_path ?? prev?.file_path ?? null,
          update_mode: incomingMode || prev?.update_mode || "normal",
          progress: statusPayload?.progress || null,
          error:
            statusPayload?.error === "dev-mode"
              ? t("settings.updateDevModeError")
              : statusPayload?.error
                ? String(statusPayload.error)
                : "",
        }));

        const isManual = Boolean(updateCheckOptsRef.current.manual);
        // Late responses may update the sidebar badge. Keep a dismissed
        // optional check out of the workspace the user has moved to.
        if (updateModalDismissedRef.current && incomingMode !== "force" &&
            ["checking", "not-available", "error", "available", "downloading", "downloaded"].includes(status)) {
          return;
        }

        if (status === "checking") {
          if (isManual) {
            setUpdateModalManual(true);
            setUpdateModalOpen(true);
          }
          return;
        }

        if (status === "available" || status === "downloading" || status === "downloaded") {
          if (status === "available") void markUpdateChecked();
          if (status === "available" && !isManual && incomingMode !== "force" &&
              (isBatchRecordingActive || useMontageStore.getState().exporting)) return;
          setUpdateModalManual(isManual);
          setUpdateModalOpen(true);
          return;
        }

        if (status === "cancelled") {
          if (updateModalDismissedRef.current) {
            setUpdateModalOpen(false);
            const resume = startupUpdateWaitRef.current;
            startupUpdateWaitRef.current = null;
            resume?.();
            return;
          }
          if (isManual) {
            setUpdateModalManual(true);
            setUpdateModalOpen(true);
          } else {
            setUpdateModalOpen(false);
            const resume = startupUpdateWaitRef.current;
            startupUpdateWaitRef.current = null;
            resume?.();
          }
          return;
        }

        if (status === "not-available") {
          void markUpdateChecked();
          if (isManual) {
            setUpdateModalManual(true);
            setUpdateModalOpen(true);
          } else {
            const resume = startupUpdateWaitRef.current;
            startupUpdateWaitRef.current = null;
            resume?.();
          }
          return;
        }

        if (status === "error") {
          if (isManual) {
            setUpdateModalManual(true);
            setUpdateModalOpen(true);
          } else {
            const resume = startupUpdateWaitRef.current;
            startupUpdateWaitRef.current = null;
            resume?.();
          }
        }
      }, () => !isBatchRecordingActive && !useMontageStore.getState().exporting);
      updateControllerRef.current = controller;

      setUpdateInfo({
        status: "checking",
        current_version: currentVersion,
        latest_version: null,
        release_notes: "",
        update_mode: "normal",
        error: "",
      });
      if (manual) {
        setUpdateModalManual(true);
        setUpdateModalOpen(true);
      }

      const dismissWait = awaitDismiss ? waitForUpdateModalDismiss() : null;
      controller.start();
      if (dismissWait) await dismissWait;
    },
    [t, waitForUpdateModalDismiss, markUpdateChecked, updateInfo?.status],
  );

  const openUpdateModal = useCallback(() => {
    const st = String(updateInfo?.status || "");
    if (st === "available" || st === "downloading" || st === "downloaded") {
      updateModalDismissedRef.current = false;
      setUpdateModalManual(false);
      setUpdateModalOpen(true);
      return;
    }
    void fetchUpdateInfo({ manual: true });
  }, [updateInfo?.status, fetchUpdateInfo]);

  useEffect(() => {
    return () => {
      updateControllerRef.current?.cancel();
      updateControllerRef.current = null;
    };
  }, []);

  useAutomaticUpdates({
    enabled: backendReady && startupInitDone && autoUpdatesEnabled,
    busy: !!firstSetup || batchRecording || exportingMontage || recordingResultModalOpen ||
      recordWarmupOpen || !!recordingBlockedMessage || updateModalOpen,
    status: updateInfo?.status,
    check: fetchUpdateInfo,
  });

  useEffect(() => {
    if (!backendReady || startupInitStartedRef.current) return;
    startupInitStartedRef.current = true;

    let cancelled = false;
    const desktopReady = isAtelierBuild();
    if (desktopReady || !desktopBridge) setStartupInitDone(true);
    const runStartupInit = async () => {
      try {
        if (desktopBridge && !desktopReady) {
          setStartupInitPhase("config");
          try {
            const { data } = await API.get("/config/quick-check");
            if (!cancelled) setInitialQuickCheckStatus(data);
          } catch {
            if (!cancelled) setInitialQuickCheckStatus(null);
          }
        }
      } finally {
        if (!cancelled) {
          setStartupInitPhase(null);
          setStartupInitDone(true);
        }
      }
    };

    void runStartupInit();
    return () => {
      cancelled = true;
    };
  }, [backendReady]);

  const hasDemos = uploadedDemos && uploadedDemos.length > 0;
  const currentFilename = currentUpload?.filename ?? "";

  useEffect(() => {
    if (!uploadedDemos?.length) return;
    if (currentMatchIndex >= uploadedDemos.length) {
      setCurrentMatchIndex(0);
    }
  }, [uploadedDemos, currentMatchIndex]);

  useEffect(() => {
    setSelectedClientClipUids(new Set());
  }, [currentMatchIndex]);
  const shell = {
    parsedMatches,
    announcements,
    aiMode,
    queue,
    uploadedDemos,
    libraryTotal,
    newDownload,
    refreshCurrentView,
    handleAiModeChange,
    obsConfig,
    setObsConfig,
    persistObsConfig,
    obsPasswordPlaceholder,
    handleObsPasswordFocus,
    handleObsPasswordBlur,
    llmConfig,
    setLlmConfig,
    llmKeySavedOnServer,
    persistLlmConfig,
    cs2Path,
    setCs2Path,
    ffmpegPath,
    setFfmpegPath,
    montageEncoder,
    setMontageEncoder,
    demoWatchPaths,
    setDemoWatchPaths,
    demoWatchScanDepth,
    setDemoWatchScanDepth,
    handleSaveConfig,
    updateInfo,
    setAutoUpdatesEnabled,
    openUpdateModal,
    fetchUpdateInfo,
    startupInitDone,
    initialQuickCheckStatus,
    handleDetectCs2,
    handleDetectFfmpeg,
    handleSaveAllSettingsPage,
    saveExpectedPlayersFromList,
    handleExportSettingsConfig,
    applyImportedSettings,
    handleResetSettingsDefaults,
    handleOpenConfigDataDir,
    handleTestLlmConnection,
    handleScanDemos,
    libraryLoading,
    libraryScanning,
    expectedParsePlayersText,
    setExpectedParsePlayersText,
    handleSaveExpectedParsePlayers,
    currentDemoFilename,
    batchRecording,
    activeBatch, recordingEngine,
    showProgress: () => setMinimized(false),
    lastResults: !batchRecording && recordingResults?.length ? () => {
      setNotice(null);
      setRecordingResultModalOpen(true);
    } : null,
    recordingAbortRequested,
    savedRecordWarmupDefaults,
    saveQueueWarmup, saveReplayHold,
    recordingCaptureDefaults,
    saveRecordingCaptureDefaults,
    openQueueAfterEnqueue,
    saveOpenQueueAfterEnqueue,
    saveAllCommonParams,
    commonParamsRefreshKey,
    cs2ExtraLaunchArgs,
    recordInjectConsoleLines,
    experimentalPovEnabled,
    recordingSkybox, setRecordingSkybox,
    saveRecordingSkybox,
    recordingMapMaterial, setRecordingMapMaterial,
    recordingWeatherEffect, setRecordingWeatherEffect,
    savedMapAppearanceDefaults,
    saveRecordingMapAppearanceDefault,
    resetRecordingMapAppearanceToDefault,
    hasDemos,
    parsing,
    handleUpload,
    currentFilename,
    matchTabsData,
    currentMatchIndex,
    setCurrentMatchIndex,
    players,
    matchMeta,
    currentParsed,
    analysisWorkspace,
    selectedPlayersList,
    setSelectedPlayers,
    handleParse,
    parsingByIndex,
    analysisInlineProgress,
    anyDemoParsing,
    progressText,
    handleAbortBatchRecording,
    clips,
    timeline,
    roundTimeline,
    handleAddTimelineEventToQueue,
    handleAddTimelineRoundToQueue,
    handleAddTimelineEventsBatchToQueue,
    handleAddWeaponKillsToQueue,
    handleDequeueClip,
    handleRemoveTimelineEventFromQueue,
    handleRemoveTimelineRoundFromQueue,
    selectedClientClipUids,
    handleToggleClip,
    queuedItemsByUid,
    queuedClientClipUidsForCurrentDemo,
    parsedPlayerNames,
    currentActivePlayer,
    localDemoPlayer,
    hasLocalSteamAccount: Boolean(preferredDemoSteamId),
    localSteamAccounts,
    libraryAccounts,
    setActivePlayerTabs,
    ensurePlayerAiReview,
    aiReviewingPlayers,
    roundMontageMaxRounds,
    freezeToDeathDraft,
    setFreezeToDeathDraft,
    selectableClipUids,
    handleSelectAll,
    handleDeselectAll,
    handleAddSelectedToQueue,
    handleAddClipToQueue,
    handleAddCurrentPlayerHighlights,
    handleAddCurrentPlayerFails,
    canAddCurrentPlayerHighlights,
    canAddCurrentPlayerFails,
    handleResetDemo,
    removeFromQueue,
    clearQueue,
    openBatchWarmup,
    demoLibraryItems,
    setLibrarySearchInput,
    librarySearchInput,
    librarySearchQ,
    setLibrarySearchQ,
    handleLibrarySearchSubmit,
    libraryAdvFilters,
    setLibraryAdvFilters,
    libraryOrder, setLibraryOrder, indexingProgress, focusDemo, setFocusDemo,
    selectLibraryPage,
    selectAllLibraryDemos,
    clearLibrarySelection,
    handleLoadSelectedLibraryDemos,
    selectedLibraryDemoIds,
    setSelectedLibraryDemoIds,
    libraryPage,
    setLibraryPage,
    libraryPageSize,
    setLibraryPageSize,
    libraryTotalPages,
    libraryHasNextPage,
    libraryJumpDraft,
    setLibraryJumpDraft,
    handleLibraryPageJump,
    refreshDemoLibrary,
    hasLibraryAdvancedFilters,
    handleLoadDemoFromLibrary,
    openRecordingSourceInAnalysis,
    handleDeleteDemo,
    handleDeleteDemoFile,
    handleLibraryBatchDelete,
    setProgressText,
    handleSaveLibraryRename,
    setLibraryRename,
    setLibraryDeletePrompt,
    libraryRename,
    libraryDeletePrompt,
    configBackupStatus,
    configBackupLoading,
    refreshConfigBackupStatus,
    handleRestorePlayerConfig,
    handleOpenConfigBackupDir,
    obsTransitionEnabled,
    obsTransitionName,
    obsTransitionDurationMs,
  };

  const parsingShownInline =
    location.pathname === "/analysis" &&
    (parsing || anyDemoParsing || analysisInlineProgress?.active === true);

  const showGlobalNotice = !batchRecording && (
    (Boolean(progressText?.trim()) && !parsingShownInline) ||
    (anyDemoParsing && !parsingShownInline)
  );
  const globalNoticeText = progressText
    || (batchRecording ? t("common.preparingMapResources") : "")
    || (analysisInlineProgress?.active === true ? analysisInlineProgress.text : "")
    || (anyDemoParsing ? t("analysis.parsing") : "");
  const isStandalonePreview = [
    "/obs-ai-preview",
    "/obs-ai-entry-preview",
    "/cosmetics-workshop",
  ].includes(location.pathname);

  return (
    <AppShellProvider value={shell}>
      <div
        className="relative flex h-screen overflow-hidden bg-cs2-bg-page"
        onDragStartCapture={(event) => {
          if (event.target.closest?.('a[href], img:not([draggable="true"])')) event.preventDefault();
        }}
      >
        <SidebarNav queueLength={queue.length + activeBatch.length} />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <CustomTitleBar>
            {(!isStandalonePreview || location.pathname === "/cosmetics-workshop") && <ContextualReturnActions
              sourceItem={location.pathname === "/queue" ? queue.find(i => i.id === queueFocus) || queue[0] : null}
              forceShowAnalysis={location.pathname === "/queue"}
            />}
          </CustomTitleBar>
          {(!batchRecording || minimized) && <RecordingStrip engine={recordingEngine} count={activeBatch.length}
            waiting={queue.length} stopping={recordingAbortRequested} notice={notice} hasResult={!!recordingResults?.length}
            dismiss={() => setNotice(null)} open={() => {
              if (batchRecording) setMinimized(false);
              else { setNotice(null); setRecordingResultModalOpen(true); }
            }} />}
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {libraryLoadingOverlay && (
            <div className="delayed-feedback absolute inset-0 z-[120] flex items-center justify-center bg-black/55">
              <div className="mx-4 flex max-w-md flex-col items-center gap-3 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card px-6 py-5 text-center shadow-2xl">
                <Cs2LoadingAnimation />
                <DemoLoadingCopy detail={libraryLoadingText} aiEnabled={aiMode} compact />
              </div>
            </div>
          )}
          <main id="app-workspace" className="flex min-w-0 flex-1 flex-col overflow-hidden relative">
            <WorkspaceBounds />
            {firstSetup && startupInitDone && <FirstSetupNotice setup={firstSetup} onClose={closeFirstSetup} />}
            {!isStandalonePreview && <StartupLoadingOverlay phase={!backendReady ? "backend" : !startupInitDone ? startupInitPhase || "update" : null} />}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <RenderBoundary route={location.pathname} recording={batchRecording}>
              <Suspense fallback={<div role="status" className="delayed-feedback flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-sm text-cs2-text-secondary"><Cs2LoadingAnimation />{t("app.loadingPage")}</div>}>
              <div key={location.pathname} className="ra-page-enter flex min-h-0 flex-1 flex-col overflow-hidden">
              <Routes>
                <Route path="/" element={<GuidePage />} />
                <Route path="/library" element={<DemoLibraryPage />} />
                <Route path="/analysis" element={<DemoAnalysisPage />} />
                <Route path="/cosmetics-workshop" element={workshopInstalled == null ? null : workshopInstalled ? <CosmeticsWorkshopPage /> : <Navigate to="/settings?tab=general" replace />} />
                <Route path="/demo-analysis-preview" element={<Navigate to="/analysis" replace />} />
                <Route path="/queue" element={<RecordingQueuePage key={location.state?.editRecording ? location.key : "queue"} />} />
                <Route path="/montage" element={<MontageWorkbenchPage />} />
                <Route path="/collections" element={<GeneratedMediaPage collectionsOnly />} />
                <Route path="/generated-media" element={<GeneratedMediaPage />} />
                <Route path="/lite-cut" element={<LiteCutEditorPage />} />
                <Route path="/lite-cut/editor" element={<Navigate to="/lite-cut" replace />} />
                <Route path="/lite-cut/text" element={<Navigate to="/lite-cut" replace />} />
                <Route path="/lite-cut/color" element={<Navigate to="/lite-cut" replace />} />
                <Route path="/lite-cut/export" element={<LiteCutExportPage />} />
                <Route path="/params" element={<RecordingParamsPage />} />
                <Route path="/pro" element={<GetProPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/player-game-config" element={<PlayerGameConfigPage />} />
                <Route path="/match-history" element={<MatchHistoryPage />} />
                <Route path="/obs-ai-entry-preview" element={<ObsAiEntryPreviewPage />} />
                <Route path="/obs-ai-preview" element={<ObsAiTuningPreviewPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </div>
              </Suspense>
              </RenderBoundary>
            </div>
          </main>
          </div>
        </div>

        <SettingNotice />
        {showGlobalNotice ? (
          <div
            className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-6"
            aria-live="polite"
          >
            <div className="pointer-events-auto w-full max-w-lg rounded-xl shadow-2xl shadow-black/50">
              <ProgressBar
                text={globalNoticeText}
                active={progressToastShowsBusy(progressText, {
                  parsing: anyDemoParsing,
                  loading: progressToastMeta?.loading,
                })}
                batchRecording={batchRecording}
                onAbortBatch={
                  recordingAbortRequested ? undefined : handleAbortBatchRecording
                }
                dismissible={Boolean(progressText?.trim())}
                onDismiss={() => setProgressText("")}
                autoDismissAfterMs={progressToastMeta?.autoDismissMs ?? undefined}
                showQueueNavigate={location.pathname !== "/queue" && Boolean(progressToastMeta?.queueLink)}
                isError={progressToastMeta?.isError === true}
              />
            </div>
          </div>
        ) : null}

        <RecordingProgressModal
          open={batchRecording && !minimized}
          onBackground={backgroundRecording}
          engine={recordingEngine}
          statusText={progressText}
          queueLength={activeBatch.length}
          abortRequested={recordingAbortRequested}
          onAbort={recordingAbortRequested ? undefined : handleAbortBatchRecording}
        />

        <RecordWarmupModal
          open={recordWarmupOpen}
          aliasDemos={recordingAliasDemos}
          onClose={dismissWarmup}
          onConfirm={handleWarmupConfirm}
          onSaveSettings={saveAllCommonParams}
          defaultOverrides={savedRecordWarmupDefaults ?? undefined}
          experimentalPovEnabled={experimentalPovEnabled}
          recordingSkybox={recordingSkybox}
          recordingMapMaterial={recordingMapMaterial}
          recordingWeatherEffect={recordingWeatherEffect}
          cs2ExtraLaunchArgs={cs2ExtraLaunchArgs}
          recordInjectConsoleLines={recordInjectConsoleLines}
          initObsTransEnabled={obsTransitionEnabled}
          initObsTransName={obsTransitionName}
          initObsTransDurationMs={obsTransitionDurationMs}
        />

        <BatchLoadErrorModal
          open={batchLoadError.open}
          failed={batchLoadError.failed}
          mode={batchLoadError.mode}
          onClose={closeBatchError}
        />

        <RecordingResultModal
          open={recordingResultModalOpen}
          onClose={closeRecordingResults}
          onRecordAgain={openRecordingEditor}
          onViewGeneratedMedia={() => {
            closeRecordingResults();
            navigate("/generated-media");
          }}
          results={recordingResults ?? []}
        />

        <RecordingBlockedDialog
          message={recordingBlockedMessage}
          errorCode={recordingBlockedCode}
          configRecoveryNeeded={recordingRecoveryPrompt.configRecoveryNeeded}
          povRecoveryNeeded={recordingRecoveryPrompt.povRecoveryNeeded}
          onClose={clearRecordingBlock}
        />

        <UpdateCheckModal
          open={updateModalOpen}
          busy={batchRecording || exportingMontage}
          info={updateInfo}
          title={updateModalManual ? t("app.checkUpdate") : t("app.updateFound")}
          onClose={handleUpdateModalClose}
          onCancel={handleUpdateCancel}
          onConfirm={handleUpdateConfirm}
        />
      </div>
    </AppShellProvider>
  );
}
