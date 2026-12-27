import { Component } from "react";
import { Loader2 } from "lucide-react";
import { useLocaleStore } from "../i18n/localeStore";

const CHUNK_RELOAD_KEY = "cs2-insight:chunk-auto-reload-at";
const RENDER_RELOAD_KEY = "cs2-insight:render-auto-reload-at";
const CHUNK_ERROR_RE = /dynamically imported module|loading chunk|loading css chunk|preload css|failed to fetch|importing a module script|module script|mime type|unexpected token\s*['"]?<|networkerror/i;

export function isChunkLoadError(error) {
  return CHUNK_ERROR_RE.test(error?.message || String(error || ""));
}

function tryReloadWithCooldown(key, cooldownMs) {
  try {
    const now = Date.now();
    const last = Number(globalThis.sessionStorage?.getItem(key) || 0);
    if (now - last < cooldownMs) return false;
    globalThis.sessionStorage?.setItem(key, String(now));
    globalThis.location?.reload?.();
    return true;
  } catch {
    return false;
  }
}

export function tryAutoReloadForChunkError() {
  return tryReloadWithCooldown(CHUNK_RELOAD_KEY, 8000);
}

export function tryAutoReloadForRenderError() {
  return tryReloadWithCooldown(RENDER_RELOAD_KEY, 15000);
}

// Keep navigation and the recording controller alive if a page fails to render.
// Reset on navigation without remounting healthy pages for query-string changes.
export default class RenderBoundary extends Component {
  state = { failed: false, autoReloading: false, missingChunk: false, errorMessage: "", route: this.props.route };

  static getDerivedStateFromProps({ route }, state) {
    return route !== state.route ? { route, failed: false, autoReloading: false, missingChunk: false, errorMessage: "" } : null;
  }

  static getDerivedStateFromError(error) {
    // React.lazy retains a rejected module. Re-rendering it would only repeat the error.
    return {
      failed: true,
      missingChunk: isChunkLoadError(error),
      errorMessage: String(error?.message || error || "").slice(0, 240),
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error("[RenderBoundary]", error, errorInfo);
    try { window.chrome?.webview?.postMessage?.("atelier-page-error"); } catch { /* Web preview */ }
    if (this.props.fallback || this.props.recording) return;
    if (isChunkLoadError(error)) {
      if (tryAutoReloadForChunkError()) {
        this.setState({ autoReloading: true });
      }
      return;
    }
    // 非分包异常：冷却窗口内自动刷新一次，防止因短暂状态异常停留在白屏报错页，同时避免死循环刷新。
    if (tryAutoReloadForRenderError()) {
      this.setState({ autoReloading: true });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback(() => this.setState({ failed: false }));
    const en = useLocaleStore.getState().effectiveLocale === "en";
    if (this.state.autoReloading) {
      return <section role="status" className="flex h-full min-h-48 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-cs2-text-secondary">
        <Loader2 className="h-5 w-5 animate-spin text-cs2-accent" />
        <p>{this.state.missingChunk
          ? (en ? "Loading latest page resources..." : "正在自动加载最新页面资源...")
          : (en ? "Refreshing workspace automatically..." : "检测到界面异常，正在自动刷新恢复...")}</p>
      </section>;
    }
    const needsReload = this.state.missingChunk;
    return <section role="alert" className="flex h-full min-h-48 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="text-base font-semibold">{en ? "Could not display this page" : "页面暂时无法显示"}</h2>
      <p className="text-sm text-cs2-text-secondary">{needsReload
        ? (this.props.recording
          ? (en ? "Use the sidebar to change pages. Wait for recording to finish before reloading." : "可从左侧菜单切换页面，录制结束后再重新加载。")
          : (en ? "Reloading may discard unsaved changes." : "页面资源加载失败，重新加载可能丢失未保存的编辑。"))
        : this.props.route
        ? (en ? "Try again or open another page from the sidebar." : "请重试，或从左侧菜单打开其他页面。")
        : (en ? "Try opening the workspace again." : "请重试打开工作区。")}</p>
      {this.state.errorMessage && (
        <p className="max-w-lg break-words rounded-md border border-cs2-border-subtle bg-cs2-bg-input/60 px-3 py-1.5 font-mono text-[11px] text-cs2-text-muted">
          {this.state.errorMessage}
        </p>
      )}
      {!(needsReload && this.props.recording) && <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button"
          className="rounded-md border border-cs2-border px-4 py-2 text-sm text-cs2-accent hover:bg-cs2-bg-hover"
          onClick={() => needsReload ? window.location.reload() : this.setState({ failed: false })}>
          {needsReload ? (en ? "Reload" : "重新加载界面") : (en ? "Try again" : "重试")}
        </button>
        {!needsReload && !this.props.recording && (
          <button type="button"
            className="rounded-md border border-cs2-border px-4 py-2 text-sm text-cs2-text-secondary hover:bg-cs2-bg-hover hover:text-cs2-text-primary"
            onClick={() => window.location.reload()}>
            {en ? "Reload app" : "重新加载界面"}
          </button>
        )}
      </div>}
    </section>;
  }
}
