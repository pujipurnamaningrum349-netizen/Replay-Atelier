import { isAtelierBuild } from "../../utils/atelierBuild";
import { applyCutSettings, firstCaptureGroup } from "../../utils/cutSettings";
import { keepEdits } from "../../utils/recordAgain";
import { distinctQueueItems } from "../../utils/queueIdentity";
import { useCallback, useEffect, useRef, useState } from "react";

import API from "../../api/api";
import { useObsSetup, startObsSetup, obsSetupMessage } from "../../stores/obsSetup";
import { useRecordingQueue } from "../../stores/recordingQueueStore";
import { messageFromApiCode } from "../../utils/apiErrorMessages";
import { formatRecordingApiError, parseRecordingApiError } from "../../utils/formatRecordingApiError";
import {
  recordingAbortToastKind,
  recordingQueueHadUnexpectedCs2Exit,
  recordingQueueWasAborted,
  unexpectedCs2ExitRecoveryMessageKey,
} from "../../utils/recordingAbort";
import {
  applySessionObsTransitionToRequests,
  buildRecordingQueueRequestsFromQueue,
} from "../../utils/recordingBatch";
import { splitRecordWarmupConfirmPayload } from "../../utils/warmupDefaults";
import { useRecordingPreferences, notifyQueue, prepareSound } from "../../stores/recordingPreferences";
import { recordingRecoverySummary, recordingVpkRecoverySummary } from "../../utils/recordingRecovery.js";
import { normalizePovVoiceMode } from "../../utils/povVoiceMode.js";
import { normalizeInputHudPosition } from "../../utils/inputHudPlacement.js";
import { applyRecordingPlayerAliases, recordingAliasDemoTargets } from "../../utils/playerAliases.js";

