import API from "../api/api.js";
import { desktopBridge, isDesktopApp } from "../desktop/desktopBridge.js";

/** Tauri 桌面壳注入 IPC 对象；浏览器 / Vite dev 页面无此对象。 */
export function isTauriDesktop() {
  return isDesktopApp;
}

/** @param {unknown} value */
export function normalizeUpdateMode(value) {
  return String(value || "").trim().toLowerCase() === "force" ? "force" : "normal";
}

function downloadHost(url) {
  try { return new URL(url).hostname; } catch { return ""; }
}

function createBackendGitHubUpdateCheck(onStatus, canInstall) {
  let cancelled = false;
  let confirmWait = null;
  let pollTimer = null;
  let downloading = false;
  let polling = false;

  const emit = (payload) => {
    try {
      onStatus?.(payload);
    } catch {
      // 状态回调异常不应中断更新流程
    }
  };

  const clearPoll = () => {
    if (pollTimer != null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const waitForUserChoice = () =>
    new Promise((resolve) => {
      confirmWait = resolve;
    });

  const resolveChoice = (choice) => {
    if (!confirmWait) return false;
    const wait = confirmWait;
    confirmWait = null;
    wait(choice);
    return true;
  };

  const run = async () => {
    emit({ status: "checking", update_mode: "normal" });

    let info = null;
    try {
      const { data } = await API.get("/app/update-info", { params: { force: true } });
      info = data;
    } catch (error) {
      emit({
        status: "error",
        error: String(error?.response?.data?.detail || error?.message || error),
        update_mode: "normal",
      });
      return;
    }
    if (cancelled) {
      emit({ status: "cancelled", update_mode: "normal" });
      return;
    }
    if (info?.error) {
      emit({
        status: "error",
        current_version: info.current_version || "",
        latest_version: info.latest_version || null,
        update_repo: info.update_repo || "",
        release_url: info.release_url || "",
        update_via_mirror: info.update_via_mirror || null,
        update_mirror_presets: Array.isArray(info.update_mirror_presets) ? info.update_mirror_presets : [],
        mirror_download_url: info.mirror_download_url || null,
        error: String(info.error),
        update_mode: "normal",
      });
      return;
    }

    const base = {
      current_version: info?.current_version || "",
      latest_version: info?.latest_version || null,
      update_available: Boolean(info?.update_available),
      release_notes: typeof info?.release_notes === "string" ? info.release_notes : "",
      release_url: info?.release_url || "",
      update_repo: info?.update_repo || "",
      update_via_mirror: info?.update_via_mirror || null,
      update_mirror_presets: Array.isArray(info?.update_mirror_presets) ? info.update_mirror_presets : [],
      mirror_download_url: info?.mirror_download_url || null,
      setup_url: info?.downloads?.setup_url || null,
      zip_url: info?.downloads?.zip_url || null,
      update_mode: "normal",
    };

    if (!info?.update_available) {
      emit({ status: "not-available", ...base });
      return;
    }

    emit({ status: "available", ...base });

    const choice = await waitForUserChoice();
    if (cancelled || choice !== "install") {
      emit({ status: "cancelled", ...base });
      return;
    }

    if (!base.setup_url) {
      if (base.release_url) {
        window.open(base.release_url, "_blank", "noopener");
      }
      emit({ status: "cancelled", ...base });
      return;
    }

    emit({
      status: "downloading",
      ...base,
      progress: { phase: "verifying" },
    });

    try {
      downloading = true;
      await API.post("/app/update/download");
      if (cancelled) { await API.post("/app/update/cancel"); return; }
    } catch (error) {
      if (cancelled) return;
      emit({
        status: "error",
        ...base,
        error: String(error?.response?.data?.detail || error?.message || error),
      });
      return;
    }

    await new Promise((resolve) => {
      const poll = async () => {
        if (cancelled) {
          clearPoll();
          resolve();
          return;
        }
        if (polling || pollTimer == null) return;
        polling = true;
        try {
          const { data: st } = await API.get("/app/update/download-status");
          if (cancelled) return;
          if (st.status === "downloading") {
            emit({
              status: "downloading",
              ...base,
              progress: {
                phase: st.phase || "transferring",
                source: downloadHost(st.download_url),
                parallel_hosts: st.phase === "parallel" && Array.isArray(st.parallel_hosts) ? st.parallel_hosts : [],
                bytes_per_second: Number(st.bytes_per_second) || 0,
                percent: Number(st.percent) || 0,
                downloaded_bytes: Number(st.downloaded_bytes) || 0,
                total_bytes: Number(st.total_bytes) || 0,
              },
            });
            return;
          }
          clearPoll();
          downloading = false;
          if (st.status === "downloaded" && st.file_path) {
            emit({
              status: "downloaded",
              ...base,
              file_path: st.file_path,
              progress: {
                percent: 100,
                downloaded_bytes: Number(st.downloaded_bytes) || 0,
                total_bytes: Number(st.total_bytes) || 0,
              },
            });
            const webview = window.chrome?.webview;
            if (webview?.postMessage) {
              // The user may start a job after confirming a large download.
              // Wait locally, without continuing to poll the download API.
              while (!cancelled && !canInstall()) {
                await new Promise(wake => setTimeout(wake, 1000));
              }
              if (cancelled) { resolve(); return; }
              const onDesktopMessage = (event) => {
                if (typeof event.data === "string" && event.data.startsWith("atelier-update|error|")) {
                  webview.removeEventListener?.("message", onDesktopMessage);
                  emit({
                    status: "error",
                    ...base,
                    error: event.data.slice("atelier-update|error|".length) || "启动更新安装程序失败",
                  });
                }
              };
              webview.addEventListener?.("message", onDesktopMessage);
              webview.postMessage(`atelier-update|install|${st.file_path}`);
            }
          } else if (st.status === "cancelled") {
            emit({ status: "cancelled", ...base });
          } else if (st.status === "error") {
            emit({ status: "error", ...base, error: String(st.error || "下载失败") });
          }
          resolve();
        } catch (error) {
          clearPoll();
          if (cancelled) { resolve(); return; }
          emit({
            status: "error",
            ...base,
            error: String(error?.response?.data?.detail || error?.message || error),
          });
          resolve();
        } finally {
          polling = false;
        }
      };
      pollTimer = setInterval(() => void poll(), 250);
      void poll();
    });
  };

  return {
    start: () => {
      void run();
    },
    confirm: () => {
      resolveChoice("install");
    },
    defer: () => {
      cancelled = true;
      clearPoll();
      resolveChoice("defer");
    },
    cancel: () => {
      cancelled = true;
      clearPoll();
      if (downloading) {
        void API.post("/app/update/cancel").catch(() => {});
        emit({ status: "cancelled", update_mode: "normal" });
      }
      resolveChoice("defer");
    },
  };
}

/**
 * 桌面更新控制器：
 * - WebView2（Replay-Atelier）：走本地后端 /api/app/update-info + GitHub Releases 下载 + 静默安装包升级
 * - Tauri（历史壳）：保留兼容分支
 */
export function createDesktopUpdateCheck(onStatus, canInstall = () => true) {
  if (!isTauriDesktop() || !desktopBridge?.checkForUpdate) {
    return createBackendGitHubUpdateCheck(onStatus, canInstall);
  }

  let cancelled = false;
  let updateMode = "normal";
  let confirmWait = null;
  let startedDownload = false;

  const emit = (payload) => {
    try {
      onStatus?.(payload);
    } catch {
      // 状态回调异常不应中断更新流程
    }
  };

  const waitForUserChoice = () =>
    new Promise((resolve) => {
      confirmWait = resolve;
    });

  const resolveChoice = (choice) => {
    if (!confirmWait) return false;
    if (updateMode === "force" && choice !== "install" && !startedDownload) {
      return false;
    }
    const wait = confirmWait;
    confirmWait = null;
    wait(choice);
    return true;
  };

  const run = async () => {
    emit({ status: "checking", update_mode: "normal" });

    let update = null;
    try {
      update = await desktopBridge?.checkForUpdate();
    } catch (error) {
      emit({ status: "error", error: String(error?.message || error), update_mode: "normal" });
      return;
    }
    if (cancelled) {
      emit({ status: "cancelled", update_mode: "normal" });
      return;
    }
    if (!update) {
      emit({ status: "not-available", update_mode: "normal" });
      return;
    }

    updateMode = normalizeUpdateMode(update.rawJson?.update_mode);
    const latest = update.version || null;
    const notes = typeof update.body === "string" ? update.body : "";
    const base = {
      latest_version: latest,
      release_notes: notes,
      update_mode: updateMode,
    };
    emit({ status: "available", ...base });

    const choice = await waitForUserChoice();
    if (cancelled || choice !== "install") {
      try {
        await update.close();
      } catch {
        // ignore
      }
      emit({ status: "cancelled", ...base });
      return;
    }

    startedDownload = true;
    let total = 0;
    let received = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = Number(event.data?.contentLength) || 0;
          emit({ status: "downloading", ...base, progress: { percent: 0 } });
        } else if (event.event === "Progress") {
          received += Number(event.data?.chunkLength) || 0;
          emit({
            status: "downloading",
            ...base,
            progress: { percent: total > 0 ? (received / total) * 100 : NaN },
          });
        } else if (event.event === "Finished") {
          emit({ status: "downloaded", ...base });
        }
      });
    } catch (error) {
      emit({ status: "error", ...base, error: String(error?.message || error) });
      return;
    }

    emit({ status: "downloaded", ...base });
    try {
      await desktopBridge?.relaunch();
    } catch {
      // 安装器已接管进程时 relaunch 可能失败，忽略
    }
  };

  return {
    start: () => {
      void run();
    },
    confirm: () => {
      resolveChoice("install");
    },
    defer: () => {
      cancelled = true;
      resolveChoice("defer");
    },
    cancel: () => {
      cancelled = true;
      resolveChoice("defer");
    },
  };
}
