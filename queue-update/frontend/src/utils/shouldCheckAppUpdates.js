import { isTauriDesktop } from "./desktopUpdater";

/** 是否应检查应用更新（开发模式下跳过，WebView2 桌面壳与打包版启用）。 */
export async function shouldCheckAppUpdates() {
  if (import.meta.env?.DEV) return false;
  if (isTauriDesktop()) return true;
  if (typeof window !== "undefined" && Boolean(window.chrome?.webview)) return true;
  return typeof __APP_VERSION__ === "string" && __APP_VERSION__.includes("-atelier.");
}
