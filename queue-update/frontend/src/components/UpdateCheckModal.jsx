import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import API from "../api/api.js";
import { WorkspaceLayer } from "./ui/WorkspaceBounds.jsx";
import { useT } from "../i18n/useT.js";
import { normalizeUpdateMode } from "../utils/desktopUpdater";

function formatSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function githubInstaller(repo, version, setup) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+\.\d+\.\d+(?:-atelier\.\d+)?$/.test(version)) return "";
  for (const tag of [`v${version}`, version]) {
    const asset = `https://github.com/${repo}/releases/download/${tag}/Replay-Atelier-Setup-${version}.exe`;
    if (String(setup || "").endsWith(asset)) return asset;
  }
  return "";
}

const phaseKeys = {
  parallel: "dialog.updateParallel",
  testing: "dialog.updateTestingSources",
  verifying: "dialog.updateVerifying",
  connecting: "dialog.updateConnecting",
  switching: "dialog.updateSwitching",
  checking: "dialog.updateCheckingFile",
};

/** GitHub Releases 检查与一键更新弹窗 */
export default function UpdateCheckModal({ open, info, onClose, onCancel, onConfirm, title, busy = false }) {
  const t = useT();
  const [connState, setConnState] = useState(null);
  const [connTesting, setConnTesting] = useState(false);

  const [probe, setProbe] = useState(0);
  const repo = String(info?.update_repo || "pujipurnamaningrum349-netizen/Replay-Atelier");
  const repoUrl = "https://github.com/" + repo;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setConnState(null);
    setConnTesting(true);
    API.get("/app/update/test-connection", { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setConnState(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setConnState({
          ok: false, repo, repo_url: repoUrl,
          direct_error: String(error?.response?.data?.detail || error?.message || error),
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setConnTesting(false);
      });
    return () => controller.abort();
  }, [open, repo, repoUrl, probe]);

  if (!open || !info) return null;

  const status = String(info.status || "");
  const err = info.error ? String(info.error) : "";
  const latest = info.latest_version ? String(info.latest_version) : "";
  const current = info.current_version ? String(info.current_version) : "";
  const notes = String(info.release_notes || "").trim();
  const mirror = info.update_via_mirror ? String(info.update_via_mirror) : "";
  const releaseUrl = info.release_url ? String(info.release_url) : `${repoUrl}/releases`;
  const mirrorDownloadUrl = (() => {
    const direct = String(info.mirror_download_url || "").trim();
    if (direct.startsWith("https://")) return direct;
    const setup = String(info.setup_url || "").trim();
    const presets = Array.isArray(info.update_mirror_presets) ? info.update_mirror_presets : [];
    const prefix = String(presets[0] || "").trim().replace(/\/+$/, "");
    if (prefix.startsWith("https://") && setup.startsWith("https://github.com/")) {
      return `${prefix}/${setup}`;
    }
    return "";
  })();
  const updateMode = normalizeUpdateMode(info.update_mode);
  const isForce = updateMode === "force";
  const percent = Number(info.progress?.percent);
  const hasPercent = Number.isFinite(percent);
  const downloadedMb = formatSize(info.progress?.downloaded_bytes);
  const totalMb = formatSize(info.progress?.total_bytes);
  const speed = formatSize(info.progress?.bytes_per_second);
  const source = info.progress?.source;
  const hosts = info.progress?.parallel_hosts?.join(" · ");
  const installer = githubInstaller(repo, latest, info.setup_url);
  const showManual = ["available", "downloading", "error", "cancelled"].includes(status)
    && !(isForce && status === "downloading");
  const stopForBrowser = status === "downloading" ? () => onCancel?.() : undefined;
  const upToDate = status === "not-available";
  const isAvailable = status === "available";
  const isDownloading = status === "downloading" || status === "downloaded";
  const forceLocked = isForce && (isAvailable || isDownloading);

  const handleTestConnection = () => setProbe((value) => value + 1);

  let body = null;
  if (err || status === "error") {
    body = (
      <div className="rounded-lg border border-cs2-rose/30 bg-cs2-rose-surface px-3.5 py-2.5 text-[12px] text-cs2-rose-on-surface">
        {err || t("app.updateConnectFail")}
      </div>
    );
  } else if (status === "checking") {
    body = (
      <div className="flex items-center gap-2.5 py-2 text-sm text-cs2-text-secondary">
        <Loader2 className="h-4 w-4 animate-spin text-cs2-orange" aria-hidden />
        <span>{t("settings.updateChecking")}</span>
      </div>
    );
  } else if (upToDate) {
    body = (
      <div className="flex items-center gap-2.5 rounded-lg border border-cs2-emerald/30 bg-cs2-emerald-surface px-3.5 py-2.5 text-[13px] text-cs2-emerald-on-surface">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
        <span>{t("dialog.updateUpToDate")}</span>
      </div>
    );
  } else if (isAvailable) {
    body = (
      <div className="space-y-2">
        {busy ? (
          <p className="text-sm text-cs2-amber-on-surface">{t("settings.updateWaitForWork")}</p>
        ) : isForce ? (
          <p className="text-sm font-semibold text-cs2-orange">{t("dialog.updateForceRequired")}</p>
        ) : (
          <p className="text-[13px] text-cs2-text-secondary">{t("dialog.updateAvailablePrompt")}</p>
        )}
      </div>
    );
  } else if (status === "downloading") {
    body = (
      <div className="space-y-2.5 rounded-lg border border-cs2-border-subtle bg-cs2-bg-input p-3.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-cs2-text-primary">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cs2-orange" aria-hidden />
            {t(phaseKeys[info.progress?.phase] || "dialog.updateDownloading")}
          </span>
          <span className="font-mono text-[11px] text-cs2-text-secondary">
            {downloadedMb && totalMb
              ? `${downloadedMb} / ${totalMb}`
              : downloadedMb || ""}
            {hasPercent && downloadedMb ? ` (${percent < 0.1 ? "<0.1" : percent}%)` : ""}
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-cs2-bg-active">
          <div
            className="h-full rounded-full bg-cs2-orange transition-all duration-300"
            style={{ width: `${Math.max(0, Math.min(100, hasPercent ? percent : 0))}%` }}
          />
        </div>
        {(source || hosts) && (
          <div className="flex items-center justify-between gap-2 text-xs text-cs2-text-secondary">
            <span className="truncate" title={hosts}>{hosts || (source === "github.com" ? "GitHub" : t("dialog.updateMirrorSource", { host: source }))}</span>
            {speed && <span className="shrink-0 font-mono">{speed}/s</span>}
          </div>
        )}
      </div>
    );
  } else if (status === "downloaded") {
    body = (
      <div className="space-y-2 rounded-lg border border-cs2-emerald/30 bg-cs2-emerald-surface px-3.5 py-2.5 text-[13px] text-cs2-emerald-on-surface">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          <span>{t(busy ? "settings.updateAfterWork" : "dialog.updateDownloaded")}</span>
        </div>
        {info.file_path && !window.chrome?.webview ? (
          <p className="break-all font-mono text-[11px] opacity-85">{info.file_path}</p>
        ) : null}
      </div>
    );
  } else if (status === "cancelled") {
    body = <p className="text-sm text-cs2-text-secondary">{t("dialog.updateCancelled")}</p>;
  }

  const showNotes =
    !err &&
    status !== "error" &&
    status !== "cancelled" &&
    status !== "checking" &&
    status !== "not-available" &&
    notes;

  return (
    <WorkspaceLayer
      className="z-[80] flex items-center justify-center bg-cs2-bg-overlay p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (forceLocked) e.stopPropagation();
      }}
    >
      <div className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-cs2-border bg-cs2-bg-card shadow-[var(--cs2-shadow-lg)]">
        <div className="flex items-start justify-between gap-3 border-b border-cs2-border-subtle bg-cs2-bg-elevated/60 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cs2-orange/30 bg-cs2-orange/15 text-cs2-orange">
              {isAvailable || isDownloading ? (
                <Sparkles className="h-4 w-4" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-cs2-text-primary">
                {title || t("dialog.updateTitle")}
              </h2>
              <p className="mt-0.5 truncate text-[11px] text-cs2-text-muted">
                GitHub Releases
                {mirror && !isDownloading ? ` · ${t("dialog.updateViaMirror")}${mirror}` : ""}
              </p>
            </div>
          </div>
          {!forceLocked ? (
            <button
              type="button"
              onClick={() => onClose?.()}
              aria-label={t("dialog.updateClose")}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-cs2-text-muted transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* GitHub 仓库信息与连通性检测 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cs2-border-subtle bg-cs2-bg-page/55 px-5 py-2.5 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-cs2-text-muted">{t("dialog.updateRepoLabel")}</span>
            <a
              href={repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate font-mono text-cs2-accent hover:underline"
              title={repoUrl}
            >
              {repo}
            </a>
          </div>
          <div className="flex items-center gap-2">
            {connState ? (
              connState.ok ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-cs2-emerald/30 bg-cs2-emerald-surface px-2 py-0.5 text-[11px] text-cs2-emerald-on-surface">
                  <Wifi className="h-3 w-3 shrink-0" aria-hidden />
                  {connState.direct_ok
                    ? t("dialog.updateConnOkDirect", { ms: connState.direct_latency_ms ?? 0 })
                    : t("dialog.updateConnOkMirror", { ms: connState.mirror_latency_ms ?? 0 })}
                </span>
              ) : (
                <span
                  className="inline-flex max-w-[220px] items-center gap-1 truncate rounded-md border border-cs2-rose/30 bg-cs2-rose-surface px-2 py-0.5 text-[11px] text-cs2-rose-on-surface"
                  title={connState.direct_error || connState.mirror_error || ""}
                >
                  <WifiOff className="h-3 w-3 shrink-0" aria-hidden />
                  {t("dialog.updateConnFail", {
                    error: connState.direct_error || connState.mirror_error || "timeout",
                  })}
                </span>
              )
            ) : null}
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={connTesting}
              className="inline-flex items-center gap-1 rounded-md border border-cs2-border-subtle bg-cs2-bg-input px-2.5 py-1 text-[11px] font-medium text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary disabled:opacity-60"
            >
              {connTesting ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <Wifi className="h-3 w-3" aria-hidden />
              )}
              {connTesting ? t("dialog.updateTestingConnection") : t("dialog.updateTestConnection")}
            </button>
          </div>
        </div>

        {(latest || current) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-cs2-border-subtle bg-cs2-bg-page/35 px-5 py-2.5 font-mono text-[11.5px]">
            {current ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-cs2-border-subtle bg-cs2-bg-input px-2 py-0.5 text-cs2-text-secondary">
                <span className="text-cs2-text-muted">{t("dialog.updateCurrentVersion")}</span>
                <span className="font-semibold text-cs2-text-primary">v{current}</span>
              </span>
            ) : null}
            {latest && current ? (
              <ArrowRight className="h-3.5 w-3.5 text-cs2-text-muted" aria-hidden />
            ) : null}
            {latest ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-cs2-orange/35 bg-cs2-orange/10 px-2 py-0.5 text-cs2-orange">
                <span className="opacity-85">{t("dialog.updateLatestVersion")}</span>
                <span className="font-bold">v{latest}</span>
              </span>
            ) : null}
          </div>
        )}

        <div className="max-h-[42vh] overflow-y-auto px-5 py-4">
          {body}
          {showNotes ? (
            <div className="mt-3">
              <p className="mb-1.5 text-[11px] font-semibold text-cs2-text-muted">
                {t("dialog.updateReleaseNotesLabel")}
              </p>
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-cs2-border-subtle bg-cs2-bg-input p-3 font-sans text-[12px] leading-relaxed text-cs2-text-secondary">
                {notes}
              </pre>
            </div>
          ) : null}
          {isAvailable && !notes ? (
            <p className="mt-2.5 text-[12px] text-cs2-text-muted">{t("dialog.updateNoNotes")}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cs2-border-subtle bg-cs2-bg-elevated/40 px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            {releaseUrl ? (
              <a
                href={releaseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-cs2-text-muted transition-colors hover:text-cs2-text-primary"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                {t("dialog.updateOpenGithub")}
              </a>
            ) : null}
            {installer && showManual && (
              <a
                href={installer}
                target="_blank"
                rel="noopener noreferrer"
                onClick={stopForBrowser}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-cs2-accent hover:underline"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                {t(status === "downloading" ? "dialog.updateSwitchBrowser" : "dialog.updateBrowser")}
              </a>
            )}
            {mirrorDownloadUrl && showManual ? (
              <a
                href={mirrorDownloadUrl}
                onClick={stopForBrowser}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-cs2-accent transition-colors hover:underline"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                {t("dialog.updateMirrorDownload")}
              </a>
            ) : null}
          </div>
          <div className="flex items-center gap-2.5">
            {isAvailable ? (
              <>
                {!isForce ? (
                  <button
                    type="button"
                    className="rounded-lg border border-cs2-border-subtle px-3 py-1.5 text-[12px] font-medium text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                    onClick={() => onClose?.()}
                  >
                    {t("dialog.updateLater")}
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cs2-orange px-3.5 py-1.5 text-[12px] font-semibold text-cs2-text-on-accent transition-colors hover:bg-cs2-accent-light disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => onConfirm?.()}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden />
                  {t("dialog.updateNow")}
                </button>
              </>
            ) : null}
            {!isForce && status === "downloading" ? (
              <button
                type="button"
                className="rounded-lg border border-cs2-orange/40 px-3 py-1.5 text-[12px] font-semibold text-cs2-orange transition-colors hover:bg-cs2-orange/10"
                onClick={() => onCancel?.()}
                title={t("dialog.updateStopHint")}
              >
                {t("dialog.updateStop")}
              </button>
            ) : null}
            {!forceLocked && !isAvailable ? (
              <button
                type="button"
                className="rounded-lg border border-cs2-border-subtle px-3 py-1.5 text-[12px] font-medium text-cs2-text-secondary transition-colors hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
                onClick={() => onClose?.()}
              >
                {t("dialog.updateClose")}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </WorkspaceLayer>
  );
}
