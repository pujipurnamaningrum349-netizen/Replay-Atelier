import { Play, Square, Trash2, Layers, Timer, Save } from "lucide-react";
import { useT } from "../../i18n/useT.js";
import { useLocaleStore } from "../../i18n/localeStore.js";
import { Segmented, SettingsButton } from "../../pages/settings/SettingsControls.jsx";

const FPS_OPTIONS = [60, 120, 144, 240].map((value) => ({ value, label: String(value) }));

/**
 * @param {{
 *   queueLength: number,
 *   totalEstimateSec: number,
 *   batchRecording: boolean,
 *   onStart: () => void,
 *   onAbort: () => void,
 *   abortRequested?: boolean,
 *   onClear: () => void,
 *   disabledStart: boolean,
 *   captureSettings?: {
 *     engine: string, setEngine: (value: string) => void,
 *     hlaeFps: number, setHlaeFps: (value: number) => void,
 *     frameLayout: string, setFrameLayout: (value: string) => void,
 *     onSaveDefault?: () => void, matchesDefault?: boolean, savingDefault?: boolean, saveError?: boolean
 *   } | null,
 * }} props
 */
export default function RecordingControlDock({
  queueLength,
  totalEstimateSec,
  batchRecording,
  onStart,
  onAbort,
  abortRequested = false,
  onClear,
  disabledStart,
  steamRunning,
  autoNext,
  onToggleAutoNext,
  captureSettings,
  children,
}) {
  const t = useT();
  const en = useLocaleStore((s) => s.effectiveLocale === "en");

  const estLabel =
    totalEstimateSec <= 0
      ? "—"
      : totalEstimateSec < 60 ? Math.max(1,Math.round(totalEstimateSec)) + " s"
      : totalEstimateSec >= 3600
        ? `${Math.floor(totalEstimateSec / 3600)}h ${Math.round((totalEstimateSec % 3600) / 60)}m`
        : `${Math.max(1, Math.round(totalEstimateSec / 60))} min`;

  const steamReady = steamRunning === true;
  const waitingLabel = steamRunning === false ? t("queue.dockStatusSteamOffline")
    : steamRunning === null ? (en ? "Checking Steam…" : "正在检测 Steam…")
    : (en ? "Steam status unknown" : "Steam 状态待确认");
  const queuedLabel = steamReady ? t("queue.dockStatusReady") : waitingLabel;
  const statusLabel = batchRecording ? t("queue.dockStatusRecording")
    : queueLength || steamRunning === false ? queuedLabel : t("queue.dockStatusIdle");
  const secondaryStatus = batchRecording && queueLength > 0
    ? { label: queuedLabel, tone: steamReady ? "text-cs2-emerald-on-surface" : "text-cs2-amber-on-surface" }
    : null;
  const statusClass = batchRecording || (steamReady && queueLength)
    ? "inline-flex items-center gap-1.5 text-xs font-semibold text-cs2-emerald-on-surface"
    : !steamReady
      ? "inline-flex items-center gap-1.5 text-xs font-semibold text-cs2-amber-on-surface"
      : "inline-flex items-center gap-1.5 text-xs text-cs2-text-muted";
  const startDisabled = disabledStart || !steamReady;

  return (
    <div data-testid="recording-control-dock" className="flex w-full shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-cs2-border-subtle bg-cs2-bg-card/90 backdrop-blur-md p-2.5">
      {captureSettings && (
        <div className="flex basis-full flex-wrap items-center gap-x-5 gap-y-2 border-b border-cs2-border-subtle pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-cs2-text-secondary">{t("queue.captureEngine")}</span>
            <Segmented
              stable
              ariaLabel={t("queue.captureEngine")}
              value={captureSettings.engine}
              onChange={captureSettings.setEngine}
              disabled={batchRecording}
              options={[{ value: "obs", label: "OBS" }, { value: "hlae", label: t("queue.hlaeEngine") }]}
            />
          </div>
          {captureSettings.engine === "hlae" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-cs2-text-secondary">FPS</span>
              <Segmented
                ariaLabel={t("queue.hlaeFps")}
                value={captureSettings.hlaeFps}
                onChange={captureSettings.setHlaeFps}
                disabled={batchRecording}
                options={FPS_OPTIONS}
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-cs2-text-secondary">{t("queue.frameLayout")}</span>
            <Segmented
              ariaLabel={t("queue.frameLayout")}
              value={captureSettings.frameLayout}
              onChange={captureSettings.setFrameLayout}
              disabled={batchRecording}
              options={[
                { value: "source", label: t("queue.frameLayoutProfile"), title: captureSettings.engine === "hlae" ? t("queue.frameLayoutProfileHint") : undefined },
                {
                  value: "stretch_4_3",
                  label: t("queue.frameLayoutStretch"),
                  title: t("queue.frameLayoutStretchHint"),
                },
              ]}
            />
          </div>
          {captureSettings.onSaveDefault ? (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {captureSettings.saveError && <span role="alert" className="text-xs text-cs2-text-error">{t("queue.captureDefaultSaveError")}</span>}
              <SettingsButton
                icon={Save}
                busy={captureSettings.savingDefault}
                disabled={batchRecording || captureSettings.matchesDefault || captureSettings.savingDefault}
                onClick={captureSettings.onSaveDefault}
              >
                {t(captureSettings.saveError ? "queue.captureSaveDefault" : captureSettings.matchesDefault ? "queue.captureIsDefault" : "settings.savingBtn")}
              </SettingsButton>
            </div>
          ) : null}
        </div>
      )}
      {children}
      <div
        data-testid="recording-control-status-tray"
        className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-cs2-text-muted"
      >
        <span className="inline-flex items-center gap-1">
          <Layers className="h-3 w-3 text-cs2-text-muted" />
          <span className="text-cs2-text-muted">{t("queue.dockTasks")}</span>
          <span className="font-semibold tabular-nums text-cs2-text-secondary">{queueLength}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <Timer className="h-3 w-3 text-cs2-text-muted" />
          <span className="text-cs2-text-muted">{t("queue.dockEst")}</span>
          <span className="font-semibold tabular-nums text-cs2-text-secondary">{estLabel}</span>
        </span>
        <span role="status" className={statusClass}>
          <span aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full bg-current ${batchRecording ? "animate-pulse" : ""}`}
          />
          {statusLabel}
        </span>
        {secondaryStatus ? (
          <span role="status" className={`inline-flex items-center gap-1.5 text-xs font-semibold ${secondaryStatus.tone}`}>
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            {secondaryStatus.label}
          </span>
        ) : null}
        {batchRecording && queueLength > 0 && typeof autoNext === "boolean" ? (
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-cs2-border-subtle bg-cs2-bg-input px-2.5 py-0.5 text-[11px] font-medium text-cs2-text-secondary hover:border-cs2-accent/50 hover:text-cs2-text-primary">
            <input
              type="checkbox"
              className="accent-cs2-accent"
              checked={autoNext}
              onChange={(e) => onToggleAutoNext?.(e.target.checked)}
            />
            <span>
              {autoNext
                ? (en ? "Auto-record next after current" : "上批录完自动接续")
                : (en ? "Auto-continue paused" : "暂不自动接续（勾选可排在上一批后录制）")}
            </span>
          </label>
        ) : null}
      </div>

      <div
        data-testid="recording-control-action-tray"
        className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5"
      >
        <div className="flex flex-col items-end gap-0.5">
          <button
            type="button"
            disabled={!batchRecording && startDisabled}
            onClick={() => onStart()}
            className="inline-flex items-center gap-1.5 rounded-md bg-cs2-accent px-4 py-2 text-[12px] font-bold text-cs2-text-on-accent transition-colors hover:bg-cs2-accent-light disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Play className="h-3.5 w-3.5" />
            {batchRecording ? t("queue.recordingProgressTitle") : t("queue.btnStartRecording")}
          </button>
        </div>
        <button
          type="button"
          disabled={!batchRecording || abortRequested}
          onClick={() => void onAbort()}
          className="inline-flex items-center gap-1 rounded-md border border-cs2-border px-3.5 py-2 text-[12px] font-semibold text-cs2-text-secondary transition-colors hover:border-cs2-rose-border hover:text-cs2-red-on-surface disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Square className="h-3.5 w-3.5" />
          {t("queue.btnStop")}
        </button>
        <button
          type="button"
          disabled={queueLength === 0 || batchRecording}
          onClick={() => onClear()}
          className="inline-flex items-center gap-1 rounded-md border border-cs2-border px-3.5 py-2 text-[12px] font-semibold text-cs2-text-muted transition-colors hover:border-cs2-rose-border hover:text-cs2-red-on-surface disabled:opacity-30"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {t("queue.btnClear")}
        </button>
      </div>
    </div>
  );
}
