import { demoIdentity } from "./demoIdentity";
import usePopup from "../../components/ui/usePopup";
import FreeRecording from "../../components/recordingQueue/FreeRecording";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ArrowRight, BarChart3, Check, Layers, Library, Loader2, Play, RefreshCw, Users } from "lucide-react";
import { DEFAULT_RECORDING_SKYBOX, normalizeRecordingSkyboxId, recordingSkyboxDisplayName } from "../../utils/recordingSkybox.js";
import {
  mapfxOptions,
  applyRecordingMapAppearanceSelection,
  DEFAULT_RECORDING_MAP_APPEARANCE,
  RAIN_RECORDING_MAP_APPEARANCE,
  RECORDING_MAP_APPEARANCE_OPTIONS,
  recordingMapAppearanceId,
  WAXED_RECORDING_MAP_APPEARANCE,
} from "../../utils/recordingMapAppearance.js";
import ActionBar from "../../components/ActionBar";
import ClipList from "../../components/ClipList";
import CompilationPacks from "./CompilationPacks";
import QuickQueueActions from "./QuickQueueActions";
import DemoUpload from "../../components/DemoUpload";
import RoundTimelineView from "./workspaces/timeline/RoundTimelineView";
import WeaponKillsView from "./workspaces/WeaponKillsView";
import Demo2DReplayPreview from "./replay/Demo2DReplayPreview";
import DemoHeatmapView from "./replay/DemoHeatmapView";
import PlayerIdentityAvatar from "./cosmetics/PlayerIdentityAvatar";
import { useReplayStore } from "./replay/replayStore";
import {
  EconomyView,
  OverviewView,
  PlayersView,
  RoundsView,
  useWorkspaceData,
} from "./workspaces/DemoAnalysisWorkspaceViews";
import Button from "../../components/ui/Button";
import LucasWorkshopBackground from "../cosmetics-workshop/LucasWorkshopBackground.jsx";
import "../cosmetics-workshop/lucasWorkshop.css";
import { useAppShell } from "../../context/AppShellContext";
import { useDemoPlaybackDialog } from "../../hooks/useDemoPlaybackDialog.jsx";
import { useSteamPlayerAvatars } from "../../hooks/useSteamPlayerAvatars.js";
import useSessionState from "../../hooks/useSessionState";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { labelTag } from "../../utils/tagDescriptions.js";
import { summarizeWeaponKills } from "../../utils/weaponKillCompilations.js";
import { shouldSwapTeamAB } from "../../utils/teamOrder.js";
import { playerAppearance, steamIdForPlayer } from "../../utils/playerAppearance.js";
import { playerIdentityKey } from "../../utils/playerIdentity.js";
import { ANALYSIS_VIEW_EVENT } from "./state/analysisSession.js";
import { useWorkspaceNavigationStore } from "../../stores/workspaceNavigationStore.js";
import { AnalysisFootprintButton, RecentFootprintsStrip } from "../../components/navigation/FootprintsPanel.jsx";
import { ALL_TAG, AnalysisViewNavigation, DemoSelector, EmptyResult, HighlightWorkspaceToolbar, MatchRailSummary, PAGE_CONTAINER_CLASS, PlayerPicker, firstTeamName, playerName, splitTeams } from "./DemoAnalysisScaffold.jsx";

const loadCosmeticsView = () => import("./cosmetics/CosmeticsView");
const CosmeticsView = lazy(loadCosmeticsView);