/** Owns one recording session from preflight through recovery and result reporting. */
export function useRecordingSessionController({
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
}) {
  const useAtelierConnection = isAtelierBuild();
  const inputs = useRef();
  inputs.current = { uploadedDemos, parsedMatches, demoLibraryItems };
  const [activeBatch, setActiveBatch] = useState([]);
  const [minimized, setMinimized] = useState(false);
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    if (!notice || notice.hidden || notice.outcome !== "success") return;
    const timer = setTimeout(() => setNotice(null), 9500);
    return () => clearTimeout(timer);
  }, [notice]);
  const [recordingEngine, setRecordingEngine] = useState(null);
  const batchRecording = recordingEngine !== null;
  const [recordingAbortRequested, setRecordingAbortRequested] = useState(false);
  const activeRecordingRef = useRef(null);
  const [recordingResults, setRecordingResults] = useState(null);
  const [recordingResultModalOpen, setRecordingResultModalOpen] = useState(false);
  const [recordingBlockedMessage, setRecordingBlockedMessage] = useState("");
  const [recordingBlockedCode, setRecordingBlockedCode] = useState(null);
  const [recordingRecoveryPrompt, setRecordingRecoveryPrompt] = useState({
    configRecoveryNeeded: null,
    povRecoveryNeeded: false,
  });
  const [recordWarmupOpen, setRecordWarmupOpen] = useState(false);
  const [recordingAliasDemos, setRecordingAliasDemos] = useState([]);
  const [warmupIntent, setWarmupIntent] = useState(null);
  const obsFrameLayout = useRef("source");
  const [configBackupStatus, setConfigBackupStatus] = useState(null);
  const [configBackupLoading, setConfigBackupLoading] = useState(false);

  const refreshConfigBackupStatus = useCallback(async () => {
    setConfigBackupLoading(true);
    try {
      const { data } = await API.get("/config-backup/status");
      const nextStatus = data && typeof data === "object" ? data : null;
      setConfigBackupStatus(nextStatus);
      return nextStatus;
    } catch (error) {
      const failedStatus = {
        fetch_failed: true,
        message: formatRecordingApiError(error, t, t("app.backendConnectFail")),
      };
      setConfigBackupStatus(failedStatus);
      return failedStatus;
    } finally {
      setConfigBackupLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refreshConfigBackupStatus();
  }, [refreshConfigBackupStatus]);

  const handleWarmupConfirm = useCallback(async (warmupPayload, capture) => {
    const isHlae = capture?.engine === "hlae";
    const frameLayout = isHlae ? capture.frameLayout : obsFrameLayout.current;
    const output = frameLayout === "stretch_4_3" ? { frame_layout: frameLayout } : {};
    const intent = warmupIntent;
    const { warmupForApi, session } = splitRecordWarmupConfirmPayload(warmupPayload);
    setRecordWarmupOpen(false);
    if (!isHlae && intent !== "batch") {
      setWarmupIntent(null);
      return;
    }

    setWarmupIntent(null);
    if (!queue.length || activeRecordingRef.current) return;
    const activeRecording = { engine: isHlae ? "hlae" : "obs", abortRequested: false, abortPending: false };
    activeRecordingRef.current = activeRecording;
    setRecordingAbortRequested(false);
    setRecordingRecoveryPrompt({ configRecoveryNeeded: null, povRecoveryNeeded: false });
    setRecordingResults(null);
    setRecordingResultModalOpen(false);
    setRecordingEngine(activeRecording.engine);
    const progressKey = isHlae ? "queue.hlaeActivity" : "common.preparingMapResources";
    setProgressText(t(progressKey), { loading: true });

    const prefs = useRecordingPreferences.getState();
    if (prefs.showFps) output.show_fps = true;
    if (isHlae && prefs.fullBackground) output.full_background = true;
    setMinimized(prefs.background || !!output.full_background);
    setNotice(null);
    const history = [];
    let submitted = 0;
    let outcome = "failure";
    let claimed = [];
    // Only the submitted batch is locked. New selections stay editable in the store.
    const putBack = (items, markFailed = false) => {
      if (!items.length) return;
      const tagged = markFailed ? items.map((item) => ({ ...item, returnedFromFailure: true })) : items;
      useRecordingQueue.setState(({ queue }) => ({
        queue: [...distinctQueueItems(tagged, queue), ...queue],
      }));
    };
    try {
      let pending = queue.slice(0, 100);
      while (pending.length) {
          const batch = firstCaptureGroup(pending);
          const remainingIds = new Set(pending.slice(batch.length).map(q => q.id));
          activeRecording.between = false;
          const { uploadedDemos, parsedMatches, demoLibraryItems } = inputs.current;
          let requests = buildRecordingQueueRequestsFromQueue(
            batch,
            useRecordingQueue.getState().globalPacing,
            uploadedDemos,
            parsedMatches,
            demoLibraryItems,
          );
          const mergeGroups = requests[Symbol.for("atelier.mergeGroups")] ?? [];
          if (!requests.length) {
            setProgressText(t("app.queueNoRecordableClips"));
            return;
          }
          if (!isHlae) {
            requests = applySessionObsTransitionToRequests(requests, session);
            requests = applyRecordingPlayerAliases(requests, session.player_aliases_by_demo);
          }
          const povHud = {
            enabled: session.experimental_pov_enabled,
            radar_mode: 0,
            teamcounter_numeric: Boolean(warmupForApi?.pov_teamcounter_numeric),
            voice_mode: normalizePovVoiceMode(warmupForApi?.pov_voice_mode),
            input_hud_enabled: session.input_hud_enabled !== false,
            input_hud_position: normalizeInputHudPosition(session.input_hud_position),
            input_hud_display_mode: "hybrid",
            input_audio_enabled: session.input_audio_enabled === true,
            combat_stats_hud_enabled: session.combat_stats_hud_enabled !== false,
            ...(warmupForApi?.spec_stats_enabled ? { spec_stats_enabled: true } : {}),
          };
          const body = isHlae ? { requests, fps: capture.fps, ...output, ...(mergeGroups.length ? { merge_groups: mergeGroups } : {}) } : {
            requests,
            ...output,
            ...(mergeGroups.length ? { merge_groups: mergeGroups } : {}),
            warmup: warmupForApi,
            // One-click connection may discover a different port or password.
            // The backend uses those saved, verified settings for the actual job.
            ...(useAtelierConnection ? {} : { obs: obsConfig }),
            cs2_extra_launch_args: session.cs2_extra_launch_args,
            record_inject_console_lines: session.record_inject_console_lines,
            skybox: { id: session.recording_skybox },
            map_material: { id: session.recording_map_material },
            weather: { id: session.recording_weather_effect },
            pov_hud: povHud,
          };
          applyCutSettings(body, batch[0], isHlae);
          if (!activeRecording.abortRequested) {
            setProgressText(t(progressKey), { loading: true });
          }
          const sources = new Map(requests.map(r => [r.request_id, r[Symbol.for("atelier.queueIds")] ?? [r.source_ref?.queue_item_id]]));
          const ids = new Set([...sources.values()].flat());
          claimed = batch.filter(item => ids.has(item.id));
          if (!claimed.length) throw new Error(t("app.queueNoRecordableClips"));
          useRecordingQueue.setState(({ queue }) => ({ queue: queue.filter(q => !ids.has(q.id)) }));
          setActiveBatch(claimed);
          submitted += claimed.length;
          const { data } = isHlae
            ? await API.post("recording/queue/hlae", body, { timeout: 0 })
            : await API.post("recording/queue", body);
          const results = Array.isArray(data) ? data : [];

          activeRecording.between = true;
          const reported = new Set(results.map(r => r.source_request_id ?? r.request_id));
          const complete = [...results];
          for (const request of requests) {
            if (!reported.has(request.request_id)) complete.push({
              request_id: request.request_id, success: false, error: activeRecording.abortRequested ? "aborted" : t("common.requestFail"),
            });
          }
          const requestQueueItems = {};
          requests.forEach((request) => {
            const queueItemId = request.source_ref?.queue_item_id;
            if (!queueItemId) return;
            const queueItem = batch.find((item) => item.id === queueItemId);
            if (queueItem) requestQueueItems[request.request_id] = queueItem;
          });
          const annotatedResults = complete.map((result, index) => ({
            ...result,
            recording_engine: result?.recording_engine ?? activeRecording.engine,
            _queueItems: claimed.filter(q => sources.get(result?.source_request_id ?? result?.request_id)?.includes(q.id)),
            _queueItem: requestQueueItems[result?.source_request_id ?? result?.request_id] ?? null,
            _index: history.length + index,
          }));
          const failed = annotatedResults.filter(r => !r.success);
          if (failed.length) {
            const succeededIds = new Set(
              annotatedResults
                .filter((r) => r.success)
                .flatMap((r) => sources.get(r.source_request_id ?? r.request_id) ?? [])
                .filter(Boolean),
            );
            const failedIds = new Set(
              failed
                .flatMap((r) => sources.get(r.source_request_id ?? r.request_id) ?? [])
                .filter(Boolean),
            );
            const hasUnmatchedFailure = failed.some(
              (r) => !(sources.get(r.source_request_id ?? r.request_id)?.length),
            );
            putBack(
              claimed.filter((q) => failedIds.has(q.id) || (hasUnmatchedFailure && !succeededIds.has(q.id))),
              true,
            );
            const completedByItem = new Map();
            for (const result of annotatedResults) {
              const itemId = result._queueItem?.id;
              if (!result.success || !itemId || !result._queueItem.separateKills) continue;
              const completed = completedByItem.get(itemId) ?? { ticks: new Set(), montageSaved: false };
              if (result.kill_fragment) completed.ticks.add(result.kill_fragment.tick);
              else completed.montageSaved = true;
              completedByItem.set(itemId, completed);
            }
            if (completedByItem.size) useRecordingQueue.getState().finishRecordedKillFragments(completedByItem);
          }
          const skipped = claimed.length !== batch.length;
          claimed = [];
          keepEdits(annotatedResults);
          history.push(...annotatedResults);
          setRecordingResults([...history]);

          const unexpectedCs2Exit = !isHlae && recordingQueueHadUnexpectedCs2Exit(results);
          const aborted = recordingQueueWasAborted(results, activeRecording.abortRequested);
          if (unexpectedCs2Exit) {
            const unexpectedExitResult = results.find(
              (item) => item?.error_code === "RECORDING_CS2_EXITED"
                || String(item?.error || "").toLowerCase() === "cs2_exited_unexpectedly",
            );
            const reportedRecovery = unexpectedExitResult?.recovery;
            const vpkRecovery = recordingVpkRecoverySummary(results);
            const vpkEnabled = vpkRecovery.enabled || session.experimental_pov_enabled
              || session.recording_skybox !== "default"
              || session.recording_map_material !== "default"
              || session.recording_weather_effect !== "default"
              || povHud.voice_mode !== "mute" || povHud.input_hud_enabled;
            const backupStatus = await refreshConfigBackupStatus();
            let povStatus = null;
            if (vpkEnabled) {
              try {
                const { data: nextPovStatus } = await API.get("experimental/pov/status");
                povStatus = nextPovStatus && typeof nextPovStatus === "object"
                  ? nextPovStatus
                  : { fetch_failed: true };
              } catch {
                povStatus = { fetch_failed: true };
              }
            }
            const configRecoveryNeeded = reportedRecovery?.player_config_restore_verified
              ? reportedRecovery.player_config_restored !== true
              : Boolean(backupStatus?.restore_required || backupStatus?.fetch_failed);
            const povRecoveryNeeded = !vpkEnabled
              ? false
              : vpkRecovery.enabled && vpkRecovery.state !== "unverified"
                ? vpkRecovery.state !== "restored"
                : Boolean(povStatus?.needs_restore || povStatus?.fetch_failed);
            setRecordingRecoveryPrompt({ configRecoveryNeeded, povRecoveryNeeded });
            setRecordingBlockedMessage(t(unexpectedCs2ExitRecoveryMessageKey({
              configRecoveryNeeded,
              povEnabled: vpkEnabled,
              povRecoveryNeeded,
              povRecoveryMode: vpkRecovery.detail?.verification_mode,
            })));
            setRecordingBlockedCode("RECORDING_CS2_EXITED");
            setProgressText(t("app.unexpectedCs2ExitToast"), { isError: true });
          } else if (aborted) {
            const backupStatus = await refreshConfigBackupStatus();
            const toastKind = recordingAbortToastKind(backupStatus, results);
            if (toastKind === "restore_pending") {
              setProgressText(t("app.abortRestorePending"), { isError: true });
            } else if (toastKind === "unverified") {
              setProgressText(t("app.abortRestoreUnverified"), { isError: true });
            } else if (toastKind === "not_needed") {
              setProgressText(t("app.abortConfigNotModified"), { autoDismissMs: 5000 });
            } else {
              setProgressText(t("app.abortCompleted"), { autoDismissMs: 5000 });
            }
          } else {
            setProgressText("", { autoDismissMs: 100 });
          }
          if (aborted || activeRecording.abortPending) { outcome = "stopped"; break; }
          if (unexpectedCs2Exit || failed.length || skipped) break;
          const status = await refreshConfigBackupStatus();
          const restored = state => ["restored", "not_needed"].includes(state);
          if (!status || status.fetch_failed || status.restore_required ||
              results.some(r => r.recovery && !restored(recordingRecoverySummary([r]).state)) ||
              !restored(recordingVpkRecoverySummary(results).state)) {
            setProgressText(t("app.queueRestoreUnverified"), { isError: true });
            break;
          }
          if (activeRecording.abortRequested || activeRecording.abortPending) { outcome = "stopped"; break; }
          // A restored clip is an editing draft until the user presses Start.
          const waiting = useRecordingQueue.getState();
          // Re-read remaining rows so edits/removals during a long export are respected.
          pending = waiting.queue.filter(q => remainingIds.has(q.id));
          if (pending.length) continue;
          const once = new Set(waiting.recordNextIds);
          const auto = useRecordingPreferences.getState().autoNext;
          pending = waiting.queue.filter(q => once.has(q.id) || (auto && !q.manualStart)).slice(0, 100);
          if (once.size) {
            for (const q of pending) once.delete(q.id);
            useRecordingQueue.setState({recordNextIds: [...once]});
          }
          if (!pending.length) { outcome = "success"; break; }
      }
    } catch (error) {
      putBack(claimed, true);
      const { text: detail, code: blockedCode } = parseRecordingApiError(
        error,
        t,
        t("common.requestFail"),
      );
      if (error.response?.status === 409 || error.response?.status === 422) {
        setRecordingBlockedMessage(detail || t("app.recordStartFailed"));
        setRecordingBlockedCode(blockedCode);
      }
      const toastKey = activeRecording.abortRequested ? "app.abortFail" : "app.batchRecordFail";
      setProgressText(t(toastKey, { msg: detail }), { isError: true });
    } finally {
      activeRecordingRef.current = null;
      useRecordingQueue.setState({recordNextIds: []});
      setRecordingAbortRequested(false);
      setRecordingEngine(null);
      setActiveBatch([]);
      const saved = history.filter(r => r.success).length;
      const waiting = useRecordingQueue.getState().queue.length;
      const mode = useRecordingPreferences.getState().results;
      const dialog = history.length > 0 && (mode === "dialog" || (mode === "auto" && submitted === 1));
      const stockWeatherCount = history.filter(r => r.success && r.weather_fallback_map).length;
      setNotice({ outcome, saved, waiting, stockWeatherCount, hidden: dialog || mode === "quiet" });
      if (dialog) setRecordingResultModalOpen(true);
      notifyQueue(outcome, saved, waiting);
      if (outcome !== "success") void refreshConfigBackupStatus();
    }
  }, [
    clearQueue,
    demoLibraryItems,
    obsConfig,
    useAtelierConnection,
    parsedMatches,
    queue,
    refreshConfigBackupStatus,
    setProgressText,
    t,
    uploadedDemos,
    warmupIntent,
  ]);

  const openBatchWarmup = useCallback(async (capture) => {
    if (!queue.length || batchRecording || workspaceVisit?.active === false) return;
    const leftPage = () => {
      if (workspaceVisit?.active !== false) return false;
      setProgressText(text => text === t("app.checkingPlayerConfig") || text === t("app.checkingObsConnection") ? "" : text);
      return true;
    };
    prepareSound();
    setProgressText(t("app.checkingPlayerConfig"), { loading: true });
    try {
      const { data: status } = await API.get("/config-backup/status");
      if (leftPage()) return;
      setConfigBackupStatus(status && typeof status === "object" ? status : null);
      if (status?.restore_required) {
        setProgressText("");
        setRecordingBlockedMessage(t("app.recordBlockedConfigNotRestored"));
        setRecordingBlockedCode("RECORDING_CONFIG_RESTORE_REQUIRED");
        return;
      }
    } catch {
      if (leftPage()) return;
      if (configBackupStatus?.restore_required) {
        setProgressText("");
        setRecordingBlockedMessage(t("app.recordBlockedConfigNotRestored"));
        setRecordingBlockedCode("RECORDING_CONFIG_RESTORE_REQUIRED");
        return;
      }
    }

    if (useAtelierConnection && capture?.engine === "hlae") {
      setQueueDrawerOpen(false);
      await handleWarmupConfirm({}, capture);
      return;
    }

    setProgressText(t("app.checkingObsConnection"), { loading: true });
    try {
      const automatic = useAtelierConnection && useRecordingPreferences.getState().autoConnect;
      if (automatic) {
        await startObsSetup();
        if (leftPage()) return;
        const { phase } = useObsSetup.getState();
        if (phase === "idle" || phase === "cancelled") { setProgressText(""); return; }
        if (phase !== "ready" && !(phase === "review" && !useRecordingPreferences.getState().autoCalibrate)) {
          setProgressText(obsSetupMessage(phase, t), { isError:true });
          return;
        }
      }
      const data = automatic ? useObsSetup.getState().connection : (await API.post("/obs/config-check", obsConfig)).data;
      if (leftPage()) return;
      if (!data?.connected) {
        const messageKey = {
          install_not_found: "obscfg.connect.missing",
          needs_safe_restart: "obscfg.connect.restart",
          needs_password: "obscfg.connect.password",
          invalid_password: "obscfg.connect.password",
          authentication_unavailable: "obscfg.connect.auth",
          websocket_config_failed: "obscfg.connect.config",
          launch_failed: "obscfg.connect.launch",
        }[data?.status] || "app.obsConnectFail";
        setProgressText(t(messageKey), { isError: true });
        return;
      }
    } catch (error) {
      if (leftPage()) return;
      const detail = error.response?.data?.detail;
      setProgressText(t("app.obsCheckFail", {
        msg: typeof detail === "string" ? detail : detail?.message || error.message,
      }), { isError: true });
      return;
    }
    try {
      setRecordingAliasDemos(recordingAliasDemoTargets(buildRecordingQueueRequestsFromQueue(
        queue, useRecordingQueue.getState().globalPacing, uploadedDemos, parsedMatches, demoLibraryItems,
      )));
    } catch (error) {
      setProgressText(formatRecordingApiError(error, t, t("app.recordStartFailed")), { isError: true });
      return;
    }
    setQueueDrawerOpen(false);
    obsFrameLayout.current = capture?.frameLayout ?? "source";
    setWarmupIntent("batch");
    setRecordWarmupOpen(true);
    setProgressText("");
  }, [batchRecording, configBackupStatus, demoLibraryItems, handleWarmupConfirm, obsConfig, parsedMatches, queue, setProgressText, setQueueDrawerOpen, t, uploadedDemos, useAtelierConnection, workspaceVisit]);

  const handleRestorePlayerConfig = useCallback(async () => {
    setProgressText(t("app.restoringPlayerConfig"), { loading: true });
    try {
      const { data } = await API.post("/config-backup/restore");
      const message = data?.ok
        ? messageFromApiCode(data?.code, t) || t("app.playerConfigRestored")
        : messageFromApiCode(data?.code, t) || t("app.playerConfigRestorePartial");
      setProgressText(message, { autoDismissMs: data?.ok ? 3000 : 4000 });
      await refreshConfigBackupStatus();
    } catch (error) {
      const detail = error.response?.data?.detail;
      if (error.response?.status === 409 && detail?.code === "CS2_RUNNING") {
        setRecordingBlockedMessage(t("app.restoreBlockedCs2Running"));
        setRecordingBlockedCode("CS2_RUNNING");
      } else {
        setProgressText(t("app.restoreFail", {
          msg: formatRecordingApiError(error, t, t("common.requestFail")),
        }), { autoDismissMs: 5000, isError: true });
      }
      await refreshConfigBackupStatus();
    }
  }, [refreshConfigBackupStatus, setProgressText, t]);

  const handleOpenConfigBackupDir = useCallback(async () => {
    try {
      const { data } = await API.post("/config-backup/open-dir");
      if (data && data.ok === false && data.backup_dir) {
        setProgressText(
          `${messageFromApiCode(data?.code, t) || t("app.openDirManual")} ${data.backup_dir}`,
        );
      }
    } catch (error) {
      setProgressText(t("app.openBackupDirFail", {
        msg: formatRecordingApiError(error, t, t("common.requestFail")),
      }), { isError: true });
    }
  }, [setProgressText, t]);

  const handleAbortBatchRecording = useCallback(async () => {
    const activeRecording = activeRecordingRef.current;
    if (!activeRecording || activeRecording.abortPending || activeRecording.abortRequested) return;
    if (activeRecording.between) {
      activeRecording.abortRequested = true;
      setRecordingAbortRequested(true);
      return;
    }
    activeRecording.abortPending = true;
    try {
      const { data } = await API.post("recording/abort");
      if (activeRecordingRef.current !== activeRecording) return;
      if (data?.status === "idle") {
        setProgressText(t("app.abortNoActive"), { autoDismissMs: 3000 });
        return;
      }
      activeRecording.abortRequested = true;
      setRecordingAbortRequested(true);
      const message = activeRecording.engine === "hlae" ? "app.abortingHlaeRecording" : "app.abortingRecording";
      setProgressText(t(message), { loading: true });
    } catch (error) {
      if (activeRecordingRef.current !== activeRecording) return;
      setProgressText(t("app.abortFail", {
        msg: formatRecordingApiError(error, t, t("common.requestFail")),
      }), { isError: true });
    } finally {
      activeRecording.abortPending = false;
    }
  }, [setProgressText, t]);

  const dismissWarmup = useCallback(() => {
    setRecordWarmupOpen(false);
    setWarmupIntent(null);
  }, []);

  const closeRecordingResults = useCallback(() => {
    setRecordingResultModalOpen(false);
  }, []);

  const clearRecordingResultsAndQueue = useCallback(() => {
    clearQueue();
    setRecordingResultModalOpen(false);
  }, [clearQueue]);

  const clearRecordingBlock = useCallback(() => {
    setRecordingBlockedMessage("");
    setRecordingBlockedCode(null);
    setRecordingRecoveryPrompt({ configRecoveryNeeded: null, povRecoveryNeeded: false });
  }, []);

  return {
    activeBatch, minimized, setMinimized, notice, setNotice, setRecordingResultModalOpen,
    batchRecording,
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
  };
}