function AnalysisMapMaterialControl({ s, t, en }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);
  const [localMat, setLocalMat] = useState("default");
  const [localWeather, setLocalWeather] = useState("default");

  const activeMat = s.setRecordingMapMaterial ? (s.recordingMapMaterial ?? "default") : localMat;
  const activeWeather = s.setRecordingWeatherEffect ? (s.recordingWeatherEffect ?? "default") : localWeather;
  const activeSkyboxId = normalizeRecordingSkyboxId(s.recordingSkybox);
  const skyboxLabel = recordingSkyboxDisplayName(activeSkyboxId, null, t);
  const defaultMat = s.savedMapAppearanceDefaults?.mapMaterial ?? "default";
  const defaultWeather = s.savedMapAppearanceDefaults?.weatherEffect ?? "default";
  const selectedAppearance = recordingMapAppearanceId(activeMat, activeWeather);
  const defaultAppearance = recordingMapAppearanceId(defaultMat, defaultWeather);
  const modified = selectedAppearance !== defaultAppearance;

  const coords = usePopup(open, buttonRef, 288, 520);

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

  const optionMeta = {
    ...Object.fromEntries(mapfxOptions(t).map(({ value, label, title }) =>
      [value, { label, short: label, desc: title }])),
    [DEFAULT_RECORDING_MAP_APPEARANCE]: {
      label: t("record.mapMaterialDefault"),
      short: en ? "Default" : "默认",
      desc: en ? "Keep original map textures" : "保留地图原始材质与晴天光线",
    },
    [WAXED_RECORDING_MAP_APPEARANCE]: {
      label: t("record.mapMaterialWaxedReflection"),
      short: en ? "Waxed" : "打蜡反光",
      desc: t("record.mapMaterialSupportedMaps"),
    },
    [RAIN_RECORDING_MAP_APPEARANCE]: {
      label: t("record.weatherEffectRain"),
      short: en ? "Rain" : "下雨反光",
      desc: t("record.weatherEffectRainSupportedMaps"),
    },
  };

  const selectAppearance = (value) => {
    setSaveError(false);
    applyRecordingMapAppearanceSelection(value, {
      onRecordingMapMaterialChange: s.setRecordingMapMaterial ?? setLocalMat,
      onRecordingWeatherEffectChange: s.setRecordingWeatherEffect ?? setLocalWeather,
      onRecordingSkyboxChange: s.setRecordingSkybox,
    });
  };

  const handleSaveDefault = async () => {
    if (!s.saveRecordingMapAppearanceDefault || saving) return;
    setSaving(true);
    setSaveError(false);
    try {
      await s.saveRecordingMapAppearanceDefault(activeMat, activeWeather);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  const popoverPanel = open ? (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={t("record.mapMaterialTitle")}
      data-testid="analysis-map-material-popover"
      style={{ position: "fixed", ...coords }}
      className="ra-select-popover z-[240] overflow-y-auto rounded-xl border border-cs2-border-subtle p-2.5 text-xs text-cs2-text-primary shadow-2xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <span className="font-semibold text-cs2-text-primary">{t("record.mapMaterialTitle")}</span>
        <span className="text-[10.5px] text-cs2-text-muted">
          {en ? "Default:" : "默认："}{optionMeta[defaultAppearance]?.short}
        </span>
      </div>
      <div className="space-y-1">
        {RECORDING_MAP_APPEARANCE_OPTIONS.map((opt) => {
          const active = opt === selectedAppearance;
          const info = optionMeta[opt];
          return (
            <button
              key={opt}
              type="button"
              aria-pressed={active}
              onClick={() => selectAppearance(opt)}
              className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                active
                  ? "border-cs2-accent/55 bg-cs2-accent-soft text-cs2-text-primary"
                  : "border-transparent hover:bg-cs2-bg-hover/80 text-cs2-text-secondary"
              }`}
            >
              <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                active ? "border-cs2-accent bg-cs2-accent text-cs2-text-on-accent" : "border-cs2-text-muted/60"
              }`}>
                {active && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-cs2-text-primary">{info.label}</span>
                <span className="mt-0.5 block text-[10.5px] leading-snug text-cs2-text-muted">{info.desc}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-cs2-border-subtle pt-2">
        {modified ? (
          <>
            <span className="text-[10.5px] text-cs2-accent">{en ? "Current session" : "仅当前生效"}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveDefault()}
                className="rounded-md bg-cs2-accent px-2.5 py-1 text-[11px] font-semibold text-cs2-text-on-accent hover:brightness-110 disabled:opacity-50"
              >
                {en ? "Set default" : "设为默认"}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setSaveError(false);
                  s.resetRecordingMapAppearanceToDefault?.();
                }}
                className="rounded-md border border-cs2-border-subtle px-2.5 py-1 text-[11px] font-semibold text-cs2-text-secondary hover:text-cs2-text-primary disabled:opacity-50"
              >
                {en ? "Reset" : "恢复默认"}
              </button>
            </div>
          </>
        ) : (
          <span className="ml-auto text-[11px] text-cs2-text-muted">
            {en ? "Using saved default" : "当前已是默认材质"}
          </span>
        )}
      </div>
      {saveError && (
        <p role="alert" className="mt-1.5 text-[11px] text-cs2-red-on-surface">
          {en ? "Save failed" : "保存失败，请重试"}
        </p>
      )}
      <div className="mt-2.5 flex flex-col gap-1.5 border-t border-cs2-border-subtle pt-2">
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-cs2-text-muted">
          <span>{en ? "Skybox" : "天空背景"}</span>
          <span className="truncate font-medium text-cs2-text-secondary">
            {activeSkyboxId === DEFAULT_RECORDING_SKYBOX ? (en ? "Map default" : "随地图默认") : skyboxLabel}
          </span>
        </div>
        <Link
          to="/settings?tab=recording&section=rp-experimental"
          data-testid="analysis-open-visual-settings"
          onClick={() => setOpen(false)}
          className="flex items-center justify-between rounded-lg border border-cs2-border-subtle bg-cs2-bg-input/80 px-2.5 py-1.5 text-[11px] font-semibold text-cs2-accent transition-colors hover:border-cs2-accent/55 hover:bg-cs2-accent-soft"
        >
          <span>{en ? "Detailed material & skybox settings" : "详细设置地图材质与天空背景"}</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </Link>
      </div>
    </div>
  ) : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="analysis-map-material-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center border transition-colors ${
          modified
            ? "border-cs2-accent/55 bg-cs2-accent-soft text-cs2-accent"
            : "border-cs2-border bg-cs2-bg-input text-cs2-text-primary hover:border-cs2-accent/45"
        }`}
        title={t("record.mapMaterialTitle")}
      >
        <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>{en ? "Material" : "材质"} · {optionMeta[selectedAppearance]?.short}</span>
        {modified && <span className="h-1.5 w-1.5 rounded-full bg-cs2-accent" aria-hidden />}
      </button>
      {popoverPanel && (typeof document !== "undefined" ? createPortal(popoverPanel, document.body) : popoverPanel)}
    </div>
  );
}

export default function DemoAnalysisPage() {
  const t = useT();
  const locale = useLocaleStore((state) => state.effectiveLocale);
  const s = useAppShell();
  const { requestPlayDemo, DemoPlaybackUi } = useDemoPlaybackDialog();
  const matches = useMemo(() => (s.matchTabsData || []).map((match, index) => {
    const upload = s.uploadedDemos?.[index];
    const id = s.libraryDemoIdsByIndex?.[index] ?? upload?.id;
    const library = s.demoLibraryItems?.find(d => (id != null && String(d.id) === String(id))
      || (upload?.path && (d.path === upload.path || d.cached_path === upload.path)));
    return { ...match, identity: demoIdentity(match, upload, library, t, locale === "en") };
  }), [s.matchTabsData, s.uploadedDemos, s.libraryDemoIdsByIndex, s.demoLibraryItems, t, locale]);
  const identity = matches[s.currentMatchIndex]?.identity;
  const currentUpload = s.uploadedDemos?.[s.currentMatchIndex] ?? null;
  const sessionIdentity = encodeURIComponent(String(
    currentUpload?.path
    || currentUpload?.id
    || matches[s.currentMatchIndex]?.demo_filename
    || matches[s.currentMatchIndex]?.filename
    || `demo-${s.currentMatchIndex}`,
  ));
  const sessionPrefix = `demo-analysis:${sessionIdentity}`;
  const [activeTab, setActiveTab] = useSessionState(`${sessionPrefix}:tab`, "highlights");
  const [activeHighlightView, setActiveHighlightView] = useSessionState(`${sessionPrefix}:highlight-view`, "clips");
  const [storedSelectedTag, setSelectedTag] = useSessionState(`${sessionPrefix}:tag`, ALL_TAG);
  const selectedTag = storedSelectedTag === "全部" ? ALL_TAG : storedSelectedTag;
  const [selectedRound, setSelectedRound] = useSessionState(`${sessionPrefix}:round`, null);
  const [replayRound, setReplayRound] = useSessionState(`${sessionPrefix}:replay-round`, null);
  useEffect(() => {
    const onView = (event) => {
      const detail = event?.detail;
      if (!detail || detail.identity !== sessionIdentity) return;
      if (detail.tab) setActiveTab(detail.tab);
      if (detail.highlightView) setActiveHighlightView(detail.highlightView);
      if (detail.round != null) setSelectedRound(detail.round);
    };
    window.addEventListener(ANALYSIS_VIEW_EVENT, onView);
    return () => window.removeEventListener(ANALYSIS_VIEW_EVENT, onView);
  }, [sessionIdentity, setActiveHighlightView, setActiveTab, setSelectedRound]);
  const uploadedDemoCount = s.uploadedDemos?.length || 0;
  const parsedDemoCount = matches.filter((match) => match?.parsed).length;
  const allDemosParsed = uploadedDemoCount > 0
    && matches.length === uploadedDemoCount
    && matches.every((match) => match?.parsed);
  const analysisGateActive = Boolean(
    s.parsing
    || s.anyDemoParsing
    || s.analysisInlineProgress?.active,
  );
  const analysisGateText = s.analysisInlineProgress?.text
    || s.progressText
    || (analysisGateActive
      ? t("analysis.workspace.batchParsing", { parsed: parsedDemoCount, total: uploadedDemoCount })
      : t("analysis.workspace.batchPending", { n: Math.max(0, uploadedDemoCount - parsedDemoCount) }));
  const meta = s.matchMeta || currentUpload?.match_meta || matches[s.currentMatchIndex]?.match_meta || {};
  const rawTeams = useMemo(() => splitTeams(s.players), [s.players]);
  const {
    avatars: steamAvatars,
    onlineAssetsEnabled,
  } = useSteamPlayerAvatars(s.players);
  const rawTeamAName = meta.team_a_name || firstTeamName(rawTeams.a, "Team A");
  const rawTeamBName = meta.team_b_name || firstTeamName(rawTeams.b, "Team B");
  const swapTeams = shouldSwapTeamAB(rawTeamAName, rawTeamBName);
  const teams = useMemo(
    () => (swapTeams ? { a: rawTeams.b, b: rawTeams.a } : rawTeams),
    [rawTeams, swapTeams],
  );
  const teamAName = swapTeams ? rawTeamBName : rawTeamAName;
  const teamBName = swapTeams ? rawTeamAName : rawTeamBName;
  const normalizedMeta = useMemo(
    () => (swapTeams ? {
      ...meta,
      team_a_name: meta.team_b_name,
      team_b_name: meta.team_a_name,
      team_a_score: meta.team_b_score,
      team_b_score: meta.team_a_score,
    } : meta),
    [meta, swapTeams],
  );
  const workspaceFallback = useMemo(() => ({
    players: s.players,
    meta: normalizedMeta,
    teamAName,
    teamBName,
    swapTeams,
  }), [s.players, normalizedMeta, teamAName, teamBName, swapTeams]);
  const workspace = useWorkspaceData(s.analysisWorkspace, workspaceFallback);
  const teamAScore = Number(workspace.team_a_score ?? normalizedMeta.team_a_score ?? 0);
  const teamBScore = Number(workspace.team_b_score ?? normalizedMeta.team_b_score ?? 0);
  const durationMins = Number(workspace.duration_mins ?? meta.duration_mins ?? 0);
  const totalRounds = Number(workspace.summary?.total_rounds ?? workspace.rounds?.length ?? meta.total_rounds ?? 0);
  const parsingCurrent = Boolean(s.parsing || s.parsingByIndex?.[s.currentMatchIndex]);
  const selectedCount = s.selectedPlayersList?.length || 0;
  const parsedNames = s.parsedPlayerNames || [];
  const parsedPlayers = s.currentParsed?.players || {};
  const activePlayer = s.currentActivePlayer || (s.hasLocalSteamAccount ? "" : playerIdentityKey(s.players?.[0]));
  const selectedPlayer = (s.players || []).find((player) => playerIdentityKey(player) === activePlayer) || null;
  const activePlayerLabel = playerName(selectedPlayer) || activePlayer;
  const selectedAvatarUrl = selectedPlayer ? steamAvatars?.[steamIdForPlayer(selectedPlayer)] || "" : "";
  const activeAnalysisPlayer = (workspace.players || []).find((player) => (
    playerIdentityKey(player) === activePlayer
  ))?.name || activePlayerLabel;

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadCosmeticsView(); }, 500);
    return () => window.clearTimeout(timer);
  }, []);

  const currentFootprintEntry = useMemo(() => {
    if (!currentUpload && !s.currentFilename) return null;
    const roundNum = activeTab === "replay" ? replayRound : (activeTab === "rounds" ? selectedRound : null);
    const activePlayerKey = selectedPlayer ? playerIdentityKey(selectedPlayer) : "";
    const playerStatsRow = (workspace.players || []).find((p) => playerIdentityKey(p) === activePlayerKey) || selectedPlayer;
    const pKills = Number(playerStatsRow?.kills);
    const pDeaths = Number(playerStatsRow?.deaths);
    const hlCount = (s.clips || []).filter((c) => c?.category === "highlight").length;
    return {
      demoId: currentUpload?.id ?? s.libraryDemoIdsByIndex?.[s.currentMatchIndex] ?? null,
      demoPath: currentUpload?.path || currentUpload?.cached_path || "",
      demoFilename: currentUpload?.filename || s.currentFilename || "",
      displayName: currentUpload?.display_name || currentUpload?.filename || s.currentFilename || "",
      mapName: meta.map_name || "",
      scoreOwn: Number.isFinite(teamAScore) ? teamAScore : null,
      scoreOpp: Number.isFinite(teamBScore) ? teamBScore : null,
      matchDate: meta.match_date || currentUpload?.match_date || currentUpload?.estimated_match_date || "",
      source: meta.source || currentUpload?.source || "",
      durationMins: Number.isFinite(durationMins) && durationMins > 0 ? Math.round(durationMins) : null,
      playerKills: Number.isFinite(pKills) ? pKills : null,
      playerDeaths: Number.isFinite(pDeaths) ? pDeaths : null,
      highlightsCount: hlCount > 0 ? hlCount : null,
      targetPlayer: activePlayerLabel || "",
      targetSteamId: selectedPlayer ? steamIdForPlayer(selectedPlayer) : "",
      view: {
        tab: activeTab,
        highlightView: activeHighlightView,
        round: roundNum ?? undefined,
      },
    };
  }, [
    activeHighlightView,
    activePlayerLabel,
    activeTab,
    currentUpload,
    durationMins,
    meta.map_name,
    meta.match_date,
    meta.source,
    replayRound,
    s.clips,
    s.currentFilename,
    s.currentMatchIndex,
    s.libraryDemoIdsByIndex,
    selectedPlayer,
    selectedRound,
    teamAScore,
    teamBScore,
    workspace.players,
  ]);

  useEffect(() => {
    if (!s.hasDemos || !allDemosParsed || analysisGateActive || !currentFootprintEntry) return;
    const store = useWorkspaceNavigationStore.getState();
    store.setLastAnalysisContext(currentFootprintEntry);
    store.recordFootprint(currentFootprintEntry);
  }, [allDemosParsed, analysisGateActive, currentFootprintEntry, s.hasDemos]);
  const activePlayerResult = activePlayer ? parsedPlayers[activePlayer] : null;
  const playerAiReviewed = Boolean(activePlayerResult?.ai_reviewed) || (activePlayerResult?.clips || []).some((clip) => (
    clip?.ai_score != null || String(clip?.ai_commentary || clip?.ai_comment || "").trim()
  ));
  const playerAiReviewing = Boolean(s.aiReviewingPlayers?.[`${s.currentMatchIndex}:${activePlayer}`]);
  const regularClips = (s.clips || []).filter((clip) => clip.category !== "meme_death");
  const compilationClips = regularClips.filter((clip) => clip.category === "compilation");
  const singleClips = regularClips.filter((clip) => clip.category !== "compilation");
  const tagCounts = useMemo(() => {
    const counts = new Map([[ALL_TAG, singleClips.length]]);
    singleClips.forEach((clip) => (clip.context_tags || []).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1)));
    return [...counts.entries()];
  }, [singleClips]);
  const activeTag = selectedTag !== ALL_TAG && tagCounts.some(([tag]) => tag === selectedTag) ? selectedTag : ALL_TAG;
  const visibleClips = activeTag === ALL_TAG
    ? singleClips
    : singleClips.filter((clip) => (clip.context_tags || []).includes(activeTag));
  const selectable = visibleClips.filter(clip => s.selectableClipUids?.has(clip.client_clip_uid));
  const selectedCountInView = selectable.filter(clip => s.selectedClientClipUids.has(clip.client_clip_uid)).length;
  const weaponSummary = summarizeWeaponKills(s.roundTimeline);
  const modeCounts = {
    clips: singleClips.length,
    rounds: Array.isArray(s.roundTimeline) ? s.roundTimeline.length : 0,
    weapons: weaponSummary.groupCount,
  };
  const canAnalyze = Boolean(s.hasDemos && selectedCount && !parsingCurrent);
  const showDockedActionBar = activeTab === "highlights"
    && activeHighlightView === "clips"
    && Boolean(selectedPlayer)
    && regularClips.length > 0;

  const selectPlayer = (value) => {
    const matched = [...(s.players || []), ...(workspace.players || [])].find((player) => (
      playerIdentityKey(player) === value
      || String(player?.name || "") === value
    ));
    const playerKey = matched ? playerIdentityKey(matched) : value;
    s.setActivePlayerTabs((previous) => ({ ...previous, [s.currentMatchIndex]: playerKey }));
    setActiveHighlightView("clips");
    setSelectedTag(ALL_TAG);
    if (s.aiMode) void s.ensurePlayerAiReview?.(playerKey, s.currentMatchIndex);
  };

  const playCurrentDemo = () => {
    if (!currentUpload) return;
    void requestPlayDemo({
      id: currentUpload.id,
      path: currentUpload.path,
      label: currentUpload.filename || s.currentFilename || "Demo",
    });
  };

  const openPlayerStats = (name) => {
    selectPlayer(name);
    setActiveTab("players");
  };

  const openRound = (roundNumber) => {
    setSelectedRound(roundNumber);
    setActiveTab("rounds");
  };

  const openReplayRound = (roundNumber) => {
    setReplayRound(roundNumber);
    setActiveTab("replay");
  };

  const selectAnalysisTab = (key) => {
    if (activeTab === "replay" && key !== "replay") {
      useReplayStore.getState().requestSuspendPlayback();
    }
    setActiveTab(key);
  };

  if (!s.hasDemos) {
    return (
      <div className="relative isolate flex h-full min-h-0 flex-col overflow-y-auto bg-cs2-bg-page p-5 sm:p-6">
        <LucasWorkshopBackground locale={locale} />
        <div className="mx-auto w-full max-w-5xl space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card/[0.97] px-4 py-3"><div><h1 className="text-lg font-black text-cs2-text-primary">{t("analysis.workspace.title")}</h1><p className="mt-1 text-[11px] text-cs2-text-muted">{t("analysis.workspace.uploadHint")}</p></div><div className="flex flex-wrap items-center gap-2"><Link to="/library" className="inline-flex items-center gap-1.5 rounded-md border border-cs2-border bg-cs2-bg-input px-3 py-2 text-[11px] font-semibold text-cs2-text-secondary hover:border-cs2-accent/45 hover:text-cs2-text-primary"><Library className="h-3.5 w-3.5" />{t("analysis.workspace.openLibrary")}</Link></div></div>
          <DemoUpload onUpload={s.handleUpload} loading={Boolean(s.parsing)} loadingText={s.progressText} aiEnabled={Boolean(s.aiMode)} />
          <RecentFootprintsStrip compact />
        </div>
      </div>
    );
  }

  if (analysisGateActive) {
    return (
      <div className="relative isolate flex h-full min-h-0 flex-col overflow-y-auto bg-cs2-bg-page p-5 sm:p-6">
        <LucasWorkshopBackground locale={locale} />
        <div className="mx-auto w-full max-w-5xl space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-cs2-border-subtle bg-cs2-bg-card/[0.97] px-4 py-3">
            <div>
              <h1 className="text-lg font-black text-cs2-text-primary">{t("analysis.workspace.title")}</h1>
              <p className="mt-1 text-[11px] text-cs2-text-muted">{t("analysis.workspace.waitForAll")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={s.handleResetDemo} disabled={analysisGateActive}>
                <RefreshCw className="h-3.5 w-3.5" />{t("analysis.workspace.resetDemos")}
              </Button>
            </div>
          </div>
          <DemoUpload onUpload={s.handleUpload} loading loadingText={analysisGateText} aiEnabled={Boolean(s.aiMode)} />
        </div>
      </div>
    );
  }

  return (
    <div className="relative isolate flex h-full min-h-0 w-full flex-col overflow-hidden bg-cs2-bg-page text-cs2-text-primary">
      <LucasWorkshopBackground locale={locale} />
      <header className="relative z-[60] @container/analysishead shrink-0 overflow-visible border-b border-cs2-border-subtle bg-cs2-bg-card/[0.97] py-2.5 min-[1600px]:py-3">
        <div className={`${PAGE_CONTAINER_CLASS} flex flex-wrap items-center justify-between gap-3`} data-testid="demo-analysis-header-container">
          <div className="order-[-2] flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 min-[1600px]:h-9 min-[1600px]:w-9 shrink-0 items-center justify-center rounded-lg bg-cs2-accent-soft text-cs2-accent"><BarChart3 className="h-4 w-4 min-[1600px]:h-4.5 min-[1600px]:w-4.5" /></div>
            <div className="min-w-0"><h1 className="text-[15px] min-[1600px]:text-base font-black tracking-wide">{t("analysis.workspace.title")}</h1><p title={identity?.filename || s.currentFilename} className="truncate text-[11px] text-cs2-text-secondary">{identity?.map && <span className="mr-2 font-semibold uppercase">{identity.map}</span>}{identity?.text}</p></div>
          </div>
          <DemoSelector matches={matches} currentIndex={s.currentMatchIndex} onChange={s.setCurrentMatchIndex} />
          <div className="analysis-header-actions flex min-w-0 max-w-full flex-wrap items-center gap-2 @min-[1280px]/analysishead:order-[-1] @min-[1280px]/analysishead:ml-auto">
            <FreeRecording key={s.currentFilename + activePlayer} player={activePlayerLabel}/>
            <AnalysisMapMaterialControl s={s} t={t} en={locale === "en"} />
            <AnalysisFootprintButton entry={currentFootprintEntry} />
            <Link
              to="/queue"
              data-testid="analysis-queue-link"
              className="inline-flex items-center border border-cs2-accent/40 bg-cs2-accent-soft text-cs2-accent transition-colors hover:border-cs2-accent"
            >
              {t("analysis.workspace.queueLink", { n: s.queue?.length ?? 0 })}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
            <Button variant="secondary" size="sm" disabled={!currentUpload?.id && !currentUpload?.path} onClick={playCurrentDemo}>
              <Play className="h-3.5 w-3.5 fill-current" />
              {t("analysis.workspace.playDemo")}
            </Button>
            <Button variant="secondary" size="sm" onClick={s.handleResetDemo} disabled={s.anyDemoParsing}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t("analysis.workspace.switchDemo")}
            </Button>
          </div>
        </div>
      </header>

      <main className={`${PAGE_CONTAINER_CLASS} min-h-0 flex-1 py-3`} data-testid="demo-analysis-content-container">
        <div className="analysis-workspace-grid h-full" data-testid="analysis-fixed-workspace">
          <aside className="flex h-full min-h-0 flex-col gap-2 overflow-hidden" data-testid="analysis-scoreboard-panel">
            <MatchRailSummary
              teamAName={teamAName}
              teamBName={teamBName}
              teamAScore={teamAScore}
              teamBScore={teamBScore}
              mapName={meta.map_name}
              totalRounds={totalRounds}
              durationMins={durationMins}
            />
            {s.hasLocalSteamAccount && (
              <p className="px-2 text-xs text-cs2-text-secondary">
                {s.localDemoPlayer
                  ? t("analysis.workspace.localPlayer", { name: playerName(s.localDemoPlayer) })
                  : t("analysis.workspace.localPlayerMissing")}
              </p>
            )}
            <PlayerPicker teams={teams} teamAName={teamAName} teamBName={teamBName} activePlayer={activePlayer} playerStats={workspace.players} parsedPlayers={parsedPlayers} totalPlayers={s.players.length} parsing={parsingCurrent} avatars={steamAvatars} onSelect={selectPlayer} />
          </aside>

          <section className="flex h-full min-h-0 min-w-0 flex-col gap-2" data-testid="analysis-main-panel">
            <AnalysisViewNavigation activeTab={activeTab} onSelectTab={selectAnalysisTab} />
            <div className="analysis-center-surface flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="analysis-view-content-card">
              <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] p-3">
              <div key={activeTab} className="ra-tab-enter min-h-full">
              {activeTab === "highlights" && (
                <div className="space-y-3">
                  {!s.currentParsed ? <EmptyResult parsing={parsingCurrent} onAnalyze={() => void s.handleParse()} disabled={!canAnalyze} /> : !selectedPlayer ? (
                    <div className="flex min-h-[360px] items-center justify-center rounded-xl border border-dashed border-cs2-border bg-cs2-bg-page/45 p-8 text-center"><div><Users className="mx-auto h-7 w-7 text-cs2-text-muted" /><h2 className="mt-3 text-[13px] font-bold">{t("analysis.workspace.pickPlayerFirst")}</h2><p className="mt-1 text-[11px] text-cs2-text-muted">{t("analysis.workspace.pickPlayerHint")}</p></div></div>
                  ) : (
                    <>
                      <HighlightWorkspaceToolbar
                        activeHighlightView={activeHighlightView}
                        setActiveHighlightView={setActiveHighlightView}
                        selectedPlayer={selectedPlayer}
                        activePlayer={activePlayerLabel}
                        regularClips={regularClips}
                        playerAiReviewing={playerAiReviewing}
                        playerAiReviewed={playerAiReviewed}
                        aiMode={s.aiMode}
                        tagCounts={tagCounts}
                        selectedTag={activeTag}
                        setSelectedTag={setSelectedTag}
                        locale={locale}
                        avatars={steamAvatars}
                        modeCounts={modeCounts}
                      />
                      {activeHighlightView === "clips" && (
                        <>
                          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                            <QuickQueueActions
                              currentPlayer={activePlayerLabel}
                              onAddHighlights={s.handleAddCurrentPlayerHighlights}
                              onAddFails={s.handleAddCurrentPlayerFails}
                              canAddHighlights={s.canAddCurrentPlayerHighlights}
                              canAddFails={s.canAddCurrentPlayerFails}
                              disabled={parsingCurrent}
                            />
                            <div className="min-w-0 flex-1">
                              <CompilationPacks
                                clips={compilationClips}
                                locale={locale}
                                queuedClientClipUids={s.queuedClientClipUidsForCurrentDemo}
                                onAdd={s.handleAddClipToQueue}
                                onRemove={s.handleDequeueClip}
                                freezeToDeathDraft={s.freezeToDeathDraft}
                                onFreezeToDeathDraftChange={s.setFreezeToDeathDraft}
                                matchTotalRounds={s.roundMontageMaxRounds}
                                disabled={parsingCurrent}
                              />
                            </div>
                          </div>
                          {singleClips.length ? (
                            <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
                              <h3 className="text-[13px] font-semibold text-cs2-text-primary">{t("analysis.clipsTitle")}</h3>
                              <span className="text-xs text-cs2-text-muted">
                                {activeTag === ALL_TAG
                                  ? t("analysis.clipsCount", { n: visibleClips.length })
                                  : t("analysis.clipsFilteredCount", { tag: labelTag(activeTag, locale), n: visibleClips.length })}
                              </span>
                            </div>
                          ) : null}
                          <ClipList clips={visibleClips} targetPlayer={activePlayer} selectedIds={s.selectedClientClipUids} onToggle={s.handleToggleClip} aiMode={s.aiMode} queuedClientClipUids={s.queuedClientClipUidsForCurrentDemo} onDequeue={s.handleDequeueClip} onEnqueue={s.handleAddClipToQueue} onTagClick={(tag) => setSelectedTag(activeTag === tag ? ALL_TAG : tag)} activeTag={activeTag} parsedPlayers={parsedPlayers} matchTotalRounds={s.roundMontageMaxRounds} freezeToDeathDraft={s.freezeToDeathDraft} onFreezeToDeathDraftChange={s.setFreezeToDeathDraft} roundMontagePickerDisabled={parsingCurrent} suppressSummaryHeader />
                        </>
                      )}
                      {activeHighlightView === "rounds" && <RoundTimelineView demoPath={currentUpload?.path} targetSteamId={s.matchMeta?.target_steam_id} roundTimeline={s.roundTimeline} focusedPlayer={activeAnalysisPlayer} demoFilename={s.currentFilename} mapName={s.matchMeta?.map_name || ""} queuedClientClipUids={s.queuedClientClipUidsForCurrentDemo} onAddEvent={s.handleAddTimelineEventToQueue} onAddRound={s.handleAddTimelineRoundToQueue} onAddEventsBatch={s.handleAddTimelineEventsBatchToQueue} onRemoveEvent={s.handleRemoveTimelineEventFromQueue} onRemoveRound={s.handleRemoveTimelineRoundFromQueue} suppressSummaryHeader />}
                      {activeHighlightView === "weapons" && <WeaponKillsView roundTimeline={s.roundTimeline} focusedPlayer={activeAnalysisPlayer} demoFilename={s.currentFilename} mapName={s.matchMeta?.map_name || ""} queuedClientClipUids={s.queuedClientClipUidsForCurrentDemo} onAdd={s.handleAddWeaponKillsToQueue} onRemove={s.handleDequeueClip} onAddEvent={s.handleAddTimelineEventToQueue} onAddEventsBatch={s.handleAddTimelineEventsBatchToQueue} onRemoveEvent={s.handleRemoveTimelineEventFromQueue} suppressSummaryHeader />}
                    </>
                  )}
                </div>
              )}

              {activeTab === "replay" && (
                <Demo2DReplayPreview
                  key={currentUpload?.path || currentUpload?.id || s.currentMatchIndex}
                  workspace={workspace}
                  demoPath={currentUpload?.path}
                  players={s.players}
                  teamAName={workspace.team_a_name || teamAName}
                  teamBName={workspace.team_b_name || teamBName}
                  initialRound={replayRound}
                  onRoundChange={setReplayRound}
                />
              )}

              {activeTab === "heatmap" && (
                <DemoHeatmapView
                  key={currentUpload?.path || currentUpload?.id || s.currentMatchIndex}
                  workspace={workspace}
                  demoPath={currentUpload?.path}
                  players={s.players}
                  selectedPlayer={activePlayer}
                />
              )}

              {activeTab === "overview" && (
                <OverviewView
                  data={workspace}
                  onSelectPlayer={openPlayerStats}
                  onOpenRound={openRound}
                  onOpenReplayRound={openReplayRound}
                  onOpenHighlights={() => setActiveTab("highlights")}
                />
              )}

              {activeTab === "rounds" && (
                <RoundsView
                  data={workspace}
                  selectedRound={selectedRound}
                  onSelectRound={setSelectedRound}
                  onOpenReplayRound={openReplayRound}
                />
              )}

              {activeTab === "players" && (
                <PlayersView
                  data={workspace}
                  selectedPlayer={activePlayer}
                  rosterPlayer={selectedPlayer}
                  avatarUrl={selectedAvatarUrl}
                  onBackToOverview={() => setActiveTab("overview")}
                />
              )}

              {activeTab === "cosmetics" && (
                <Suspense fallback={<div className="delayed-feedback flex min-h-full items-center justify-center" aria-label={t("app.loadingPage")}><Loader2 className="h-7 w-7 animate-spin text-cs2-orange" /></div>}>
                  <CosmeticsView
                    key={`${currentUpload?.id ?? "no-id"}:${currentUpload?.path || s.currentMatchIndex}`}
                    workspace={workspace}
                    selectedPlayer={selectedPlayer || workspace.players?.find((player) => playerIdentityKey(player) === activePlayer)}
                    locale={locale}
                    onlineAssetsEnabled={onlineAssetsEnabled}
                    demoId={currentUpload?.id}
                    avatarUrl={selectedAvatarUrl}
                  />
                </Suspense>
              )}

              {activeTab === "economy" && <EconomyView data={workspace} onOpenRound={openRound} />}
              </div>
              </div>
              {showDockedActionBar ? (
                <ActionBar
                  selectedCount={selectedCountInView}
                  totalCount={selectable.length}
                  hasSelection={selectedCountInView > 0}
                  onSelectAll={() => s.handleSelectAll(selectable)}
                  onDeselectAll={s.handleDeselectAll}
                  onAddSelectedToQueue={() => s.handleAddSelectedToQueue(selectable)}
                  batchRecording={false}
                />
              ) : null}
            </div>
          </section>
        </div>
      </main>
      <DemoPlaybackUi />
    </div>
  );
}
